/* Login & Logout pages: continuous face recognition -> mark attendance. */
(() => {
  const MODE = document.body.dataset.mode;               // 'login' | 'logout'
  const ACCENT = MODE === 'login' ? '#16a34a' : '#ea580c';
  const UNKNOWN = '#dc2626';
  const { CONFIG } = FA;
  const $ = id => document.getElementById(id);

  let matcher = null;       // faceapi.FaceMatcher built from all registered descriptors
  let users = {};           // user id -> user info
  const streaks = new Map();    // user id -> consecutive frames recognised
  const cooldowns = new Map();  // user id -> timestamp until which we ignore them
  const busy = new Set();       // user ids with a request in flight
  let looping = false, resultTimer = null;

  const cam = new FA.CameraBox('cam', { onStart: () => { if (!looping) { looping = true; loop(); } } });

  /* ---------- registered faces ---------- */
  async function loadUsers() {
    try {
      const data = await App.api('/api/descriptors');
      users = {};
      const labeled = [];
      for (const u of data.users) {
        users[u.id] = u;
        if (u.descriptors.length) {
          labeled.push(new faceapi.LabeledFaceDescriptors(String(u.id), u.descriptors.map(d => new Float32Array(d))));
        }
      }
      matcher = labeled.length ? new faceapi.FaceMatcher(labeled, CONFIG.MATCH_THRESHOLD) : null;
      $('usersLoaded').innerHTML = `<i class="bi bi-people"></i> ${labeled.length} registered ${labeled.length === 1 ? 'person' : 'people'} loaded`;
      $('noUsers').classList.toggle('d-none', labeled.length > 0);
    } catch (err) {
      App.toast('Could not load registered users: ' + err.message, 'danger');
    }
  }

  /* ---------- recognition loop ---------- */
  async function loop() {
    if (!cam.isLive()) { looping = false; return; }
    if (document.hidden) { setTimeout(loop, 600); return; }
    const t0 = performance.now();
    try {
      const dets = await faceapi.detectAllFaces(cam.video, FA.detectorOptions())
        .withFaceLandmarks().withFaceDescriptors();
      const seen = new Set(), boxes = [];
      for (const d of dets) {
        let label = 'Unknown', color = UNKNOWN;
        if (matcher) {
          const m = matcher.findBestMatch(d.descriptor);
          if (m.label !== 'unknown' && users[m.label]) {
            label = users[m.label].full_name;
            color = ACCENT;
            seen.add(m.label);
          }
        }
        boxes.push({ box: d.detection.box, label, color });
      }
      cam.drawBoxes(boxes);

      // count consecutive frames per person; reset people who disappeared
      for (const id of [...streaks.keys()]) if (!seen.has(id)) streaks.delete(id);
      for (const id of seen) {
        const n = (streaks.get(id) || 0) + 1;
        streaks.set(id, n);
        if (n >= CONFIG.CONFIRM_FRAMES) { streaks.set(id, 0); confirmUser(id); }
      }

      if (!dets.length) cam.setPill('Scanning… no face', 'info');
      else if (seen.size) cam.setPill(`Recognising ${[...seen].map(id => users[id].full_name).join(', ')}…`, 'ok');
      else cam.setPill(matcher ? 'Face not recognised' : 'No registered users', 'warn');

      $('scanSpeed').textContent = `${Math.round(performance.now() - t0)} ms / scan`;
    } catch (err) { console.error(err); }
    setTimeout(loop, CONFIG.SCAN_INTERVAL_MS);
  }

  /* ---------- person confirmed -> call server ---------- */
  async function confirmUser(id) {
    if (busy.has(id) || (cooldowns.get(id) || 0) > Date.now()) return;
    busy.add(id);
    try {
      const res = await App.api(`/api/attendance/${MODE}`, { method: 'POST', body: { user_id: Number(id) } });
      showResult(res);
      if (res.level === 'success') loadRecent();
    } catch (err) {
      if (err.status === 404) loadUsers();  // user was deleted meanwhile
      App.toast(err.message, 'danger');
    } finally {
      busy.delete(id);
      cooldowns.set(id, Date.now() + CONFIG.COOLDOWN_MS);
    }
  }

  function showResult(res) {
    const card = $('resultCard');
    const icons = { success: 'bi-check-lg', info: 'bi-info-lg', warning: 'bi-exclamation-lg' };
    card.className = `result-card show level-${res.level} mode-${MODE}`;
    $('resultIcon').className = `bi ${icons[res.level] || icons.info}`;
    $('resultPhoto').src = (res.user && res.user.photo) || App.PLACEHOLDER;
    $('resultTitle').textContent = res.title;
    $('resultMsg').textContent = res.message;
    $('resultMeta').textContent = res.user ? [res.user.roll_id, res.user.department].filter(Boolean).join(' · ') : '';
    // replay the pop animation
    void card.offsetWidth; card.classList.add('pop');
    App.beep(res.level);
    if (res.level === 'warning') App.toast(res.message, 'warning');
    clearTimeout(resultTimer);
    resultTimer = setTimeout(() => { card.className = 'result-card idle'; }, 5000);
  }

  /* ---------- recent activity ---------- */
  async function loadRecent() {
    try {
      const { items } = await App.api(`/api/recent?mode=${MODE}`);
      $('recentList').innerHTML = items.length ? items.map(it => `
        <li>
          <img src="${it.photo || App.PLACEHOLDER}" class="avatar-sm" alt="">
          <div class="flex-grow-1 min-w-0">
            <div class="fw-medium text-truncate">${App.escapeHtml(it.full_name)}</div>
            <div class="small text-muted">${App.escapeHtml(it.roll_id)}${MODE === 'logout' && it.duration_minutes != null
              ? ' · ' + App.formatDuration(it.duration_minutes * 60) : ''}</div>
          </div>
          <span class="time-chip mode-${MODE}">${App.formatTime(it.time)}</span>
        </li>`).join('') : '<li class="text-muted small">Nothing yet today.</li>';
    } catch (_) { /* ignore */ }
  }

  loadUsers();
  loadRecent();
  setInterval(loadUsers, 60000);   // pick up new registrations made on other devices
  cam.boot();
})();

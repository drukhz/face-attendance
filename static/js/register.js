/* Register page: form + guided 5-angle face capture. */
(() => {
  const ANGLES = [
    { key: 'front', label: 'Front', title: 'Look straight at the camera', hint: 'Keep your face inside the oval.', arrow: '' },
    { key: 'left', label: 'Left', title: 'Turn your head slightly LEFT', hint: 'About 20–30°, keep both eyes visible.', arrow: 'bi-arrow-left' },
    { key: 'right', label: 'Right', title: 'Turn your head slightly RIGHT', hint: 'About 20–30°, keep both eyes visible.', arrow: 'bi-arrow-right' },
    { key: 'up', label: 'Up', title: 'Tilt your chin slightly UP', hint: 'Look a little above the camera.', arrow: 'bi-arrow-up' },
    { key: 'down', label: 'Down', title: 'Tilt your chin slightly DOWN', hint: 'Look a little below the camera.', arrow: 'bi-arrow-down' },
  ];
  const STEADY_FRAMES = 5;      // ~1 second of a steady single face before auto-capture
  const LOOP_MS = 200;
  const PAUSE_AFTER_CAPTURE = 2200; // give the person time to change angle

  const $ = id => document.getElementById(id);
  const form = $('regForm'), captureBtn = $('captureBtn'), saveBtn = $('saveBtn'), autoCapture = $('autoCapture');
  const captures = {};          // angle key -> { dataUrl, descriptor }
  let current = 0, steady = 0, pauseUntil = 0, capturing = false, saving = false, faceOk = false;

  let looping = false;
  const cam = new FA.CameraBox('cam', { onStart: () => { if (!looping) { looping = true; loop(); } } });

  /* ---------- UI ---------- */
  function renderGuide() {
    const done = ANGLES.every(a => captures[a.key]);
    const a = ANGLES[current];
    $('angleGuide').classList.toggle('done', done);
    $('headIllus').dataset.angle = done ? 'done' : a.key;
    $('headArrow').className = 'bi arrow ' + (done ? 'bi-check-circle-fill' : a.arrow);
    $('angleStep').textContent = done ? 'All photos captured' : `Photo ${current + 1} of ${ANGLES.length}`;
    $('angleTitle').textContent = done ? 'Great! All 5 angles captured' : a.title;
    $('angleHint').textContent = done ? 'You can retake any photo below, or press Register.' : a.hint;
  }

  function renderThumbs() {
    $('thumbs').innerHTML = ANGLES.map((a, i) => {
      const c = captures[a.key];
      return `<div class="thumb ${c ? 'filled' : ''} ${i === current && !c ? 'current' : ''}">
        ${c ? `<img src="${c.dataUrl}" alt="${a.label}">` : `<i class="bi bi-person"></i>`}
        <span class="thumb-label">${a.label}</span>
        ${c ? `<button class="thumb-retake" data-i="${i}" title="Retake ${a.label}"><i class="bi bi-arrow-repeat"></i></button>
               <span class="thumb-ok"><i class="bi bi-check-lg"></i></span>` : ''}
      </div>`;
    }).join('');
    const count = ANGLES.filter(a => captures[a.key]).length;
    saveBtn.disabled = count < ANGLES.length || saving;
    $('saveHint').textContent = count < ANGLES.length
      ? `${count} of ${ANGLES.length} photos captured. Capture all 5 to continue.`
      : 'All photos ready. Check the details and press Register.';
  }

  $('thumbs').addEventListener('click', e => {
    const btn = e.target.closest('.thumb-retake');
    if (!btn) return;
    const i = Number(btn.dataset.i);
    delete captures[ANGLES[i].key];
    current = i; steady = 0; pauseUntil = Date.now() + 800;
    renderGuide(); renderThumbs();
  });

  function nextIndex() {
    const i = ANGLES.findIndex(a => !captures[a.key]);
    return i === -1 ? current : i;
  }
  const allDone = () => ANGLES.every(a => captures[a.key]);

  /* ---------- live detection loop ---------- */
  async function loop() {
    if (!cam.isLive()) { looping = false; return; }
    try {
      const dets = await faceapi.detectAllFaces(cam.video, FA.detectorOptions());
      const W = cam.video.videoWidth;
      let msg, kind = 'warn';
      faceOk = false;
      if (allDone()) { msg = 'All photos captured'; kind = 'ok'; }
      else if (dets.length === 0) msg = 'No face detected';
      else if (dets.length > 1) msg = 'Multiple faces — only one person please';
      else if (dets[0].box.width < W * 0.18) msg = 'Move closer to the camera';
      else { faceOk = true; msg = 'Face detected — hold still'; kind = 'ok'; }

      cam.drawBoxes(dets.map(d => ({ box: d.box, label: '', color: faceOk ? '#22c55e' : '#f59e0b' })));
      const paused = Date.now() < pauseUntil;
      if (paused && !allDone()) { msg = `Next: ${ANGLES[current].title.toLowerCase()}`; kind = 'info'; }
      cam.setPill(msg, kind);
      captureBtn.disabled = !faceOk || capturing || allDone();

      steady = faceOk && !paused && !capturing ? steady + 1 : 0;
      $('steadyFill').style.width = autoCapture.checked && !allDone() ? `${Math.min(100, (steady / STEADY_FRAMES) * 100)}%` : '0%';
      if (autoCapture.checked && steady >= STEADY_FRAMES && !allDone()) await capture();
    } catch (err) { console.error(err); }
    setTimeout(loop, LOOP_MS);
  }

  /* ---------- capture one photo + its face descriptor ---------- */
  async function capture() {
    if (capturing || allDone()) return;
    capturing = true; steady = 0;
    captureBtn.disabled = true;
    try {
      const canvas = cam.snapshot();
      const det = await faceapi.detectSingleFace(canvas, FA.detectorOptions()).withFaceLandmarks().withFaceDescriptor();
      if (!det) { App.toast('Could not read the face clearly — please try again.', 'warning'); return; }
      const a = ANGLES[current];
      captures[a.key] = { dataUrl: canvas.toDataURL('image/jpeg', 0.9), descriptor: Array.from(det.descriptor) };
      cam.wrap.classList.add('flash');
      setTimeout(() => cam.wrap.classList.remove('flash'), 300);
      App.beep('info');
      current = nextIndex();
      pauseUntil = Date.now() + PAUSE_AFTER_CAPTURE;
      renderGuide(); renderThumbs();
    } finally {
      capturing = false;
    }
  }
  captureBtn.addEventListener('click', () => capture());

  /* ---------- form validation ---------- */
  function validate() {
    const errors = {};
    const v = id => $(id).value.trim();
    if (!v('full_name')) errors.full_name = 'Please enter the full name.';
    if (!v('roll_id')) errors.roll_id = 'Please enter the Roll / Employee ID.';
    if (v('email') && !$('email').checkValidity()) errors.email = 'Please enter a valid email.';
    if (v('phone') && !$('phone').checkValidity()) errors.phone = 'Digits only, 7–15 characters.';
    form.querySelectorAll('[data-for]').forEach(el => { el.textContent = errors[el.dataset.for] || ''; });
    form.querySelectorAll('input').forEach(el => el.classList.toggle('is-invalid', !!errors[el.id]));
    const first = Object.keys(errors)[0];
    if (first) { $(first).focus(); $(first).scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    return !first;
  }
  form.addEventListener('input', e => {
    e.target.classList.remove('is-invalid');
    const fb = form.querySelector(`[data-for="${e.target.id}"]`);
    if (fb) fb.textContent = '';
  });

  /* ---------- duplicate face check (warn before saving) ---------- */
  async function findDuplicate() {
    const { users } = await App.api('/api/descriptors');
    const labeled = users.filter(u => u.descriptors.length)
      .map(u => new faceapi.LabeledFaceDescriptors(String(u.id), u.descriptors.map(d => new Float32Array(d))));
    if (!labeled.length) return null;
    const matcher = new faceapi.FaceMatcher(labeled, FA.CONFIG.MATCH_THRESHOLD);
    const votes = {};
    ANGLES.forEach(a => {
      const m = matcher.findBestMatch(new Float32Array(captures[a.key].descriptor));
      if (m.label !== 'unknown') votes[m.label] = (votes[m.label] || 0) + 1;
    });
    const best = Object.entries(votes).sort((x, y) => y[1] - x[1])[0];
    return best && best[1] >= 3 ? users.find(u => String(u.id) === best[0]) : null;
  }

  /* ---------- save ---------- */
  saveBtn.addEventListener('click', async () => {
    if (!validate() || !allDone()) return;
    saving = true; saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Saving…';
    try {
      const dup = await findDuplicate();
      if (dup && !confirm(`This face looks like an already registered person:\n\n${dup.full_name} (${dup.roll_id})\n\nRegister anyway?`)) return;

      const payload = {
        full_name: $('full_name').value.trim(), roll_id: $('roll_id').value.trim(),
        department: $('department').value.trim(), email: $('email').value.trim(), phone: $('phone').value.trim(),
        images: ANGLES.map(a => ({ angle: a.key, data: captures[a.key].dataUrl, descriptor: captures[a.key].descriptor })),
      };
      const res = await App.api('/api/register', { method: 'POST', body: payload });
      App.beep('success');
      $('successPhoto').src = res.user.photo || App.PLACEHOLDER;
      $('successName').textContent = res.user.full_name;
      $('successMeta').textContent = [res.user.roll_id, res.user.department].filter(Boolean).join(' · ');
      bootstrap.Modal.getOrCreateInstance($('successModal')).show();
      // reset for the next person
      form.reset();
      ANGLES.forEach(a => delete captures[a.key]);
      current = 0; pauseUntil = Date.now() + 1500;
    } catch (err) {
      App.toast(err.message, 'danger');
      if (err.status === 409) { $('roll_id').classList.add('is-invalid'); $('roll_id').focus(); }
    } finally {
      saving = false;
      saveBtn.innerHTML = '<i class="bi bi-check2-circle"></i> Register';
      renderGuide(); renderThumbs();
    }
  });

  renderGuide(); renderThumbs();
  cam.boot();
})();

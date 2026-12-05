/* Dashboard: hero, KPI tiles, live-now strip, charts, date-wise table, registered users. */
(() => {
  const $ = id => document.getElementById(id);
  const WORKDAY_HOURS = 8;   // used only for the progress bars ("x of 8h")

  /* Status = state, so it always ships with an icon + label, never color alone. */
  const STATUS = {
    logged_in: { label: 'Logged in', short: 'In', color: '#0aac23', icon: 'bi-circle-fill' },
    logged_out: { label: 'Logged out', short: 'Out', color: '#f47230', icon: 'bi-check-circle-fill' },
    absent: { label: 'Absent', short: 'Absent', color: '#c2c2c2', icon: 'bi-dash-circle' },
  };
  const BLUE = '#257de0', VIOLET = '#6a4ce2', ABSENT_FILL = '#e3e7ee';
  const INK = '#191919', INK2 = '#666666', GRID = '#eceff3', AXIS = '#c2c2c2';

  let data = null, trend = null, filter = '', refreshTimer = null;
  const charts = {};

  /* ---------- Chart.js defaults ---------- */
  Chart.defaults.font.family = 'Poppins, system-ui, sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = INK2;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: '#ffffff', titleColor: INK, bodyColor: INK2, borderColor: 'rgba(11,11,11,.10)',
    borderWidth: 1, padding: 10, cornerRadius: 10, displayColors: true, boxPadding: 4,
    titleFont: { weight: '600' }, caretSize: 6,
  });

  /* ---------- hero: greeting + live clock ---------- */
  function tickClock() {
    const now = new Date();
    $('clockTime').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const h = now.getHours();
    const [text, icon] = h < 12 ? ['Good morning', 'bi-sunrise-fill'] : h < 17 ? ['Good afternoon', 'bi-sun-fill'] : ['Good evening', 'bi-moon-stars-fill'];
    $('greetText').textContent = `${text} 👋`;
    $('greetIcon').innerHTML = `<i class="bi ${icon}"></i>`;
  }

  /* ---------- date controls ---------- */
  const picker = $('datePicker');
  picker.value = App.todayStr();
  picker.max = App.todayStr();
  function shiftDay(delta) {
    const d = new Date(picker.value + 'T00:00:00');
    d.setDate(d.getDate() + delta);
    const s = App.todayStr(d);
    if (s > App.todayStr()) return;
    picker.value = s; load();
  }
  picker.addEventListener('change', () => load());
  $('prevDay').addEventListener('click', () => shiftDay(-1));
  $('nextDay').addEventListener('click', () => shiftDay(1));
  $('todayBtn').addEventListener('click', () => { picker.value = App.todayStr(); load(); });
  $('refreshBtn').addEventListener('click', () => load(true));
  $('searchBox').addEventListener('input', renderTable);
  $('statusFilter').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    filter = b.dataset.f;
    $('statusFilter').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
    renderTable();
  });

  /* ---------- data ---------- */
  async function load(manual = false) {
    const btn = $('refreshBtn');
    btn.classList.add('spinning');
    try {
      [data, trend] = await Promise.all([
        App.api(`/api/dashboard?date=${picker.value}`),
        App.api(`/api/trend?date=${picker.value}&days=7`),
      ]);
    } catch (err) { btn.classList.remove('spinning'); return App.toast(err.message, 'danger'); }
    setTimeout(() => btn.classList.remove('spinning'), 400);
    if (manual) App.toast('Dashboard refreshed', 'success');

    const d = new Date(data.date + 'T00:00:00');
    $('dateLabel').innerHTML = `<i class="bi bi-calendar-event"></i> ${data.is_today ? 'Today · ' : ''}` +
      d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('nextDay').disabled = data.is_today;
    $('exportBtn').href = `/api/export?date=${data.date}`;
    $('lastUpdated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

    renderKpis(); renderLive(); renderRing(); renderHours(); renderTrend(); renderArrivals(); renderTable(); renderUsers();
    clearTimeout(refreshTimer);
    if (data.is_today) refreshTimer = setTimeout(load, 30000);
  }

  /** seconds logged in: finished sessions use logout time, open sessions count up to now (today only) */
  function secondsFor(r) {
    if (!r.login_time) return 0;
    if (r.logout_time) return (App.parseTs(r.logout_time) - App.parseTs(r.login_time)) / 1000;
    return data.is_today ? (Date.now() - App.parseTs(r.login_time)) / 1000 : 0;
  }
  const pctOfDay = sec => Math.min(100, (sec / (WORKDAY_HOURS * 3600)) * 100);

  /* ---------- KPI tiles (animated count-up) ---------- */
  function countUp(el, to) {
    const from = Number(el.dataset.v || 0), t0 = performance.now(), dur = 600;
    el.dataset.v = to;
    const step = t => {
      const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * e);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function renderKpis() {
    const s = data.summary, total = s.total_users || 0, pct = n => total ? (n * 100 / total) : 0;
    countUp($('statTotal'), total);
    countUp($('statIn'), s.logged_in);
    countUp($('statOut'), s.logged_out);
    countUp($('statAbsent'), s.absent);
    $('statTotalFoot').innerHTML = `<b>${s.present}</b> present · <b>${Math.round(pct(s.present))}%</b> attendance`;
    $('barIn').style.width = `${pct(s.logged_in)}%`;
    $('barOut').style.width = `${pct(s.logged_out)}%`;
    $('barAbsent').style.width = `${pct(s.absent)}%`;
    $('statInLabel').textContent = data.is_today ? 'Currently logged in' : 'Did not log out';
    $('statInTag').innerHTML = data.is_today ? '<span class="live-dot"></span> Live' : 'Open';
  }

  /* ---------- live-now strip ---------- */
  function renderLive() {
    const open = data.records.filter(r => r.status === 'logged_in')
      .sort((a, b) => a.login_time.localeCompare(b.login_time));
    $('liveTitle').textContent = data.is_today ? 'Live now' : 'Did not log out';
    $('liveSub').textContent = data.is_today
      ? 'People who are logged in right now, with time counting up.'
      : 'People who logged in on this day but never logged out.';
    $('liveCount').textContent = open.length;
    $('liveStrip').innerHTML = open.length ? open.map(r => {
      const sec = secondsFor(r);
      return `<div class="live-card">
        <div class="live-avatar"><img src="${r.photo || App.PLACEHOLDER}" alt=""><span class="pulse"></span></div>
        <div class="live-name" title="${App.escapeHtml(r.full_name)}">${App.escapeHtml(r.full_name)}</div>
        <div class="live-meta">${App.escapeHtml(r.roll_id)}</div>
        <div class="live-timer" ${data.is_today ? `data-live-from="${r.login_time}"` : ''}>${data.is_today ? App.formatDuration(sec) : '—'}</div>
        <div class="mini-bar"><div ${data.is_today ? `data-live-bar="${r.login_time}"` : ''} style="width:${pctOfDay(sec)}%"></div></div>
        <div class="live-since"><i class="bi bi-box-arrow-in-right"></i> since ${App.formatTime(r.login_time)}</div>
      </div>`;
    }).join('') : `<div class="empty-state w-100">
        <div class="empty-ico"><i class="bi bi-cup-hot"></i></div>
        <div class="fw-semibold">${data.is_today ? 'Nobody is logged in right now' : 'Everyone logged out properly'}</div>
        <div class="small text-muted">${data.is_today ? 'Logins appear here instantly from the <a href="/login">Login page</a>.' : 'No open sessions on this date.'}</div>
      </div>`;
  }

  /* ---------- attendance ring ---------- */
  function renderRing() {
    const keys = ['logged_in', 'logged_out', 'absent'];
    const counts = keys.map(k => data.summary[k]);
    const total = counts.reduce((a, b) => a + b, 0);
    $('ringPct').textContent = total ? `${Math.round(data.summary.present * 100 / total)}%` : '0%';
    const values = total ? counts : [1, 0, 0];
    const colors = total ? keys.map(k => STATUS[k].color) : [ABSENT_FILL];
    if (charts.status) {
      charts.status.data.datasets[0].data = values;
      charts.status.data.datasets[0].backgroundColor = colors;
      charts.status.update();
    } else {
      charts.status = new Chart($('statusChart'), {
        type: 'doughnut',
        data: { labels: keys.map(k => STATUS[k].label), datasets: [{ data: values, backgroundColor: colors,
          borderColor: '#ffffff', borderWidth: 2, borderRadius: 4, hoverOffset: 6 }] },
        options: { cutout: '74%', maintainAspectRatio: false, animation: { animateRotate: true, duration: 700 },
          plugins: { legend: { display: false },
            tooltip: { enabled: total > 0, callbacks: { label: c => ` ${c.label}: ${c.raw}` } } } },
      });
    }
    charts.status.options.plugins.tooltip.enabled = total > 0;
    $('statusLegend').innerHTML = keys.map((k, i) => `
      <li><span class="swatch" style="background:${STATUS[k].color}"></span>
        <i class="bi ${STATUS[k].icon} legend-ico" style="color:${STATUS[k].color}"></i>${STATUS[k].label}
        <b class="ms-auto">${counts[i]}</b><span class="legend-pct">${total ? Math.round(counts[i] * 100 / total) : 0}%</span></li>`).join('');
  }

  /* ---------- shared bar-chart options ---------- */
  function barOpts({ horizontal = false, stacked = false, yTitle, xTitle, tooltip, legend = false }) {
    const valueAxis = { beginAtZero: true, stacked, grid: { color: GRID, drawTicks: false }, border: { display: false },
      ticks: { padding: 6, precision: 0 }, title: { display: !!(horizontal ? xTitle : yTitle), text: horizontal ? xTitle : yTitle } };
    const shorten = s => (typeof s === 'string' && s.length > 16 ? s.slice(0, 15) + '…' : s);
    const catAxis = { stacked, grid: { display: false }, border: { color: AXIS },
      ticks: { padding: 6, maxRotation: 0, autoSkip: true, autoSkipPadding: 8,
        callback(v) { return shorten(this.getLabelForValue(v)); } },
      // Chart.js measures the name column a few px too narrow, clipping the first letter
      afterFit(scale) { if (horizontal) scale.width += 10; } };
    return {
      indexAxis: horizontal ? 'y' : 'x', maintainAspectRatio: false, animation: { duration: 500 },
      layout: { padding: { left: 12, right: 8 } },
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: legend ? { display: true, position: 'top', align: 'end',
        labels: { usePointStyle: true, pointStyle: 'rectRounded', boxWidth: 10, boxHeight: 10, color: INK2 } } : { display: false },
        tooltip: { callbacks: tooltip || {} } },
      scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
    };
  }
  function setChart(key, canvas, config) {
    charts[key] && charts[key].destroy();
    charts[key] = new Chart(canvas, config);
  }

  /* ---------- hours per person (horizontal bars, one hue) ---------- */
  function renderHours() {
    const present = data.records.filter(r => r.login_time)
      .map(r => ({ name: r.full_name, sec: secondsFor(r), status: r.status }))
      .sort((a, b) => b.sec - a.sec);
    $('hoursEmpty').classList.toggle('d-none', present.length > 0);
    $('hoursBox').classList.toggle('d-none', present.length === 0);
    $('hoursBox').style.height = `${Math.max(220, present.length * 38 + 70)}px`;
    setChart('hours', $('hoursChart'), {
      type: 'bar',
      data: { labels: present.map(p => p.name), datasets: [{ label: 'Hours', data: present.map(p => +(p.sec / 3600).toFixed(2)),
        backgroundColor: BLUE, hoverBackgroundColor: '#1b64be', borderRadius: 4, borderSkipped: 'start', maxBarThickness: 22 }] },
      options: barOpts({ horizontal: true, xTitle: 'Hours', tooltip: {
        label: c => ` ${App.formatDuration(present[c.dataIndex].sec)} · ${STATUS[present[c.dataIndex].status].label}` } }),
    });
  }

  /* ---------- 7-day trend (stacked columns: present + absent) ---------- */
  function renderTrend() {
    const days = trend.days;
    const labels = days.map(d => new Date(d.date + 'T00:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric' }));
    const sel = days.length - 1;
    setChart('trend', $('trendChart'), {
      type: 'bar',
      data: { labels, datasets: [
        { label: 'Present', data: days.map(d => d.present), backgroundColor: days.map((_, i) => i === sel ? '#1b64be' : BLUE),
          borderRadius: { topLeft: 0, topRight: 0, bottomLeft: 4, bottomRight: 4 }, borderSkipped: false, borderColor: '#fff', borderWidth: { top: 2 }, maxBarThickness: 34 },
        { label: 'Absent', data: days.map(d => d.absent), backgroundColor: ABSENT_FILL,
          borderRadius: { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 }, borderSkipped: false, maxBarThickness: 34 },
      ] },
      options: barOpts({ stacked: true, yTitle: 'People', legend: true, tooltip: {
        footer: items => { const d = days[items[0].dataIndex];
          return d.registered ? `Attendance ${Math.round(d.present * 100 / d.registered)}% · avg ${d.avg_hours}h` : 'No one registered yet'; } } }),
    });
  }

  /* ---------- logins per hour (columns, one hue) + highlights ---------- */
  function renderArrivals() {
    const withLogin = data.records.filter(r => r.login_time);
    const hours = withLogin.map(r => App.parseTs(r.login_time).getHours());
    let lo = Math.min(8, ...hours), hi = Math.max(18, ...hours);
    const buckets = [];
    for (let h = lo; h <= hi; h++) buckets.push({ h, n: hours.filter(x => x === h).length });
    const fmtH = h => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
    setChart('arrival', $('arrivalChart'), {
      type: 'bar',
      data: { labels: buckets.map(b => fmtH(b.h)), datasets: [{ label: 'Logins', data: buckets.map(b => b.n),
        backgroundColor: VIOLET, hoverBackgroundColor: '#5236c4', borderRadius: 4, borderSkipped: 'start', maxBarThickness: 26 }] },
      options: barOpts({ yTitle: 'Logins', tooltip: {
        title: items => `${fmtH(buckets[items[0].dataIndex].h)} – ${fmtH(buckets[items[0].dataIndex].h + 1)}`,
        label: c => ` ${c.raw} ${c.raw === 1 ? 'login' : 'logins'}` } }),
    });

    // highlight chips: first in, last out, average time
    const first = [...withLogin].sort((a, b) => a.login_time.localeCompare(b.login_time))[0];
    const outs = data.records.filter(r => r.logout_time).sort((a, b) => b.logout_time.localeCompare(a.logout_time));
    const secs = withLogin.map(secondsFor).filter(Boolean);
    const avg = secs.length ? secs.reduce((a, b) => a + b, 0) / secs.length : 0;
    const chip = (ico, cls, label, value, who) => `<div class="hl ${cls}"><div class="hl-ico"><i class="bi ${ico}"></i></div>
      <div class="min-w-0"><div class="hl-label">${label}</div><div class="hl-value">${value}</div>
      <div class="hl-who text-truncate">${who}</div></div></div>`;
    $('highlights').innerHTML =
      chip('bi-trophy-fill', 'hl-gold', 'First in', first ? App.formatTime(first.login_time) : '—', first ? App.escapeHtml(first.full_name) : 'No logins yet') +
      chip('bi-door-closed-fill', 'hl-orange', 'Last out', outs[0] ? App.formatTime(outs[0].logout_time) : '—', outs[0] ? App.escapeHtml(outs[0].full_name) : 'No logouts yet') +
      chip('bi-stopwatch-fill', 'hl-blue', 'Average time', secs.length ? App.formatDuration(avg) : '—', `${secs.length} ${secs.length === 1 ? 'person' : 'people'}`);
  }

  /* ---------- attendance table ---------- */
  function renderTable() {
    if (!data) return;
    const q = $('searchBox').value.trim().toLowerCase();
    const rows = data.records.filter(r =>
      (!filter || r.status === filter) &&
      (!q || [r.full_name, r.roll_id, r.department].join(' ').toLowerCase().includes(q)));
    const order = { logged_in: 0, logged_out: 1, absent: 2 };
    rows.sort((a, b) => order[a.status] - order[b.status] || a.full_name.localeCompare(b.full_name));
    $('recordsSub').textContent = `${data.records.length} registered · showing ${rows.length}`;

    $('attBody').innerHTML = rows.length ? rows.map(r => {
      const st = STATUS[r.status], sec = secondsFor(r);
      let dur = '<span class="text-muted">—</span>';
      if (r.status === 'logged_in' && data.is_today) {
        dur = `<div class="dur"><span class="dur-val live" data-live-from="${r.login_time}">${App.formatDuration(sec)}</span>
          <div class="mini-bar"><div class="bar-green" data-live-bar="${r.login_time}" style="width:${pctOfDay(sec)}%"></div></div></div>`;
      } else if (r.status === 'logged_in') {
        dur = '<span class="text-muted small"><i class="bi bi-exclamation-circle"></i> No logout recorded</span>';
      } else if (r.status === 'logged_out') {
        dur = `<div class="dur"><span class="dur-val">${App.formatDuration(sec)}</span>
          <div class="mini-bar"><div class="bar-orange" style="width:${pctOfDay(sec)}%"></div></div></div>`;
      }
      return `<tr class="row-${r.status}">
        <td data-label="Person"><div class="d-flex align-items-center gap-2 min-w-0">
          <img src="${r.photo || App.PLACEHOLDER}" class="avatar-sm ring-${r.status}" alt="">
          <div class="min-w-0"><div class="fw-semibold text-truncate">${App.escapeHtml(r.full_name)}</div>
          <div class="small text-muted text-truncate">${App.escapeHtml(r.roll_id)}${r.department ? ' · ' + App.escapeHtml(r.department) : ''}</div></div></div></td>
        <td data-label="Login" class="tnum">${r.login_time ? App.formatTime(r.login_time) : '<span class="text-muted">—</span>'}</td>
        <td data-label="Logout" class="tnum">${r.logout_time ? App.formatTime(r.logout_time) : '<span class="text-muted">—</span>'}</td>
        <td data-label="Time logged in">${dur}</td>
        <td data-label="Status"><span class="status-badge status-${r.status}"><i class="bi ${st.icon}"></i> ${st.label}</span></td>
      </tr>`;
    }).join('') : `<tr><td colspan="5"><div class="empty-state">
        <div class="empty-ico"><i class="bi bi-search"></i></div>
        <div class="fw-semibold">${data.records.length ? 'No records match' : 'No registered users on this date'}</div>
        <div class="small text-muted">${data.records.length ? 'Try a different search or filter.' : '<a href="/register">Register someone</a> to get started.'}</div>
      </div></td></tr>`;
  }

  // tick live durations + progress bars every second
  setInterval(() => {
    tickClock();
    document.querySelectorAll('[data-live-from]').forEach(el => {
      el.textContent = App.formatDuration((Date.now() - App.parseTs(el.dataset.liveFrom)) / 1000);
    });
    document.querySelectorAll('[data-live-bar]').forEach(el => {
      el.style.width = `${pctOfDay((Date.now() - App.parseTs(el.dataset.liveBar)) / 1000)}%`;
    });
  }, 1000);

  /* ---------- registered users ---------- */
  function renderUsers() {
    const statusById = Object.fromEntries(data.records.map(r => [r.id, r.status]));
    $('userCount').textContent = data.users.length;
    $('userGrid').innerHTML = data.users.length ? data.users.map(u => {
      const st = STATUS[statusById[u.id]] || null;
      return `<div class="col-sm-6 col-lg-4 col-xl-3">
        <div class="user-card">
          <div class="user-cover"></div>
          <img src="${u.photo || App.PLACEHOLDER}" class="user-photo" alt="">
          <button class="user-del" data-del="${u.id}" data-name="${App.escapeHtml(u.full_name)}" title="Delete ${App.escapeHtml(u.full_name)}">
            <i class="bi bi-trash3"></i></button>
          <div class="user-name text-truncate">${App.escapeHtml(u.full_name)}</div>
          <div class="user-id text-truncate">${App.escapeHtml(u.roll_id)}</div>
          <div class="user-tags">
            ${u.department ? `<span class="tag"><i class="bi bi-building"></i> ${App.escapeHtml(u.department)}</span>` : ''}
            <span class="tag"><i class="bi bi-images"></i> ${u.image_count} photos</span>
          </div>
          ${st ? `<span class="status-badge status-${statusById[u.id]} mt-2"><i class="bi ${st.icon}"></i> ${st.label}</span>` : ''}
        </div>
      </div>`;
    }).join('') : `<div class="col-12"><div class="empty-state">
        <div class="empty-ico"><i class="bi bi-person-plus"></i></div>
        <div class="fw-semibold">No users registered yet</div>
        <div class="small text-muted"><a href="/register">Register the first person</a> to start taking attendance.</div>
      </div></div>`;
  }

  $('userGrid').addEventListener('click', async e => {
    const btn = e.target.closest('[data-del]');
    if (!btn) return;
    if (!confirm(`Delete ${btn.dataset.name}?\n\nTheir photos, face data and attendance history will be removed.`)) return;
    try {
      const res = await App.api(`/api/users/${btn.dataset.del}`, { method: 'DELETE' });
      App.toast(res.message, 'success');
      load();
    } catch (err) { App.toast(err.message, 'danger'); }
  });

  // Charts measure label widths when drawn. If the Poppins web font arrives later,
  // redraw them so long names aren't clipped. Never wait for it (slow mobile data).
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => Object.values(charts).forEach(c => c.update('none')));
  }

  tickClock();
  load();
})();

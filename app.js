/* Plate Log – screens, storage and user actions.
   Sections: 1 setup & storage · 2 small helpers · 3 Today · 4 History · 5 Foods (+ label scan)
             6 Targets & backup · 7 first launch · 8 tabs & start-up */
(function () {
  'use strict';
  const C = window.PlateCalc;

  // =====================================================================
  // 1. SETUP & STORAGE (localStorage, always inside try/catch)
  // =====================================================================
  const MEALS = ['Breakfast', 'Morning snack', 'Lunch', 'Afternoon snack', 'Dinner', 'Evening snack', 'Other'];
  const KEY_DATA = 'plateLog.data';
  const KEY_META = 'plateLog.meta';   // app-only info (last export date, first-launch done)

  function defaultData() {
    return {
      settings: {
        maintenance: 2629, baseSteps: 7000, kcalPerStep: 0.042,
        targets: [
          { from: '2026-01-01', kcal: 2000, p: 140, c: 260, f: 50, fib: 30, sug: 50, salt: 6 },
          { from: '2026-11-09', kcal: 1900, p: 120, c: 240, f: 50, fib: 25, sug: 50, salt: 6 }
        ]
      },
      products: [],
      days: []
    };
  }

  // Checks a loaded / imported file and fills in anything missing. Throws if it isn't Plate Log data.
  function normalize(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('This is not a Plate Log file.');
    if (!Array.isArray(raw.products) || !Array.isArray(raw.days)) throw new Error('The file has no "products" or "days" list.');
    const d = defaultData();
    const s = raw.settings || {};
    const num = (v, def) => (C.known(v) ? Number(v) : def);
    d.settings.maintenance = num(s.maintenance, 2629);
    d.settings.baseSteps = num(s.baseSteps, 7000);
    d.settings.kcalPerStep = num(s.kcalPerStep, 0.042);
    if (Array.isArray(s.targets) && s.targets.length) d.settings.targets = s.targets.filter(t => t && t.from).map(t => ({ ...t }));
    d.settings.targets.sort(byFrom);
    d.products = raw.products.filter(p => p && p.id && p.name).map(p => ({ ...p }));
    d.days = raw.days
      .filter(x => x && /^\d{4}-\d\d-\d\d$/.test(x.date))
      .map(x => ({ ...x, steps: C.known(x.steps) ? Number(x.steps) : null, other: num(x.other, 0),
        entries: Array.isArray(x.entries) ? x.entries.map(e => ({ ...e })) : [] }))
      .sort(byDate);
    return d;
  }
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const byFrom = (a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0);

  function loadData() {
    let raw = null;
    try { raw = localStorage.getItem(KEY_DATA); } catch (e) { console.error(e); return null; }
    if (!raw) return null;
    try { return normalize(JSON.parse(raw)); }
    catch (e) {
      console.error('Stored data unreadable', e);
      try { localStorage.setItem(KEY_DATA + '.broken', raw); } catch (_) { /* ignore */ }
      return null;
    }
  }
  function save() {
    try { localStorage.setItem(KEY_DATA, JSON.stringify(data)); return true; }
    catch (e) { console.error(e); toast('Could not save on this device (storage full or blocked)'); return false; }
  }
  function loadMeta() { try { return JSON.parse(localStorage.getItem(KEY_META)) || {}; } catch (e) { return {}; } }
  function saveMeta() { try { localStorage.setItem(KEY_META, JSON.stringify(meta)); } catch (e) { console.error(e); } }

  let data = loadData();
  let meta = loadMeta();
  const firstLaunch = !data && !meta.setupDone;
  if (!data) data = defaultData();

  // What's on screen right now
  const ui = {
    tab: 'today',
    date: C.todayISO(),
    pid: null,              // food picked in "Add food"
    confirmRemove: null,    // entry id waiting for Remove / Keep
    confirmDeleteFood: null,
    confirmDeleteTarget: null,
    editingPid: null,       // food being edited in Foods
    scanRead: null,         // which fields the scanner filled
    pendingImport: null
  };

  // =====================================================================
  // 2. SMALL HELPERS
  // =====================================================================
  const $ = (s, el = document) => el.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf0 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
  const nf2 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
  const fmtK = v => nf0.format(Math.round(v));
  const fmtG = (v, k) => (C.known(v) ? (k === 'salt' ? nf2 : nf1).format(v) : '–');
  // Reads a number typed by the user; accepts "7,5" and "7.5". Returns null when empty/invalid.
  const parseNum = s => { const t = String(s == null ? '' : s).trim().replace(/\s/g, '').replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
  const parseInt0 = s => { const t = String(s == null ? '' : s).replace(/[\s,.']/g, ''); if (t === '') return null; const n = parseInt(t, 10); return Number.isFinite(n) ? n : null; };
  const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const deaccent = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const productById = id => data.products.find(p => p.id === id);
  const getDay = date => data.days.find(d => d.date === date);
  function ensureDay(date) {
    let d = getDay(date);
    if (!d) { d = { date, steps: null, other: 0, entries: [] }; data.days.push(d); data.days.sort(byDate); }
    return d;
  }
  const unitLabel = (qty, unit) => unit === 'piece' ? (Number(qty) === 1 ? 'piece' : 'pieces') : unit;
  const fmtDate = (iso, opts) => C.parseISO(iso).toLocaleDateString('en-GB', opts || { weekday: 'short', day: 'numeric', month: 'short' });
  function dayTitle(iso) {
    const t = C.todayISO();
    if (iso === t) return 'Today';
    if (iso === C.addDays(t, -1)) return 'Yesterday';
    if (iso === C.addDays(t, 1)) return 'Tomorrow';
    const sameYear = iso.slice(0, 4) === t.slice(0, 4);
    return fmtDate(iso, sameYear ? undefined : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  function defaultMeal() {
    const h = new Date().getHours() + new Date().getMinutes() / 60;
    if (h < 10.5) return 'Breakfast';
    if (h < 12) return 'Morning snack';
    if (h < 14.5) return 'Lunch';
    if (h < 17.5) return 'Afternoon snack';
    if (h < 21) return 'Dinner';
    return 'Evening snack';
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // Coloured nutrient chips: P C Sug F Fib Salt. `inc` marks totals that include unknown values (≥).
  const CHIP_KEYS = [['p', 'P'], ['c', 'C'], ['sug', 'Sug'], ['f', 'F'], ['fib', 'Fib'], ['salt', 'Salt']];
  function chips(v, inc) {
    inc = inc || {};
    return '<div class="chips">' + CHIP_KEYS.map(([k, l]) => {
      const val = fmtG(v[k], k);
      const pre = inc[k] && C.known(v[k]) ? '≥' : '';
      return `<span class="chip c-${k}"><b>${l}</b> ${pre}${val}${C.known(v[k]) ? 'g' : ''}</span>`;
    }).join('') + '</div>';
  }

  // =====================================================================
  // 3. TODAY
  // =====================================================================
  function renderToday() {
    const date = ui.date;
    const day = getDay(date);
    const t = C.targetFor(data.settings, date);
    const s = C.daySummary(data.settings, day);
    $('#dateTitle').textContent = dayTitle(date);
    $('#dateInput').value = date;
    renderNag();
    renderHero(t, s);
    renderMacros(t, s.totals);
    renderActivity(day);
    renderMeals(day);
  }

  function renderNag() {
    const el = $('#backupNag');
    const hasData = data.days.some(d => d.entries.length);
    let daysSince = Infinity;
    if (meta.lastExport) daysSince = Math.floor((C.parseISO(C.todayISO()) - C.parseISO(meta.lastExport)) / 864e5);
    if (!hasData || daysSince < 7) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="nag"><div><strong>Time for a backup</strong><span>${meta.lastExport ? `Last export ${daysSince} days ago.` : 'No backup exported yet.'} Safari can clear website data.</span></div><button class="btn soft sm" data-act="export">Export</button></div>`;
  }

  function renderHero(t, s) {
    const eaten = s.eaten, left = t.kcal - eaten, over = left < 0;
    const pct = t.kcal > 0 ? Math.min(eaten / t.kcal, 1) : 0;
    const R = 52, CIRC = 2 * Math.PI * R;
    const all = C.allDays(data);
    const defLabel = v => (v >= 0 ? 'Deficit' : 'Surplus');
    $('#hero').innerHTML = `
      <div class="hero-top">
        <div class="ring ${over ? 'over' : ''}" role="img" aria-label="${fmtK(eaten)} of ${fmtK(t.kcal)} kcal eaten">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle class="ring-track" cx="60" cy="60" r="${R}"/>
            <circle class="ring-fill" cx="60" cy="60" r="${R}" stroke-dasharray="${CIRC.toFixed(2)}" stroke-dashoffset="${(CIRC * (1 - pct)).toFixed(2)}" transform="rotate(-90 60 60)"/>
          </svg>
          <div class="ring-label"><strong class="num">${fmtK(Math.abs(left))}</strong><span>${over ? 'kcal over target' : 'kcal left'}</span></div>
        </div>
        <dl class="hero-stats">
          <div><dt>Eaten</dt><dd class="num">${fmtK(eaten)}<small> / ${fmtK(t.kcal)}</small></dd></div>
          <div><dt>Burned</dt><dd class="num">${fmtK(s.burned)}</dd></div>
          <div><dt>${defLabel(s.deficit)}</dt><dd class="num ${s.deficit < 0 ? 'neg' : ''}">${fmtK(Math.abs(s.deficit))}</dd></div>
        </dl>
      </div>
      <div class="hero-all">
        <div class="hero-all-head">All days <span>· ${all.count} logged</span></div>
        <dl>
          <div><dt>Burned</dt><dd class="num">${fmtK(all.burned)}</dd></div>
          <div><dt>Eaten</dt><dd class="num">${fmtK(all.eaten)}</dd></div>
          <div><dt>${defLabel(all.deficit)}</dt><dd class="num ${all.deficit < 0 ? 'neg' : ''}">${fmtK(Math.abs(all.deficit))}</dd></div>
          <div><dt>${all.deficit >= 0 ? 'Fat lost' : 'Fat gained'}</dt><dd class="num">${nf2.format(Math.abs(all.fatKg))}<small> kg</small></dd></div>
        </dl>
      </div>`;
  }

  const MACROS = [
    { k: 'p', label: 'Protein', kind: 'min' },  // goal: reach it
    { k: 'c', label: 'Carbs', kind: 'max' },
    { k: 'f', label: 'Fat', kind: 'max' },
    { k: 'fib', label: 'Fiber', kind: 'min' }
  ];
  function renderMacros(t, tot) {
    const tile = m => {
      const v = tot[m.k], target = t[m.k];
      const pct = target > 0 ? Math.min(100, (v / target) * 100) : 0;
      let rem, cls = '';
      if (m.kind === 'min' && v >= target) { rem = 'Target reached'; cls = 'ok'; }
      else if (v > target) { rem = `Over by ${fmtG(C.r1(v - target))} g`; cls = 'over'; }
      else rem = `${fmtG(C.r1(target - v))} g left`;
      return `<div class="macro m-${m.k}">
        <div class="macro-head"><i class="dot d-${m.k}"></i>${m.label}</div>
        <div class="macro-val"><strong class="num">${fmtG(v)}</strong><small> / ${fmtG(target)} g</small></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="macro-rem ${cls}">${rem}</div>
      </div>`;
    };
    const limit = (k, label, unknown) => {
      const v = tot[k], lim = t[k];
      const allUnknown = unknown && tot.count > 0 && v === 0;
      const over = v > lim;
      const pct = lim > 0 ? Math.min(100, (v / lim) * 100) : 0;
      const valTxt = allUnknown ? '–' : fmtG(v, k);
      const rem = over ? `Over by ${fmtG(k === 'salt' ? C.r2(v - lim) : C.r1(v - lim), k)} g` : `${fmtG(k === 'salt' ? C.r2(lim - v) : C.r1(lim - v), k)} g left`;
      return `<div class="limit m-${k} ${over ? 'is-over' : ''}">
        <div class="limit-head"><span><i class="dot d-${k}"></i>${label}</span>${unknown ? '<span class="tag inc">incomplete</span>' : ''}</div>
        <div class="macro-val"><strong class="num">${valTxt}</strong><small> / ${fmtG(lim, k)} g limit</small></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="macro-rem ${over ? 'over' : ''}">${rem}</div>
      </div>`;
    };
    $('#macros').innerHTML = `
      <div class="card-head"><h2>Macros</h2><span class="muted">targets from ${t.from ? fmtDate(t.from, { day: 'numeric', month: 'short' }) : '–'}</span></div>
      <div class="macro-grid">${MACROS.map(tile).join('')}</div>
      <div class="limit-grid">${limit('sug', 'Sugars', tot.sugUnknown)}${limit('salt', 'Salt', tot.saltUnknown)}</div>`;
  }

  function renderActivity(day) {
    const steps = $('#steps'), other = $('#other');
    if (document.activeElement !== steps) steps.value = day && C.known(day.steps) ? nf0.format(day.steps) : '';
    if (document.activeElement !== other) other.value = day && day.other ? String(day.other) : '';
    const st = data.settings;
    const stepsUsed = day && C.known(day.steps) ? day.steps : st.baseSteps;
    const fromSteps = Math.round((stepsUsed - st.baseSteps) * st.kcalPerStep);
    const oth = day && C.known(day.other) ? Number(day.other) : 0;
    $('#steps').placeholder = nf0.format(st.baseSteps);
    $('#burnHint').innerHTML = `Burned <b class="num">${fmtK(C.burned(st, day))}</b> = ${fmtK(st.maintenance)} maintenance ${fromSteps < 0 ? '−' : '+'} ${fmtK(Math.abs(fromSteps))} steps + ${fmtK(oth)} other${day && C.known(day.steps) ? '' : ` <span class="muted">(no steps entered: ${nf0.format(st.baseSteps)} assumed)</span>`}`;
  }

  function renderMeals(day) {
    const el = $('#meals');
    if (!day || !day.entries.length) {
      el.innerHTML = `<div class="empty">Nothing logged ${ui.date === C.todayISO() ? 'today' : 'on this day'} yet. Search a food above to start.</div>`;
      return;
    }
    const groups = {};
    for (const e of day.entries) (groups[e.meal] = groups[e.meal] || []).push(e);
    const order = MEALS.concat(Object.keys(groups).filter(m => !MEALS.includes(m)));
    el.innerHTML = order.filter(m => groups[m]).map(meal => {
      const sub = C.dayTotals({ entries: groups[meal] });
      return `<section class="card meal">
        <header class="meal-head"><h3>${esc(meal)}</h3><span class="num">${fmtK(sub.kcal)} kcal</span></header>
        ${chips(sub, { sug: sub.sugUnknown, salt: sub.saltUnknown })}
        <ul class="rows">${groups[meal].map(foodRow).join('')}</ul>
      </section>`;
    }).join('');
  }

  function foodRow(e) {
    if (ui.confirmRemove === e.id) {
      return `<li class="food-row confirming" data-id="${esc(e.id)}">
        <span>Remove <b>${esc(e.name)}</b>?</span>
        <span class="btn-row"><button class="btn danger sm" data-act="remove">Remove</button><button class="btn ghost sm" data-act="keep">Keep</button></span>
      </li>`;
    }
    return `<li class="food-row" data-id="${esc(e.id)}">
      <div class="fr-top">
        <div class="fr-main">
          <div class="fr-name">${esc(e.name)}${e.est ? ' <span class="tag est">estimate</span>' : ''}</div>
          <div class="fr-qty num">${nf1.format(e.qty)} ${esc(unitLabel(e.qty, e.unit))}${e.note ? ` · <span class="muted">${esc(e.note)}</span>` : ''}</div>
        </div>
        <div class="fr-kcal num">${fmtK(e.kcal)}<small> kcal</small></div>
        <button class="icon-btn sm" data-act="ask-remove" aria-label="Remove ${esc(e.name)}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      ${chips(e)}
    </li>`;
  }

  // ----- Add food: search, suggestions, pick, preview, add -----
  function logCounts() {
    const m = new Map();
    for (const d of data.days) for (const e of d.entries) if (e.pid) m.set(e.pid, (m.get(e.pid) || 0) + 1);
    return m;
  }
  function recentPids(max) {
    const out = [], seen = new Set();
    const days = data.days.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    for (const d of days) {
      for (let i = d.entries.length - 1; i >= 0; i--) {
        const pid = d.entries[i].pid;
        if (pid && !seen.has(pid) && productById(pid)) { seen.add(pid); out.push(pid); if (out.length >= max) return out; }
      }
    }
    return out;
  }
  function newlyAdded(max) {
    const counts = logCounts();
    return data.products
      .map((p, i) => ({ p, i }))
      .filter(x => !counts.has(x.p.id))
      .sort((a, b) => ((b.p.added || 0) - (a.p.added || 0)) || (b.i - a.i))
      .slice(0, max).map(x => x.p);
  }
  function searchProducts(q) {
    const words = deaccent(q).split(/\s+/).filter(Boolean);
    const counts = logCounts();
    return data.products
      .filter(p => { const n = deaccent(p.name); return words.every(w => n.includes(w)); })
      .sort((a, b) => ((counts.get(b.id) || 0) - (counts.get(a.id) || 0)) || a.name.localeCompare(b.name))
      .slice(0, 15);
  }
  const sugItem = p => `<button type="button" class="sug-item" data-pid="${esc(p.id)}">
      <span class="sug-name">${esc(p.name)}${p.est ? ' <span class="tag est">estimate</span>' : ''}</span>
      <span class="sug-meta num">${fmtK(p.kcal)} kcal / ${nf1.format(p.per)} ${esc(unitLabel(p.per, p.unit))}</span>
    </button>`;

  function renderSuggest() {
    const box = $('#suggest');
    const q = $('#foodSearch').value.trim();
    let html = '';
    if (!q) {
      const fresh = newlyAdded(5);
      const recent = recentPids(8).map(productById);
      if (fresh.length) html += `<div class="sug-group">Newly added</div>${fresh.map(sugItem).join('')}`;
      if (recent.length) html += `<div class="sug-group">Recent foods</div>${recent.map(sugItem).join('')}`;
      if (!html) html = `<p class="sug-empty">Your library is empty. Add foods in the <b>Foods</b> tab.</p>`;
    } else {
      const res = searchProducts(q);
      html = res.length ? res.map(sugItem).join('') : `<p class="sug-empty">No food matches “${esc(q)}”. Add it in the <b>Foods</b> tab.</p>`;
    }
    box.innerHTML = html;
    box.hidden = false;
  }

  function pickProduct(pid) {
    const p = productById(pid);
    if (!p) return;
    ui.pid = pid;
    $('#suggest').hidden = true;
    $('#foodSearch').value = '';
    $('#picked').hidden = false;
    $('#pickedName').textContent = p.name;
    $('#pickedPer').textContent = `per ${nf1.format(p.per)} ${unitLabel(p.per, p.unit)}: ${fmtK(p.kcal)} kcal`;
    $('#qtyUnit').textContent = p.unit === 'piece' ? 'pc' : p.unit;
    // Default amount: the last amount you logged of this food, otherwise its "per" amount.
    let last = null;
    for (const d of data.days) for (const e of d.entries) if (e.pid === pid) last = e.qty;
    $('#qty').value = last != null ? String(last) : String(p.per);
    $('#meal').value = defaultMeal();
    renderPreview();
  }
  function clearPick() {
    ui.pid = null;
    $('#picked').hidden = true;
    $('#foodSearch').value = '';
  }
  function renderPreview() {
    const p = productById(ui.pid);
    const q = parseNum($('#qty').value);
    const btn = $('#addBtn');
    if (!p || !(q > 0)) { $('#preview').innerHTML = '<span class="muted">Enter an amount</span>'; btn.disabled = true; return; }
    const v = C.entryValues(p, q);
    btn.disabled = false;
    $('#preview').innerHTML = `<div class="pv-kcal"><strong class="num">${fmtK(v.kcal)}</strong> kcal</div>${chips(v)}`;
  }
  function addEntry() {
    const p = productById(ui.pid);
    const q = parseNum($('#qty').value);
    if (!p || !(q > 0)) return;
    const v = C.entryValues(p, q);
    const entry = { id: newId('e'), meal: $('#meal').value, pid: p.id, name: p.name, qty: q, unit: p.unit,
      kcal: v.kcal, p: v.p, c: v.c, sug: v.sug, f: v.f, fib: v.fib, salt: v.salt, note: '', est: !!p.est };
    ensureDay(ui.date).entries.push(entry);
    if (save()) toast(`Added ${p.name} · ${fmtK(v.kcal)} kcal`);
    clearPick();
    renderToday();
  }

  function saveActivity(which) {
    const day = ensureDay(ui.date);
    if (which === 'steps') {
      day.steps = parseInt0($('#steps').value);
      if (save()) toast(day.steps == null ? 'Steps cleared' : 'Steps saved');
    } else {
      day.other = parseInt0($('#other').value) || 0;
      if (save()) toast('Activity saved');
    }
    renderToday();
  }

  function goToDate(iso) { ui.date = iso; ui.confirmRemove = null; renderToday(); }

  // =====================================================================
  // 4. HISTORY
  // =====================================================================
  function renderHistory() {
    const logged = data.days.filter(d => d.entries.length).map(d => ({ date: d.date, steps: d.steps, ...C.daySummary(data.settings, d) }));
    const all = C.allDays(data);
    const el = $('#historyBody');
    if (!logged.length) { el.innerHTML = '<div class="empty">No days logged yet.</div>'; return; }
    const avg = all.deficit / all.count;
    el.innerHTML = `
      <div class="card stats">
        <div><span>Days logged</span><strong class="num">${all.count}</strong></div>
        <div><span>Total ${all.deficit >= 0 ? 'deficit' : 'surplus'}</span><strong class="num ${all.deficit < 0 ? 'neg' : ''}">${fmtK(Math.abs(all.deficit))}<small> kcal</small></strong></div>
        <div><span>Est. fat ${all.deficit >= 0 ? 'lost' : 'gained'}</span><strong class="num">${nf2.format(Math.abs(all.fatKg))}<small> kg</small></strong></div>
        <div><span>Average / day</span><strong class="num ${avg < 0 ? 'neg' : ''}">${avg < 0 ? '−' : ''}${fmtK(Math.abs(avg))}<small> kcal</small></strong></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>Daily deficit</h2><span class="muted">last ${Math.min(30, logged.length)} logged days</span></div>
        ${deficitChart(logged.slice(-30))}
        <div class="legend"><span><i class="sw pos"></i>Deficit</span><span><i class="sw neg"></i>Surplus</span></div>
      </div>
      <div class="card">
        <h2>Days</h2>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Date</th><th class="r">Eaten</th><th class="r">Steps</th><th class="r">Deficit</th></tr></thead>
          <tbody>${logged.slice().reverse().map(d => `
            <tr data-date="${d.date}" tabindex="0" role="button" aria-label="Open ${fmtDate(d.date)}">
              <td>${fmtDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
              <td class="r num">${fmtK(d.eaten)}</td>
              <td class="r num">${C.known(d.steps) ? fmtK(d.steps) : '<span class="muted">–</span>'}</td>
              <td class="r num ${d.deficit < 0 ? 'neg' : 'pos'}">${d.deficit < 0 ? 'Surplus ' + fmtK(-d.deficit) : fmtK(d.deficit)}</td>
            </tr>`).join('')}</tbody>
        </table></div>
      </div>`;
  }

  function deficitChart(rows) {
    const W = 340, H = 170, top = 12, bottom = 24, left = 4, right = 40; // right side holds the scale labels
    const plotH = H - top - bottom, plotW = W - left - right;
    const vals = rows.map(r => r.deficit);
    const maxPos = Math.max(0, ...vals), maxNeg = Math.max(0, ...vals.map(v => -v));
    const range = (maxPos + maxNeg) || 1;
    const y0 = top + plotH * (maxPos / range);
    const step = plotW / rows.length, bw = Math.max(2, Math.min(18, step * 0.68));
    const bars = rows.map((r, i) => {
      const h = Math.max(1, Math.abs(r.deficit) / range * plotH);
      const x = left + i * step + (step - bw) / 2;
      const y = r.deficit >= 0 ? y0 - h : y0;
      return `<rect class="${r.deficit >= 0 ? 'pos' : 'neg'}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(4, bw / 2).toFixed(1)}" data-date="${r.date}"><title>${fmtDate(r.date)}: ${r.deficit >= 0 ? 'deficit' : 'surplus'} ${fmtK(Math.abs(r.deficit))} kcal</title></rect>`;
    }).join('');
    const lbl = d => fmtDate(d, { day: 'numeric', month: 'short' });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart of daily deficits">
      <line class="axis" x1="0" x2="${W - right + 4}" y1="${y0.toFixed(1)}" y2="${y0.toFixed(1)}"/>
      ${maxPos ? `<text class="tick" x="${W - 2}" y="${top + 9}" text-anchor="end">${fmtK(maxPos)}</text>` : ''}
      ${maxNeg ? `<text class="tick" x="${W - 2}" y="${H - bottom - 3}" text-anchor="end">−${fmtK(maxNeg)}</text>` : ''}
      ${bars}
      <text class="tick" x="${left}" y="${H - 6}">${lbl(rows[0].date)}</text>
      <text class="tick" x="${W - right + 4}" y="${H - 6}" text-anchor="end">${lbl(rows[rows.length - 1].date)}</text>
    </svg>`;
  }

  // =====================================================================
  // 5. FOODS (library, add/edit form, label scanning)
  // =====================================================================
  const F = { kcal: '#fKcal', p: '#fP', c: '#fC', sug: '#fSug', f: '#fF', fib: '#fFib', salt: '#fSalt' };

  function renderFoods() {
    const q = $('#foodFilter').value.trim();
    const words = deaccent(q).split(/\s+/).filter(Boolean);
    const list = data.products
      .filter(p => { const n = deaccent(p.name); return words.every(w => n.includes(w)); })
      .sort((a, b) => a.name.localeCompare(b.name));
    $('#foodCount').textContent = `${data.products.length} foods`;
    $('#foodList').innerHTML = list.length ? list.map(p => {
      if (ui.confirmDeleteFood === p.id) {
        return `<li class="food-item confirming" data-id="${esc(p.id)}"><span>Delete <b>${esc(p.name)}</b>? Your log keeps its values.</span>
          <span class="btn-row"><button class="btn danger sm" data-act="del-food">Delete</button><button class="btn ghost sm" data-act="keep-food">Keep</button></span></li>`;
      }
      return `<li class="food-item" data-id="${esc(p.id)}">
        <div class="fi-top">
          <div class="fi-name">${esc(p.name)} <span class="tag ${p.est ? 'est' : 'label'}">${p.est ? 'estimate' : 'label'}</span></div>
          <div class="fi-kcal num">${fmtK(p.kcal)}<small> kcal</small></div>
        </div>
        <div class="fi-per muted">per ${nf1.format(p.per)} ${esc(unitLabel(p.per, p.unit))}${p.note ? ' · ' + esc(p.note) : ''}</div>
        ${chips(p)}
        <div class="btn-row fi-actions">
          <button class="btn soft sm" data-act="log-food">Log</button>
          <button class="btn ghost sm" data-act="edit-food">Edit</button>
          <button class="btn ghost sm danger-text" data-act="ask-del-food">Delete</button>
        </div>
      </li>`;
    }).join('') : `<li class="empty">${q ? 'No food matches.' : 'No foods yet. Add one above.'}</li>`;
  }

  function readForm() {
    const v = {};
    for (const k in F) v[k] = parseNum($(F[k]).value);
    return v;
  }
  function renderFormWarnings(extraNotes) {
    const v = readForm();
    const msgs = [];
    (extraNotes || ui.scanNotes || []).forEach(n => msgs.push({ cls: 'info', text: n }));
    const chk = C.energyCheck(v);
    if (chk) msgs.push({ cls: 'warn', text: chk.message });
    if (C.known(v.sug) && C.known(v.c) && v.sug > v.c) msgs.push({ cls: 'warn', text: 'Sugars can’t be more than total carbs.' });
    $('#foodWarnings').innerHTML = msgs.map(m => `<p class="${m.cls}">${esc(m.text)}</p>`).join('');
  }

  function resetFoodForm() {
    ui.editingPid = null; ui.scanNotes = null; ui.scanRead = null;
    $('#foodForm').reset();
    $('#fPer').value = '100';
    $('#fUnit').querySelector('option[value="kcal"]')?.remove();
    document.querySelectorAll('#foodForm input').forEach(i => i.classList.remove('read-ok', 'read-miss', 'invalid'));
    $('#foodFormTitle').textContent = 'Add a food';
    $('#foodFormCancel').hidden = true;
    $('#foodSave').textContent = 'Save food';
    $('#foodWarnings').innerHTML = '';
    $('#scanFig').hidden = true;
    $('#scanStatus').innerHTML = '';
    $('#scanWrap').classList.remove('has-photo');
  }

  function editFood(pid) {
    const p = productById(pid);
    if (!p) return;
    resetFoodForm();
    ui.editingPid = pid;
    $('#savedActions').innerHTML = '';
    if (p.unit === 'kcal' && !$('#fUnit option[value="kcal"]')) $('#fUnit').insertAdjacentHTML('beforeend', '<option value="kcal">kcal</option>');
    $('#fName').value = p.name;
    $('#fUnit').value = p.unit;
    $('#fPer').value = p.per;
    for (const k in F) $(F[k]).value = C.known(p[k]) ? String(p[k]) : '';
    $('#fNote').value = p.note || '';
    $('#fEst').checked = !!p.est;
    $('#foodFormTitle').textContent = 'Edit food';
    $('#foodFormCancel').hidden = false;
    $('#foodSave').textContent = 'Save changes';
    renderFormWarnings([]);
    $('#foodFormCard').scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
  }

  function slug(s) { return deaccent(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'food'; }

  function saveFood(ev) {
    ev.preventDefault();
    const name = $('#fName').value.trim();
    const per = parseNum($('#fPer').value);
    const v = readForm();
    let bad = false;
    const mark = (sel, ok) => { $(sel).classList.toggle('invalid', !ok); if (!ok) bad = true; };
    mark('#fName', !!name);
    mark('#fPer', per > 0);
    mark('#fKcal', C.known(v.kcal) && v.kcal >= 0);
    for (const k of ['p', 'c', 'f', 'fib', 'sug', 'salt']) mark(F[k], v[k] == null || v[k] >= 0);
    if (bad) { toast('Please fix the fields in red'); return; }

    const fields = {
      name, unit: $('#fUnit').value, per,
      kcal: C.r0(v.kcal), p: C.r1(v.p || 0), c: C.r1(v.c || 0), f: C.r1(v.f || 0), fib: C.r1(v.fib || 0),
      note: $('#fNote').value.trim(), est: $('#fEst').checked
    };
    // Sugars / salt: empty = unknown (field left out of the saved food)
    let p;
    if (ui.editingPid) {
      p = productById(ui.editingPid);
      Object.assign(p, fields);
    } else {
      let id = slug(name);
      while (productById(id)) id = slug(name) + '-' + Math.random().toString(36).slice(2, 6);
      p = { id, ...fields, added: Date.now() };
      data.products.push(p);
    }
    if (v.sug == null) delete p.sug; else p.sug = C.r1(v.sug);
    if (v.salt == null) delete p.salt; else p.salt = C.r2(v.salt);

    if (!save()) return;
    toast(`Saved ${p.name}`);
    const pid = p.id;
    resetFoodForm();
    $('#savedActions').innerHTML = `<div class="saved"><span>Saved <b>${esc(p.name)}</b>.</span><button class="btn primary sm" data-act="log-now" data-pid="${esc(pid)}">Log it now</button></div>`;
    renderFoods();
  }

  function logNow(pid) {
    $('#savedActions').innerHTML = '';
    switchTab('today');
    pickProduct(pid);
    $('#addCard').scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
    setTimeout(() => { $('#qty').focus(); $('#qty').select(); }, 250);
  }

  // ----- Label scanning with Tesseract.js (free, runs on the phone) -----
  const TESS_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  let tessLoading = null, workerPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve();
    if (!tessLoading) {
      tessLoading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = TESS_URL; s.async = true;
        s.onload = resolve;
        s.onerror = () => { tessLoading = null; reject(new Error('Could not download the label reader. Are you online?')); };
        document.head.appendChild(s);
      });
    }
    return tessLoading;
  }
  function getWorker() {
    if (!workerPromise) {
      workerPromise = Tesseract.createWorker(['fra', 'eng'], 1, {
        logger: m => {
          if (m.status && typeof m.progress === 'number') {
            const what = /recogn/.test(m.status) ? 'Reading label' : 'Preparing reader (first time ≈ 10 MB)';
            setScanStatus(`${what}… ${Math.round(m.progress * 100)}%`, 'busy');
          }
        }
      }).catch(e => { workerPromise = null; throw e; });
    }
    return workerPromise;
  }
  // Shrinks big phone photos and boosts contrast, which makes OCR faster and more accurate.
  function prepImage(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 2000;
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.naturalWidth * scale);
        cv.height = Math.round(img.naturalHeight * scale);
        const ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        const id = ctx.getImageData(0, 0, cv.width, cv.height), px = id.data;
        for (let i = 0; i < px.length; i += 4) {
          let g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          g = Math.max(0, Math.min(255, (g - 128) * 1.35 + 128));
          px[i] = px[i + 1] = px[i + 2] = g;
        }
        ctx.putImageData(id, 0, 0);
        URL.revokeObjectURL(url);
        resolve(cv);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This photo could not be opened.')); };
      img.src = url;
    });
  }
  function setScanStatus(text, cls) { $('#scanStatus').innerHTML = text ? `<p class="${cls || ''}">${text}</p>` : ''; }

  async function handleScan(file) {
    if (!file) return;
    if (ui.editingPid) resetFoodForm();
    $('#savedActions').innerHTML = '';
    const img = $('#scanImg');
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    img.dataset.url = URL.createObjectURL(file);
    img.src = img.dataset.url;
    $('#scanFig').hidden = false;
    $('#scanWrap').classList.add('has-photo');
    setScanStatus('Loading label reader…', 'busy');
    try {
      await loadTesseract();
      const canvas = await prepImage(file);
      const worker = await getWorker();
      setScanStatus('Reading label…', 'busy');
      const { data: { text } } = await worker.recognize(canvas);
      const res = C.parseLabel(text);
      fillFromScan(res, text);
    } catch (e) {
      console.error(e);
      setScanStatus(esc(e.message || 'Scanning failed.') + ' You can still type the values in.', 'error');
    }
  }

  function fillFromScan(res, text) {
    $('#fPer').value = '100';
    $('#fUnit').value = res.per100ml ? 'ml' : 'g';
    $('#fEst').checked = false;
    if (!$('#fNote').value) $('#fNote').value = 'Label (scanned)';
    let ok = 0;
    for (const k in F) {
      const input = $(F[k]);
      input.classList.remove('read-ok', 'read-miss', 'invalid');
      if (res.read[k]) { input.value = String(res.vals[k]); input.classList.add('read-ok'); ok++; }
      else { input.value = ''; input.classList.add('read-miss'); }
    }
    ui.scanNotes = res.notes;
    renderFormWarnings();
    setScanStatus(`Read ${ok} of 7 values. <span class="g">Green</span> = read from the photo, <span class="rd">red</span> = not found. Compare with the photo, add a name, then Save.
      <details><summary>Show the text the scanner saw</summary><pre>${esc(text)}</pre></details>`, ok ? 'done' : 'error');
    $('#fName').focus({ preventScroll: true });
  }

  // =====================================================================
  // 6. TARGETS & BACKUP
  // =====================================================================
  function renderTargets() {
    const st = data.settings;
    const set = (sel, v) => { if (document.activeElement !== $(sel)) $(sel).value = v; };
    set('#sMaint', st.maintenance); set('#sSteps', st.baseSteps); set('#sPerStep', st.kcalPerStep);

    const active = C.targetFor(st, C.todayISO()).from;
    const rows = st.targets.slice().sort(byFrom).reverse();
    $('#targetTable').innerHTML = `<table class="table compact">
      <thead><tr><th>From</th><th class="r">kcal</th><th class="r">P</th><th class="r">C</th><th class="r">F</th><th class="r">Fib</th><th class="r">Sug</th><th class="r">Salt</th><th></th></tr></thead>
      <tbody>${rows.map(t => {
        const full = C.targetFor({ targets: [t] }, t.from);
        if (ui.confirmDeleteTarget === t.from) {
          return `<tr data-from="${t.from}"><td colspan="9"><span class="confirm-line">Delete target from ${fmtDate(t.from, { day: 'numeric', month: 'short', year: 'numeric' })}?
            <span class="btn-row"><button class="btn danger sm" data-act="del-target">Delete</button><button class="btn ghost sm" data-act="keep-target">Keep</button></span></span></td></tr>`;
        }
        return `<tr data-from="${t.from}" class="${t.from === active ? 'active' : ''}">
          <td>${fmtDate(t.from, { day: 'numeric', month: 'short', year: '2-digit' })}${t.from === active ? ' <span class="tag label">now</span>' : ''}</td>
          <td class="r num">${fmtK(full.kcal)}</td><td class="r num">${fmtG(full.p)}</td><td class="r num">${fmtG(full.c)}</td>
          <td class="r num">${fmtG(full.f)}</td><td class="r num">${fmtG(full.fib)}</td><td class="r num">${fmtG(full.sug)}</td><td class="r num">${fmtG(full.salt, 'salt')}</td>
          <td class="r">${st.targets.length > 1 ? `<button class="icon-btn sm" data-act="ask-del-target" aria-label="Delete target from ${t.from}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : ''}</td>
        </tr>`;
      }).join('')}</tbody></table>`;

    // Pre-fill the "Add a target" form with today's target, once.
    if (!$('#tFrom').value) {
      const cur = C.targetFor(st, C.todayISO());
      $('#tFrom').value = C.todayISO();
      $('#tKcal').value = cur.kcal; $('#tP').value = cur.p; $('#tC').value = cur.c; $('#tF').value = cur.f;
      $('#tFib').value = cur.fib; $('#tSug').value = cur.sug; $('#tSalt').value = cur.salt;
    }
    $('#lastExport').textContent = meta.lastExport ? `Last export: ${fmtDate(meta.lastExport, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}` : 'No backup exported yet.';
    renderImportConfirm();
  }

  function saveSetting(sel, key, isInt) {
    const v = isInt ? parseInt0($(sel).value) : parseNum($(sel).value);
    if (v == null || v < 0) { toast('Please enter a number'); renderTargets(); return; }
    data.settings[key] = v;
    if (save()) toast('Saved');
    renderTargets();
  }

  function saveTarget(ev) {
    ev.preventDefault();
    const from = $('#tFrom').value;
    const g = sel => parseNum($(sel).value);
    const t = { from, kcal: g('#tKcal'), p: g('#tP'), c: g('#tC'), f: g('#tF'), fib: g('#tFib'), sug: g('#tSug'), salt: g('#tSalt') };
    const missing = Object.entries(t).filter(([k, v]) => v == null || v === '' || (k !== 'from' && v < 0)).map(([k]) => k);
    if (!/^\d{4}-\d\d-\d\d$/.test(from) || missing.length) { $('#targetMsg').textContent = 'Please fill in every field (a start date and all numbers).'; return; }
    $('#targetMsg').textContent = '';
    data.settings.targets = data.settings.targets.filter(x => x.from !== from);
    data.settings.targets.push(t);
    data.settings.targets.sort(byFrom);
    if (save()) toast(`Target saved from ${fmtDate(from, { day: 'numeric', month: 'short' })}`);
    renderTargets();
  }

  function backupObject() {
    return { app: 'Plate Log', version: 2, exported: C.todayISO(), settings: data.settings, products: data.products, days: data.days };
  }
  function markExported() { meta.lastExport = C.todayISO(); saveMeta(); renderNag(); if (ui.tab === 'targets') renderTargets(); }
  async function exportBackup() {
    const name = `plate-log-backup-${C.todayISO()}.json`;
    const json = JSON.stringify(backupObject(), null, 1);
    const blob = new Blob([json], { type: 'application/json' });
    // On phones, the share sheet lets you "Save to Files". Elsewhere, a normal download.
    try {
      const file = new File([blob], name, { type: 'application/json' });
      if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Plate Log backup' });
        markExported(); toast('Backup exported');
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return; // you closed the share sheet
      console.warn('Share failed, downloading instead', e);
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    markExported(); toast('Backup downloaded');
  }

  async function readBackupFile(file) {
    const text = await file.text();
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error('This file is not valid JSON.'); }
    return normalize(raw);
  }
  function describe(d) {
    const n = d.days.filter(x => x.entries.length).length;
    return `${d.products.length} foods and ${n} logged days`;
  }
  function renderImportConfirm() {
    const el = $('#importConfirm');
    if (!ui.pendingImport) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="confirm-box"><p>Import <b>${describe(ui.pendingImport)}</b>? This <b>replaces everything</b> currently on this device (${describe(data)}).</p>
      <div class="btn-row"><button class="btn danger sm" data-act="confirm-import">Replace my data</button><button class="btn ghost sm" data-act="cancel-import">Cancel</button></div></div>`;
  }
  function applyImport(d) {
    data = d;
    meta.setupDone = true; saveMeta();
    save();
    ui.pendingImport = null; ui.pid = null;
    renderAll();
    toast(`Imported ${describe(d)}`);
  }

  // =====================================================================
  // 7. FIRST LAUNCH
  // =====================================================================
  function showWelcome() {
    $('#sheet').innerHTML = `<div class="sheet-backdrop"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="wTitle">
      <img src="icons/icon-192.png" alt="" width="56" height="56" class="sheet-icon">
      <h2 id="wTitle">Welcome to Plate Log</h2>
      <p>Bring in your existing data from <b>plate-log-data.json</b>, or start with an empty log.</p>
      <button class="btn primary block" id="wFetch">Import plate-log-data.json</button>
      <label class="btn soft block">Choose a backup file…<input type="file" accept=".json,application/json" id="wFile" class="vh"></label>
      <button class="btn ghost block" id="wFresh">Start fresh</button>
      <p class="form-msg" id="wMsg" aria-live="polite"></p>
    </div></div>`;
    const close = () => { $('#sheet').innerHTML = ''; };
    $('#wFetch').addEventListener('click', async () => {
      $('#wMsg').textContent = 'Loading…';
      try {
        const r = await fetch('plate-log-data.json', { cache: 'no-store' });
        if (!r.ok) throw new Error('not found');
        const d = normalize(await r.json());
        close(); applyImport(d);
      } catch (e) {
        $('#wMsg').textContent = 'plate-log-data.json isn’t next to the app. Tap “Choose a backup file…” and pick it from Files instead.';
      }
    });
    $('#wFile').addEventListener('change', async ev => {
      const file = ev.target.files[0]; ev.target.value = '';
      if (!file) return;
      try { const d = await readBackupFile(file); close(); applyImport(d); }
      catch (e) { $('#wMsg').textContent = e.message; }
    });
    $('#wFresh').addEventListener('click', () => { meta.setupDone = true; saveMeta(); save(); close(); toast('Ready. Add your first food in Foods.'); });
  }

  // =====================================================================
  // 8. TABS, EVENTS & START-UP
  // =====================================================================
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function switchTab(tab) {
    ui.tab = tab;
    for (const v of ['today', 'history', 'foods', 'targets']) $('#view-' + v).hidden = v !== tab;
    document.querySelectorAll('.tabbar button').forEach(b => {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    renderCurrent();
    window.scrollTo(0, 0);
  }
  function renderCurrent() {
    if (ui.tab === 'today') renderToday();
    else if (ui.tab === 'history') renderHistory();
    else if (ui.tab === 'foods') renderFoods();
    else renderTargets();
  }
  function renderAll() { renderCurrent(); }

  function bind() {
    // Tabs
    document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    // Date bar
    $('#prevDay').addEventListener('click', () => goToDate(C.addDays(ui.date, -1)));
    $('#nextDay').addEventListener('click', () => goToDate(C.addDays(ui.date, 1)));
    $('#dateInput').addEventListener('change', e => { if (e.target.value) goToDate(e.target.value); });

    // Meals
    $('#meal').innerHTML = MEALS.map(m => `<option>${m}</option>`).join('');

    // Search & add
    const search = $('#foodSearch');
    search.addEventListener('focus', renderSuggest);
    search.addEventListener('input', renderSuggest);
    search.addEventListener('keydown', e => {
      if (e.key === 'Enter') { const first = $('#suggest .sug-item'); if (first) { e.preventDefault(); pickProduct(first.dataset.pid); $('#qty').focus(); } }
      if (e.key === 'Escape') { $('#suggest').hidden = true; search.blur(); }
    });
    // pointerdown + preventDefault keeps the list open while tapping it (no blur first)
    $('#suggest').addEventListener('pointerdown', e => { if (e.target.closest('.sug-item')) e.preventDefault(); });
    $('#suggest').addEventListener('click', e => { const b = e.target.closest('.sug-item'); if (b) { pickProduct(b.dataset.pid); $('#qty').focus(); $('#qty').select(); } });
    search.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== search) $('#suggest').hidden = true; }, 150));
    $('#pickedClear').addEventListener('click', clearPick);
    $('#qty').addEventListener('input', renderPreview);
    $('#qty').addEventListener('keydown', e => { if (e.key === 'Enter') addEntry(); });
    $('#addBtn').addEventListener('click', addEntry);

    // Activity (save on change)
    $('#steps').addEventListener('change', () => saveActivity('steps'));
    $('#other').addEventListener('change', () => saveActivity('other'));

    // Meal rows: remove with inline confirmation
    $('#meals').addEventListener('click', e => {
      const btn = e.target.closest('[data-act]'); if (!btn) return;
      const id = btn.closest('[data-id]').dataset.id;
      if (btn.dataset.act === 'ask-remove') ui.confirmRemove = id;
      else if (btn.dataset.act === 'keep') ui.confirmRemove = null;
      else if (btn.dataset.act === 'remove') {
        const day = getDay(ui.date);
        const entry = day.entries.find(x => x.id === id);
        day.entries = day.entries.filter(x => x.id !== id);
        ui.confirmRemove = null;
        if (save()) toast(`Removed ${entry ? entry.name : 'food'}`);
      }
      renderToday();
    });
    $('#backupNag').addEventListener('click', e => { if (e.target.closest('[data-act="export"]')) exportBackup(); });

    // History: tap a day (or a bar) to open it in Today
    const openDay = el => { if (el) { ui.date = el.dataset.date; switchTab('today'); } };
    $('#historyBody').addEventListener('click', e => openDay(e.target.closest('[data-date]')));
    $('#historyBody').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { const r = e.target.closest('tr[data-date]'); if (r) { e.preventDefault(); openDay(r); } } });

    // Foods
    $('#foodFilter').addEventListener('input', renderFoods);
    $('#foodForm').addEventListener('submit', saveFood);
    $('#foodForm').addEventListener('input', e => {
      if (e.target.matches('input')) e.target.classList.remove('read-ok', 'read-miss', 'invalid');
      if (e.target.dataset.k) renderFormWarnings();
    });
    $('#foodFormCancel').addEventListener('click', resetFoodForm);
    $('#foodList').addEventListener('click', e => {
      const btn = e.target.closest('[data-act]'); if (!btn) return;
      const id = btn.closest('[data-id]').dataset.id;
      const act = btn.dataset.act;
      if (act === 'edit-food') { editFood(id); return; }
      if (act === 'log-food') { logNow(id); return; }
      if (act === 'ask-del-food') ui.confirmDeleteFood = id;
      if (act === 'keep-food') ui.confirmDeleteFood = null;
      if (act === 'del-food') {
        const p = productById(id);
        data.products = data.products.filter(x => x.id !== id);
        ui.confirmDeleteFood = null;
        if (ui.editingPid === id) resetFoodForm();
        if (save()) toast(`Deleted ${p ? p.name : 'food'}`);
      }
      renderFoods();
    });
    $('#savedActions').addEventListener('click', e => { const b = e.target.closest('[data-act="log-now"]'); if (b) logNow(b.dataset.pid); });
    const onScan = e => { const f = e.target.files[0]; e.target.value = ''; handleScan(f); };
    $('#scanCam').addEventListener('change', onScan);
    $('#scanPick').addEventListener('change', onScan);
    $('#scanFig').addEventListener('click', () => $('#scanFig').classList.toggle('zoom'));

    // Targets & settings
    $('#sMaint').addEventListener('change', () => saveSetting('#sMaint', 'maintenance', true));
    $('#sSteps').addEventListener('change', () => saveSetting('#sSteps', 'baseSteps', true));
    $('#sPerStep').addEventListener('change', () => saveSetting('#sPerStep', 'kcalPerStep', false));
    $('#targetForm').addEventListener('submit', saveTarget);
    $('#targetTable').addEventListener('click', e => {
      const btn = e.target.closest('[data-act]'); if (!btn) return;
      const from = btn.closest('[data-from]').dataset.from;
      if (btn.dataset.act === 'ask-del-target') ui.confirmDeleteTarget = from;
      if (btn.dataset.act === 'keep-target') ui.confirmDeleteTarget = null;
      if (btn.dataset.act === 'del-target' && data.settings.targets.length > 1) {
        data.settings.targets = data.settings.targets.filter(t => t.from !== from);
        ui.confirmDeleteTarget = null;
        if (save()) toast('Target deleted');
      }
      renderTargets();
    });
    $('#exportBtn').addEventListener('click', exportBackup);
    $('#importFile').addEventListener('change', async e => {
      const file = e.target.files[0]; e.target.value = '';
      if (!file) return;
      try { ui.pendingImport = await readBackupFile(file); renderImportConfirm(); }
      catch (err) { toast(err.message); }
    });
    $('#importConfirm').addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'confirm-import') applyImport(ui.pendingImport);
      else { ui.pendingImport = null; renderImportConfirm(); }
    });

    // When the app comes back from the background on a new day, refresh "Today"
    let lastToday = C.todayISO();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const t = C.todayISO();
      if (t !== lastToday) { if (ui.date === lastToday) ui.date = t; lastToday = t; }
      renderCurrent();
    });
  }

  bind();
  renderToday();
  if (firstLaunch) showWelcome();

  // Ask the browser to keep our data (helps against automatic clearing; may be ignored).
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* ignore */ }

  // Offline support
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('service-worker.js').catch(e => console.warn('SW failed', e)));
  }
})();

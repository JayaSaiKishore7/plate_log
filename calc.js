/* Plate Log – calculations and label parsing.
   Pure functions only (no screen code), so they can be tested on their own.
   Used by app.js in the browser, and by tests via Node (module.exports). */
(function (root) {
  'use strict';

  // ---------- rounding & helpers ----------
  const r0 = x => Math.round(x);                 // kcal: whole numbers
  const r1 = x => Math.round(x * 10) / 10;       // grams: 1 decimal
  const r2 = x => Math.round(x * 100) / 100;     // salt: 2 decimals
  // A value is "known" when it is a real number. Missing / null / "" = unknown (shown as "–").
  const known = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

  const NUTRIENTS = ['kcal', 'p', 'c', 'sug', 'f', 'fib', 'salt'];
  const OPTIONAL = ['sug', 'salt'];               // may be unknown in older data
  const roundFor = k => (k === 'kcal' ? r0 : k === 'salt' ? r2 : r1);
  const DEFAULT_LIMITS = { sug: 15, salt: 6 };   // used when a target has no sugars/salt limit

  // ---------- dates (local time, "YYYY-MM-DD") ----------
  const pad = n => String(n).padStart(2, '0');
  const isoOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const todayISO = () => isoOf(new Date());
  const addDays = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return isoOf(d); };

  // ---------- entries ----------
  // Nutrients for `qty` of a product: qty / per × product value, rounded.
  // Unknown sugars/salt stay unknown (null) instead of becoming 0.
  function entryValues(product, qty) {
    const factor = Number(qty) / Number(product.per || 1);
    const out = {};
    for (const k of NUTRIENTS) {
      const v = product[k];
      if (!known(v)) { out[k] = OPTIONAL.includes(k) ? null : 0; continue; }
      out[k] = roundFor(k)(factor * Number(v)) + 0; // "+ 0" turns -0 into 0
    }
    return out;
  }

  // ---------- targets ----------
  // The newest target whose "from" is on or before `date`. Before the first one, use the first.
  function targetFor(settings, date) {
    const ts = (settings.targets || []).slice().sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
    let t = ts[0] || {};
    for (const x of ts) if (x.from <= date) t = x;
    const n = (v, d) => (known(v) ? Number(v) : d);
    return {
      from: t.from, kcal: n(t.kcal, 0), p: n(t.p, 0), c: n(t.c, 0), f: n(t.f, 0), fib: n(t.fib, 0),
      sug: n(t.sug, DEFAULT_LIMITS.sug), salt: n(t.salt, DEFAULT_LIMITS.salt)
    };
  }

  // ---------- energy ----------
  // Burned = maintenance + round((steps − baseSteps) × kcalPerStep) + other. Empty steps = baseSteps.
  function burned(settings, day) {
    const base = Number(settings.baseSteps);
    const steps = day && known(day.steps) ? Number(day.steps) : base;
    const other = day && known(day.other) ? Number(day.other) : 0;
    return Number(settings.maintenance) + Math.round((steps - base) * Number(settings.kcalPerStep)) + other;
  }

  // Totals of a day's entries. sugUnknown/saltUnknown = at least one entry had no value.
  function dayTotals(day) {
    const t = { kcal: 0, p: 0, c: 0, sug: 0, f: 0, fib: 0, salt: 0, sugUnknown: false, saltUnknown: false, count: 0 };
    for (const e of (day && day.entries) || []) {
      t.count++;
      for (const k of NUTRIENTS) {
        if (known(e[k])) t[k] += Number(e[k]);
        else if (k === 'sug') t.sugUnknown = true;
        else if (k === 'salt') t.saltUnknown = true;
      }
    }
    for (const k of NUTRIENTS) t[k] = roundFor(k)(t[k]);
    return t;
  }

  function daySummary(settings, day) {
    const totals = dayTotals(day);
    const b = burned(settings, day);
    return { totals, eaten: totals.kcal, burned: b, deficit: b - totals.kcal };
  }

  // All-days totals: only days that have food logged. Optional from/to (inclusive) for tests.
  function allDays(data, from, to) {
    let burnedSum = 0, eaten = 0, count = 0;
    for (const d of data.days || []) {
      if (!d.entries || !d.entries.length) continue;
      if (from && d.date < from) continue;
      if (to && d.date > to) continue;
      const s = daySummary(data.settings, d);
      burnedSum += s.burned; eaten += s.eaten; count++;
    }
    const deficit = burnedSum - eaten;
    return { count, burned: burnedSum, eaten, deficit, fatKg: deficit / 7700 };
  }

  // ---------- sanity check for food values ----------
  // P×4 + C×4 + F×9 + fiber×2 should be within 10% (or 15 kcal) of the label's kcal.
  function energyCheck(v) {
    if (!known(v.kcal)) return null;
    const g = k => (known(v[k]) ? Number(v[k]) : 0);
    const calc = g('p') * 4 + g('c') * 4 + g('f') * 9 + g('fib') * 2;
    const kcal = Number(v.kcal);
    const diff = Math.abs(calc - kcal);
    if (diff > 0.1 * kcal && diff > 15) {
      return { calc: r0(calc), kcal, message: `Energy check: protein, carbs, fat and fiber add up to about ${r0(calc)} kcal, but the energy says ${r0(kcal)} kcal. A number is probably misread.` };
    }
    return null;
  }

  // ---------- nutrition label parsing (French / English) ----------
  const deaccent = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

  // Order matters: "skip" first (saturates, starch…), sugars before carbs.
  const RULES = [
    ['skip', /satur|mono-?\s?insat|poly-?\s?insat|\btrans\b|amidon|starch|polyols?|lactose/],
    ['sug', /sucres?|sugars?/],
    ['c', /glucides|carbohydrates?|carbs/],
    ['f', /mati[e]?res?\s*grasses|graisses|lipides|\bfat\b/],
    ['fib', /fibres?|fibers?/],
    ['p', /proteines?|proteins?/],
    ['salt', /\bsel\b|\bsalt\b/],
    ['sodium', /sodium/]
  ];

  function numbersIn(s) {
    const out = [];
    s.replace(/(<\s*)?(\d+(?:\.\d+)?)\s*(mg|kcal|kj|g)?/g, (m, lt, n, u) => { out.push({ v: parseFloat(n), raw: n, unit: u || '', lt: !!lt }); return m; });
    return out;
  }

  function parseLabel(raw) {
    const notes = [];
    const vals = {};
    const read = {};
    let text = deaccent(String(raw || '')).toLowerCase()
      .replace(/kca[i1|!]/g, 'kcal')                         // OCR: "kcaI"
      .replace(/(^|[\s(:/])o(?=[.,]\d)/g, '$10')             // OCR: "O,5 g" -> "0,5 g"
      .replace(/(\d)\s*,\s*(\d)/g, '$1.$2')                  // decimal comma -> point
      .replace(/(\d)\s+(\d{3})\s*kj/g, '$1$2 kj');           // "1 573 kJ" -> "1573 kJ"

    const per100ml = /100\s*ml/.test(text) && !/100\s*g/.test(text);
    const per100 = /100\s*(g|gr|ml)\b/.test(text);
    // Remove "pour 100 g" etc. and % reference-intake numbers so they aren't mistaken for values.
    const clean = s => s.replace(/\(?\s*(pour|per|par|for)?\s*100\s*(g|gr|ml)\b\s*\)?/g, ' ').replace(/\d+(?:\.\d+)?\s*%/g, ' ');
    const lines = text.split(/\r?\n+/).map(clean).filter(l => l.trim());

    // Energy: prefer a number directly followed by "kcal" (OCR often garbles the end: "kc&", "kcai").
    for (const L of lines) {
      const m = L.match(/(\d+(?:\.\d+)?)\s*kc/);
      if (m) { vals.kcal = r0(parseFloat(m[1])); read.kcal = true; break; }
    }
    if (vals.kcal == null) {
      for (const L of lines) {
        if (!/kcal/.test(L)) continue;
        const n = numbersIn(L);
        if (/kj/.test(L) && n.length >= 2) { vals.kcal = r0(n[1].v); read.kcal = true; break; } // "kJ/kcal 1573/376"
        if (n.length) { vals.kcal = r0(n[0].v); read.kcal = true; break; }                       // "(kcal) 376"
      }
    }
    if (vals.kcal == null) {
      const m = text.match(/(\d+(?:\.\d+)?)\s*kj/);
      if (m) { vals.kcal = r0(parseFloat(m[1]) / 4.184); read.kcal = true; notes.push('Energy was only found in kJ, so it was converted to kcal (÷ 4.184).'); }
    }

    // Nutrients: split each line at "dont" / "of which" so "Glucides 60 g dont sucres 1,2 g" gives two parts.
    // First collect every nutrient row and its numbers, then decide.
    const found = [];
    for (const L of lines) {
      for (const part of L.split(/\bdont\b|of\s*which/)) {
        for (const [key, re] of RULES) {
          const m = part.match(re);
          if (!m) continue;
          if (key === 'skip') break;
          const after = part.slice(m.index + m[0].length);
          found.push({ key, nums: numbersIn(after), traces: /traces?/.test(after) });
          break;
        }
      }
    }
    // How many value columns does this table have? (e.g. "pour 100 g" + "par portion" = 2)
    const counts = found.map(f => f.nums.length).filter(n => n > 0).sort((a, b) => a - b);
    const columns = counts.length ? counts[Math.floor(counts.length / 2)] : 1;
    const multiCol = columns > 1;
    const LABEL = { p: 'protein', c: 'carbs', sug: 'sugars', f: 'fat', fib: 'fiber', salt: 'salt', sodium: 'sodium' };
    for (const { key, nums, traces } of found) {
      if (vals[key] != null || read[key + '_skip']) continue;
      if (!nums.length) { if (traces) { vals[key] = 0; read[key] = true; } continue; }
      // A row with fewer numbers than the table has columns: OCR lost one, and we can't tell which.
      // Better to leave it red than to fill in the per-portion value by mistake.
      if (multiCol && nums.length < columns) {
        read[key + '_skip'] = true;
        notes.push(`The ${LABEL[key]} row was only partly readable, so it was left empty — please type it in.`);
        continue;
      }
      const n = nums[0];
      let v = n.v;
      // OCR often reads "1,2 g" as "1,29" (the "g" becomes a 9). Fix it when there's no unit after.
      const decimals = (String(n.raw).split('.')[1] || '');
      if (!n.unit && /9$/.test(decimals) && decimals.length >= (key === 'salt' ? 3 : 2)) {
        const fixed = parseFloat(String(n.raw).slice(0, -1));
        notes.push(`${LABEL[key][0].toUpperCase() + LABEL[key].slice(1)}: read “${n.raw}”, which is probably “${fixed} g” (a “g” read as a 9). Please check.`);
        v = fixed;
      }
      if (key === 'sodium' && n.unit === 'mg') v = v / 1000;
      // More than 100 g in 100 g is impossible: a decimal comma was lost (e.g. "7,9 g" read as "799").
      if (v > 100 && !per100ml) {
        read[key + '_skip'] = true;
        notes.push(`${LABEL[key][0].toUpperCase() + LABEL[key].slice(1)} was read as “${n.raw} g”, which is impossible per 100 g (probably a lost decimal comma), so it was left empty — please type it in.`);
        continue;
      }
      vals[key] = v; read[key] = true;
    }
    const partly = new Set(Object.keys(read).filter(k => k.endsWith('_skip')).map(k => k.slice(0, -5)));
    for (const k of Object.keys(read)) if (k.endsWith('_skip')) delete read[k];

    // Sodium -> salt
    if (vals.salt == null && vals.sodium != null) {
      vals.salt = r2(vals.sodium * 2.5);
      read.salt = true;
      notes.push(`Salt was converted from sodium: ${vals.sodium} g × 2.5 = ${vals.salt} g salt.`);
    }
    delete vals.sodium; delete read.sodium;

    for (const k of ['p', 'c', 'sug', 'f', 'fib']) if (vals[k] != null) vals[k] = r1(vals[k]);
    if (vals.salt != null) vals.salt = r2(vals.salt);

    if (multiCol) notes.push('Several columns were found. The first one was used (usually “pour 100 g / per 100 g”) — please compare with the photo.');
    if (!per100) notes.push('“100 g” was not found on the label. Check that the values are per 100 g / 100 ml.');
    if (vals.sug != null && vals.c != null && vals.sug > vals.c) notes.push('Sugars are higher than total carbs — one of them is probably misread.');
    const LABELS = { kcal: 'energy (kcal)', p: 'protein', c: 'carbs', sug: 'sugars', f: 'fat', fib: 'fiber', salt: 'salt' };
    const missing = NUTRIENTS.filter(k => vals[k] == null && !partly.has(k)).map(k => LABELS[k]);
    if (missing.length) notes.push('Could not read: ' + missing.join(', ') + '. Please type them in (leave sugars/salt empty if the label has none).');

    return { vals, read, notes, per100ml };
  }

  const api = { r0, r1, r2, known, NUTRIENTS, DEFAULT_LIMITS, isoOf, parseISO, todayISO, addDays,
    entryValues, targetFor, burned, dayTotals, daySummary, allDays, energyCheck, parseLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PlateCalc = api;
})(this);

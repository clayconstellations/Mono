(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ==========================================================================
     Card faces: each category has its own colour and glyph (never yellow or
     cyan, which mean "on" and "playing now")
     ========================================================================== */
  const GLYPH = {
    sound: '<path d="M2 12h3l2-6 3 12 3-9 2 6 2-3h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    rhythm: '<g fill="currentColor"><circle cx="6" cy="7" r="2.4"/><circle cx="18" cy="7" r="2.4"/><circle cx="6" cy="17" r="2.4"/><circle cx="12" cy="12" r="2.4"/><circle cx="18" cy="17" r="2.4"/></g>',
    pitch: '<path d="M9 18V6l10-2v12" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.8" fill="currentColor"/><circle cx="16.5" cy="16" r="2.8" fill="currentColor"/>',
    structure: '<g fill="currentColor"><rect x="3" y="5" width="7" height="6" rx="1.2"/><rect x="12" y="5" width="9" height="6" rx="1.2" opacity=".55"/><rect x="3" y="13" width="11" height="6" rx="1.2" opacity=".55"/><rect x="16" y="13" width="5" height="6" rx="1.2"/></g>',
    movement: '<path d="M2 12c2.5-7 5-7 7.5 0s5 7 7.5 0 3.5-4 5-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    mix: '<g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 3v18M12 3v18M18 3v18" opacity=".45"/></g><g fill="currentColor"><rect x="3.5" y="13" width="5" height="3.5" rx="1"/><rect x="9.5" y="6" width="5" height="3.5" rx="1"/><rect x="15.5" y="10" width="5" height="3.5" rx="1"/></g>',
    song: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" stroke-width="2" opacity=".5" transform="rotate(30 12 12)"/>',
    judge: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="2.5" y="6" width="8" height="12" rx="1.5"/><rect x="13.5" y="6" width="8" height="12" rx="1.5"/></g><path d="M15.5 12l2 2 3-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  };
  const glyph = (cat, s = 24) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true">${GLYPH[cat] || ''}</svg>`;
  const catColor = (cat) => `var(--c-${cat})`;
  const OSC_GLYPH = {
    saw: 'M3 17L11 7v10l8-10v10', square: 'M3 17V7h5v10h5V7h5v10', tri: 'M3 15l4-8 5 10 5-10 4 8', sine: 'M3 12c2-7 5-7 7 0s5 7 7 0 3-5 4-5',
    pulse: 'M3 17V7h3v10h7V7h3v10h5', fm: 'M3 12c1-6 2-6 3 0s2 6 3 0 1-6 2 0 2 6 4 0 3-8 5-2',
  };
  const LFO_GLYPH = { sine: OSC_GLYPH.sine, tri: OSC_GLYPH.tri, saw: OSC_GLYPH.saw, square: OSC_GLYPH.square, random: 'M3 14h4V8h4v9h4v-6h4v3h2' };
  const lfoIcon = (o) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="${LFO_GLYPH[o]}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;

  /* ==========================================================================
     State, saving and resuming. The song lives in the artifact's per-viewer
     database when there is one, otherwise in this browser; every change is
     saved, mid-card included.
     ========================================================================== */
  const SAVE_KEY = 'mono.song';
  let song = null, actx = null, engine = null, playing = false, listen = null;
  const store = { col: null };
  async function initStore() {
    try {
      if (window.claude && window.claude.use) {
        const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
        const uid = db && user ? await user.id() : null;
        if (uid) {
          store.col = db.collection('data/users/' + uid);
          const d = await store.col.doc('song').get();
          if (d.exists && d.data().text) { try { return deserialize(d.data().text); } catch (_) { return null; } }
        }
      }
    } catch (_) { store.col = null; }
    try { const t = localStorage.getItem(SAVE_KEY); if (t) return deserialize(t); } catch (_) {}
    return null;
  }
  let saveTimer = 0;
  function save(now) {
    clearTimeout(saveTimer);
    const go = () => {
      const text = serialize(song);
      try { localStorage.setItem(SAVE_KEY, text); } catch (_) {}
      if (store.col) store.col.doc('song').set({ kind: 'song', text, at: Date.now() }).catch(() => {});
    };
    if (now) go(); else saveTimer = setTimeout(go, 350);
  }

  /* ==========================================================================
     Widgets: knobs, drag boxes, the die slider
     ========================================================================== */
  const KNOB_SWEEP = 270, KNOB_R = 22, KNOB_C = 26;
  function arcPath(a0, a1, R = KNOB_R) {
    const pt = (a) => [KNOB_C + R * Math.sin(a * Math.PI / 180), KNOB_C - R * Math.cos(a * Math.PI / 180)];
    if (Math.abs(a1 - a0) < 0.5) a1 = a0 + 0.5;
    const [x0, y0] = pt(Math.min(a0, a1)), [x1, y1] = pt(Math.max(a0, a1));
    return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  /* drag up or right to turn; double-tap resets to where the card began */
  function knob(parent, o) {
    const wrap = h('div', 'knob' + (o.big ? ' big' : ''));
    wrap.tabIndex = 0; wrap.setAttribute('role', 'slider'); wrap.setAttribute('aria-label', o.label);
    wrap.innerHTML = '<div class="knob-dial"><svg viewBox="0 0 52 52" aria-hidden="true"><path class="trk"/><path class="val"/></svg><div class="knob-cap"><i class="knob-ptr"></i></div></div><span class="knob-value"></span><span class="knob-label"></span>';
    wrap.querySelector('.trk').setAttribute('d', arcPath(-KNOB_SWEEP / 2, KNOB_SWEEP / 2));
    wrap.querySelector('.knob-label').textContent = o.label;
    const val = wrap.querySelector('.val'), out = wrap.querySelector('.knob-value');
    const min = o.min ?? 0, max = o.max ?? 1, step = o.step || 0, init = o.value;
    let v = o.value;
    const snap = (x) => { x = clamp(x, min, max); return step ? Math.round((x - min) / step) * step + min : x; };
    function render() {
      const p = (v - min) / (max - min), ang = -KNOB_SWEEP / 2 + p * KNOB_SWEEP;
      const from = o.bipolar ? 0 : -KNOB_SWEEP / 2;
      val.setAttribute('d', arcPath(Math.min(from, ang), Math.max(from, ang)));
      val.style.opacity = !o.bipolar && p < 0.004 ? 0 : 1;
      wrap.style.setProperty('--rot', ang + 'deg');
      out.textContent = o.fmt ? o.fmt(v) : Math.round(p * 100);
      wrap.setAttribute('aria-valuetext', out.textContent);
    }
    let drag = null, lastTap = 0;
    wrap.addEventListener('pointerdown', (e) => {
      e.preventDefault(); try { wrap.setPointerCapture(e.pointerId); } catch (_) {}
      const t = performance.now();
      if (t - lastTap < 320) { lastTap = 0; v = snap(init); render(); o.onInput(v); return; }
      lastTap = t;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, p: (v - min) / (max - min) };
      wrap.classList.add('active');
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const p = clamp(drag.p + ((e.clientX - drag.x) - (e.clientY - drag.y)) / (o.travel || 180), 0, 1), nv = snap(min + p * (max - min));
      if (nv !== v) { v = nv; render(); o.onInput(v); }
    });
    const end = (e) => { if (!drag || drag.id !== e.pointerId) return; drag = null; wrap.classList.remove('active'); if (o.onEnd) o.onEnd(v); };
    wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);
    wrap.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return; e.preventDefault(); v = snap(v + d * (step || (max - min) / 50)); render(); o.onInput(v);
    });
    render(); parent.appendChild(wrap);
    return wrap;
  }
  /* a vertical drag box: the level sits where the finger is */
  function dragBox(parent, o) {
    const b = h('div', 'dragbox', '<i></i>'); b.tabIndex = 0; b.setAttribute('role', 'slider'); b.setAttribute('aria-label', o.label);
    const fill = b.firstChild;
    let v = o.value;
    const render = () => { fill.style.height = (v * 100) + '%'; };
    let id = null;
    const at = (e) => { const r = b.getBoundingClientRect(); v = clamp(1 - (e.clientY - r.top) / r.height, 0, 1); render(); o.onInput(v); };
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { b.setPointerCapture(id); } catch (_) {} b.classList.add('active'); at(e); });
    b.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; b.classList.remove('active'); };
    b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
    render(); parent.appendChild(b);
    return b;
  }
  function cap(parent, html, onTap, o = {}) {
    const b = h('button', 'cap' + (o.cls ? ' ' + o.cls : ''), html); b.type = 'button';
    if (o.label) { b.setAttribute('aria-label', o.label); b.title = o.label; }
    if (o.lit) b.classList.add('lit');
    if (o.disabled) b.disabled = true;
    b.addEventListener('click', () => onTap(b));
    parent.appendChild(b);
    return b;
  }
  /* ==========================================================================
     Card tools: each card's screen offers only the one thing it writes.
     A tool builds into `root` from card.draft / card.result and calls
     changed() after every edit. A card opens on the song as it is; generated
     material only ever comes from core, through a Reroll.
     ========================================================================== */
  const pickTool = (labels) => (card, root) => {
    const grid = h('div', 'opts');
    card.options.forEach((o, i) => {
      const b = cap(grid, labels(o, i, card), () => { card.result = { pick: i }; for (const x of grid.children) x.classList.toggle('lit', x === b); changed(true); }, { cls: 'opt', lit: !!card.result && card.result.pick === i });
    });
    root.appendChild(grid);
  };
  const padIcon = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9.5h4l5-4.5v14l-5-4.5H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const TOOLS = {};
  const DRUM_NAMES = ['Kick', 'Snare', 'Hat', 'Open hat', 'Perc'];

  /* ---------- drum sounds: one card per drum (the hats share one set) ---------- */
  const DRUM_KNOBS = [['tune', 'Tune'], ['decay', 'Decay'], ['tone', 'Tone'], ['drive', 'Drive']];
  for (const id of Object.keys(DRUM_CARDS)) TOOLS[id] = {
    build(card, root) {
      const lanes = DRUM_CARDS[id], pads = h('div', 'keys');
      for (const lane of lanes) {
        const pad = cap(pads, lanes.length > 1 ? `<b>${DRUM_NAMES[lane]}</b>` : padIcon, () => {}, { cls: 'pad', label: 'Hear the ' + DRUM_NAMES[lane].toLowerCase() });
        pad.addEventListener('pointerdown', () => auditionDrum(lane));
      }
      root.appendChild(pads);
      const g = h('div', 'knobgrid drumknobs'); g.style.setProperty('--cols', 4);
      for (const [key, label] of DRUM_KNOBS) knob(g, { label, value: card.draft[key], onInput: (v) => { card.draft[key] = v; changed(false); autoAudition('drums', lanes[0]); }, onEnd: () => changed(true) });
      root.appendChild(g);
    },
  };

  /* ---------- the acid bass: a 303's front panel ---------- */
  const ACID_LABEL = { cutoff: 'Cutoff', res: 'Resonance', env: 'Env mod', dec: 'Decay', accent: 'Accent' };
  const PARAM_WORD = { cutoff: 'cutoff', res: 'resonance', env: 'envelope', dec: 'decay', accent: 'accent' };
  const WAVE_ICON = { saw: 'M3 16L12 7v9l9-9v9', square: 'M3 16V8h6v8h6V8h6v8' };
  TOOLS.bass = {
    build(card, root) {
      const d = card.draft, keys = h('div', 'keys');
      for (const w of ['saw', 'square']) cap(keys, `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="${WAVE_ICON[w]}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/></svg>`, (b) => { d.wave = w; for (const x of keys.children) if (x.dataset.wave) x.classList.toggle('lit', x === b); changed(true); autoAudition('bass'); }, { lit: d.wave === w, label: w + ' wave' }).dataset.wave = w;
      const pad = cap(keys, padIcon, () => {}, { cls: 'pad', label: 'Hear it' });
      pad.addEventListener('pointerdown', () => auditionSynth('bass', true));
      root.appendChild(keys);
      const g = h('div', 'knobgrid acid'); g.style.setProperty('--cols', 3);
      for (const k of ACID_KNOBS) knob(g, { label: ACID_LABEL[k], value: d[k], onInput: (v) => { d[k] = v; changed(false); autoAudition('bass'); }, onEnd: () => changed(true) });
      root.appendChild(g);
    },
  };
  TOOLS.drive = {
    build(card, root) {
      const d = card.draft, g = h('div', 'knobgrid'); g.style.setProperty('--cols', 2); g.style.maxWidth = '280px'; g.style.setProperty('--kd', '96px');
      knob(g, { label: 'Amount', value: d.mix, onInput: (v) => { d.mix = v; changed(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Heat', value: d.a, onInput: (v) => { d.a = v; changed(false); }, onEnd: () => changed(true) });
      root.appendChild(g);
    },
  };

  /* ---------- the drum grid: beat and fill. Kick at the bottom. ---------- */
  let barView = 0;
  const barKeys = (root, bars) => {
    if (barView >= bars) barView = 0;
    if (bars <= 1) return;
    const k = h('div', 'keys');
    for (let b = 0; b < bars; b++) cap(k, String(b + 1), () => { barView = b; refreshTool(); }, { cls: 'sm', lit: b === barView, label: 'Bar ' + (b + 1) });
    root.appendChild(k);
  };
  const LANE_ORDER = [4, 3, 2, 1, 0];
  function gridTool(card, root) {
    const lanes = card.draft, len = lanes[0].length;
    barKeys(root, len / 16);
    const grid = h('div', 'grid drums');
    grid.style.gridTemplateColumns = '30px repeat(16, minmax(0, 1fr))';
    let paint = null;
    const set = (cell, li, i) => {
      lanes[li][i] = paint ? { v: 0.9 } : null;
      cell.classList.toggle('on', paint);
      if (paint) auditionDrum(li, true);
      changed(false);
    };
    for (const li of LANE_ORDER) {
      const lane = lanes[li];
      grid.appendChild(h('span', 'lanelbl', DRUM_NAMES[li].split(' ')[0]));
      for (let j = 0; j < 16; j++) {
        const i = barView * 16 + j, c = h('div', 'cell' + (j % 4 === 0 ? ' beat' : '') + (isHit(lane[i]) ? ' on' : ''));
        c.dataset.step = i; c.dataset.len = len;
        c.addEventListener('pointerdown', (e) => { e.preventDefault(); paint = !isHit(lane[i]); if (c.hasPointerCapture && c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId); set(c, li, i); });
        c.addEventListener('pointerenter', (e) => { if (paint != null && e.buttons && isHit(lane[i]) !== paint) set(c, li, i); });
        grid.appendChild(c);
      }
    }
    const stop = () => { if (paint != null) { paint = null; changed(true); } };
    grid.addEventListener('pointerup', stop); grid.addEventListener('pointerleave', stop); grid.addEventListener('pointercancel', stop);
    root.appendChild(grid);
  }
  TOOLS.beat = { build: gridTool };
  TOOLS.fill = { build: gridTool };

  /* ---------- sixteen columns, one per step ---------- */
  /* The bass sequencer: a slider per step, quantized to the scale, across
     two and a half octaves; under each, its gate. The same columns carry
     the accent and slide cards (the line shown for reference, a key under
     each step that has a note) and the per-step bars (drum dynamics, filter
     locks), so every value sits at the step it belongs to. */
  const rootRows = () => [0, 7, 14];
  function seqColumns(root, o) {
    const wrap = h('div', 'seq' + (o.cls ? ' ' + o.cls : ''));
    const sl = h('div', 'sliders'), keys = h('div', 'gates');
    const cols = [];
    for (let i = 0; i < 16; i++) {
      const c = h('div', 'scol' + (i % 4 === 0 ? ' beat' : ''), '<i></i><b></b>'); c.dataset.step = i; c.dataset.len = 16;
      sl.appendChild(c); cols.push(c);
    }
    for (const r of rootRows()) { const ln = h('u', 'rootline'); ln.style.bottom = ((r + 0.5) / BASS_DEGREES * 100) + '%'; sl.appendChild(ln); }
    wrap.appendChild(sl); wrap.appendChild(keys); root.appendChild(wrap);
    return { wrap, sl, keys, cols };
  }
  const paintCol = (col, cell) => {
    const on = isHit(cell), s = cell && cell.n ? cell.n.s : null;
    col.classList.toggle('on', on); col.classList.toggle('none', s == null);
    if (s != null) { col.firstChild.style.height = ((s + 0.5) / BASS_DEGREES * 100) + '%'; col.lastChild.style.bottom = (s / BASS_DEGREES * 100) + '%'; }
  };
  const GATE_DOT = '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><circle cx="6" cy="6" r="4" fill="currentColor"/></svg>';
  TOOLS.bassline = {
    build(card, root) {
      const cells = card.draft, sec = section(song, card.target.section);
      const { sl, keys, cols } = seqColumns(root, {});
      const gates = [];
      const paint = (i) => { paintCol(cols[i], cells[i]); gates[i].classList.toggle('lit', isHit(cells[i])); };
      const hear = (i) => auditionNote('bass', noteMidi(song, cells[i].n, chordAt(sec, i), TRACK_BASE.bass));
      const put = (i, s) => {
        const cur = cells[i];
        if (isHit(cur) && cur.n.s === s) return;
        cells[i] = Object.assign(isHit(cur) ? cur : { v: 0.7 }, { n: { s } }); delete cells[i].r;
        paint(i); changed(false); hear(i);
      };
      let id = null;
      const at = (e) => { const b = sl.getBoundingClientRect(); put(clamp(Math.floor((e.clientX - b.left) / b.width * 16), 0, 15), clamp(Math.floor((1 - (e.clientY - b.top) / b.height) * BASS_DEGREES), 0, BASS_DEGREES - 1)); };
      sl.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { sl.setPointerCapture(id); } catch (_) {} at(e); });
      sl.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
      const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
      sl.addEventListener('pointerup', end); sl.addEventListener('pointercancel', end);
      for (let i = 0; i < 16; i++) {
        gates.push(cap(keys, GATE_DOT, () => {
          const cur = cells[i];
          if (isHit(cur)) cells[i] = { r: 1, n: cur.n }; // off, remembering where it was
          else { cells[i] = { v: 0.7, n: (cur && cur.n) || { s: 7 } }; hear(i); }
          paint(i); changed(true);
        }, { cls: 'gate', label: 'Step ' + (i + 1) }));
        paint(i);
      }
    },
  };
  /* accents and slides: the line for reference, a key under each note */
  const FLAG_ICON = {
    accents: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 2.5l8 3.5-8 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    slides: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M1.5 10C5 10 7 2 10.5 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  };
  for (const id of ['accents', 'slides']) TOOLS[id] = {
    build(card, root) {
      const d = card.draft, cells = patternCells(song, patternOf(song, 'bass', card.target.section));
      const { keys, cols } = seqColumns(root, { cls: 'ref' });
      for (let i = 0; i < 16; i++) {
        paintCol(cols[i], cells[i]);
        cols[i].classList.toggle('flag', !!d[i]);
        if (d[i] == null) { keys.appendChild(h('span', 'gate none')); continue; } // no note here: nothing to set
        const b = cap(keys, FLAG_ICON[id], () => { d[i] = d[i] ? 0 : 1; b.classList.toggle('lit', !!d[i]); cols[i].classList.toggle('flag', !!d[i]); changed(true); }, { cls: 'gate', lit: !!d[i], label: 'Step ' + (i + 1) });
      }
    },
  };
  /* a bar per step that has a note, in its own column; the rest stay empty */
  function stepBars(root, get, set, len, o = {}) {
    barKeys(root, len / 16);
    const g = h('div', 'bars'); g.style.gridTemplateColumns = 'repeat(16, minmax(0, 1fr))';
    const idx = (j) => barView * 16 + j, cells = [];
    for (let j = 0; j < 16; j++) { const b = h('div', 'bar' + (j % 4 === 0 ? ' beat' : ''), '<i></i>'); b.dataset.step = idx(j); b.dataset.len = len; g.appendChild(b); cells.push(b); }
    const has = (j) => { const v = get(idx(j)); return v !== false && v !== undefined && (o.clearable || v != null); };
    const paint = () => cells.forEach((b, j) => {
      const v = get(idx(j));
      b.classList.toggle('none', !has(j)); b.classList.toggle('unset', has(j) && v == null);
      b.firstChild.style.height = (v == null || v === false ? 50 : v * 100) + '%';
    });
    let id = null, lastTap = { j: -1, t: 0 };
    const col = (e) => { const r = g.getBoundingClientRect(); return { j: clamp(Math.floor((e.clientX - r.left) / r.width * 16), 0, 15), v: clamp(1 - (e.clientY - r.top) / r.height, 0.02, 1) }; };
    const at = (e) => { const { j, v } = col(e); if (!has(j)) return; set(idx(j), v); paint(); changed(false); };
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault(); id = e.pointerId; try { g.setPointerCapture(id); } catch (_) {}
      const { j } = col(e), t = performance.now();
      if (o.clearable && has(j) && lastTap.j === j && t - lastTap.t < 320) { set(idx(j), null); paint(); changed(true); id = null; return; }
      lastTap = { j, t }; at(e);
    });
    g.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
    paint(); root.appendChild(g);
  }
  let laneView = 0;
  TOOLS.dynamics = {
    build(card, root) {
      const d = card.draft, has = (l) => l.some((v) => v != null);
      if (!has(d[laneView] || [])) laneView = d.findIndex(has);
      const k = h('div', 'keys');
      for (const li of LANE_ORDER.slice().reverse()) if (has(d[li])) cap(k, DRUM_NAMES[li], () => { laneView = li; refreshTool(); }, { cls: 'sm', lit: li === laneView });
      root.appendChild(k);
      const lane = d[laneView];
      stepBars(root, (i) => lane[i], (i, v) => { lane[i] = v; }, lane.length);
    },
  };
  TOOLS.locks = {
    build(card, root) { const d = card.draft; stepBars(root, (i) => d[i], (i, v) => { d[i] = v; }, d.length, { clearable: true }); },
  };

  /* ---------- song ---------- */
  TOOLS.key = { build: pickTool((o) => `${NOTE_NAMES[o.key]}<small>${SCALE_NAMES[o.scale]}</small>`) };
  let taps = [];
  TOOLS.tempo = {
    build(card, root) {
      const grid = h('div', 'opts'), res = () => card.result || {};
      const relight = () => { [...grid.children].forEach((x, i) => x.classList.toggle('lit', i < 2 ? res().pick === i : false)); box.classList.toggle('lit', res().tap != null); num.textContent = res().tap != null ? res().tap : song.tempo; };
      card.options.forEach((o, i) => cap(grid, `<span class="mono big">${o.bpm}</span>`, () => { card.result = { pick: i }; relight(); changed(true); }, { cls: 'opt' }));
      cap(grid, 'TAP', () => {
        const t = performance.now(); taps = taps.filter((x) => t - x < 2500); taps.push(t);
        if (taps.length >= 3) { const gaps = taps.slice(1).map((x, i) => x - taps[i]); card.result = { tap: Math.round(clamp(60000 / (gaps.reduce((a, c) => a + c, 0) / gaps.length), 60, 200)) }; relight(); changed(true); }
      }, { cls: 'opt', label: 'Tap the tempo' });
      const box = h('div', 'cap opt dragnum', '<span class="mono big"></span><small>BPM</small>'); box.tabIndex = 0; box.setAttribute('role', 'slider'); box.setAttribute('aria-label', 'Tempo');
      const num = box.firstChild;
      let drag = null;
      box.addEventListener('pointerdown', (e) => { e.preventDefault(); try { box.setPointerCapture(e.pointerId); } catch (_) {} drag = { id: e.pointerId, y: e.clientY, from: res().tap != null ? res().tap : res().pick != null ? card.options[res().pick].bpm : song.tempo }; });
      box.addEventListener('pointermove', (e) => { if (!drag || drag.id !== e.pointerId) return; const v = Math.round(clamp(drag.from + (drag.y - e.clientY) / 3, 60, 200)); if (v === res().tap) return; card.result = { tap: v }; relight(); changed(false); });
      const end = (e) => { if (!drag || drag.id !== e.pointerId) return; drag = null; changed(true); };
      box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
      grid.appendChild(box); root.appendChild(grid); relight();
    },
  };
  TOOLS.swing = {
    build(card, root) { knob(root, { label: 'Swing', value: card.draft, min: 50, max: 75, step: 1, big: true, fmt: (v) => v + '%', travel: 240, onInput: (v) => { card.draft = v; changed(false); }, onEnd: () => changed(true) }); },
  };
  TOOLS.name = {
    build(card, root) {
      const i = h('input', 'namefield'); i.type = 'text'; i.maxLength = 40; i.value = card.draft; i.setAttribute('aria-label', 'Name');
      i.addEventListener('input', () => { card.draft = i.value; changed(false); });
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { i.blur(); finish(); } });
      root.appendChild(i);
    },
  };

  /* ---------- variation: each drum and the bass, lit = plays ---------- */
  const clipName = (id) => id.replace("'", '′');
  TOOLS.variation = {
    build(card, root) {
      const d = card.draft, k = h('div', 'mutekeys');
      for (const m of mutables(song, card.target.section)) {
        const name = m.track ? TRACK_NAMES[m.track] : DRUM_NAMES[m.lane];
        const b = cap(k, `<b>${name}</b><i></i>`, () => { d.mutes[m.key] = !d.mutes[m.key]; b.classList.toggle('lit', !d.mutes[m.key]); b.classList.toggle('muted', !!d.mutes[m.key]); changed(true); }, { lit: !d.mutes[m.key], cls: d.mutes[m.key] ? 'muted' : '', label: name });
      }
      root.appendChild(k);
    },
  };

  /* ---------- order: lay the clips out freely ---------- */
  /* Tap a clip below to add it to the end. In the row: tap one to duplicate
     it, drag it to move it, drag it off the row to take it out. */
  const MAX_ORDER = 16;
  TOOLS.order = {
    build(card, root) {
      const d = card.draft;
      const row = h('div', 'timeline');
      d.forEach((id, i) => {
        const b = h('div', 'clip cap' + (id.length > 1 ? ' alt' : ''), clipName(id)); b.dataset.clip = i;
        let drag = null;
        b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (_) {} drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; });
        b.addEventListener('pointermove', (e) => {
          if (!drag || drag.id !== e.pointerId) return;
          const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
          if (!drag.moved && Math.hypot(dx, dy) < 8) return;
          drag.moved = true; b.classList.add('dragging'); b.style.transform = `translate(${dx}px, ${dy}px)`;
        });
        const end = (e) => {
          if (!drag || drag.id !== e.pointerId) return;
          const moved = drag.moved; drag = null; b.style.transform = ''; b.classList.remove('dragging');
          if (e.type === 'pointercancel') return;
          if (!moved) { if (d.length < MAX_ORDER) d.splice(i + 1, 0, id); }
          else {
            const r = row.getBoundingClientRect();
            if (e.clientX < r.left - 10 || e.clientX > r.right + 10 || e.clientY < r.top - 24 || e.clientY > r.bottom + 24) { if (d.length > 1) d.splice(i, 1); }
            else {
              let to = d.length - 1, best = Infinity;
              [...row.children].forEach((c, k) => { const cr = c.getBoundingClientRect(), dist = Math.hypot(e.clientX - (cr.left + cr.width / 2), e.clientY - (cr.top + cr.height / 2)); if (dist < best) { best = dist; to = k; } });
              d.splice(to, 0, d.splice(i, 1)[0]);
            }
          }
          refreshTool(); changed(true);
        };
        b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
        row.appendChild(b);
      });
      root.appendChild(row);
      const pal = h('div', 'keys palette');
      for (const id of clips(song)) cap(pal, clipName(id), () => { if (d.length < MAX_ORDER) { d.push(id); refreshTool(); changed(true); } }, { cls: id.length > 1 ? 'alt' : '', label: 'Add ' + clipName(id) });
      root.appendChild(pal);
    },
  };
  TOOLS.lfo = {
    build(card, root) {
      const d = card.draft;
      const k = h('div', 'keys');
      for (const sh of LFO_SHAPES) cap(k, lfoIcon(sh), (b) => { d.shape = sh; for (const x of k.children) x.classList.toggle('lit', x === b); changed(true); }, { cls: 'sm', lit: d.shape === sh, label: sh });
      root.appendChild(k);
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 2); g.style.maxWidth = '260px'; g.style.setProperty('--kd', '84px');
      knob(g, { label: 'Depth', value: d.depth, onInput: (v) => { d.depth = v; changed(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Rate', value: d.rate, min: 0, max: LFO_RATES.length - 1, step: 1, fmt: (v) => { const r = LFO_RATES[v]; return r < 1 ? `${1 / r} bars` : r === 1 ? '1 bar' : `1/${r}`; }, onInput: (v) => { d.rate = v; changed(false); }, onEnd: () => changed(true) });
      root.appendChild(g);
    },
  };
  TOOLS.levels = {
    build(card, root) {
      const g = h('div', 'faders');
      for (const t of LIVE) {
        const d = card.draft[t], col = h('div', 'fader');
        col.appendChild(h('b', 'fname', TRACK_NAMES[t]));
        const val = h('span', 'fval', Math.round(d.level * 100));
        dragBox(col, { label: TRACK_NAMES[t] + ' level', value: d.level, onInput: (v) => { d.level = v; val.textContent = Math.round(v * 100); changed(false); } });
        col.appendChild(val);
        knob(col, { label: 'Pan', value: d.pan, min: -1, max: 1, bipolar: true, fmt: (v) => (Math.abs(v) < 0.02 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100)), onInput: (v) => { d.pan = v; changed(false); }, onEnd: () => changed(true) });
        g.appendChild(col);
      }
      root.appendChild(g);
    },
  };

  /* ==========================================================================
     The card on the table
     ========================================================================== */
  /* one bold line: what to do, and which part it is for */
  const partOf = (card) => 'part ' + card.target.section;
  const TITLE = {
    tempo: () => 'Set the tempo', key: () => 'Choose the key', swing: () => 'Set the swing', name: () => 'Name the track',
    kick: () => 'Shape the kick drum', snare: () => 'Shape the snare', hats: () => 'Shape the hi-hats', perc: () => 'Shape the percussion',
    bass: () => 'Dial in the acid bass', drive: () => 'Add drive to the bass',
    beat: (c) => `Program the beat for ${partOf(c)}`, fill: (c) => `Program a drum fill to end ${partOf(c)}`,
    bassline: (c) => `Write the bassline for ${partOf(c)}`,
    accents: (c) => `Accent notes in the bassline of ${partOf(c)}`, slides: (c) => `Slide into notes in the bassline of ${partOf(c)}`,
    dynamics: (c) => `Set how hard each drum hits in ${partOf(c)}`,
    locks: (c) => `Set the bass ${PARAM_WORD[c.param] || c.param} for each note in ${partOf(c)}`,
    lfo: (c) => `Sweep the bass ${PARAM_WORD[(c.draft || c.given).param] || 'filter'} with an LFO`,
    variation: (c) => `Mute things for a variation of ${partOf(c)}`,
    order: () => 'Arrange the parts into a track', levels: () => 'Balance the drums and the bass',
  };
  const titleOf = (card) => TITLE[card.task](card);
  const ensureDraft = (card) => { if (card.draft === undefined && card.given !== undefined) card.draft = clone(card.given); };
  let cardEl = null, toolEl = null;
  const cardClip = (card) => (card.task === 'variation' ? card.target.section + "'" : card.target.section || null);
  function showCard(anim) {
    const card = song.current, table = $('#table');
    if (!card) { cardEl = toolEl = null; showMap(anim); renderHeader(); renderStrip(); replan(true); return; }
    ensureDraft(card);
    barView = 0;
    const t = TASKS[card.task];
    const el = h('div', 'card' + (song.mode === 'run' ? ' run' : ''));
    el.style.setProperty('--cc', catColor(t.cat));
    el.innerHTML = `<span class="corner">${glyph(t.cat, 24)}</span>
      <h2></h2>
      <div class="timer"><i></i></div><div class="tool"></div>
      <div class="cardfoot">
        <button class="cap" id="rerollBtn" type="button" aria-label="Reroll: have this card generate something" title="Reroll"><span class="die" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><b class="mono" id="helperCount"></b></button><span></span>
        <button class="cap" id="doneBtn" type="button" aria-label="Done" title="Done"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>`;
    el.querySelector('h2').textContent = titleOf(card);
    table.innerHTML = ''; table.appendChild(el);
    cardEl = el; toolEl = el.querySelector('.tool');
    el.querySelector('#doneBtn').addEventListener('click', finish);
    el.querySelector('#rerollBtn').addEventListener('click', rerollCard);
    refreshTool();
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
    renderHeader(); renderStrip(); replan(true);
  }
  function refreshTool() {
    const card = song.current; if (!card || !toolEl) return;
    toolEl.innerHTML = '';
    TOOLS[card.task].build(card, toolEl);
  }
  /* every edit: hear it (on the card's own part), save it */
  function changed(commit) {
    const card = song.current;
    if (card && card.draft !== undefined && card.draft !== null) card.result = Object.assign({}, card.result, { draft: card.draft });
    if (listen) { listen = null; renderStrip(); replan(true); } else replan(false);
    if (commit) save();
  }
  let finishing = false;
  function leave(act) {
    const card = song.current; if (!card || finishing) return;
    finishing = true;
    act(card);
    listen = null;
    save(true);
    const next = () => {
      finishing = false;
      if (!song.ended) deal(song); // after the cards: back to the map
      save();
      showCard(true);
    };
    if (cardEl && !reduceMotion) { cardEl.classList.add('leaving'); setTimeout(next, 240); } else next();
  }
  /* Done keeps what the card shows. If nothing was changed, core settles it as a skip. */
  const finish = () => leave((card) => complete(song, resultOf(card)));
  /* the one helper: spend it and the card generates (new options, or new material). The card stays where it is. */
  function rerollCard() {
    if (finishing || !reroll(song)) return;
    save(true);
    ensureDraft(song.current);
    cardEl.querySelector('h2').textContent = titleOf(song.current);
    refreshTool(); renderHeader(); replan(false);
    const c = song.current;
    if (c.task === 'bass') autoAudition('bass'); else if (DRUM_CARDS[c.task]) autoAudition('drums', DRUM_CARDS[c.task][0]);
  }

  /* ---------- after the cards: the whole track, and a way back into any part ---------- */
  const MAP_SONG = ['tempo', 'key', 'swing', 'kick', 'snare', 'hats', 'perc', 'bass', 'drive', 'lfo', 'locks', 'dynamics', 'levels', 'order', 'name'];
  const MAP_PART = ['beat', 'bassline', 'accents', 'slides', 'variation', 'fill'];
  const MAP_NAME = { locks: 'Filter', lfo: 'LFO', hats: 'Hats', bass: 'Bass', bassline: 'Line', dynamics: 'Hits' };
  function showMap(anim) {
    const table = $('#table'), el = h('div', 'card map');
    el.style.setProperty('--cc', 'var(--hold)');
    el.appendChild(h('h2', null, '')).textContent = song.name || 'Your track';
    const open = (i) => { if (finishing || !revisit(song, i)) return; save(true); showCard(true); };
    const key = (into, i, label) => {
      const p = song.plan[i];
      if (i < 0 || !canRevisit(song, i)) { into.appendChild(h('span', 'mapkey none')); return; }
      const b = cap(into, label, () => open(i), { cls: 'mapkey' + (p.state === 'done' ? ' made' : ''), label: TASKS[p.task].name });
      b.style.setProperty('--cc', catColor(TASKS[p.task].cat));
    };
    const top = h('div', 'mapsong');
    for (const t of MAP_SONG) key(top, song.plan.findIndex((p) => p.task === t), MAP_NAME[t] || TASKS[t].name);
    el.appendChild(top);
    const grid = h('div', 'mapparts');
    grid.appendChild(h('span'));
    for (const s of PLAN_SECTIONS) grid.appendChild(h('b', 'maphead', s));
    for (const t of MAP_PART) {
      grid.appendChild(h('span', 'maprow', MAP_NAME[t] || TASKS[t].name));
      for (const s of PLAN_SECTIONS) key(grid, song.plan.findIndex((p) => p.task === t && p.target.section === s), glyph(TASKS[t].cat, 16));
    }
    el.appendChild(grid);
    const foot = h('div', 'cardfoot');
    foot.appendChild(h('span')); foot.appendChild(h('span'));
    if (!song.done) cap(foot, '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M5 12h13M12.5 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>', () => {
      song.mode = 'open'; song.ended = false; song.run = null; deal(song); save(true); showCard(true);
    }, { label: 'Keep going' }).id = 'doneBtn';
    el.appendChild(foot);
    table.innerHTML = ''; table.appendChild(el);
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
  }

  /* ---------- header and strip ---------- */
  function renderHeader() {
    $('#tempoOut b').textContent = song.tempo;
    $('#swingOut b').textContent = song.swing;
    const card = song.current;
    $('#tempoOut').classList.toggle('open', !!card && card.task === 'tempo');
    $('#swingOut').classList.toggle('open', !!card && card.task === 'swing');
    if (cardEl && card) { cardEl.querySelector('#helperCount').textContent = song.helpers; cardEl.querySelector('#rerollBtn').disabled = song.helpers < 1; }
  }
  function pathCards(into) {
    into.innerHTML = '';
    const list = song.history.map((x) => ({ cat: x.cat, off: x.passed || x.skipped }));
    if (song.current && !song.current.revisit) list.push({ cat: TASKS[song.current.task].cat, cur: true });
    const room = Math.max(8, Math.floor((into.clientWidth || 400) / 18));
    for (const x of list.slice(-room)) {
      const c = h('span', 'pc' + (x.off ? ' passed' : '') + (x.cur ? ' cur' : ''), glyph(x.cat, 11));
      c.style.setProperty('--cc', catColor(x.cat));
      into.appendChild(c);
    }
  }
  /* what plays: the card's own clip, unless another is being listened to;
     with no card on the table, the whole arrangement */
  function listenIds(pv) {
    const ok = clips(pv);
    if (listen && ok.includes(listen)) return [listen];
    const card = pv.current;
    if (!card || card.task === 'order') return pv.order;
    const c = cardClip(card);
    if (c && ok.includes(c)) return [c];
    if (c && ok.includes(c[0])) return [c[0]];
    const last = [...song.history].reverse().find((x) => x.target && x.target.section && section(pv, x.target.section));
    return [last ? last.target.section : 'A'];
  }
  /* mute and solo are for listening only: they are not saved and don't change the export */
  const mon = { mute: {}, solo: {} };
  const audible = (t) => (LIVE.some((x) => mon.solo[x]) ? !!mon.solo[t] : !mon.mute[t]);
  function renderStrip() {
    const tr = $('#tracks'); tr.innerHTML = '';
    const card = song.current, mine = card ? cardClip(card) : null;
    for (const t of LIVE) {
      const c = h('div', 'trk' + (card && card.target.track === t ? ' target' : '') + (trackHasMaterial(song, t) ? ' has' : ''));
      c.appendChild(h('b', null, TRACK_NAMES[t]));
      cap(c, 'M', () => { mon.mute[t] = !mon.mute[t]; replan(false); renderStrip(); }, { cls: 'ms', lit: !!mon.mute[t], label: 'Mute ' + TRACK_NAMES[t] });
      cap(c, 'S', () => { mon.solo[t] = !mon.solo[t]; replan(false); renderStrip(); }, { cls: 'ms', lit: !!mon.solo[t], label: 'Solo ' + TRACK_NAMES[t] });
      tr.appendChild(c);
    }
    const secs = $('#secs'); secs.innerHTML = '';
    const all = clips(song), now = listenIds(previewSong());
    for (const id of all) {
      const s = section(song, id[0]), alt = id.length > 1;
      const isMine = mine === id || (!!mine && mine.length > 1 && !all.includes(mine) && mine[0] === id);
      const b = h('div', 'sec' + (isMine ? ' target' : '') + (now.length === 1 && now[0] === id && !isMine ? ' listen' : ''));
      b.dataset.clip = id;
      b.appendChild(h('b', null, clipName(id)));
      for (const t of LIVE) b.appendChild(h('i', (hasPattern(s.patterns[t]) ? 'has' : '') + (alt && t === 'bass' && s.alt.mutes.bass ? ' muted' : '')));
      b.addEventListener('click', () => { listen = listen === id || isMine ? null : id; if (!playing) start(); else replan(true); renderStrip(); });
      secs.appendChild(b);
    }
    pathCards($('#path'));
  }

  /* ==========================================================================
     Sound: the preview is the song with the current card's draft applied
     (committing it to a copy), so the loop always plays what Done would keep
     ========================================================================== */
  function resultOf(card) { const r = Object.assign({}, card.result); if (card.draft != null && r.pick == null && r.tap == null) r.draft = card.draft; return r; }
  function previewSong() {
    const pv = clone(song), card = pv.current;
    if (card && (touched(card, resultOf(card)) || card.task === 'variation')) { // an untouched card changes nothing
      try {
        if (card.task === 'variation') { const s = section(pv, card.target.section); s.alt = { mutes: Object.assign({}, (card.draft || card.given).mutes) }; } // heard even with nothing muted
        else TASKS[card.task].commit(pv, card, resultOf(card));
      } catch (e) { /* half-made draft: hear the song as it is */ }
    }
    return pv;
  }
  /* the loop for this moment. A fill card loops just the bar the fill is
     on; a tempo card with nothing sequenced yet gets a metronome. */
  function buildLoop(pv) {
    const card = pv.current, bar = stepDur(pv.tempo) * 16;
    let plan = planSong(pv, { sections: listenIds(pv) });
    if (card && card.task === 'fill' && !listen) {
      const from = bar * (SECTION_BARS - 1);
      plan = { events: plan.events.filter((e) => e.t >= from - 1e-6).map((e) => Object.assign({}, e, { t: e.t - from })), length: bar };
    }
    if (!plan.events.length && card && card.task === 'tempo') plan = { events: [0, 1, 2, 3].map((k) => ({ click: true, hi: k === 0, t: k * bar / 4 })), length: bar };
    plan.bar = bar; plan.step = bar / 16;
    return plan;
  }
  const sched = { timer: 0, t0: 0, done: 0, plan: null, len: 1, bar: 2, step: 0.125 };
  function ensureAudio() {
    if (!actx) { actx = new (window.AudioContext || window.webkitAudioContext)(); engine = new Engine(actx, song); }
    if (actx.state === 'suspended') actx.resume();
  }
  /* swap in what should play now. The place in the bar is always kept, so
     a new card (or a new tempo) never drops the groove. */
  function replan(restart) {
    if (!actx) return;
    const pv = previewSong();
    engine.rebuild(pv);
    for (const t of TRACK_IDS) engine.set(t, audible(t) ? pv.tracks[t].level : 0, pv.tracks[t].pan);
    const plan = buildLoop(pv), len = plan.length || plan.bar;
    if (playing && sched.plan && (restart || Math.abs(len - sched.len) > 1e-6 || Math.abs(plan.bar - sched.bar) > 1e-9)) {
      const now = actx.currentTime, pos = now - sched.t0, ahead = Math.max(0, sched.done - pos);
      const bars = Math.max(1, Math.round(len / plan.bar));
      const inBar = (((pos % sched.bar) + sched.bar) % sched.bar) / sched.bar, barNo = ((Math.floor(pos / sched.bar) % bars) + bars) % bars;
      const at = (barNo + inBar) * plan.bar;
      sched.t0 = now - at; sched.done = at + ahead * (plan.bar / sched.bar);
    }
    sched.plan = plan; sched.len = len; sched.bar = plan.bar; sched.step = plan.step;
  }
  function click(t, hi) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = hi ? 1600 : 1000; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    o.connect(g); g.connect(engine.master); o.start(t); o.stop(t + 0.06);
  }
  function tick() {
    if (!playing || !sched.plan) return;
    const horizon = actx.currentTime + 0.14 - sched.t0, L = sched.len;
    if (horizon <= sched.done) return;
    const a = sched.done, b = horizon;
    for (let k = Math.floor(a / L); k * L < b; k++) {
      for (const e of sched.plan.events) {
        const tt = k * L + e.t;
        if (tt < a || tt >= b) continue;
        if (e.click) click(sched.t0 + tt, e.hi); else engine.play(e, sched.t0 + tt);
      }
    }
    sched.done = b;
  }
  function start() {
    ensureAudio();
    playing = true; $('#play').classList.add('lit');
    engine.master.gain.cancelScheduledValues(actx.currentTime); engine.master.gain.setValueAtTime(0.8, actx.currentTime);
    sched.plan = null; replan(false);
    sched.t0 = actx.currentTime + 0.06; sched.done = 0;
    clearInterval(sched.timer); sched.timer = setInterval(tick, 25); tick();
    renderStrip();
  }
  function stop() {
    playing = false; $('#play').classList.remove('lit'); clearInterval(sched.timer);
    if (engine) { const g = engine.master.gain, t = actx.currentTime; g.cancelScheduledValues(t); g.setTargetAtTime(0, t, 0.03); g.setValueAtTime(0.8, t + 0.5); }
    renderStrip();
  }
  /* Playback starts by itself with the first card. A browser only lets
     sound out after a touch, so the first touch anywhere lets it through
     (and if that touch is the play key, it doesn't stop what it just freed). */
  let freed = false;
  document.addEventListener('pointerdown', () => { if (actx && actx.state === 'suspended') { freed = true; actx.resume(); sched.t0 = actx.currentTime + 0.06; sched.done = 0; } else freed = false; }, true);
  $('#play').addEventListener('click', () => { if (freed && playing) { freed = false; return; } if (playing) stop(); else start(); });
  /* hearing a sound while shaping it. If the loop is already playing that
     track, the loop is the audition; otherwise the sound is struck now. */
  function loopPlays(track) {
    if (!playing || !sched.plan || !audible(track) || actx.state !== 'running') return false;
    return sched.plan.events.some((e) => e.track === track);
  }
  function auditionDrum(lane, quiet) {
    ensureAudio();
    if (quiet && loopPlays('drums')) return;
    const pv = previewSong();
    engine.rebuild(pv);
    playDrum(actx, engine.chans.drums.input, engine.noise, lane, soundAt(pv.tracks.drums, lane, null, 0), 0.9, actx.currentTime + 0.01);
  }
  function auditionNote(track, midi, vel) {
    ensureAudio();
    if (loopPlays(track)) return;
    const pv = previewSong();
    engine.rebuild(pv);
    engine.play({ track, P: soundAt(pv.tracks[track], 0, null, 0), midi: [midi], v: vel || 0.7, dur: sched.step * 1.4, tempo: pv.tempo }, actx.currentTime + 0.01);
  }
  function auditionSynth(track, force) {
    ensureAudio();
    if (!force && loopPlays(track)) return;
    const pv = previewSong();
    engine.rebuild(pv);
    const P = soundAt(pv.tracks[track], 0, null, 0), step = stepDur(pv.tempo), t = actx.currentTime + 0.01;
    [[0, 7, 0.7], [2, 7, 1], [3, 14, 0.7]].forEach(([i, s, v]) => engine.play({ track, P, midi: [degreeMidi(pv.key, pv.scale, s, TRACK_BASE[track])], v, dur: step, tempo: pv.tempo }, t + i * step)); // plain, accented, an octave up
  }
  let auditionAt = 0;
  function autoAudition(track, lane) {
    const t = performance.now();
    if (t - auditionAt < 220 || loopPlays(track)) return;
    auditionAt = t;
    if (track === 'drums') auditionDrum(lane); else auditionSynth(track);
  }

  /* ---------- the playhead: on step grids, and on the clip that is playing ---------- */
  function frame() {
    requestAnimationFrame(frame);
    let pos = -1;
    if (playing && actx && sched.plan && actx.state === 'running') { pos = actx.currentTime - sched.t0; if (pos >= 0) pos %= sched.len; }
    const card = song.current;
    if (toolEl) {
      const step = pos >= 0 && !listen && card && card.task !== 'order' ? Math.floor(pos / sched.step) : -1;
      for (const c of toolEl.querySelectorAll('[data-step]')) c.classList.toggle('now', step >= 0 && +c.dataset.step === step % (+c.dataset.len || 16));
    }
    // while the arrangement plays, show where it is
    const ids = (!card || card.task === 'order') && !listen && pos >= 0 ? (card ? card.draft || song.order : song.order) : null;
    const k = ids ? Math.floor(pos / (sched.bar * SECTION_BARS)) : -1;
    for (const c of document.querySelectorAll('.sec')) c.classList.toggle('playing', !!ids && c.dataset.clip === ids[k]);
    if (toolEl && card && card.task === 'order') for (const c of toolEl.querySelectorAll('.clip')) c.classList.toggle('now', +c.dataset.clip === k);
  }

  /* ==========================================================================
     Export: one planned set of hits for the mix and every stem (Pixy's way),
     as a zip of WAVs
     ========================================================================== */
  const EXPORT_SR = 44100;
  const fileSafe = (s) => (s || 'mono').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'mono';
  async function renderPlan(pv, plan, only, samples) {
    const len = plan.length + 2.5;
    const off = new OfflineAudioContext(2, Math.ceil(len * EXPORT_SR), EXPORT_SR);
    const eng = new Engine(off, pv, { dry: !!only, only, samples });
    /* voices are made a second ahead of the render, not all at once: thousands
       of idle nodes in the graph make an offline render many times slower */
    const evs = plan.events.filter((e) => !only || e.track === only).sort((a, b) => a.t - b.t);
    let next = 0;
    const feed = (until) => { for (; next < evs.length && evs[next].t < until; next++) eng.play(Object.assign({ tempo: pv.tempo }, evs[next]), evs[next].t + 0.02); };
    if (off.suspend) { feed(1.5); for (let t = 1; t < len; t++) off.suspend(t).then(() => { feed(t + 1.5); off.resume(); }); }
    else feed(Infinity);
    const buf = await off.startRendering();
    return [buf.getChannelData(0), buf.getChannelData(1)];
  }
  let exporting = false;
  async function exportSong() {
    if (exporting) return;
    const pv = clone(song); pv.current = null;
    const plan = planSong(pv);
    if (!plan.events.length) { toast('—'); return; }
    exporting = true; $('#exportBtn').classList.add('lit');
    try {
      const samples = {};
      const base = fileSafe(pv.name || 'mono-' + pv.seed.toString(36));
      toast('mix');
      const files = [{ name: `${base}/${base}-mix.wav`, data: encodeWav(await renderPlan(pv, plan, null, samples), EXPORT_SR) }];
      const used = LIVE.filter((t) => plan.events.some((e) => e.track === t));
      for (const [k, t] of used.entries()) {
        toast(`stem ${k + 1}/${used.length}`);
        files.push({ name: `${base}/stems/${k + 1}-${t}.wav`, data: encodeWav(await renderPlan(pv, plan, t, samples), EXPORT_SR) });
      }
      const zip = new Blob([zipStore(files)], { type: 'application/zip' }), filename = `${base}.zip`;
      const dl = window.claude && window.claude.use ? await window.claude.use('downloads').catch(() => null) : null;
      if (dl) { try { await dl.save({ filename, data: zip }); toast('⤓ ' + filename); } catch (e) { toast('×'); } }
      else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = filename;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        toast('⤓ ' + filename);
      }
      window.__lastExport = { filename, files: files.map((f) => f.name), bytes: zip.size };
    } catch (e) {
      toast('× ' + (e && e.message ? e.message : e));
    } finally { exporting = false; $('#exportBtn').classList.remove('lit'); }
  }
  $('#exportBtn').addEventListener('click', exportSong);

  /* ---------- timer, menu ---------- */
  setInterval(() => {
    const card = song && song.current;
    if (!card || document.hidden || finishing) return;
    card.secs = (card.secs || 0) + 0.25;
    if (song.mode === 'run' && cardEl && !card.revisit) {
      const left = clamp(1 - card.secs / song.run.secs, 0, 1);
      cardEl.querySelector('.timer i').style.transform = `scaleX(${left})`;
      if (left <= 0) finish();
    }
    if (Math.round(card.secs * 4) % 20 === 0) save();
  }, 250);
  function newSong2(mode) {
    song = newSong((Math.random() * 4294967295) >>> 0, mode);
    song.created = Date.now();
    listen = null; mon.mute = {}; mon.solo = {};
    deal(song); save(true);
    $('#menu').classList.remove('open');
    showCard(true);
    if (!playing) start();
  }
  $('#menuBtn').addEventListener('click', () => $('#menu').classList.add('open'));
  $('#menu').addEventListener('click', (e) => { if (e.target.id === 'menu') $('#menu').classList.remove('open'); });
  $('#newOpen').addEventListener('click', () => newSong2('open'));
  $('#newRun').addEventListener('click', () => newSong2('run'));
  $('#themeBtn').addEventListener('click', () => {
    const root = document.documentElement, dark = root.dataset.theme ? root.dataset.theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('mono.theme', root.dataset.theme); } catch (_) {}
  });
  try { const t = localStorage.getItem('mono.theme'); if (t) document.documentElement.dataset.theme = t; } catch (_) {}
  let toastT = 0;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1600); }
  document.addEventListener('visibilitychange', () => { if (document.hidden && song) save(true); });
  window.addEventListener('resize', () => song && renderStrip());

  /* ---------- start: resume exactly where the song was, mid-card included ---------- */
  (async () => {
    song = await initStore();
    if (!song) { song = newSong((Math.random() * 4294967295) >>> 0, 'open'); song.created = Date.now(); }
    if (!song.current && !song.ended) deal(song);
    save();
    showCard(true);
    requestAnimationFrame(frame);
    window.__mono = { get song() { return song; }, finish, rerollCard, previewSong, exportSong, mon, sched, phase: () => (actx && playing && actx.state === 'running' ? { frac: ((((actx.currentTime - sched.t0) % sched.bar) + sched.bar) % sched.bar) / sched.bar, t: actx.currentTime, bar: sched.bar } : null) }; // for tests
    try { start(); } catch (e) { /* no sound until a touch */ }
  })();
})();

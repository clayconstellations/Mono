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
  const oscIcon = (o, s = 20) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true"><path d="${OSC_GLYPH[o]}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  const LFO_GLYPH = { sine: OSC_GLYPH.sine, tri: OSC_GLYPH.tri, saw: OSC_GLYPH.saw, square: OSC_GLYPH.square, random: 'M3 14h4V8h4v9h4v-6h4v3h2' };
  const lfoIcon = (o) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="${LFO_GLYPH[o]}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  const FX_NAMES = { thin: 'Thin', filter: 'Filter', crush: 'Crush', drive: 'Drive', delay: 'Delay', reverb: 'Reverb', echo: 'Echo', chorus: 'Chorus' };
  const FX_KNOBS = { thin: ['Freq', 'Res'], filter: ['Freq', 'Shape'], crush: ['Bits', '—'], drive: ['Heat', '—'], delay: ['Feed', 'Time'], reverb: ['Size', '—'], echo: ['Feed', 'Time'], chorus: ['Rate', 'Depth'] };
  const LANE_SHORT = ['K', 'S', 'H', 'O', 'P'];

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
  /* the die: drag right for a stronger roll, previewed live, released to keep.
     Every move restores the draft from before the drag and re-rolls with the
     same seeded draws at the new strength, so the change grows and shrinks
     with the drag; back at 0 nothing changed. */
  function dieSlider(parent, onRoll) {
    const track = h('div', 'dicetrack', '<div class="fill"></div><div class="die" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>');
    track.tabIndex = 0; track.setAttribute('role', 'slider'); track.setAttribute('aria-label', 'Randomize');
    const fill = track.firstChild, die = track.lastChild;
    const dieW = () => die.offsetWidth || 37;
    const place = (s) => { const travel = Math.max(0, track.clientWidth - dieW()); die.style.left = (s * travel) + 'px'; die.style.transform = `rotate(${s * 450}deg)`; fill.style.width = (s > 0 ? s * travel + dieW() / 2 : 0) + 'px'; };
    let hold = null;
    const strengthAt = (x) => { const r = track.getBoundingClientRect(); return clamp((x - r.left - dieW() / 2) / Math.max(1, track.clientWidth - dieW()), 0, 1); };
    const roll = (s) => {
      const card = song.current; if (!card || !hold) return;
      card.draft = clone(hold.pre);
      if (s > 0.01) onRoll(s, mulberry(hold.seed));
      refreshTool(); changed(false);
    };
    track.addEventListener('pointerdown', (e) => {
      if (!song.current) return;
      try { track.setPointerCapture(e.pointerId); } catch (_) {}
      track.classList.add('dragging');
      hold = { id: e.pointerId, pre: clone(song.current.draft), seed: (Math.random() * 0x7fffffff) | 0, s: 0 };
      hold.s = strengthAt(e.clientX); place(hold.s); roll(hold.s);
    });
    track.addEventListener('pointermove', (e) => {
      if (!hold || hold.id !== e.pointerId) return;
      const s = strengthAt(e.clientX);
      if (Math.abs(s - hold.s) < 0.015) return;
      hold.s = s; place(s); roll(s);
    });
    const end = (e) => {
      if (!hold || hold.id !== e.pointerId) return;
      if (e.type === 'pointercancel') roll(0);
      hold = null; track.classList.remove('dragging'); place(0); changed(true);
    };
    track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
    track.addEventListener('keydown', (e) => {
      if (!/^[1-9]$/.test(e.key) || !song.current) return;
      hold = { pre: clone(song.current.draft), seed: (Math.random() * 0x7fffffff) | 0 }; roll(+e.key / 10); hold = null; changed(true);
    });
    parent.appendChild(track); requestAnimationFrame(() => place(0));
    return track;
  }

  /* ==========================================================================
     Card tools: each card's screen offers only the one thing it writes.
     A tool builds into `root` from card.draft / card.result and calls
     changed() after every edit; `roll` (if given) is the die's roll.
     ========================================================================== */
  const meters = (vals) => `<span class="meters">${vals.map((v) => `<i style="height:${4 + 14 * clamp(v, 0, 1)}px"></i>`).join('')}</span>`;
  const WILD = '<span class="wild" aria-hidden="true"><i></i><i></i><i></i></span>'; // the wild option: a small die face
  const pickTool = (labels, opts = {}) => (card, root) => {
    const grid = h('div', 'opts');
    card.options.forEach((o, i) => {
      const b = cap(grid, labels(o, i, card), () => { card.result = { pick: i }; for (const x of grid.children) x.classList.toggle('lit', x === b); changed(true); }, { cls: 'opt', lit: card.result && card.result.pick === i });
      if (o.wild) b.insertAdjacentHTML('beforeend', WILD);
    });
    root.appendChild(grid);
    if (opts.foot) root.appendChild(opts.foot(card));
  };
  const chip = (text) => h('div', 'chip', text);
  const shapeLabel = (song2, chs) => chs.map((c) => chordName(song2, c)).join(' ');
  const padIcon = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9.5h4l5-4.5v14l-5-4.5H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const TOOLS = {};

  /* ---------- drum sounds: one card per drum, that drum's own knobs ---------- */
  const DRUM_KNOBS = [['tune', 'Tune'], ['decay', 'Decay'], ['tone', 'Tone'], ['drive', 'Drive']];
  const HAT_NAMES = ['Closed', 'Open'];
  for (const id of Object.keys(DRUM_CARDS)) TOOLS[id] = {
    build(card, root) {
      const lanes = DRUM_CARDS[id];
      lanes.forEach((lane, k) => {
        const row = h('div', 'drumrow');
        const pad = cap(row, lanes.length > 1 ? `<b>${HAT_NAMES[k]}</b>` : padIcon, () => auditionDrum(lane), { cls: 'pad', label: 'Hear it' });
        pad.addEventListener('pointerdown', () => auditionDrum(lane));
        const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 4);
        for (const [key, label] of DRUM_KNOBS) knob(g, { label, value: card.draft[k][key], onInput: (v) => { card.draft[k][key] = v; changed(false); autoAudition('drums', lane); }, onEnd: () => changed(true) });
        row.appendChild(g); root.appendChild(row);
      });
    },
    roll(card, s, rng) { card.draft.forEach((v) => { for (const [key] of DRUM_KNOBS) if (rng() < 0.7) v[key] = clamp(v[key] + (rng() * 2 - 1) * s * 0.8, 0, 1); }); autoAudition('drums', DRUM_CARDS[id][0]); },
  };

  /* ---------- synth sound: four starting points and the full synth ---------- */
  const DESIGN_KNOBS = [
    ['cutoff', 'Cutoff'], ['res', 'Res'], ['fenv', 'Env'], ['drive', 'Drive'], ['sub', 'Sub'],
    ['voices', 'Voices', { min: 1, max: 7, step: 1, fmt: (v) => v }], ['detune', 'Detune'], ['atk', 'Attack'], ['dec', 'Decay'], ['sus', 'Sustain'],
    ['rel', 'Release'], ['glide', 'Glide'], ['wobble', 'Wobble'], ['wobRate', 'Rate', { min: 0.5, max: 6, step: 0.5, fmt: (v) => v }], ['tape', 'Tape'],
  ];
  TOOLS.sound = {
    build(card, root) {
      const track = card.target.track;
      const pre = h('div', 'keys');
      card.options.forEach((o, i) => {
        const b = cap(pre, oscIcon(o.sound.osc, 22), () => { card.draft = clone(o.sound); card.preset = i; refreshTool(); changed(true); autoAudition(track); }, { lit: card.preset === i, label: 'Starting point ' + (i + 1) });
        if (o.wild) b.insertAdjacentHTML('beforeend', WILD);
      });
      const pad = cap(pre, padIcon, () => {}, { cls: 'pad', label: 'Hear it' });
      pad.addEventListener('pointerdown', () => auditionSynth(track, true));
      root.appendChild(pre);
      const keys = h('div', 'keys');
      const touch = () => { card.preset = -1; for (const x of pre.children) if (!x.classList.contains('pad')) x.classList.remove('lit'); };
      for (const o of OSCS) cap(keys, oscIcon(o), (b) => { card.draft.osc = o; touch(); for (const x of keys.children) if (x.dataset.osc) x.classList.toggle('lit', x === b); changed(true); autoAudition(track); }, { cls: 'sm', lit: card.draft.osc === o, label: o }).dataset.osc = o;
      const octText = () => `<b class="mono">${card.draft.oct > 0 ? '+' : ''}${card.draft.oct}</b>`;
      cap(keys, octText(), (b) => { card.draft.oct = card.draft.oct >= 1 ? -1 : card.draft.oct + 1; b.innerHTML = octText(); touch(); changed(true); autoAudition(track); }, { cls: 'sm', label: 'Octave' });
      root.appendChild(keys);
      const g = h('div', 'knobgrid small'); g.style.setProperty('--cols', 5);
      for (const [k, label, sp = {}] of DESIGN_KNOBS) knob(g, { label, value: card.draft[k], min: sp.min ?? 0, max: sp.max ?? 1, step: sp.step, fmt: sp.fmt, onInput: (v) => { card.draft[k] = v; touch(); changed(false); autoAudition(track); }, onEnd: () => changed(true) });
      root.appendChild(g);
    },
    roll(card, s, rng) { card.draft = s > 0.92 ? genSynth(rng, card.target.track) : mutateSynth(rng, card.draft, s); card.preset = -1; autoAudition(card.target.track); },
  };

  /* ---------- effect: choose one that fits the track, then set it ---------- */
  TOOLS.fx = {
    build(card, root) {
      const grid = h('div', 'opts short');
      card.options.forEach((o) => {
        const b = cap(grid, FX_NAMES[o.type], () => { card.draft = clone(o); refreshTool(); changed(true); }, { cls: 'opt', lit: !!card.draft && card.draft.type === o.type });
        if (o.wild) b.insertAdjacentHTML('beforeend', WILD);
      });
      root.appendChild(grid);
      const g = h('div', 'knobgrid fxknobs'); g.style.setProperty('--cols', 3);
      if (card.draft) {
        const names = FX_KNOBS[card.draft.type];
        for (const [k, label] of [['a', names[0]], ['b', names[1]], ['mix', 'Mix']]) if (label !== '—') knob(g, { label, value: card.draft[k], onInput: (v) => { card.draft[k] = v; changed(false); }, onEnd: () => changed(true) });
      }
      root.appendChild(g);
    },
    roll(card, s, rng) { if (card.draft) for (const k of ['a', 'b', 'mix']) card.draft[k] = clamp(card.draft[k] + (rng() * 2 - 1) * s, 0, 1); },
  };

  /* ---------- step grids: beat, fill and the chords' rhythm ---------- */
  /* Drums: a lane per drum, 16 steps a row. One lane: Tessera's 4x4 grid of
     a bar; tap cycles hit -> rest -> empty. More than one bar: bar keys. */
  let barView = 0;
  const barKeys = (root, bars) => {
    if (barView >= bars) barView = 0;
    if (bars <= 1) return;
    const k = h('div', 'keys');
    for (let b = 0; b < bars; b++) cap(k, String(b + 1), () => { barView = b; refreshTool(); }, { cls: 'sm', lit: b === barView, label: 'Bar ' + (b + 1) });
    root.appendChild(k);
  };
  function gridTool(card, root, lanes) {
    const len = lanes[0].length;
    barKeys(root, len / 16);
    const drums = lanes.length > 1;
    const grid = h('div', 'grid' + (drums ? ' drums' : ''));
    grid.style.gridTemplateColumns = drums ? '14px repeat(16, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))';
    if (!drums) grid.style.maxWidth = '300px';
    let paint = null;
    const paintCell = (c, s) => { c.classList.toggle('on', isHit(s)); c.classList.toggle('rest', !!(s && s.r)); };
    const set = (cell, li, i) => {
      const lane = lanes[li], cur = lane[i];
      if (drums) lane[i] = paint ? { v: 0.9 } : null;
      else lane[i] = isHit(cur) ? { r: 1 } : cur && cur.r ? null : { v: 0.9 };
      paintCell(cell, lane[i]);
      if (drums && lane[i]) auditionDrum(li);
      changed(false);
    };
    lanes.forEach((lane, li) => {
      if (drums) grid.appendChild(h('span', 'lanelbl', LANE_SHORT[li]));
      for (let j = 0; j < 16; j++) {
        const i = barView * 16 + j, c = h('div', 'cell' + (j % 4 === 0 ? ' beat' : ''));
        c.dataset.step = i; c.dataset.len = len;
        paintCell(c, lane[i]);
        c.addEventListener('pointerdown', (e) => { e.preventDefault(); paint = !isHit(lane[i]); if (c.hasPointerCapture && c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId); set(c, li, i); });
        c.addEventListener('pointerenter', (e) => { if (paint != null && drums && e.buttons && isHit(lane[i]) !== paint) set(c, li, i); });
        grid.appendChild(c);
      }
    });
    const stop = () => { if (paint != null) { paint = null; changed(true); } };
    grid.addEventListener('pointerup', stop); grid.addEventListener('pointerleave', stop); grid.addEventListener('pointercancel', stop);
    root.appendChild(grid);
  }
  function rollLanes(lanes, s, rng, track) {
    const r = genRhythm(rng, track, lanes[0].length, rng()).lanes;
    lanes.forEach((l, k) => l.forEach((_, i) => { if (rng() < s) l[i] = r[k][i]; }));
  }
  for (const id of ['beat', 'fill', 'comp']) TOOLS[id] = {
    build: (card, root) => gridTool(card, root, card.draft),
    roll(card, s, rng) { rollLanes(card.draft, s, rng, card.target.track); },
  };

  /* ---------- bars over the steps that have notes: accents and locks ---------- */
  /* items: [{step, get(), set(v)}], one column per hit, never an empty step */
  let laneView = 0, hitPage = 0;
  function hitBars(root, items, len, o = {}) {
    const pages = Math.max(1, Math.ceil(items.length / 16));
    if (hitPage >= pages) hitPage = 0;
    if (pages > 1) { const k = h('div', 'keys'); for (let pg = 0; pg < pages; pg++) cap(k, String(pg + 1), () => { hitPage = pg; refreshTool(); }, { cls: 'sm', lit: pg === hitPage }); root.appendChild(k); }
    const shown = items.slice(hitPage * 16, hitPage * 16 + 16), n = Math.max(shown.length, 4);
    const g = h('div', 'bars'); g.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    const cells = shown.map((it) => { const b = h('div', 'bar', '<i></i><span></span>'); b.dataset.step = it.step; b.dataset.len = len; g.appendChild(b); return b; });
    const paint = () => cells.forEach((b, j) => {
      const v = shown[j].get();
      b.classList.toggle('unset', v == null);
      b.firstChild.style.height = (v == null ? 50 : v * 100) + '%';
      b.lastChild.textContent = (shown[j].step % 16) + 1;
    });
    let id = null, lastTap = { j: -1, t: 0 };
    const col = (e) => { const r = g.getBoundingClientRect(); return { j: Math.floor((e.clientX - r.left) / r.width * n), v: clamp(1 - (e.clientY - r.top) / r.height, 0.02, 1) }; };
    const at = (e) => { const { j, v } = col(e); if (!shown[j]) return; shown[j].set(v); paint(); changed(false); };
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault(); id = e.pointerId; try { g.setPointerCapture(id); } catch (_) {}
      const { j } = col(e), t = performance.now();
      if (o.clearable && shown[j] && lastTap.j === j && t - lastTap.t < 320) { shown[j].set(null); paint(); changed(true); id = null; return; }
      lastTap = { j, t }; at(e);
    });
    g.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
    paint(); root.appendChild(g);
  }
  TOOLS.accents = {
    build(card, root) {
      const d = card.draft, has = (l) => l.some((v) => v != null);
      if (!has(d[laneView] || [])) laneView = d.findIndex(has);
      const k = h('div', 'keys');
      d.forEach((l, li) => { if (has(l)) cap(k, DRUM_LANES[li], () => { laneView = li; hitPage = 0; refreshTool(); }, { cls: 'sm', lit: li === laneView }); });
      if (k.children.length > 1) root.appendChild(k);
      const lane = d[laneView], items = [];
      lane.forEach((v, i) => { if (v != null) items.push({ step: i, get: () => lane[i], set: (x) => { lane[i] = x; } }); });
      hitBars(root, items, lane.length);
    },
    roll(card, s, rng) { for (const l of card.draft) l.forEach((v, i) => { if (v != null) l[i] = clamp(lerp(v, 0.2 + rng() * 0.8, s), 0.05, 1); }); },
  };
  TOOLS.locks = {
    build(card, root) {
      const d = card.draft, items = [];
      d.forEach((v, i) => { if (v !== false) items.push({ step: i, get: () => d[i], set: (x) => { d[i] = x; } }); });
      hitBars(root, items, d.length, { clearable: true });
    },
    roll(card, s, rng) { card.draft.forEach((v, i) => { if (v !== false && rng() < s) card.draft[i] = rng(); }); },
  };

  /* ---------- the roll: bassline and melody, timing and pitch together ---------- */
  /* A column per step, a row per pitch, and a rest row at the bottom. Touch
     a column to put a note there (drag up and down to choose it); touch a
     note without moving to remove it; the rest row stops a held note. */
  const BASS_ROWS = ['5', 'R', '3', '5', 'R', '3', '5'];
  function rollTool(card, root) {
    const bass = card.target.track === 'bass', cells = card.draft, len = cells.length;
    barKeys(root, len / 16);
    const rows = bass ? BASS_LADDER.length : MEL_HI - MEL_LO + 1, R = rows + 1; // + the rest row
    const rowOf = (n) => (bass ? Math.max(0, BASS_LADDER.findIndex((x) => x.c === n.c && x.o === (n.o || 0))) : clamp(n.s - MEL_LO, 0, rows - 1));
    const noteAt = (r) => (bass ? clone(BASS_LADDER[r]) : { s: r + MEL_LO });
    const wrap = h('div', 'rollwrap'), gut = h('div', 'rollgut'), roll = h('div', 'roll');
    roll.style.setProperty('--rows', R);
    for (let r = rows - 1; r >= 0; r--) {
      const home = bass ? BASS_LADDER[r].c === 0 : ((r + MEL_LO) % 7 + 7) % 7 === 0;
      gut.appendChild(h('span', home ? 'home' : '', bass ? BASS_ROWS[r] : NOTE_NAMES[((degreeMidi(song.key, song.scale, r + MEL_LO) % 12) + 12) % 12]));
      const line = h('i', 'rowline' + (home ? ' home' : '')); line.style.bottom = ((r + 1) / R * 100) + '%'; line.style.height = (100 / R) + '%'; roll.appendChild(line);
    }
    gut.appendChild(h('span', 'rest', '–'));
    for (let j = 0; j < 16; j++) { const c = h('i', 'colline' + (j % 4 === 0 ? ' beat' : '')); c.style.left = (j / 16 * 100) + '%'; c.dataset.step = barView * 16 + j; c.dataset.len = len; roll.appendChild(c); }
    const layer = h('div', 'rollnotes'); roll.appendChild(layer);
    const paint = () => {
      layer.innerHTML = '';
      for (let j = 0; j < 16; j++) {
        const i = barView * 16 + j, c = cells[i];
        if (!c) continue;
        if (c.r) { const b = h('b', 'restmark'); b.style.left = (j / 16 * 100) + '%'; layer.appendChild(b); continue; }
        let end = i + 1; while (end < len && end < (barView + 1) * 16 && !cells[end]) end++;
        const r = rowOf(c.n), tail = h('u'), b = h('b');
        tail.style.left = b.style.left = (j / 16 * 100) + '%'; tail.style.bottom = b.style.bottom = ((r + 1) / R * 100) + '%';
        tail.style.width = ((end - i) / 16 * 100) + '%';
        layer.appendChild(tail); layer.appendChild(b);
      }
    };
    const sec = section(song, card.target.section), base = TRACK_BASE[card.target.track] + 12 * (song.tracks[card.target.track].sound.oct || 0);
    let drag = null;
    const where = (e) => { const b = roll.getBoundingClientRect(); return { j: clamp(Math.floor((e.clientX - b.left) / b.width * 16), 0, 15), r: clamp(Math.floor((1 - (e.clientY - b.top) / b.height) * R), 0, R - 1) - 1 }; };
    const put = (i, r) => {
      const cur = cells[i];
      cells[i] = Object.assign(isHit(cur) ? cur : { v: 0.85 }, { n: noteAt(r) });
      paint(); changed(false);
      auditionNote(card.target.track, noteMidi(song, cells[i].n, chordAt(sec, i), base));
    };
    roll.addEventListener('pointerdown', (e) => {
      e.preventDefault(); try { roll.setPointerCapture(e.pointerId); } catch (_) {}
      const { j, r } = where(e), i = barView * 16 + j, cur = cells[i];
      drag = { id: e.pointerId, i, r, remove: false };
      if (r < 0) { cells[i] = cur && cur.r ? null : { r: 1 }; drag.id = null; paint(); changed(true); return; }
      if (isHit(cur) && rowOf(cur.n) === r) drag.remove = true; else put(i, r);
    });
    roll.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const { r } = where(e);
      if (r < 0 || r === drag.r) return;
      drag.r = r; drag.remove = false; put(drag.i, r);
    });
    const end = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      if (drag.remove && e.type === 'pointerup') { cells[drag.i] = null; paint(); }
      drag = null; changed(true);
    };
    roll.addEventListener('pointerup', end); roll.addEventListener('pointercancel', end);
    wrap.appendChild(gut); wrap.appendChild(roll); root.appendChild(wrap);
    paint();
  }
  for (const id of ['bassline', 'melody']) TOOLS[id] = {
    build: rollTool,
    roll(card, s, rng) {
      const t = card.target.track, g = genCells(rng, t, card.draft.length, rng(), false), hadHits = card.draft.some(isHit);
      card.draft.forEach((c, i) => {
        if (rng() >= s) return;
        if (!hadHits || rng() < s * 0.5) card.draft[i] = g[i]; // stronger rolls move the rhythm too
        else if (isHit(c) && g.some(isHit)) c.n = clone(g.filter(isHit)[Math.floor(rng() * g.filter(isHit).length)].n);
      });
    },
  };

  /* ---------- ties and slides: one key per note ---------- */
  const TIE_ICON = ['<svg viewBox="0 0 24 24" width="20" height="20"><circle cx="12" cy="12" r="3.5" fill="currentColor"/></svg>', '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M3 15c4-7 14-7 18 0" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>', '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 18L20 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>'];
  TOOLS.ties = {
    build(card, root) {
      const d = card.draft, hits = []; d.forEach((v, i) => { if (v != null) hits.push(i); });
      const pages = Math.ceil(hits.length / 16); if (hitPage >= pages) hitPage = 0;
      if (pages > 1) { const k = h('div', 'keys'); for (let pg = 0; pg < pages; pg++) cap(k, String(pg + 1), () => { hitPage = pg; refreshTool(); }, { cls: 'sm', lit: pg === hitPage }); root.appendChild(k); }
      const g = h('div', 'tiegrid');
      hits.slice(hitPage * 16, hitPage * 16 + 16).forEach((i, k) => {
        const first = hitPage === 0 && k === 0;
        const b = cap(g, TIE_ICON[d[i]], () => { d[i] = (d[i] + 1) % 3; b.innerHTML = TIE_ICON[d[i]]; b.classList.toggle('lit', d[i] > 0); changed(true); }, { lit: d[i] > 0, disabled: first, label: 'Note ' + (k + 1) });
        b.dataset.step = i; b.dataset.len = d.length;
      });
      root.appendChild(g);
    },
    roll(card, s, rng) { let first = true; card.draft.forEach((v, i) => { if (v == null) return; if (first) { first = false; return; } if (rng() < s * 0.7) card.draft[i] = rng() < 0.4 ? 0 : rng() < 0.6 ? 1 : 2; }); },
  };

  /* ---------- chords ---------- */
  TOOLS.chords = {
    build(card, root) {
      if (card.kind === 'pick') return pickTool((o) => `<span class="mono" style="font-size:15px;line-height:1.25">${shapeLabel(song, o.chords)}</span>`)(card, root);
      const d = card.draft;
      const k = h('div', 'keys');
      for (const n of [1, 2, 4]) cap(k, String(n), () => { while (d.length < n) d.push(clone(d[d.length % d.length])); d.length = n; refreshTool(); changed(true); }, { cls: 'sm', lit: d.length === n, label: n + ' chords' });
      root.appendChild(k);
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', d.length); g.style.maxWidth = (d.length * 96) + 'px';
      const SH = Object.keys(SHAPES);
      d.forEach((ch) => {
        const col = h('div', 'chordcol');
        const name = h('div', 'chip big', chordName(song, ch));
        col.appendChild(name);
        const upd = () => { name.textContent = chordName(song, ch); changed(false); };
        knob(col, { label: 'Root', value: ((ch.d % 7) + 7) % 7, min: 0, max: 6, step: 1, fmt: (v) => ROMAN[v], onInput: (v) => { ch.d = v; upd(); }, onEnd: () => changed(true) });
        knob(col, { label: 'Shape', value: SH.indexOf(ch.shape), min: 0, max: SH.length - 1, step: 1, fmt: (v) => SHAPE_LABEL[SH[v]] || 'triad', onInput: (v) => { ch.shape = SH[v]; upd(); }, onEnd: () => changed(true) });
        g.appendChild(col);
      });
      root.appendChild(g);
    },
    roll(card, s, rng) { if (card.kind !== 'make') return; const p = genProgression(rng, song).chords; card.draft.forEach((c, i) => { if (rng() < s) card.draft[i] = p[i % p.length]; }); },
  };
  TOOLS.key = { build: pickTool((o) => `${NOTE_NAMES[o.key]}<small>${SCALE_NAMES[o.scale]}</small>`) };
  let taps = [];
  TOOLS.tempo = {
    build: pickTool((o) => `<span class="mono" style="font-size:24px">${o.bpm}</span>`, {
      foot: (card) => {
        const k = h('div', 'keys');
        const b = cap(k, '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-2.5a1.5 1.5 0 0 1 3 0V12m0-1.5a1.5 1.5 0 0 1 3 0v4.5a6 6 0 0 1-6 6h-.5a6 6 0 0 1-5-2.7L3.8 15a1.5 1.5 0 0 1 2.4-1.8L8 15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>', () => {
          const t = performance.now(); taps = taps.filter((x) => t - x < 2500); taps.push(t);
          if (taps.length >= 3) { const gaps = taps.slice(1).map((x, i) => x - taps[i]), bpm = 60000 / (gaps.reduce((a, c) => a + c, 0) / gaps.length); card.result = { tap: Math.round(clamp(bpm, 60, 200)) }; b.innerHTML = `<b class="mono" style="font-size:15px">${card.result.tap}</b>`; b.classList.add('lit'); toolEl.querySelectorAll('.opt').forEach((x) => x.classList.remove('lit')); changed(true); }
        }, { label: 'Tap tempo' });
        b.style.minWidth = '88px'; b.style.height = '48px';
        return k;
      },
    }),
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
    roll(card, s, rng) { card.draft = genName(rng); },
  };

  /* ---------- variation: which tracks play in the section's second version ---------- */
  const clipName = (id) => id.replace("'", '′');
  TOOLS.variation = {
    build(card, root) {
      const d = card.draft, s = section(song, card.target.section);
      const k = h('div', 'mutekeys');
      for (const t of LIVE) {
        const has = hasPattern(s.patterns[t]);
        const b = cap(k, `<b>${TRACK_NAMES[t]}</b><i></i>`, () => { d.mutes[t] = !d.mutes[t]; b.classList.toggle('lit', !d.mutes[t]); b.classList.toggle('muted', !!d.mutes[t]); changed(true); }, { lit: has && !d.mutes[t], disabled: !has, cls: d.mutes[t] ? 'muted' : '', label: TRACK_NAMES[t] });
      }
      root.appendChild(k);
    },
    roll(card, s, rng) {
      const sec = section(song, card.target.section), live = LIVE.filter((t) => hasPattern(sec.patterns[t]));
      for (const t of live) if (rng() < s * 0.6) card.draft.mutes[t] = !card.draft.mutes[t];
      if (live.every((t) => card.draft.mutes[t])) card.draft.mutes[live[Math.floor(rng() * live.length)]] = false;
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
        const b = h('div', 'clip cap' + (id.length > 1 ? ' alt' : ''), clipName(id)); b.dataset.i = i;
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
    roll(card, s, rng) { const ids = clips(song), n = clamp(card.draft.length + Math.round((rng() * 2 - 1) * s * 3), 3, 12), out = []; for (let i = 0; i < n; i++) out.push(i < card.draft.length && rng() > s ? card.draft[i] : ids[Math.floor(rng() * ids.length)]); card.draft = out; },
  };
  TOOLS.lfo = {
    build(card, root) {
      const d = card.draft;
      const k = h('div', 'keys');
      for (const sh of LFO_SHAPES) cap(k, lfoIcon(sh), (b) => { d.shape = sh; for (const x of k.children) x.classList.toggle('lit', x === b); changed(true); }, { cls: 'sm', lit: d.shape === sh, label: sh });
      root.appendChild(k);
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 2); g.style.maxWidth = '260px'; g.style.setProperty('--kd', '84px');
      knob(g, { label: 'Rate', value: d.rate, min: 0, max: LFO_RATES.length - 1, step: 1, fmt: (v) => { const r = LFO_RATES[v]; return r < 1 ? `${1 / r} bars` : r === 1 ? '1 bar' : `1/${r}`; }, onInput: (v) => { d.rate = v; changed(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Depth', value: d.depth, onInput: (v) => { d.depth = v; changed(false); }, onEnd: () => changed(true) });
      root.appendChild(g);
    },
    roll(card, s, rng) { const d = card.draft; if (rng() < s) d.shape = LFO_SHAPES[Math.floor(rng() * LFO_SHAPES.length)]; if (rng() < s) d.rate = Math.floor(rng() * LFO_RATES.length); d.depth = clamp(d.depth + (rng() * 2 - 1) * s, 0, 1); },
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
        if (!trackHasMaterial(song, t)) col.classList.add('empty');
        g.appendChild(col);
      }
      root.appendChild(g);
    },
    roll(card, s, rng) { for (const t of LIVE) { const d = card.draft[t]; d.level = clamp(d.level + (rng() * 2 - 1) * s * 0.5, 0.1, 1); d.pan = clamp(d.pan + (rng() * 2 - 1) * s, -1, 1); } },
  };

  /* ==========================================================================
     The card on the table
     ========================================================================== */
  const paramName = (k) => { const d = DESIGN_KNOBS.find((x) => x[0] === k) || DRUM_KNOBS.find((x) => x[0] === k); return d ? d[1] : k; };
  const PART_CARDS = ['beat', 'fill', 'comp', 'bassline', 'melody'];
  const emptyPart = (card) => PART_CARDS.includes(card.task) && Array.isArray(card.draft) && !(card.task === 'bassline' || card.task === 'melody' ? card.draft.some(isHit) : card.draft.some((l) => l.some(isHit)));
  const markDone = () => { const b = cardEl && cardEl.querySelector('#doneBtn'); if (b && song.current) b.disabled = emptyPart(song.current); };
  const ensureDraft = (card) => { if (card.draft === undefined && card.given !== undefined) card.draft = clone(card.given); };
  let cardEl = null, toolEl = null;
  /* what the card is about, in the player's words: the track, the part, the section */
  function subLine(card) {
    const t = card.target, tr = t.track ? TRACK_NAMES[t.track] : null, sec = t.section ? 'Section ' + t.section : null;
    const bits = {
      tempo: ['Song'], key: ['Song'], swing: ['Song'], name: ['Song'], order: ['Song', 'arrange the clips'], levels: ['Mix', 'level and pan'],
      kick: ['Drums', 'sound'], snare: ['Drums', 'sound'], hats: ['Drums', 'sound'], perc: ['Drums', 'sound'],
      sound: [tr, 'sound'], fx: [tr, 'add one'], beat: [tr, sec], comp: [tr, 'rhythm', sec], fill: [tr, 'last bar', sec],
      accents: [tr, 'velocity', sec], chords: [sec], bassline: [tr, sec], melody: [tr, sec], ties: [tr, 'tie or slide', sec],
      variation: [sec, 'mute tracks'], lfo: [tr, paramName(card.draft && card.draft.param)], locks: [tr, paramName(card.param), sec],
    }[card.task] || [tr, sec];
    return bits.filter(Boolean).map((b) => `<i>${b}</i>`).join(' · ');
  }
  const cardClip = (card) => (card.task === 'variation' ? card.target.section + "'" : card.target.section || null);
  function showCard(anim) {
    const card = song.current, table = $('#table');
    if (!card) { table.innerHTML = ''; cardEl = toolEl = null; renderHeader(); renderStrip(); return; }
    ensureDraft(card);
    barView = 0; hitPage = 0;
    const t = TASKS[card.task];
    const el = h('div', 'card' + (song.mode === 'run' ? ' run' : ''));
    el.style.setProperty('--cc', catColor(t.cat));
    el.innerHTML = `<span class="corner">${glyph(t.cat, 26)}</span><span class="corner r">${glyph(t.cat, 26)}</span>
      <div class="title"><h2>${t.name}</h2><div class="target">${subLine(card)}</div></div>
      <div class="timer"><i></i></div><div class="tool"></div>
      <div class="cardfoot"><div class="dicefield"></div>
        <button class="cap" id="skipBtn" type="button" aria-label="Skip: leave this as it is" title="Skip"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 6l8 6-8 6zM14 6l5 6-5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg></button>
        <button class="cap" id="doneBtn" type="button" aria-label="Done" title="Done"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>`;
    table.innerHTML = ''; table.appendChild(el);
    cardEl = el; toolEl = el.querySelector('.tool');
    const tool = TOOLS[card.task];
    const die = dieSlider(el.querySelector('.dicefield'), (s, rng) => tool.roll && tool.roll(card, s, rng));
    if (!tool.roll || (card.task === 'chords' && card.kind === 'pick')) die.classList.add('hidden');
    el.querySelector('#doneBtn').addEventListener('click', finish);
    el.querySelector('#skipBtn').addEventListener('click', skipCard);
    refreshTool(); markDone();
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
    renderHeader(); renderStrip(); replan(true);
  }
  function refreshTool() {
    const card = song.current; if (!card || !toolEl) return;
    toolEl.innerHTML = '';
    TOOLS[card.task].build(card, toolEl);
  }
  /* every edit: hear it (on the card's own section), save it */
  function changed(commit) {
    const card = song.current;
    if (card && card.draft !== undefined && card.draft !== null) card.result = Object.assign({}, card.result, { draft: card.draft });
    markDone();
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
      if (!song.ended) deal(song);
      save();
      showCard(true);
      if (song.ended) showEnd();
    };
    if (cardEl && !reduceMotion) { cardEl.classList.add('leaving'); setTimeout(next, 240); } else next();
  }
  const finish = () => song.current && emptyPart(song.current) ? skipCard() : leave((card) => { if (card.draft !== undefined && card.draft !== null && card.result && card.result.pick == null) card.result.draft = card.draft; complete(song, card.result || (card.draft != null ? { draft: card.draft } : {})); });
  const skipCard = () => leave(() => skip(song));

  /* ---------- header and strip ---------- */
  function renderHeader() {
    $('#tempoOut b').textContent = song.tempo;
    $('#swingOut b').textContent = song.swing;
    const card = song.current;
    $('#tempoOut').classList.toggle('open', !!card && card.task === 'tempo');
    $('#swingOut').classList.toggle('open', !!card && card.task === 'swing');
    $('#helperCount').textContent = '×' + song.helpers;
    $('#passBtn').disabled = $('#rerollBtn').disabled = song.helpers < 1 || !card;
    $('#doneMark').classList.toggle('on', !!song.done);
  }
  function pathCards(into, withCurrent) {
    into.innerHTML = '';
    const list = song.history.map((x) => ({ cat: x.cat, off: x.passed || x.skipped }));
    if (withCurrent && song.current) list.push({ cat: TASKS[song.current.task].cat, cur: true });
    const room = withCurrent ? Math.max(8, Math.floor((into.clientWidth || 400) / 18)) : list.length;
    for (const x of list.slice(-room)) {
      const c = h('span', 'pc' + (x.off ? ' passed' : '') + (x.cur ? ' cur' : ''), glyph(x.cat, 11));
      c.style.setProperty('--cc', catColor(x.cat));
      into.appendChild(c);
    }
  }
  /* what the loop plays: the card's own clip, unless another is being listened to */
  function listenIds(pv) {
    const ok = clips(pv);
    if (listen && ok.includes(listen)) return [listen];
    const card = pv.current;
    if (card) {
      if (card.task === 'order') return pv.order;
      const c = cardClip(card);
      if (c && ok.includes(c)) return [c];
      if (c && ok.includes(c[0])) return [c[0]];
    }
    const last = [...song.history].reverse().find((x) => x.target && x.target.section && section(pv, x.target.section));
    return [last ? last.target.section : 'A'];
  }
  /* mute and solo are for listening only: they are not saved and don't change the export */
  const mon = { mute: {}, solo: {} };
  const audible = (t) => (LIVE.some((x) => mon.solo[x]) ? !!mon.solo[t] : !mon.mute[t]);
  function renderStrip() {
    const tr = $('#tracks'); tr.innerHTML = '';
    const card = song.current, mine = card ? cardClip(card) : null, pv = song;
    for (const t of LIVE) {
      const c = h('div', 'trk' + (card && card.target.track === t ? ' target' : '') + (trackHasMaterial(song, t) ? ' has' : ''));
      c.appendChild(h('b', null, TRACK_NAMES[t]));
      cap(c, 'M', () => { mon.mute[t] = !mon.mute[t]; replan(false); renderStrip(); }, { cls: 'ms', lit: !!mon.mute[t], label: 'Mute ' + TRACK_NAMES[t] });
      cap(c, 'S', () => { mon.solo[t] = !mon.solo[t]; replan(false); renderStrip(); }, { cls: 'ms', lit: !!mon.solo[t], label: 'Solo ' + TRACK_NAMES[t] });
      tr.appendChild(c);
    }
    const secs = $('#secs'); secs.innerHTML = '';
    const now = listenIds(previewSong());
    for (const id of clips(pv)) {
      const s = section(song, id[0]), alt = id.length > 1;
      const isMine = mine === id || (mine && mine.length > 1 && !clips(pv).includes(mine) && mine[0] === id);
      const b = h('div', 'sec' + (isMine ? ' target' : '') + (now.length === 1 && now[0] === id && !isMine ? ' listen' : ''));
      b.appendChild(h('b', null, clipName(id)));
      for (const t of LIVE) b.appendChild(h('i', (hasPattern(s.patterns[t]) ? 'has' : '') + (s.mutes[t] || (alt && s.alt.mutes[t]) ? ' muted' : '')));
      b.addEventListener('click', () => { listen = listen === id || isMine ? null : id; if (!playing) start(); else replan(true); renderStrip(); });
      secs.appendChild(b);
    }
    pathCards($('#path'), true);
  }

  /* ==========================================================================
     Sound: the preview is the song with the current card's draft applied
     (committing it to a copy), so the loop always plays what Done would keep
     ========================================================================== */
  function resultOf(card) { return card.result || (card.draft != null ? { draft: card.draft } : {}); }
  function previewSong() {
    const pv = clone(song), card = pv.current;
    if (card) {
      try {
        if (card.task === 'variation') { const s = section(pv, card.target.section); s.alt = { mutes: Object.assign({}, (card.draft || card.given).mutes) }; } // heard even with nothing muted
        else TASKS[card.task].commit(pv, card, resultOf(card));
      } catch (e) { /* half-made draft: hear the song as it is */ }
    }
    return pv;
  }
  const sched = { timer: 0, t0: 0, done: 0, plan: null, len: 1 };
  function ensureAudio() {
    if (!actx) { actx = new (window.AudioContext || window.webkitAudioContext)(); engine = new Engine(actx, song); }
    if (actx.state === 'suspended') actx.resume();
  }
  function replan(restart) {
    if (!actx) return;
    const pv = previewSong();
    engine.rebuild(pv);
    for (const t of TRACK_IDS) engine.set(t, audible(t) ? pv.tracks[t].level : 0, pv.tracks[t].pan);
    const plan = planSong(pv, { sections: listenIds(pv) });
    if (playing && (restart || Math.abs(plan.length - sched.len) > 1e-6)) { sched.t0 = sched.t0 + sched.done; sched.done = 0; }
    sched.plan = plan; sched.len = plan.length || stepDur(pv.tempo) * SECTION_STEPS;
  }
  function tick() {
    if (!playing || !sched.plan) return;
    const horizon = actx.currentTime + 0.14 - sched.t0, L = sched.len;
    if (horizon <= sched.done) return;
    const a = sched.done, b = horizon;
    for (let k = Math.floor(a / L); k * L < b; k++) {
      for (const e of sched.plan.events) {
        const tt = k * L + e.t;
        if (tt >= a && tt < b) engine.play(e, sched.t0 + tt);
      }
    }
    sched.done = b;
  }
  function start() {
    ensureAudio();
    playing = true; $('#play').classList.add('lit');
    engine.master.gain.cancelScheduledValues(actx.currentTime); engine.master.gain.setValueAtTime(0.8, actx.currentTime);
    replan(false);
    sched.t0 = actx.currentTime + 0.06; sched.done = 0;
    clearInterval(sched.timer); sched.timer = setInterval(tick, 25); tick();
    renderStrip();
  }
  function stop() {
    playing = false; $('#play').classList.remove('lit'); clearInterval(sched.timer);
    if (engine) { const g = engine.master.gain, t = actx.currentTime; g.cancelScheduledValues(t); g.setTargetAtTime(0, t, 0.03); g.setValueAtTime(0.8, t + 0.5); }
    renderStrip();
  }
  $('#play').addEventListener('click', () => (playing ? stop() : start()));
  /* hearing a sound while shaping it. If the loop is already playing that
     track, the loop is the audition; otherwise the sound is struck now. */
  function loopPlays(track) {
    if (!playing || !sched.plan || !audible(track)) return false;
    return sched.plan.events.some((e) => e.track === track);
  }
  function auditionDrum(lane) {
    ensureAudio();
    const pv = previewSong();
    engine.rebuild(pv);
    playDrum(actx, engine.chans.drums.input, engine.noise, lane, soundAt(pv.tracks.drums, lane, null, 0), 0.9, actx.currentTime + 0.01);
  }
  function auditionNote(track, midi) {
    ensureAudio();
    if (loopPlays(track)) return;
    const pv = previewSong();
    engine.play({ track, P: soundAt(pv.tracks[track], 0, null, 0), midi: Array.isArray(midi) ? midi : [midi], v: 0.85, dur: 0.3, tempo: pv.tempo }, actx.currentTime + 0.01);
  }
  function auditionSynth(track, force) {
    ensureAudio();
    if (!force && loopPlays(track)) return;
    const pv = previewSong(), sec = section(pv, listenIds(pv)[0][0]), ch = chordAt(sec, 0), base = TRACK_BASE[track] + 12 * (pv.tracks[track].sound.oct || 0);
    engine.rebuild(pv);
    engine.play({ track, P: soundAt(pv.tracks[track], 0, null, 0), midi: track === 'chords' ? chordMidi(pv, ch, base) : [noteMidi(pv, { c: 0 }, ch, base)], v: 0.85, dur: 0.45, tempo: pv.tempo }, actx.currentTime + 0.01);
  }
  let auditionAt = 0;
  function autoAudition(track, lane) {
    const t = performance.now();
    if (t - auditionAt < 170 || loopPlays(track)) return;
    auditionAt = t;
    if (track === 'drums') auditionDrum(lane); else auditionSynth(track);
  }

  /* ---------- the playhead on step grids ---------- */
  function frame() {
    requestAnimationFrame(frame);
    if (!toolEl) return;
    const cells = toolEl.querySelectorAll('[data-step]');
    if (!cells.length) return;
    let step = -1;
    const card = song.current;
    if (playing && actx && sched.plan && !listen && card && card.task !== 'order') {
      const pos = actx.currentTime - sched.t0;
      if (pos >= 0) step = Math.floor((pos % sched.len) / stepDur(song.tempo));
    }
    for (const c of cells) c.classList.toggle('now', step >= 0 && +c.dataset.step === step % (+c.dataset.len || 16));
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
  $('#endExport').addEventListener('click', exportSong);

  /* ---------- helpers, timer, menu ---------- */
  $('#passBtn').addEventListener('click', () => {
    if (!song.current || song.helpers < 1 || finishing) return;
    finishing = true;
    const go = () => { finishing = false; pass(song); listen = null; save(true); showCard(true); };
    if (cardEl && !reduceMotion) { cardEl.classList.add('leaving'); setTimeout(go, 240); } else go();
  });
  $('#rerollBtn').addEventListener('click', () => {
    if (!reroll(song)) return;
    delete song.current.draft; save(true); showCard(true);
  });
  setInterval(() => {
    const card = song && song.current;
    if (!card || document.hidden || finishing) return;
    card.secs = (card.secs || 0) + 0.25;
    if (song.mode === 'run' && cardEl) {
      const left = clamp(1 - card.secs / song.run.secs, 0, 1);
      cardEl.querySelector('.timer i').style.transform = `scaleX(${left})`;
      if (left <= 0) finish();
    }
    if (Math.round(card.secs * 4) % 20 === 0) save();
  }, 250);
  function newSong2(mode) {
    stop();
    song = newSong((Math.random() * 4294967295) >>> 0, mode);
    song.created = Date.now();
    listen = null; mon.mute = {}; mon.solo = {};
    deal(song); save(true);
    $('#menu').classList.remove('open'); $('#endSheet').classList.remove('open');
    showCard(true);
  }
  function showEnd() {
    $('#endName').textContent = song.name || 'Mono';
    pathCards($('#endPath'), false);
    $('#endMore').style.display = song.done ? 'none' : '';
    $('#endSheet').classList.add('open');
  }
  $('#menuBtn').addEventListener('click', () => $('#menu').classList.add('open'));
  $('#menu').addEventListener('click', (e) => { if (e.target.id === 'menu') $('#menu').classList.remove('open'); });
  $('#endSheet').addEventListener('click', (e) => { if (e.target.id === 'endSheet') $('#endSheet').classList.remove('open'); });
  $('#newOpen').addEventListener('click', () => newSong2('open'));
  $('#newRun').addEventListener('click', () => newSong2('run'));
  $('#endAgain').addEventListener('click', () => newSong2(song.mode === 'run' ? 'run' : 'open'));
  $('#endMore').addEventListener('click', () => {
    song.mode = 'open'; song.ended = false; song.run = null; $('#endSheet').classList.remove('open');
    deal(song); save(true); showCard(true);
    if (song.ended) showEnd();
  });
  $('#doneMark').addEventListener('click', showEnd);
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
    if (song.ended) showEnd();
    requestAnimationFrame(frame);
    window.__mono = { get song() { return song; }, finish, skipCard, previewSong, exportSong, mon }; // for tests
  })();
})();

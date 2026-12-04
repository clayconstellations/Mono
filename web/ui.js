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
  const TRACK_SHORT = { drums: 'D', bass: 'B', chords: 'C', lead: 'L', resample: 'R' };

  /* ==========================================================================
     State, saving and resuming. The song lives in the artifact's per-viewer
     database when there is one, otherwise in this browser; every change is
     saved, mid-card included.
     ========================================================================== */
  const SAVE_KEY = 'mono.song';
  let song = null, actx = null, engine = null, playing = false, listen = null, solo = null;
  const store = { col: null };
  async function initStore() {
    try {
      if (window.claude && window.claude.use) {
        const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
        const uid = db && user ? await user.id() : null;
        if (uid) {
          store.col = db.collection('data/users/' + uid);
          const d = await store.col.doc('song').get();
          if (d.exists && d.data().text) return deserialize(d.data().text);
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
  const pickTool = (labels, opts = {}) => (card, root) => {
    if (opts.head) root.appendChild(opts.head(card));
    const grid = h('div', 'opts' + (card.options.length === 2 ? ' two' : ''));
    card.options.forEach((o, i) => {
      const b = cap(grid, labels(o, i, card), () => { card.result = { pick: i }; for (const x of grid.children) x.classList.toggle('lit', x === b); changed(true); if (opts.onPick) opts.onPick(card, i); }, { cls: 'opt', lit: card.result && card.result.pick === i });
      if (o.wild) b.insertAdjacentHTML('beforeend', '<i class="wild"></i>');
    });
    root.appendChild(grid);
    if (opts.foot) root.appendChild(opts.foot(card));
  };
  const chip = (text) => h('div', 'chip', text);
  const shapeLabel = (song2, chs) => chs.map((c) => chordName(song2, c)).join(' ');
  const TOOLS = {};
  TOOLS.sound = { build: pickTool((o) => `${oscIcon(o.sound.osc, 26)}${meters([o.traits.bright, o.traits.complex || 0, o.traits.energy])}`) };
  TOOLS.kit = {
    build(card, root) {
      if (card.kind === 'pick') return pickTool((o) => `${glyph('rhythm', 24)}${meters([o.traits.bright, o.traits.energy, o.kit.style])}`)(card, root);
      knobTool(card, root, () => card.draft.voices[card.focus], [['tune', 'Tune'], ['decay', 'Decay'], ['tone', 'Tone'], ['drive', 'Drive']], { cols: 4, head: () => {
        const k = h('div', 'keys');
        DRUM_LANES.forEach((n, i) => cap(k, LANE_SHORT[i], () => auditionDrum(i), { cls: 'sm', lit: i === card.focus, disabled: i !== card.focus, label: n }));
        return k;
      } });
    },
    roll(card, s, rng) { if (card.kind === 'shape') card.draft = mutateKit(rng, card.draft, s * 0.8, card.focus); },
  };
  TOOLS.fx = {
    build: pickTool((o, i, card) => (card.target.variant === 'where' ? `${TRACK_NAMES[o.track]}` : `${FX_NAMES[o.type]}<small>${Math.round(o.a * 100)} · ${Math.round(o.mix * 100)}</small>`), {
      head: (card) => (card.target.variant === 'where' ? chip(FX_NAMES[card.given.type]) : h('div')),
    }),
  };
  TOOLS.fxedit = {
    build(card, root) {
      const t = card.draft.type, names = FX_KNOBS[t];
      knobTool(card, root, () => card.draft, [['a', names[0]], ['b', names[1]], ['mix', 'Mix']].filter((k) => k[1] !== '—'), { cols: 3, head: () => chip(FX_NAMES[t]) });
    },
    roll(card, s, rng) { for (const k of ['a', 'b', 'mix']) card.draft[k] = clamp(card.draft[k] + (rng() * 2 - 1) * s, 0, 1); },
  };
  function knobTool(card, root, target, list, o = {}) {
    if (o.head) root.appendChild(o.head());
    const g = h('div', 'knobgrid'); g.style.setProperty('--cols', o.cols || 5); if ((o.cols || 5) <= 4) g.style.setProperty('--kd', '72px');
    for (const [k, label, spec] of list) {
      const sp = spec || {};
      knob(g, { label, value: target()[k], min: sp.min ?? 0, max: sp.max ?? 1, step: sp.step, fmt: sp.fmt, bipolar: sp.bipolar, onInput: (v) => { target()[k] = v; changed(false); }, onEnd: () => changed(true) });
    }
    root.appendChild(g);
  }
  const DESIGN_KNOBS = [
    ['cutoff', 'Cutoff'], ['res', 'Res'], ['fenv', 'Env'], ['drive', 'Drive'], ['sub', 'Sub'],
    ['voices', 'Voices', { min: 1, max: 7, step: 1, fmt: (v) => v }], ['detune', 'Detune'], ['atk', 'Attack'], ['dec', 'Decay'], ['sus', 'Sustain'],
    ['rel', 'Release'], ['glide', 'Glide'], ['wobble', 'Wobble'], ['wobRate', 'Rate', { min: 0.5, max: 6, step: 0.5, fmt: (v) => v }], ['tape', 'Tape'],
  ];
  TOOLS.design = {
    build(card, root) {
      const keys = h('div', 'keys');
      for (const o of OSCS) cap(keys, oscIcon(o), (b) => { card.draft.osc = o; for (const x of keys.children) x.classList.toggle('lit', x === b); changed(true); }, { cls: 'sm', lit: card.draft.osc === o, label: o });
      cap(keys, `<b style="font:700 11px var(--font-mono)">${card.draft.oct > 0 ? '+' : ''}${card.draft.oct}</b>`, (b) => { card.draft.oct = card.draft.oct >= 1 ? -1 : card.draft.oct + 1; b.innerHTML = `<b style="font:700 11px var(--font-mono)">${card.draft.oct > 0 ? '+' : ''}${card.draft.oct}</b>`; changed(true); }, { cls: 'sm', label: 'Octave' });
      root.appendChild(keys);
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 5); g.style.setProperty('--kd', '48px');
      for (const [k, label, sp = {}] of DESIGN_KNOBS) knob(g, { label, value: card.draft[k], min: sp.min ?? 0, max: sp.max ?? 1, step: sp.step, fmt: sp.fmt, onInput: (v) => { card.draft[k] = v; changed(false); }, onEnd: () => changed(true) });
      root.appendChild(g);
    },
    roll(card, s, rng) { card.draft = s > 0.92 ? genSynth(rng, card.target.track) : mutateSynth(rng, card.draft, s); },
  };

  /* ---------- step grids: rhythm and fill ---------- */
  /* Drums: a lane per drum, 16 steps a row. Pitched: Tessera's 4x4 grid of
     a bar; tap cycles hit -> rest -> empty. More than one bar: bar keys. */
  let barView = 0;
  function gridTool(card, root, lanes, o = {}) {
    const len = lanes[0].length, bars = len / 16;
    if (barView >= bars) barView = 0;
    if (bars > 1) {
      const k = h('div', 'keys');
      for (let b = 0; b < bars; b++) cap(k, String(b + 1), () => { barView = b; refreshTool(); }, { cls: 'sm', lit: b === barView, label: 'Bar ' + (b + 1) });
      root.appendChild(k);
    }
    const drums = lanes.length > 1;
    const grid = h('div', 'grid' + (drums ? ' drums' : ''));
    grid.style.gridTemplateColumns = drums ? '14px repeat(16, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))';
    if (!drums) grid.style.maxWidth = '300px';
    let paint = null;
    const set = (cell, li, i) => {
      const lane = lanes[li], cur = lane[i];
      if (drums) lane[i] = paint ? { v: 0.9 } : null;
      else lane[i] = isHit(cur) ? { r: 1 } : cur && cur.r ? null : { v: 0.9 };
      paintCell(cell, lane[i]);
      if (drums && lane[i]) auditionDrum(li);
      changed(false);
    };
    const paintCell = (c, s) => { c.classList.toggle('on', isHit(s)); c.classList.toggle('rest', !!(s && s.r)); };
    lanes.forEach((lane, li) => {
      if (drums) grid.appendChild(h('span', 'lanelbl', LANE_SHORT[li]));
      for (let j = 0; j < 16; j++) {
        const i = barView * 16 + j, c = h('div', 'cell' + (j % 4 === 0 ? ' beat' : ''));
        c.dataset.step = i; c.dataset.len = len;
        if (!drums) c.style.aspectRatio = '1';
        paintCell(c, lane[i]);
        c.addEventListener('pointerdown', (e) => { e.preventDefault(); paint = !isHit(lane[i]); if (c.hasPointerCapture && c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId); set(c, li, i); });
        c.addEventListener('pointerenter', (e) => { if (paint != null && drums && e.buttons) { if (isHit(lane[i]) !== paint) set(c, li, i); } });
        grid.appendChild(c);
      }
    });
    const stop = () => { if (paint != null) { paint = null; changed(true); } };
    grid.addEventListener('pointerup', stop); grid.addEventListener('pointerleave', stop); grid.addEventListener('pointercancel', stop);
    root.appendChild(grid);
  }
  function rollLanes(card, lanes, s, rng, track) {
    const r = genRhythm(rng, track, lanes[0].length, rng()).lanes;
    lanes.forEach((l, k) => l.forEach((_, i) => { if (rng() < s) l[i] = r[k][i]; }));
  }
  TOOLS.rhythm = {
    build: (card, root) => gridTool(card, root, card.draft),
    roll(card, s, rng) { rollLanes(card, card.draft, s, rng, card.target.track); },
  };
  TOOLS.fill = {
    build: (card, root) => gridTool(card, root, card.draft),
    roll(card, s, rng) { rollLanes(card, card.draft, s, rng, card.target.track); },
  };

  /* ---------- bars: accents and parameter locks ---------- */
  let laneView = 0;
  function barsTool(card, root, values, o) {
    // values: array per step: number (set), null (a hit, unset), undefined (no hit)
    const len = values.length, bars = len / 16;
    if (barView >= bars) barView = 0;
    if (o.lanes || bars > 1) {
      const k = h('div', 'keys');
      if (o.lanes) o.lanes.forEach((n, li) => cap(k, LANE_SHORT[li], () => { laneView = li; refreshTool(); }, { cls: 'sm', lit: li === laneView, disabled: !o.laneHas(li), label: n }));
      for (let b = 0; b < bars && bars > 1; b++) cap(k, String(b + 1), () => { barView = b; refreshTool(); }, { cls: 'sm', lit: b === barView, label: 'Bar ' + (b + 1) });
      root.appendChild(k);
    }
    const g = h('div', 'bars'); g.style.gridTemplateColumns = 'repeat(16, minmax(0, 1fr))';
    const cells = [];
    for (let j = 0; j < 16; j++) {
      const i = barView * 16 + j, b = h('div', 'bar', '<i></i>');
      b.dataset.step = i; b.dataset.len = len;
      cells.push(b); g.appendChild(b);
    }
    const paint = () => cells.forEach((b, j) => {
      const v = values[barView * 16 + j];
      b.classList.toggle('off', v === undefined); b.classList.toggle('unset', v === null);
      b.firstChild.style.height = (v == null ? (v === null ? 50 : 0) : v * 100) + '%';
    });
    let id = null, lastTap = { j: -1, t: 0 };
    const at = (e) => {
      const r = g.getBoundingClientRect(), j = clamp(Math.floor((e.clientX - r.left) / r.width * 16), 0, 15), i = barView * 16 + j;
      if (values[i] === undefined) return;
      values[i] = clamp(1 - (e.clientY - r.top) / r.height, 0.02, 1); paint(); o.write(i, values[i]); changed(false);
    };
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault(); id = e.pointerId; try { g.setPointerCapture(id); } catch (_) {}
      const r = g.getBoundingClientRect(), j = clamp(Math.floor((e.clientX - r.left) / r.width * 16), 0, 15), t = performance.now();
      if (o.clearable && lastTap.j === j && t - lastTap.t < 320 && values[barView * 16 + j] !== undefined) { values[barView * 16 + j] = null; o.write(barView * 16 + j, null); paint(); changed(true); id = null; return; }
      lastTap = { j, t }; at(e);
    });
    g.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
    paint(); root.appendChild(g);
  }
  TOOLS.accents = {
    build(card, root) {
      const drums = card.target.track === 'drums', d = card.draft;
      if (drums && !d[laneView].some((v) => v != null)) laneView = d.findIndex((l) => l.some((v) => v != null));
      const li = drums ? laneView : 0, vals = d[li].map((v) => (v == null ? undefined : v));
      barsTool(card, root, vals, { lanes: drums ? DRUM_LANES : null, laneHas: (k) => d[k].some((v) => v != null), write: (i, v) => { d[li][i] = v; } });
    },
    roll(card, s, rng) { for (const l of card.draft) l.forEach((v, i) => { if (v != null) l[i] = clamp(lerp(v, 0.2 + rng() * 0.8, s), 0.05, 1); }); },
  };
  TOOLS.locks = {
    build(card, root) {
      root.appendChild(chip(card.param + (card.target.track === 'drums' ? ' · ' + DRUM_LANES[card.lane] : '')));
      barsTool(card, root, card.draft, { clearable: true, write: (i, v) => { card.draft[i] = v; } });
    },
    roll(card, s, rng) { card.draft.forEach((v, i) => { if (v !== undefined && rng() < s) card.draft[i] = rng(); }); },
  };

  /* ---------- notes: melody (scale degrees) and bassline (chord tones) ---------- */
  const BASS_LADDER = [{ c: 2, o: -1 }, { c: 0, o: 0 }, { c: 1, o: 0 }, { c: 2, o: 0 }, { c: 0, o: 1 }, { c: 1, o: 1 }, { c: 2, o: 1 }];
  const ladderIndex = (n) => { const i = BASS_LADDER.findIndex((x) => x.c === (n.c || 0) && x.o === (n.o || 0)); return i < 0 ? 1 : i; };
  let notePage = 0;
  function hitSteps(card) {
    const p = patternOf(song, card.target.track, card.target.section), lane = hasPattern(p) ? p.lanes[0] : card.rhythm[0];
    const out = []; lane.forEach((s, i) => { if (isHit(s)) out.push(i); });
    return out;
  }
  function notesTool(card, root, kind) {
    const steps = hitSteps(card), notes = card.draft, n = Math.min(steps.length, 32);
    const pages = Math.ceil(n / 16);
    if (notePage >= pages) notePage = 0;
    if (pages > 1) { const k = h('div', 'keys'); for (let pg = 0; pg < pages; pg++) cap(k, String(pg + 1), () => { notePage = pg; refreshTool(); }, { cls: 'sm', lit: pg === notePage }); root.appendChild(k); }
    const lo = kind === 'melody' ? (card.target.track === 'bass' ? -7 : -3) : 0, hi = kind === 'melody' ? (card.target.track === 'bass' ? 4 : 9) : BASS_LADDER.length - 1;
    const cols = Math.min(16, n - notePage * 16);
    const g = h('div', 'notes'); g.style.gridTemplateColumns = `repeat(${Math.max(cols, 4)}, minmax(0, 1fr))`;
    const sec = section(song, card.target.section), base = TRACK_BASE[card.target.track] + 12 * (song.tracks[card.target.track].sound.oct || 0);
    const pos = (k) => (kind === 'melody' ? notes[k].s : ladderIndex(notes[k]));
    const cells = [];
    for (let j = 0; j < cols; j++) {
      const k = notePage * 16 + j, b = h('div', 'bar', '<b></b><span></span>');
      b.dataset.step = steps[k]; b.dataset.len = (patternOf(song, card.target.track, card.target.section) || { len: 16 }).len;
      cells.push(b); g.appendChild(b);
    }
    const paint = () => cells.forEach((b, j) => {
      const k = notePage * 16 + j, v = pos(k), f = (v - lo) / (hi - lo);
      b.firstChild.style.bottom = `calc(${f * 88}% )`;
      const midi = noteMidi(song, notes[k], chordAt(sec, steps[k]), base);
      b.lastChild.textContent = NOTE_NAMES[midi % 12];
    });
    let id = null, lastK = -1;
    const at = (e) => {
      const r = g.getBoundingClientRect(), j = clamp(Math.floor((e.clientX - r.left) / r.width * Math.max(cols, 4)), 0, cols - 1), k = notePage * 16 + j;
      const v = Math.round(lo + clamp(1 - (e.clientY - r.top) / r.height, 0, 1) * (hi - lo));
      if (pos(k) === v && k === lastK) return;
      notes[k] = kind === 'melody' ? { s: v } : clone(BASS_LADDER[v]);
      lastK = k; paint(); changed(false);
      auditionNote(card.target.track, noteMidi(song, notes[k], chordAt(sec, steps[k]), base));
    };
    g.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; lastK = -1; try { g.setPointerCapture(id); } catch (_) {} at(e); });
    g.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
    paint(); root.appendChild(g);
  }
  TOOLS.melody = {
    build: (card, root) => notesTool(card, root, 'melody'),
    roll(card, s, rng) { const m = genMelody(rng, card.draft.length, card.target.track === 'bass' ? { lo: -7, hi: 4 } : {}); card.draft.forEach((_, i) => { if (rng() < s) card.draft[i] = m[i]; }); },
  };
  TOOLS.bassline = {
    build: (card, root) => notesTool(card, root, 'bass'),
    roll(card, s, rng) { const m = genBassNotes(rng, card.draft.length); card.draft.forEach((_, i) => { if (rng() < s) card.draft[i] = m[i]; }); },
  };

  /* ---------- ties and slides ---------- */
  const TIE_ICON = ['', '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M3 15c4-6 14-6 18 0" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>', '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 18L20 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'];
  TOOLS.ties = {
    build(card, root) {
      const d = card.draft, len = d.length, bars = len / 16;
      if (barView >= bars) barView = 0;
      if (bars > 1) { const k = h('div', 'keys'); for (let b = 0; b < bars; b++) cap(k, String(b + 1), () => { barView = b; refreshTool(); }, { cls: 'sm', lit: b === barView }); root.appendChild(k); }
      const g = h('div', 'grid'); g.style.gridTemplateColumns = 'repeat(4, minmax(0, 1fr))'; g.style.maxWidth = '300px';
      for (let j = 0; j < 16; j++) {
        const i = barView * 16 + j, c = h('div', 'cell');
        c.style.aspectRatio = '1'; c.style.display = 'grid'; c.style.placeItems = 'center';
        c.dataset.step = i; c.dataset.len = len;
        const paint = () => { c.classList.toggle('on', d[i] != null); c.innerHTML = d[i] ? TIE_ICON[d[i]] : ''; c.style.color = 'var(--face)'; };
        if (d[i] == null) c.style.opacity = '.35';
        else c.addEventListener('pointerdown', (e) => { e.preventDefault(); d[i] = (d[i] + 1) % 3; paint(); changed(true); });
        paint(); g.appendChild(c);
      }
      root.appendChild(g);
    },
    roll(card, s, rng) { card.draft.forEach((v, i) => { if (v != null && rng() < s * 0.6) card.draft[i] = rng() < 0.6 ? 1 : 2; }); },
  };

  /* ---------- chords ---------- */
  TOOLS.chords = {
    build(card, root) {
      if (card.kind === 'pick') return pickTool((o) => `<span style="font:700 15px/1.2 var(--font-mono)">${shapeLabel(song, o.chords)}</span>${meters([o.traits.complex])}`)(card, root);
      const d = card.draft;
      const k = h('div', 'keys');
      for (const n of [1, 2, 4]) cap(k, String(n), () => { while (d.length < n) d.push(clone(d[d.length % d.length])); d.length = n; refreshTool(); changed(true); }, { cls: 'sm', lit: d.length === n });
      root.appendChild(k);
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', d.length); g.style.setProperty('--kd', '44px'); g.style.maxWidth = (d.length * 90) + 'px';
      const SH = Object.keys(SHAPES);
      d.forEach((ch, i) => {
        const col = h('div'); col.style.display = 'grid'; col.style.gap = '8px'; col.style.justifyItems = 'center';
        const name = h('div', 'chip', chordName(song, ch)); name.style.color = 'var(--ink)'; name.style.fontSize = '16px';
        col.appendChild(name);
        const upd = () => { name.textContent = chordName(song, ch); changed(false); };
        knob(col, { label: 'Root', value: ((ch.d % 7) + 7) % 7, min: 0, max: 6, step: 1, fmt: (v) => ROMAN[v], onInput: (v) => { ch.d = v; upd(); }, onEnd: () => changed(true) });
        knob(col, { label: 'Shape', value: SH.indexOf(ch.shape), min: 0, max: SH.length - 1, step: 1, fmt: (v) => SHAPE_LABEL[SH[v]] || 'maj', onInput: (v) => { ch.shape = SH[v]; upd(); }, onEnd: () => changed(true) });
        g.appendChild(col);
      });
      root.appendChild(g);
    },
    roll(card, s, rng) { if (card.kind !== 'make') return; const p = genProgression(rng, song).chords; card.draft.forEach((c, i) => { if (rng() < s) card.draft[i] = p[i % p.length]; }); },
  };
  TOOLS.key = { build: pickTool((o) => `${NOTE_NAMES[o.key]}<small>${SCALE_NAMES[o.scale]}</small>`) };
  let taps = [];
  TOOLS.tempo = {
    build: pickTool((o) => `<span style="font:700 24px/1 var(--font-mono)">${o.bpm}</span>`, {
      foot: (card) => {
        const k = h('div', 'keys');
        const b = cap(k, '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-2.5a1.5 1.5 0 0 1 3 0V12m0-1.5a1.5 1.5 0 0 1 3 0v4.5a6 6 0 0 1-6 6h-.5a6 6 0 0 1-5-2.7L3.8 15a1.5 1.5 0 0 1 2.4-1.8L8 15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>', () => {
          const t = performance.now(); taps = taps.filter((x) => t - x < 2500); taps.push(t);
          if (taps.length >= 3) { const gaps = taps.slice(1).map((x, i) => x - taps[i]), bpm = 60000 / (gaps.reduce((a, c) => a + c, 0) / gaps.length); card.result = { tap: Math.round(clamp(bpm, 60, 200)) }; b.innerHTML = `<b style="font:700 15px var(--font-mono)">${card.result.tap}</b>`; b.classList.add('lit'); root.querySelectorAll('.opt').forEach((x) => x.classList.remove('lit')); changed(true); }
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
  TOOLS.order = {
    build(card, root) {
      const d = card.draft, ids = song.sections.map((s) => s.id), g = h('div', 'slots');
      for (let i = 0; i < 8; i++) {
        const b = cap(g, d[i] || '·', () => {
          const cur = d[i], at = cur ? ids.indexOf(cur) : -1, next = at + 1 < ids.length ? ids[at + 1] : null;
          if (i < d.length) { if (next) d[i] = next; else if (d.length > 1) d.splice(i, 1); else d[i] = ids[0]; }
          else d.push(ids[0]);
          refreshTool(); changed(true);
        }, { cls: d[i] ? '' : 'empty', disabled: i > d.length });
        if (d[i]) b.style.color = 'var(--ink)';
      }
      root.appendChild(g);
    },
    roll(card, s, rng) { const ids = song.sections.map((x) => x.id); const n = clamp(card.draft.length + Math.round((rng() * 2 - 1) * s * 3), 2, 8); const out = []; for (let i = 0; i < n; i++) out.push(i < card.draft.length && rng() > s ? card.draft[i] : ids[Math.floor(rng() * ids.length)]); card.draft = out; },
  };
  TOOLS.mutes = {
    build(card, root) {
      const g = h('div', 'matrix'); g.style.gridTemplateColumns = `24px repeat(${TRACK_IDS.length}, 52px)`;
      g.appendChild(h('span'));
      for (const t of TRACK_IDS) { const l = h('span', 'lanelbl', TRACK_SHORT[t]); l.style.textAlign = 'center'; g.appendChild(l); }
      for (const s of song.sections) {
        g.appendChild(h('b', 'chip', s.id)).style.alignSelf = 'center';
        for (const t of TRACK_IDS) {
          const has = hasPattern(s.patterns[t]), m = card.draft[s.id];
          const b = cap(g, '', () => { m[t] = !m[t]; b.classList.toggle('lit', !m[t]); changed(true); }, { lit: has && !m[t], disabled: !has, label: `${s.id} ${TRACK_NAMES[t]}` });
        }
      }
      root.appendChild(g);
    },
    roll(card, s, rng) { for (const sec of song.sections) for (const t of TRACK_IDS) if (hasPattern(sec.patterns[t]) && rng() < s * 0.5) card.draft[sec.id][t] = !card.draft[sec.id][t]; },
  };
  TOOLS.lfo = {
    build(card, root) {
      const d = card.draft;
      root.appendChild(chip(d.param));
      const k = h('div', 'keys');
      for (const sh of LFO_SHAPES) cap(k, lfoIcon(sh), (b) => { d.shape = sh; for (const x of k.children) x.classList.toggle('lit', x === b); changed(true); }, { cls: 'sm', lit: d.shape === sh, label: sh });
      root.appendChild(k);
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 2); g.style.maxWidth = '260px'; g.style.setProperty('--kd', '84px');
      knob(g, { label: 'Rate', value: d.rate, min: 0, max: LFO_RATES.length - 1, step: 1, fmt: (v) => { const r = LFO_RATES[v]; return r < 1 ? `${1 / r} bar` : `${r}/bar`; }, onInput: (v) => { d.rate = v; changed(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Depth', value: d.depth, onInput: (v) => { d.depth = v; changed(false); }, onEnd: () => changed(true) });
      root.appendChild(g);
    },
    roll(card, s, rng) { const d = card.draft; if (rng() < s) d.shape = LFO_SHAPES[Math.floor(rng() * LFO_SHAPES.length)]; if (rng() < s) d.rate = Math.floor(rng() * LFO_RATES.length); d.depth = clamp(d.depth + (rng() * 2 - 1) * s, 0, 1); },
  };
  TOOLS.levels = {
    build(card, root) {
      const g = h('div', 'faders');
      for (const t of TRACK_IDS) {
        const d = card.draft[t], col = h('div', 'fader');
        const has = trackHasMaterial(song, t);
        dragBox(col, { label: TRACK_NAMES[t], value: d.level, onInput: (v) => { d.level = v; changed(false); } }).style.opacity = has ? 1 : 0.35;
        const kg = h('div'); kg.style.setProperty('--kd', '34px');
        knob(kg, { label: TRACK_SHORT[t], value: d.pan, min: -1, max: 1, bipolar: true, fmt: (v) => (Math.abs(v) < 0.02 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100)), onInput: (v) => { d.pan = v; changed(false); }, onEnd: () => changed(true) });
        col.appendChild(kg); g.appendChild(col);
      }
      root.appendChild(g);
    },
    roll(card, s, rng) { for (const t of TRACK_IDS) { const d = card.draft[t]; d.level = clamp(d.level + (rng() * 2 - 1) * s * 0.5, 0.1, 1); d.pan = clamp(d.pan + (rng() * 2 - 1) * s, -1, 1); } },
  };
  const CHANGE_ICON = { none: '<svg viewBox="0 0 24 24" width="18" height="18"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/></svg>', rhythm: glyph('rhythm', 18), notes: glyph('pitch', 18), chords: '<svg viewBox="0 0 24 24" width="18" height="18"><g fill="currentColor"><circle cx="12" cy="6" r="2.6"/><circle cx="12" cy="12" r="2.6"/><circle cx="12" cy="18" r="2.6"/></g></svg>' };
  TOOLS.variation = {
    build(card, root) {
      const d = card.draft, src = section(song, card.target.section), live = TRACK_IDS.filter((t) => hasPattern(src.patterns[t]));
      root.appendChild(chip(`${card.target.section} → ${SECTION_LETTERS[song.sections.length]}`));
      const k = h('div', 'keys');
      for (const t of TRACK_IDS) cap(k, TRACK_SHORT[t], (b) => { d.drops[t] = !d.drops[t]; b.classList.toggle('lit', !d.drops[t]); changed(true); }, { lit: live.includes(t) && !d.drops[t], disabled: !live.includes(t), label: TRACK_NAMES[t] });
      root.appendChild(k);
      const c = h('div', 'keys');
      for (const w of VAR_CHANGES) cap(c, CHANGE_ICON[w], (b) => { d.change.what = w; for (const x of c.children) if (x.dataset.w) x.classList.toggle('lit', x === b); changed(true); }, { lit: d.change.what === w, label: w }).dataset.w = w;
      const tb = cap(c, TRACK_SHORT[d.change.track], () => { const i = live.indexOf(d.change.track); d.change.track = live[(i + 1) % live.length]; tb.textContent = TRACK_SHORT[d.change.track]; changed(true); }, { label: 'Which track changes' });
      tb.style.color = 'var(--cc)';
      root.appendChild(c);
    },
    roll(card, s, rng) {
      const d = card.draft, src = section(song, card.target.section);
      for (const t of TRACK_IDS) if (hasPattern(src.patterns[t]) && rng() < s * 0.4) d.drops[t] = !d.drops[t];
      if (rng() < s) d.change.what = VAR_CHANGES[Math.floor(rng() * VAR_CHANGES.length)];
      d.change.seed = Math.floor(rng() * 1e9);
    },
  };
  TOOLS.resample = {
    build(card, root) {
      const d = card.draft, s = section(song, card.target.section), live = TRACK_IDS.filter((t) => t !== 'resample' && hasPattern(s.patterns[t]));
      const k = h('div', 'keys');
      for (const t of TRACK_IDS.filter((x) => x !== 'resample')) cap(k, TRACK_SHORT[t], (b) => {
        const i = d.src.tracks.indexOf(t); if (i >= 0) { if (d.src.tracks.length > 1) d.src.tracks.splice(i, 1); } else d.src.tracks.push(t);
        refreshTool(); changed(true);
      }, { lit: d.src.tracks.includes(t), disabled: !live.includes(t), label: TRACK_NAMES[t] });
      cap(k, '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M20 12H5m5-5l-5 5 5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>', (b) => { d.reverse = !d.reverse; b.classList.toggle('lit', d.reverse); changed(true); }, { lit: d.reverse, label: 'Reverse' });
      root.appendChild(k);
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 5);
      knob(g, { label: 'Bars', value: d.src.bars, min: 1, max: 2, step: 1, fmt: (v) => v, onInput: (v) => { d.src.bars = v; changed(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Slices', value: [4, 8, 16].indexOf(d.slices), min: 0, max: 2, step: 1, fmt: (v) => [4, 8, 16][v], onInput: (v) => { d.slices = [4, 8, 16][v]; changed(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Pitch', value: d.pitch, min: -12, max: 12, step: 1, bipolar: true, fmt: (v) => (v > 0 ? '+' : '') + v, onInput: (v) => { d.pitch = v; changed(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Gate', value: d.gate, onInput: (v) => { d.gate = v; changed(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Tone', value: d.tone, onInput: (v) => { d.tone = v; changed(false); }, onEnd: () => changed(true) });
      root.appendChild(g);
      // the chop: which slice each hit plays
      const ord = h('div', 'notes'); ord.style.height = '90px'; const n = Math.min(16, d.order.length);
      ord.style.gridTemplateColumns = `repeat(${Math.max(n, 4)}, minmax(0, 1fr))`;
      const cells = [];
      for (let j = 0; j < n; j++) { const b = h('div', 'bar', '<b></b><span></span>'); cells.push(b); ord.appendChild(b); }
      const paint = () => cells.forEach((b, j) => { const v = d.order[j] % d.slices; b.firstChild.style.bottom = (v / Math.max(1, d.slices - 1) * 80) + '%'; b.lastChild.textContent = v + 1; });
      let id = null;
      const at = (e) => { const r = ord.getBoundingClientRect(), j = clamp(Math.floor((e.clientX - r.left) / r.width * Math.max(n, 4)), 0, n - 1); const v = Math.round(clamp(1 - (e.clientY - r.top) / r.height, 0, 1) * (d.slices - 1)); if (d.order[j] !== v) { d.order[j] = v; paint(); changed(false); } };
      ord.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { ord.setPointerCapture(id); } catch (_) {} at(e); });
      ord.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
      ord.addEventListener('pointerup', () => { id = null; changed(true); });
      paint(); root.appendChild(ord);
    },
    roll(card, s, rng) { const d = card.draft; d.order = d.order.map((v) => (rng() < s ? Math.floor(rng() * d.slices) : v)); if (rng() < s * 0.3) d.reverse = !d.reverse; },
  };
  TOOLS.judge = { build: pickTool((o, i) => `<span style="font:700 40px/1 var(--font-head)">${'AB'[i]}</span>`) };

  /* ==========================================================================
     The card on the table
     ========================================================================== */
  const ensureDraft = (card) => { if (card.draft === undefined && card.given !== undefined) card.draft = clone(card.given); };
  let cardEl = null, toolEl = null, dieEl = null;
  function targetLine(card) {
    const t = card.target, bits = [];
    if (t.track) bits.push(TRACK_NAMES[t.track]);
    if (t.section) bits.push(t.section);
    if (t.track == null && t.section == null && t.variant !== 'where') bits.push('Song');
    bits.push(card.mode === 'new' ? 'new' : 'reshape');
    return '· ' + bits.map((b) => `<i>${b}</i>`).join(' · ') + ' ·';
  }
  function showCard(anim) {
    const card = song.current, table = $('#table');
    if (!card) { table.innerHTML = ''; cardEl = null; return; }
    ensureDraft(card);
    const t = TASKS[card.task];
    const el = h('div', 'card' + (song.mode === 'run' ? ' run' : ''));
    el.style.setProperty('--cc', catColor(t.cat));
    el.innerHTML = `<span class="corner">${glyph(t.cat, 26)}</span><span class="corner r">${glyph(t.cat, 26)}</span>
      <div class="title"><h2>${t.name}</h2><div class="target">${targetLine(card)}</div></div>
      <div class="timer"><i></i></div><div class="tool"></div>
      <div class="cardfoot"><div class="dicefield"></div><button class="cap" id="doneBtn" type="button" aria-label="Done" title="Done"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>`;
    const old = cardEl;
    table.innerHTML = ''; table.appendChild(el);
    if (old && anim) { /* the old card already left */ }
    cardEl = el; toolEl = el.querySelector('.tool');
    const tool = TOOLS[card.task];
    dieEl = dieSlider(el.querySelector('.dicefield'), (s, rng) => tool.roll && tool.roll(card, s, rng));
    if (!tool.roll || (card.task === 'chords' && card.kind === 'pick') || (card.task === 'kit' && card.kind === 'pick')) dieEl.classList.add('hidden');
    el.querySelector('#doneBtn').addEventListener('click', finish);
    refreshTool();
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
    renderHeader(); renderStrip(); replan(true);
  }
  function refreshTool() {
    const card = song.current; if (!card || !toolEl) return;
    toolEl.innerHTML = '';
    TOOLS[card.task].build(card, toolEl);
  }
  /* every edit: hear it, save it */
  function changed(commit) {
    const card = song.current;
    if (card && card.draft !== undefined && (!card.options || card.kind === 'make' || card.kind === 'shape')) card.result = Object.assign({}, card.result, { draft: card.draft });
    replan(false);
    if (commit) save();
  }
  function finish() {
    const card = song.current; if (!card || finishing) return;
    finishing = true;
    const wasDone = song.done;
    if (card.draft !== undefined && card.result && card.result.pick == null) card.result.draft = card.draft;
    complete(song, card.result);
    listen = null;
    save(true);
    if (song.done && !wasDone) toast('✓');
    const next = () => {
      finishing = false;
      if (song.ended) { renderHeader(); renderStrip(); showEnd(); return; }
      deal(song); save(); showCard(true);
    };
    if (cardEl && !reduceMotion) { cardEl.classList.add('leaving'); setTimeout(next, 240); } else next();
  }
  let finishing = false;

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
    const list = song.history.map((x) => ({ cat: x.cat, passed: x.passed }));
    if (withCurrent && song.current) list.push({ cat: TASKS[song.current.task].cat, cur: true });
    const room = withCurrent ? Math.max(8, Math.floor((into.clientWidth || 400) / 18)) : list.length;
    for (const x of list.slice(-room)) {
      const c = h('span', 'pc' + (x.passed ? ' passed' : '') + (x.cur ? ' cur' : ''), glyph(x.cat, 11));
      c.style.setProperty('--cc', catColor(x.cat));
      into.appendChild(c);
    }
  }
  function listenIds(pv) {
    if (listen && section(pv, listen)) return [listen];
    const card = pv.current;
    if (card) {
      if (card.task === 'variation') return [pv.sections[pv.sections.length - 1].id];
      if (card.task === 'order') return pv.order;
      if (card.task === 'resample') return [card.target.section];
      if (card.target.section) return [card.target.section];
    }
    const last = [...song.history].reverse().find((x) => x.target && x.target.section && section(pv, x.target.section));
    return [last ? last.target.section : pv.order[0]];
  }
  function renderStrip() {
    const secs = $('#secs'); secs.innerHTML = '';
    const ids = listenIds(song);
    for (const s of song.sections) {
      const b = h('div', 'sec' + (listen === s.id ? ' listen' : '') + (playing && ids.length === 1 && ids[0] === s.id ? ' playing' : ''));
      b.appendChild(h('b', null, s.id));
      for (const t of TRACK_IDS) {
        const i = h('i', (hasPattern(s.patterns[t]) ? 'has' : '') + (s.mutes[t] ? ' muted' : '') + (solo === t ? ' solo' : ''));
        i.dataset.track = t; b.appendChild(i);
      }
      // tap: hear this section; hold a track: solo it while held
      let holdT = 0, held = false;
      b.addEventListener('pointerdown', (e) => {
        held = false;
        const t = e.target.dataset && e.target.dataset.track;
        if (t) holdT = setTimeout(() => { held = true; solo = t; replan(false); renderStrip(); }, 260);
      });
      const up = () => {
        clearTimeout(holdT);
        if (held) { held = false; solo = null; replan(false); renderStrip(); return; }
        listen = listen === s.id ? null : s.id;
        if (!playing) start(); else replan(true);
        renderStrip();
      };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', () => { clearTimeout(holdT); if (held) { solo = null; replan(false); renderStrip(); } });
      secs.appendChild(b);
    }
    pathCards($('#path'), true);
  }

  /* ==========================================================================
     Sound: the preview is the song with the current card's draft applied
     (committing it to a copy), so the loop always plays what Done would keep
     ========================================================================== */
  const DEMO_DRUMS = [[0, 0], [0, 10], [1, 4], [1, 12], [2, 0], [2, 2], [2, 4], [2, 6], [2, 8], [2, 10], [2, 12], [2, 14]];
  function resultOf(card) { return card.result || (card.draft !== undefined ? { draft: card.draft } : defaultResult(card)); }
  function previewSong() {
    const pv = clone(song), card = pv.current;
    if (card) {
      try { TASKS[card.task].commit(pv, card, resultOf(card)); } catch (e) { /* half-made draft: hear the song as it is */ }
      // a sound card on a track with nothing to play: a demo phrase to hear it on
      const tr = card.target.track, sid = listenIds(pv)[0], s = section(pv, sid);
      if (tr && s && !hasPattern(s.patterns[tr]) && ['sound', 'design', 'kit', 'judge', 'fx', 'fxedit', 'lfo'].includes(card.task) && card.target.subject !== 'fill') {
        if (tr === 'drums') { const p = freshPattern(16, DRUM_LANES.length); for (const [l, i] of DEMO_DRUMS) p.lanes[l][i] = { v: 0.85 }; s.patterns.drums = p; }
        else if (tr !== 'resample') { const p = freshPattern(16, 1); [0, 3, 6, 8, 11, 14].forEach((i) => { p.lanes[0][i] = { v: 0.85 }; }); p.lanes[0][15] = { r: 1 }; p.notes = tr === 'chords' ? [{ c: 0 }] : [{ c: 0 }, { c: 2 }, { c: 1 }, { c: 3 }, { c: 2 }, { c: 0 }]; s.patterns[tr] = p; }
      }
    }
    return pv;
  }
  const sched = { timer: 0, t0: 0, done: 0, plan: null, len: 1, fxKey: '', restart: false };
  let resampleKey = '', resampleBusy = false;
  function ensureAudio() {
    if (!actx) { actx = new (window.AudioContext || window.webkitAudioContext)(); engine = new Engine(actx, song); }
    if (actx.state === 'suspended') actx.resume();
  }
  function replan(restart) {
    if (!actx) return;
    const pv = previewSong();
    const fxKey = JSON.stringify(TRACK_IDS.map((t) => pv.tracks[t].fx)) + pv.tempo;
    if (fxKey !== sched.fxKey) { engine.rebuild(pv); sched.fxKey = fxKey; }
    for (const t of TRACK_IDS) engine.set(t, solo && solo !== t ? 0 : pv.tracks[t].level, pv.tracks[t].pan);
    const plan = planSong(pv, { sections: listenIds(pv) });
    for (const e of plan.events) e.tempo = pv.tempo;
    if (playing && (restart || Math.abs(plan.length - sched.len) > 1e-6)) { sched.t0 = sched.t0 + sched.done; sched.done = 0; }
    sched.plan = plan; sched.len = plan.length || stepDur(pv.tempo) * SECTION_STEPS;
    updateResample(pv);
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
    replan(false);
    sched.t0 = actx.currentTime + 0.06; sched.done = 0;
    clearInterval(sched.timer); sched.timer = setInterval(tick, 25); tick();
    renderStrip();
  }
  function stop() {
    playing = false; $('#play').classList.remove('lit'); clearInterval(sched.timer);
    if (engine) { engine.master.gain.setTargetAtTime(0, actx.currentTime, 0.02); const e = engine; setTimeout(() => { e.master.gain.value = 0.8; }, 200); engine.rebuild(previewSong()); sched.fxKey = ''; }
    renderStrip();
  }
  $('#play').addEventListener('click', () => (playing ? stop() : start()));
  /* quick feedback, played now, outside the loop */
  function auditionDrum(lane) {
    if (!actx) ensureAudio();
    const pv = previewSong();
    playDrum(actx, engine.chans.drums.input, engine.noise, lane, soundAt(pv.tracks.drums, lane, null, 0), 0.9, actx.currentTime + 0.01);
  }
  function auditionNote(track, midi) {
    if (!actx) ensureAudio();
    if (playing) return;
    const pv = previewSong();
    engine.play({ track, P: soundAt(pv.tracks[track], 0, null, 0), midi: [midi], v: 0.85, dur: 0.25, tempo: pv.tempo }, actx.currentTime + 0.01);
  }
  /* the Resample track plays slices of a bounce of other tracks */
  async function renderBounce(pv, src, sr) {
    const dur = stepDur(pv.tempo) * 16 * (src.bars || 1);
    const plan = planSong(pv, { sections: [src.section], tracks: src.tracks.filter((t) => t !== 'resample'), ignoreMutes: true });
    const off = new OfflineAudioContext(2, Math.ceil((dur + 0.05) * sr), sr), eng = new Engine(off, pv, { dry: true });
    for (const e of plan.events) if (e.t < dur) eng.play(Object.assign({ tempo: pv.tempo }, e), e.t);
    const buf = await off.startRendering();
    const rev = new AudioBuffer({ numberOfChannels: 2, length: buf.length, sampleRate: sr });
    for (let c = 0; c < 2; c++) rev.getChannelData(c).set(buf.getChannelData(c).slice().reverse());
    buf.rev = rev;
    return buf;
  }
  function bounceKey(pv) {
    const src = pv.tracks.resample.sound.src; if (!src) return '';
    const s = section(pv, src.section);
    return JSON.stringify([src, pv.tempo, pv.key, pv.scale, s && s.chords, s && src.tracks.map((t) => [s.patterns[t], pv.tracks[t].sound, pv.tracks[t].mods])]);
  }
  async function updateResample(pv) {
    const key = bounceKey(pv);
    if (!key || key === resampleKey || resampleBusy) return;
    resampleBusy = true; resampleKey = key;
    try { engine.samples.resample = await renderBounce(pv, pv.tracks.resample.sound.src, actx.sampleRate); } catch (e) { resampleKey = ''; }
    resampleBusy = false;
    if (bounceKey(previewSong()) !== resampleKey) updateResample(previewSong());
  }

  /* ---------- the playhead on step grids ---------- */
  function frame() {
    requestAnimationFrame(frame);
    if (!toolEl) return;
    const cells = toolEl.querySelectorAll('[data-step]');
    if (!cells.length) return;
    let step = -1;
    if (playing && actx && sched.plan && listenIds(previewSong()).length === 1) {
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
    for (const e of plan.events) eng.play(Object.assign({ tempo: pv.tempo }, e), e.t + 0.02);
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
      if (pv.tracks.resample.sound.src) samples.resample = await renderBounce(pv, pv.tracks.resample.sound.src, EXPORT_SR);
      const base = fileSafe(pv.name || 'mono-' + pv.seed.toString(36));
      toast('mix');
      const files = [{ name: `${base}/${base}-mix.wav`, data: encodeWav(await renderPlan(pv, plan, null, samples), EXPORT_SR) }];
      const used = TRACK_IDS.filter((t) => plan.events.some((e) => e.track === t));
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
    if (!pass(song)) return;
    listen = null; save(true);
    if (cardEl && !reduceMotion) { cardEl.classList.add('leaving'); setTimeout(() => showCard(true), 240); } else showCard(true);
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
    listen = null; solo = null; resampleKey = '';
    if (engine) engine.samples = {};
    deal(song); save(true);
    $('#menu').classList.remove('open'); $('#endSheet').classList.remove('open');
    showCard(true);
  }
  function showEnd() {
    $('#endName').textContent = song.name || 'Mono';
    pathCards($('#endPath'), false);
    $('#endSheet').classList.add('open');
  }
  $('#menuBtn').addEventListener('click', () => $('#menu').classList.add('open'));
  $('#menu').addEventListener('click', (e) => { if (e.target.id === 'menu') $('#menu').classList.remove('open'); });
  $('#newOpen').addEventListener('click', () => newSong2('open'));
  $('#newRun').addEventListener('click', () => newSong2('run'));
  $('#endAgain').addEventListener('click', () => newSong2('run'));
  $('#endMore').addEventListener('click', () => {
    song.mode = 'open'; song.ended = false; song.run = null; $('#endSheet').classList.remove('open');
    deal(song); save(true); showCard(true);
  });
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
    window.__mono = { get song() { return song; }, finish, previewSong, exportSong }; // for tests
  })();
})();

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
  /* a number set by dragging up or down on its box */
  function dragNum(el, o) {
    el.tabIndex = 0; el.setAttribute('role', 'slider'); el.setAttribute('aria-label', o.label); el.classList.add('dragnum');
    let drag = null;
    const put = (v) => { v = Math.round(clamp(v, o.min, o.max)); if (v !== o.get()) o.set(v); };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (_) {} drag = { id: e.pointerId, y: e.clientY, from: o.get() }; el.classList.add('active'); });
    el.addEventListener('pointermove', (e) => { if (drag && drag.id === e.pointerId) put(drag.from + (drag.y - e.clientY) / o.px); });
    const end = (e) => { if (!drag || drag.id !== e.pointerId) return; drag = null; el.classList.remove('active'); if (o.end) o.end(); };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', (e) => { const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault(); put(o.get() + d); if (o.end) o.end(); });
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
  const pickTool = (labels, onPick) => (card, root) => {
    const grid = h('div', 'opts');
    card.options.forEach((o, i) => {
      const b = cap(grid, labels(o, i, card), () => { card.result = { pick: i }; for (const x of grid.children) x.classList.toggle('lit', x === b); changed(true); if (onPick) onPick(o); }, { cls: 'opt', lit: !!card.result && card.result.pick === i });
    });
    root.appendChild(grid);
  };
  const padIcon = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9.5h4l5-4.5v14l-5-4.5H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const TOOLS = {};
  const DRUM_NAMES = ['Kick', 'Snare', 'Clap', 'Rim', 'Hat', 'Open hat', 'Cowbell', 'Tom'];
  const DRUM_SHORT = ['Kick', 'Snare', 'Clap', 'Rim', 'Hat', 'Open', 'Cow', 'Tom'];
  const BEAT_WORD = { a: 'the beat', b: 'the second beat' };
  const LINE_WORD = { main: 'the bassline', b: 'the second bassline', c: 'the third bassline' };

  /* ---------- drum sounds: every drum on one card (the hats share one set) ---------- */
  const DRUM_KNOBS = [['tune', 'Tune'], ['decay', 'Decay'], ['tone', 'Tone'], ['drive', 'Drive']];
  function drumKnobs(root, voice, lane, cls) {
    const g = h('div', 'knobgrid ' + cls); g.style.setProperty('--cols', 4);
    for (const [key, label] of DRUM_KNOBS) knob(g, { label, value: voice[key], onInput: (v) => { voice[key] = v; changed(false); autoAudition('drums', lane); }, onEnd: () => changed(true) });
    root.appendChild(g);
  }
  const KIT_ROWS = [0, 1, 2, TOM, RIM, COW, HAT];
  TOOLS.kit = TOOLS.kitAlt = {
    build(card, root) {
      const d = card.draft, box = h('div', 'kit'), head = h('div', 'kitrow kithead', '<span></span>');
      for (const [, label] of DRUM_KNOBS) head.appendChild(h('span', 'knob-label', label));
      box.appendChild(head);
      for (const lane of KIT_ROWS) {
        const row = h('div', 'kitrow'), pads = h('div', 'kitpads');
        for (const l of lane === HAT ? [HAT, OPEN] : [lane]) {
          const pad = cap(pads, `<b>${DRUM_SHORT[l]}</b>`, () => {}, { cls: 'pad', label: 'Hear the ' + DRUM_NAMES[l].toLowerCase() });
          pad.addEventListener('pointerdown', () => auditionDrum(l));
        }
        row.appendChild(pads);
        for (const [key, label] of DRUM_KNOBS) knob(row, { label, value: d[lane][key], onInput: (v) => { d[lane][key] = v; if (lane === HAT) d[OPEN][key] = v; changed(false); autoAudition('drums', lane); }, onEnd: () => changed(true) });
        box.appendChild(row);
      }
      root.appendChild(box);
    },
  };

  /* ---------- the acid bass: a 303's front panel ---------- */
  const ACID_LABEL = { wave: 'Wave', cutoff: 'Cutoff', res: 'Resonance', env: 'Env mod', dec: 'Decay', accent: 'Accent' };
  const ACID_SHORT = { wave: 'Wave', cutoff: 'Cutoff', res: 'Reso', env: 'Env', dec: 'Decay', accent: 'Accent' };
  const waveFmt = (v) => (v < 0.02 ? 'SAW' : v > 0.98 ? 'SQR' : Math.round(v * 100));
  const acidKnob = (g, d, k, labels) => knob(g, { label: labels[k], value: d[k], fmt: k === 'wave' ? waveFmt : null, onInput: (v) => { d[k] = v; changed(false); autoAudition('bass'); }, onEnd: () => changed(true) });
  const acidTool = {
    build(card, root) {
      const d = card.draft, keys = h('div', 'keys');
      const pad = cap(keys, padIcon, () => {}, { cls: 'pad', label: 'Hear it' });
      pad.addEventListener('pointerdown', () => auditionSynth(true));
      root.appendChild(keys);
      const g = h('div', 'knobgrid acid'); g.style.setProperty('--cols', 3);
      for (const k of ACID_KNOBS) acidKnob(g, d, k, ACID_LABEL);
      root.appendChild(g);
    },
  };
  TOOLS.bass = acidTool; TOOLS.bassAlt = acidTool;
  const DELAY_NAME = ['1/8', '3/16', '1/4', '3/8', '1/2'];
  const fxKnobs = (g, d, list) => { for (const [key, label, o] of list) knob(g, Object.assign({ label, value: d[key], onInput: (v) => { d[key] = v; changed(false); }, onEnd: () => changed(true) }, o)); };
  const DRIVE_KNOBS = [['mix', 'Amount'], ['a', 'Heat']];
  const DELAY_KNOBS = [['mix', 'Amount'], ['time', 'Time', { min: 0, max: DELAY_STEPS.length - 1, step: 1, fmt: (v) => DELAY_NAME[v] }], ['fb', 'Feedback'], ['tone', 'Tone']];
  TOOLS.drive = {
    build(card, root) { const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 2); g.style.maxWidth = '280px'; g.style.setProperty('--kd', '96px'); fxKnobs(g, card.draft, DRIVE_KNOBS); root.appendChild(g); },
  };
  TOOLS.delay = {
    build(card, root) { const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 2); g.style.maxWidth = '280px'; g.style.setProperty('--kd', '84px'); fxKnobs(g, card.draft, DELAY_KNOBS); root.appendChild(g); },
  };

  /* ---------- the drum grid. Kick at the bottom; a step holds a closed hat or an open one. ---------- */
  let barView = 0, laneSel = 0;
  const barKeys = (root, bars) => {
    if (barView >= bars) barView = 0;
    if (bars <= 1) return;
    const k = h('div', 'keys');
    for (let b = 0; b < bars; b++) cap(k, String(b + 1), () => { barView = b; refreshTool(); }, { cls: 'sm', lit: b === barView, label: 'Bar ' + (b + 1) });
    root.appendChild(k);
  };
  const LANE_ORDER = [OPEN, HAT, COW, RIM, TOM, 2, 1, 0];
  /* o.bar: which bar of the loop these sixteen steps are (for the playhead); o.pickLane: lane labels select a drum */
  function drumGrid(root, lanes, o = {}) {
    const len = lanes[0].length;
    if (len > 16) barKeys(root, len / 16); else barView = 0;
    const bar = o.bar != null ? o.bar : len > 16 ? barView : null;
    const grid = h('div', 'grid drums' + (o.pickLane ? ' pick' : ''));
    grid.style.gridTemplateColumns = '30px repeat(' + barSteps(song) + ', minmax(0, 1fr))';
    const els = {};
    let paint = null;
    const set = (li, i) => {
      lanes[li][i] = paint ? { v: 0.9 } : null;
      els[li + ':' + i].classList.toggle('on', paint);
      const twin = li === HAT ? OPEN : li === OPEN ? HAT : -1;
      if (paint && twin >= 0 && isHit(lanes[twin][i])) { lanes[twin][i] = null; els[twin + ':' + i].classList.remove('on'); }
      if (paint) auditionDrum(li, true);
      changed(false);
    };
    for (const li of LANE_ORDER) {
      const lane = lanes[li];
      const lbl = h(o.pickLane ? 'button' : 'span', 'lanelbl' + (o.pickLane && li === laneSel ? ' lit' : ''), DRUM_SHORT[li]);
      if (o.pickLane) { lbl.type = 'button'; lbl.addEventListener('click', () => { laneSel = li; refreshTool(); auditionDrum(li); }); }
      grid.appendChild(lbl);
      for (let j = 0; j < barSteps(song); j++) {
        const i = (len > 16 ? barView : 0) * 16 + j, c = h('div', 'cell' + (j % 4 === 0 ? ' beat' : '') + (isHit(lane[i]) ? ' on' : '') + (j >= barSteps(song) ? ' out' : ''));
        c.dataset.step = j; if (bar != null) c.dataset.bar = bar;
        els[li + ':' + i] = c;
        c.addEventListener('pointerdown', (e) => { e.preventDefault(); paint = !isHit(lane[i]); if (c.hasPointerCapture && c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId); set(li, i); });
        c.addEventListener('pointerenter', (e) => { if (paint != null && e.buttons && isHit(lane[i]) !== paint) set(li, i); });
        grid.appendChild(c);
      }
    }
    const stop = () => { if (paint != null) { paint = null; changed(true); } };
    grid.addEventListener('pointerup', stop); grid.addEventListener('pointerleave', stop); grid.addEventListener('pointercancel', stop);
    root.appendChild(grid);
  }
  TOOLS.beat = TOOLS.beatB = { build: (card, root) => drumGrid(root, card.draft, { bar: 0 }) };
  TOOLS.beat2 = TOOLS.beatB2 = { build: (card, root) => drumGrid(root, card.draft, { bar: 1 }) };
  TOOLS.fill = { build: (card, root) => drumGrid(root, card.draft) };
  /* the hats' movement: two rows of sixteen bars to draw on, how loud a hat
     on each step is and how long it rings. Steps with a hat in this beat are lit. */
  const HAT_ICON = {
    vel: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 13V9M8 13V6M13 13V3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    len: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 3v10h12C9 13 4 10 2 3z" fill="currentColor"/></svg>',
  };
  TOOLS.hats = {
    build(card, root) {
      const d = card.draft, lanes = song.beats[card.target.beat] || blankLanes(16), bars = lanes[0].length / 16;
      const kind = (j) => { let k = null; for (let b = 0; b < bars; b++) { if (isHit(lanes[OPEN][b * 16 + j])) k = 'open'; else if (isHit(lanes[HAT][b * 16 + j]) && !k) k = 'shut'; } return k; };
      for (const key of ['vel', 'len']) {
        const row = h('div', 'hatrow', HAT_ICON[key]), g = h('div', 'bars hat'); g.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
        g.setAttribute('role', 'group'); g.setAttribute('aria-label', key === 'vel' ? 'How loud each hat is' : 'How long each hat rings');
        const cells = [];
        for (let j = 0; j < barSteps(song); j++) { const k = kind(j), b = h('div', 'bar' + (j % 4 === 0 ? ' beat' : '') + (k ? '' : ' none') + (k === 'open' ? ' open' : '') + (j >= barSteps(song) ? ' out' : ''), '<i></i>'); b.dataset.step = j; g.appendChild(b); cells.push(b); }
        const paint = () => cells.forEach((b, j) => { b.firstChild.style.height = (d[key][j] * 100) + '%'; });
        let id = null;
        const at = (e) => { const r = g.getBoundingClientRect(), j = clamp(Math.floor((e.clientX - r.left) / r.width * barSteps(song)), 0, barSteps(song) - 1), v = Math.round(clamp(1 - (e.clientY - r.top) / r.height, HAT_MIN, 1) * 100) / 100; if (d[key][j] === v) return; d[key][j] = v; paint(); changed(false); };
        g.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { g.setPointerCapture(id); } catch (_) {} at(e); });
        g.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
        const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
        g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
        paint(); row.appendChild(g); root.appendChild(row);
      }
    },
  };
  /* after the cards: a bar of drums and, for the drum picked on the left, its sound */
  TOOLS.editBeat = {
    build(card, root) {
      const d = card.draft, t = card.target;
      drumGrid(root, d.lanes, { bar: t.fill != null ? null : t.bar || 0, pickLane: true });
      drumKnobs(root, d.voices[laneSel === OPEN ? HAT : laneSel], laneSel, 'small');
    },
  };

  /* ---------- sixteen columns, one per step ---------- */
  /* The bass sequencer: a slider per step, quantized to the scale, across
     two and a half octaves, and under it rows of keys, one per step: its
     gate, its accent, its slide, an octave up or down. Every value sits at
     the step it belongs to, and a key is only live where there is a note. */
  const ROW_ICON = {
    gate: '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><circle cx="6" cy="6" r="4" fill="currentColor"/></svg>',
    accent: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 2.5l8 3.5-8 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    slide: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M1.5 10C5 10 7 2 10.5 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    up: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 8l4-4.5L10 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    end: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M8.5 1.5v9M6 6H1.5M3.5 3.5L1 6l2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    down: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 4l4 4.5L10 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  const ROW_NAME = { gate: 'Note', accent: 'Accent', slide: 'Slide', up: 'Octave up', down: 'Octave down' };
  const paintCol = (col, cell) => {
    const on = isHit(cell), s = cell && cell.n ? cell.n.s : null;
    col.classList.toggle('on', on); col.classList.toggle('none', s == null); col.classList.toggle('flag', isAccent(cell)); col.classList.toggle('tied', on && !!cell.tie);
    if (s != null) { col.firstChild.style.height = ((s + 0.5) / BASS_DEGREES * 100) + '%'; col.lastChild.style.bottom = (s / BASS_DEGREES * 100) + '%'; }
  };
  function lineEditor(root, cells, o) {
    const wrap = h('div', 'seq' + (o.edit ? '' : ' ref') + (o.cls ? ' ' + o.cls : '')), sl = h('div', 'sliders'), cols = [], rows = {};
    const BS = barSteps(song); sl.style.gridTemplateColumns = 'repeat(' + BS + ', minmax(0, 1fr))';
    for (let i = 0; i < BS; i++) { const c = h('div', 'scol' + (i % 4 === 0 ? ' beat' : ''), '<i></i><b></b>'); c.dataset.step = i; sl.appendChild(c); cols.push(c); }
    for (const r of [0, 7, 14]) { const ln = h('u', 'rootline'); ln.style.bottom = ((r + 0.5) / BASS_DEGREES * 100) + '%'; sl.appendChild(ln); }
    wrap.appendChild(sl);
    const hear = (i) => { if (isHit(cells[i])) auditionNote(degreeMidi(song.key, song.scale, cells[i].n.s, BASS_BASE), cells[i].v); };
    const live = {
      gate: () => true,
      accent: (i) => isHit(cells[i]),
      slide: (i) => i > 0 && isHit(cells[i]) && isHit(cells[i - 1]),
      up: (i) => isHit(cells[i]) && cells[i].n.s + 7 <= BASS_DEGREES - 1,
      down: (i) => isHit(cells[i]) && cells[i].n.s - 7 >= 0,
    };
    const lit = { gate: (i) => isHit(cells[i]), accent: (i) => isAccent(cells[i]), slide: (i) => isHit(cells[i]) && !!cells[i].tie, up: () => false, down: () => false };
    const act = {
      gate(i) { const cur = cells[i], e = cur && cur.end; if (isHit(cur)) cells[i] = cur.n ? { r: 1, n: cur.n } : { r: 1 }; else { cells[i] = { v: PLAIN_V, n: (cur && cur.n) || { s: 7 } }; hear(i); } if (e) cells[i].end = 1; },
      accent(i) { cells[i].v = isAccent(cells[i]) ? PLAIN_V : ACCENT_V; hear(i); },
      slide(i) { if (cells[i].tie) delete cells[i].tie; else cells[i].tie = true; },
      up(i) { cells[i].n = { s: cells[i].n.s + 7 }; hear(i); },
      down(i) { cells[i].n = { s: cells[i].n.s - 7 }; hear(i); },
    };
    const paint = () => {
      for (let i = 0; i < BS; i++) {
        if (isHit(cells[i]) && cells[i].tie && !live.slide(i)) delete cells[i].tie; // a slide needs a note to come from
        paintCol(cols[i], cells[i]);
        for (const r of o.rows) { const b = rows[r][i]; b.disabled = !live[r](i); b.classList.toggle('lit', lit[r](i)); }
      }
    };
    for (const r of o.rows) {
      const row = h('div', 'gates'); rows[r] = []; row.style.gridTemplateColumns = sl.style.gridTemplateColumns;
      for (let i = 0; i < BS; i++) rows[r].push(cap(row, ROW_ICON[r], () => { act[r](i); paint(); changed(true); }, { cls: 'gate', label: `${ROW_NAME[r]}, step ${i + 1}` }));
      wrap.appendChild(row);
    }
    if (o.edit) {
      const put = (i, s) => {
        const cur = cells[i], e = cur && cur.end;
        if (isHit(cur) && cur.n.s === s) return;
        cells[i] = Object.assign(isHit(cur) ? cur : { v: PLAIN_V }, { n: { s } }); delete cells[i].r; if (e) cells[i].end = 1;
        paint(); changed(false); hear(i);
      };
      let id = null;
      const at = (e) => { const b = sl.getBoundingClientRect(); put(clamp(Math.floor((e.clientX - b.left) / b.width * BS), 0, BS - 1), clamp(Math.floor((1 - (e.clientY - b.top) / b.height) * BASS_DEGREES), 0, BASS_DEGREES - 1)); };
      sl.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { sl.setPointerCapture(id); } catch (_) {} at(e); });
      sl.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
      const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
      sl.addEventListener('pointerup', end); sl.addEventListener('pointercancel', end);
    }
    paint(); root.appendChild(wrap);
    return { paint };
  }
  TOOLS.line = TOOLS.line2 = TOOLS.line3 = { build: (card, root) => lineEditor(root, card.draft, { edit: true, rows: ['gate'] }) };
  TOOLS.feel = { build: (card, root) => lineEditor(root, card.draft, { rows: ['accent', 'slide'] }) };
  TOOLS.transpose = {
    build(card, root) {
      const base = song.lines[card.target.line];
      let shown = shiftCells(base, card.draft);
      const box = h('div', 'stack'); root.appendChild(box);
      const draw = () => { box.innerHTML = ''; shown = shiftCells(base, card.draft); lineEditor(box, shown, { rows: [], cls: 'short' }); };
      draw();
      knob(root, { label: 'Steps', value: card.draft, min: -7, max: 7, step: 1, bipolar: true, fmt: (v) => (v > 0 ? '+' : '') + v, travel: 220, onInput: (v) => { card.draft = v; draw(); changed(false); }, onEnd: () => changed(true) }).style.setProperty('--kd', '84px');
    },
  };
  /* after the cards: a bassline on one screen: its notes, accents and slides, and the bass's sound and effects */
  TOOLS.editLine = {
    build(card, root) {
      const d = card.draft;
      lineEditor(root, d.cells, { edit: true, rows: ['gate', 'accent', 'slide'], cls: 'tight' });
      const g = h('div', 'knobgrid mini'); g.style.setProperty('--cols', 6);
      for (const k of ACID_KNOBS) acidKnob(g, d.acid, k, ACID_SHORT);
      fxKnobs(g, d.drive, [['mix', 'Drive'], ['a', 'Heat']]);
      fxKnobs(g, d.delay, [['mix', 'Echo'], DELAY_KNOBS[1], ['fb', 'Feedbk'], ['tone', 'Tone']]);
      root.appendChild(g);
    },
  };

  /* ---------- odd ways to do a card: an arpeggiator, a picture, a number ---------- */
  const ALT_TOOLS = {};
  const EDIT_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4 20 7.5 8.5 19z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  const altMade = (card) => { card.draft = altDraft(card); };
  const altEdit = (into, card) => cap(into, EDIT_ICON, () => { card.altOff = true; ensureDraft(card); save(); retitle(); refreshTool(); }, { label: 'Edit it by hand' });
  const ARP_ICON = { up: 'M3 18l6-5 6-4 6-5', down: 'M3 5l6 4 6 5 6 4', updown: 'M3 18l9-13 9 13', skip: 'M3 17l5-7 4 4 5-9 4 5' };
  ALT_TOOLS.arp = {
    build(card, root) {
      const st = card.altState, box = h('div', 'stack'); root.appendChild(box);
      const draw = () => { box.innerHTML = ''; lineEditor(box, card.draft, { rows: [], cls: 'short' }); };
      const made = (commit) => { altMade(card); draw(); changed(commit); };
      draw();
      const k = h('div', 'keys'); k.style.marginTop = '12px';
      for (const m of ARP_MODES) cap(k, `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="${ARP_ICON[m]}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`, () => { st.mode = m; altMade(card); changed(true); refreshTool(); }, { lit: st.mode === m, label: 'Arpeggio: ' + m });
      root.appendChild(k);
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 3); g.style.maxWidth = '330px'; g.style.setProperty('--kd', '64px'); g.style.marginTop = '10px';
      knob(g, { label: 'Notes', value: st.notes, min: 2, max: 6, step: 1, fmt: (v) => String(v), onInput: (v) => { st.notes = v; made(false); }, onEnd: () => changed(true) });
      knob(g, { label: 'Hits', value: st.hits, min: 1, max: 16, step: 1, fmt: (v) => String(v), onInput: (v) => { st.hits = v; made(false); }, onEnd: () => changed(true) });
      const e = h('div', 'keys'); altEdit(e, card); g.appendChild(e);
      root.appendChild(g);
    },
  };
  ALT_TOOLS.draw = {
    build(card, root) {
      const st = card.altState, pad = h('div', 'picture'), els = []; pad.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
      for (let r = PIC_ROWS - 1; r >= 0; r--) for (let i = 0; i < barSteps(song); i++) { const c = h('i', (st.px[i].includes(r) ? 'on' : '') + (i >= barSteps(song) ? ' out' : '')); els[r * 16 + i] = c; pad.appendChild(c); }
      let id = null, ink = true;
      const at = (e, first) => {
        const b = pad.getBoundingClientRect(), i = clamp(Math.floor((e.clientX - b.left) / b.width * barSteps(song)), 0, barSteps(song) - 1), r = clamp(Math.floor((1 - (e.clientY - b.top) / b.height) * PIC_ROWS), 0, PIC_ROWS - 1), has = st.px[i].includes(r);
        if (first) ink = !has;
        if (has === ink) return;
        if (ink) st.px[i].push(r); else st.px[i] = st.px[i].filter((x) => x !== r);
        els[r * 16 + i].classList.toggle('on', ink); altMade(card); changed(false);
      };
      pad.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { pad.setPointerCapture(id); } catch (_) {} at(e, true); });
      pad.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e, false); });
      const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
      pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
      root.appendChild(pad);
      const k = h('div', 'keys'); k.style.marginTop = '14px'; altEdit(k, card); root.appendChild(k);
    },
  };
  ALT_TOOLS.binary = {
    build(card, root) {
      const st = card.altState, i = h('input', 'namefield mono'); i.type = 'text'; i.inputMode = 'numeric'; i.maxLength = 15; i.value = st.num; i.setAttribute('aria-label', 'A number');
      const row = h('div', 'gates bits'), cells = []; row.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
      for (let j = 0; j < barSteps(song); j++) { const c = h('i', (j % 4 ? '' : 'beat') + (j >= barSteps(song) ? ' out' : '')); row.appendChild(c); cells.push(c); }
      const paint = () => { const bits = binaryBits(st.num); cells.forEach((c, j) => { c.textContent = bits ? bits[j] : ''; c.classList.toggle('on', bits[j] === '1'); }); };
      i.addEventListener('input', () => { i.value = i.value.replace(/[^0-9]/g, ''); st.num = i.value; altMade(card); paint(); changed(false); });
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter') i.blur(); });
      i.addEventListener('focus', () => typing(true)); i.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== i) typing(false); }, 300));
      root.appendChild(i); root.appendChild(row);
      const k = h('div', 'keys'); k.style.marginTop = '14px'; altEdit(k, card); root.appendChild(k);
      paint();
    },
  };

  const linePeek = (root, card) => { const box = h('div', 'stack'); root.appendChild(box); const draw = () => { box.innerHTML = ''; lineEditor(box, card.draft, { rows: [], cls: 'short' }); }; draw(); return draw; };
  const altField = (card, key, o) => {
    const st = card.altState, i = h('input', 'namefield' + (o.digits ? ' mono' : '')); i.type = 'text'; i.maxLength = o.max || 16; i.value = st[key]; i.setAttribute('aria-label', o.label); i.autocapitalize = 'off'; i.autocomplete = 'off'; i.spellcheck = false;
    if (o.digits) i.inputMode = 'numeric'; if (o.hint) i.placeholder = o.hint;
    i.addEventListener('input', () => { if (o.digits) i.value = i.value.replace(/[^0-9]/g, ''); st[key] = i.value; altMade(card); o.show(); changed(false); });
    i.addEventListener('keydown', (e) => { if (e.key === 'Enter') i.blur(); });
    i.addEventListener('focus', () => typing(true)); i.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== i) typing(false); }, 300));
    return i;
  };
  const altFoot = (root, card, more) => { const k = h('div', 'keys'); k.style.marginTop = '12px'; if (more) more(k); altEdit(k, card); root.appendChild(k); return k; };
  /* a word, or a date, spelled out as a bassline */
  ALT_TOOLS.spell = { build(card, root) { let draw = () => {}; root.appendChild(altField(card, 'word', { label: 'A word', show: () => draw() })); draw = linePeek(root, card); altFoot(root, card); } };
  ALT_TOOLS.date = {
    build(card, root) {
      const now = new Date(), two = (n) => String(n).padStart(2, '0');
      let draw = () => {};
      root.appendChild(altField(card, 'num', { label: "Today's date", digits: true, max: 8, hint: two(now.getDate()) + two(now.getMonth() + 1) + now.getFullYear(), show: () => draw() }));
      draw = linePeek(root, card); altFoot(root, card);
    },
  };
  /* Morse: the word's dots and dashes along the bar */
  ALT_TOOLS.morse = {
    build(card, root) {
      const row = h('div', 'gates bits'), cells = []; row.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
      for (let j = 0; j < barSteps(song); j++) { const c = h('i', j % 4 ? '' : 'beat'); row.appendChild(c); cells.push(c); }
      const paint = () => { const code = morseCode(card.altState.word); cells.forEach((c, j) => { const x = code[j] || ' '; c.textContent = x === '.' ? '·' : x === '-' ? '–' : ''; c.classList.toggle('on', x !== ' '); }); };
      root.appendChild(altField(card, 'word', { label: 'A word', show: paint })); root.appendChild(row); altFoot(root, card); paint();
    },
  };
  /* one big pad: each tap lands on the step that is playing */
  const CLEAR_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  ALT_TOOLS.tapLine = ALT_TOOLS.tapBeat = {
    build(card, root) {
      const st = card.altState, BS = barSteps(song), row = h('div', 'gates bits'), cells = []; row.style.gridTemplateColumns = 'repeat(' + BS + ', minmax(0, 1fr))';
      for (let j = 0; j < BS; j++) { const c = h('i', j % 4 ? '' : 'beat'); c.dataset.step = j; row.appendChild(c); cells.push(c); }
      const paint = () => cells.forEach((c, j) => c.classList.toggle('on', !!st.steps[j]));
      const pad = h('button', 'cap tappad', '<svg viewBox="0 0 24 24" width="44" height="44" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" opacity=".5"/></svg>'); pad.type = 'button'; pad.setAttribute('aria-label', 'Tap in time');
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (!playing) start();
        const pos = actx && sched.plan ? Math.max(0, actx.currentTime - sched.t0) % sched.len : 0, step = Math.round(pos / sched.step) % BS;
        st.steps[step] = true; altMade(card); paint(); changed(true);
        if (card.alt === 'tapBeat') auditionDrum(0, true); else auditionNote(degreeMidi(song.key, song.scale, (card.draft[step].n || { s: 7 }).s, BASS_BASE), PLAIN_V);
      });
      root.appendChild(pad); root.appendChild(row);
      altFoot(root, card, (k) => cap(k, CLEAR_ICON, () => { st.steps = Array(16).fill(false); altMade(card); paint(); changed(true); }, { label: 'Clear the taps' }));
      paint();
    },
  };
  /* Pong: move the bat, tap to serve. Each rally's flight across the steps is the bassline. */
  ALT_TOOLS.pong = {
    build(card, root) {
      const st = card.altState, BS = barSteps(song), TOP = BASS_DEGREES - 1, field = h('div', 'pong'), bat = h('b'), ball = h('i'), dots = [];
      for (let j = 0; j < BS; j++) { const d = h('u'); field.appendChild(d); dots.push(d); }
      field.appendChild(bat); field.appendChild(ball); root.appendChild(field); altFoot(root, card);
      let batY = st.y0 != null ? st.y0 : TOP / 2, serving = true, col = 0, y = batY, vy = 0, dir = 1;
      const place = (el, c, row) => { el.style.left = ((c + 0.5) / BS * 100) + '%'; el.style.bottom = (row / TOP * 100) + '%'; };
      const trail = () => dots.forEach((d, j) => { const c = card.draft[j]; d.style.display = st.y0 != null && isHit(c) ? '' : 'none'; if (isHit(c)) place(d, j, c.n.s); });
      const launch = (from, v) => { st.y0 = Math.round(from * 10) / 10; st.vy = Math.round(clamp(v, -4, 4) * 10) / 10 || 1.3; altMade(card); trail(); changed(true); serving = false; col = 0; y = st.y0; vy = st.vy; dir = 1; };
      const draw = () => { bat.style.bottom = (batY / TOP * 100) + '%'; place(ball, serving ? 0 : col, serving ? batY : y); };
      const step = () => {
        if (!field.isConnected) { clearInterval(timer); return; }
        if (!serving) {
          col += dir; y += vy;
          if (y < 0) { y = -y; vy = -vy; } else if (y > TOP) { y = 2 * TOP - y; vy = -vy; }
          if (col >= BS - 1) dir = -1;
          if (col <= 0 && dir < 0) { if (Math.abs(y - batY) <= 3) launch(y, (y - batY) * 0.9 + vy * 0.5); else serving = true; }
        }
        draw();
      };
      const timer = setInterval(step, 85);
      let id = null;
      const aim = (e) => { const r = field.getBoundingClientRect(); batY = clamp((1 - (e.clientY - r.top) / r.height) * TOP, 0, TOP); draw(); };
      field.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { field.setPointerCapture(id); } catch (_) {} aim(e); if (serving) launch(batY, st.vy ? -st.vy : 1.7); });
      field.addEventListener('pointermove', (e) => { if (e.pointerId === id) aim(e); });
      const end = (e) => { if (e.pointerId === id) id = null; };
      field.addEventListener('pointerup', end); field.addEventListener('pointercancel', end);
      trail(); draw();
    },
  };
  /* the phone as the knobs: tilt for the cutoff and the resonance, shake for the rest. A finger on the pad does the same. */
  const SHAKE_ICON = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="8" y="4" width="8" height="16" rx="2"/><path d="M3.5 8v8M20.5 8v8"/></svg>';
  ALT_TOOLS.tilt = {
    build(card, root) {
      const st = card.altState, pad = h('div', 'xy'), dot = h('i'); pad.appendChild(dot); root.appendChild(pad);
      const draw = () => { const P = card.draft; dot.style.left = (P.cutoff * 100) + '%'; dot.style.bottom = (P.res * 100) + '%'; };
      const set = (x, y) => { st.x = Math.round(clamp(x, 0, 1) * 100) / 100; st.y = Math.round(clamp(y, 0, 1) * 100) / 100; altMade(card); draw(); changed(false); autoAudition('bass'); };
      const shake = () => { st.shakes++; altMade(card); draw(); changed(true); autoAudition('bass'); };
      let id = null, asked = false, last = 0;
      const onTilt = (e) => { if (!pad.isConnected) { window.removeEventListener('deviceorientation', onTilt); return; } if (e.gamma == null || id != null) return; set(0.5 + e.gamma / 70, 1 - clamp((e.beta - 10) / 60, 0, 1)); };
      const onMove = (e) => { if (!pad.isConnected) { window.removeEventListener('devicemotion', onMove); return; } const a = e.acceleration; if (!a || a.x == null) return; if (Math.hypot(a.x, a.y, a.z) > 16 && Date.now() - last > 700) { last = Date.now(); shake(); } };
      const listen = () => { window.addEventListener('deviceorientation', onTilt); window.addEventListener('devicemotion', onMove); };
      const ask = () => { // a phone only hands over its sensors after a touch
        if (asked) return; asked = true;
        try { const D = window.DeviceOrientationEvent, M = window.DeviceMotionEvent; if (D && D.requestPermission) { D.requestPermission().then((r) => { if (r === 'granted') listen(); }).catch(() => {}); if (M && M.requestPermission) M.requestPermission().catch(() => {}); } else listen(); } catch (_) {}
      };
      const at = (e) => { const r = pad.getBoundingClientRect(); set((e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height); };
      pad.addEventListener('pointerdown', (e) => { e.preventDefault(); ask(); id = e.pointerId; try { pad.setPointerCapture(id); } catch (_) {} at(e); });
      pad.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
      const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
      pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
      altFoot(root, card, (k) => cap(k, SHAKE_ICON, () => { ask(); shake(); }, { label: 'Shake it' }));
      draw();
    },
  };

  /* ---------- song ---------- */
  TOOLS.key = { build: pickTool((o) => `${NOTE_NAMES[o.key]}<small>${SCALE_NAMES[o.scale]}</small>`, (o) => auditionScale(o)) };
  /* tempo and swing: two boxes to drag. The header's readouts do the same at any time. */
  const HEAD_NUMS = [['tempo', 'BPM', TEMPO_MIN, TEMPO_MAX, 3], ['swing', 'SWING', 50, 75, 7]];
  TOOLS.tempo = {
    build(card, root) {
      const grid = h('div', 'opts two'), d = card.draft;
      for (const [key, label, min, max, px] of HEAD_NUMS) {
        const box = h('div', 'cap opt' + (d[key] !== card.given[key] ? ' lit' : ''), `<span class="mono big">${d[key]}</span><small>${label}</small>`);
        dragNum(box, { label, min, max, px, get: () => d[key], set: (v) => { d[key] = v; box.firstChild.textContent = v; box.classList.toggle('lit', v !== card.given[key]); renderHeader(); changed(false); }, end: () => changed(true) });
        grid.appendChild(box);
      }
      root.appendChild(grid);
    },
  };
  /* the master: one knob for the glue, one for the depth of a smile curve */
  TOOLS.master = {
    build(card, root) {
      const g = h('div', 'knobgrid'); g.style.setProperty('--cols', 2); g.style.maxWidth = '300px'; g.style.setProperty('--kd', '96px');
      fxKnobs(g, card.draft, [['glue', 'Glue'], ['smile', 'Smile']]);
      root.appendChild(g);
    },
  };
  /* the words: one field. The loop speaks them as they are typed. */
  TOOLS.words = {
    build(card, root) {
      const i = h('input', 'namefield'); i.type = 'text'; i.maxLength = 40; i.value = card.draft; i.setAttribute('aria-label', 'Words'); i.autocapitalize = 'off'; i.autocomplete = 'off'; i.spellcheck = false;
      i.addEventListener('input', () => { card.draft = i.value; changed(false); });
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter') i.blur(); });
      i.addEventListener('focus', () => typing(true)); i.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== i) typing(false); }, 300));
      root.appendChild(i);
    },
  };
  /* the voice: sixteen steps, each one that is on says the next syllable;
     and what the mouth shapes, a plain voice or the 303 */
  const VOICE_ICON = {
    voice: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 9c3-4 13-4 16 0-2 7-14 7-16 0z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M4 9h16" stroke="currentColor" stroke-width="2"/></svg>',
    acid: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M2 17L9 7v10l7-10v10l6-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  };
  const VOICE_LABEL = { voice: 'A plain voice', acid: 'The 303 speaks' };
  TOOLS.voice = {
    build(card, root) {
      const d = card.draft, wrap = h('div', 'seq'), row = h('div', 'gates say'), syls = voiceSyls(song.voice.text), keys = []; row.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
      const paint = () => { let q = 0; keys.forEach((b, i) => { b.classList.toggle('lit', !!d.steps[i]); b.firstChild.textContent = d.steps[i] && syls.length ? syls[q++ % syls.length].text : ''; }); };
      for (let i = 0; i < barSteps(song); i++) keys.push(cap(row, '<span></span>', () => { d.steps[i] = !d.steps[i]; paint(); changed(true); }, { cls: 'gate' + (i % 4 ? '' : ' beat'), label: 'Step ' + (i + 1), disabled: i >= barSteps(song) }));
      wrap.appendChild(row); root.appendChild(wrap);
      const k = h('div', 'keys'); k.style.marginTop = '18px';
      for (const m of VOICE_MODES) cap(k, VOICE_ICON[m], () => { d.mode = m; changed(true); refreshTool(); }, { lit: d.mode === m, label: VOICE_LABEL[m] });
      root.appendChild(k); paint();
    },
  };
  TOOLS.name = {
    build(card, root) {
      const i = h('input', 'namefield'); i.type = 'text'; i.maxLength = 40; i.value = card.draft; i.setAttribute('aria-label', 'Name');
      i.addEventListener('input', () => { card.draft = i.value; changed(false); });
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { i.blur(); finish(); } });
      i.addEventListener('focus', () => typing(true)); i.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== i) typing(false); }, 300)); // not at once: a tap on Done must land first
      root.appendChild(i);
    },
  };
  /* while the keyboard is up the card is only as tall as what it holds, at
     the top of the screen, so Done sits right under the field and above the keys */
  function typing(on) {
    document.body.classList.toggle('typing', on);
    const vv = window.visualViewport, app = $('.app');
    app.style.height = on && vv && vv.height < window.innerHeight - 60 ? vv.height + 'px' : '';
    if (on) setTimeout(() => window.scrollTo(0, 0), 60);
  }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (document.body.classList.contains('typing')) typing(true); });
  /* the sweep, in two parts: the filter where it starts, then where it ends.
     The loop plays the end being set; the arrangement plays the sweep. */
  const SWEEP_ICON = ['<svg viewBox="0 0 32 20" width="34" height="22" aria-hidden="true"><path d="M5 15L27 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".45"/><circle cx="5" cy="15" r="4" fill="currentColor"/></svg>',
    '<svg viewBox="0 0 32 20" width="34" height="22" aria-hidden="true"><path d="M5 15L27 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".45"/><circle cx="27" cy="5" r="4" fill="currentColor"/></svg>'];
  TOOLS.sweep = {
    build(card, root) {
      const d = card.draft, k = h('div', 'keys');
      for (const at of [0, 1]) cap(k, SWEEP_ICON[at], () => { d.at = at; changed(true); refreshTool(); retitle(); }, { lit: d.at === at, label: at ? 'Where the sweep ends' : 'Where the sweep starts', cls: 'wide' });
      root.appendChild(k);
      const key = d.at ? 'to' : 'from';
      knob(root, { label: 'Cutoff', value: d[key], big: true, travel: 240, onInput: (v) => { d[key] = v; changed(false); }, onEnd: () => changed(true) });
    },
  };
  /* ==========================================================================
     The card on the table
     ========================================================================== */
  /* one bold line: what to do, and to which loop. Sections are never named:
     the player makes loops, the app arranges them. */
  const beatOf = (c) => BEAT_WORD[c.target.beat] || 'the beat', lineOf = (c) => LINE_WORD[c.target.line] || 'the bassline';
  const TITLE = {
    tempo: () => ['How fast are we going? And how wonky?', 'Set the speed and the wobble'],
    key: () => ['Pick a key. Make it a dark one', 'Choose your flavour of doom'],
    name: () => ['Name this monster', 'What do we call this thing?'],
    master: () => ['Glue the mix together and make it smile', 'Squash the mix and give it a grin'],
    words: () => ['Give the robot something to say', 'Type some words for the machine to shout'],
    voice: () => ['Tell the robot when to speak', 'Pick the steps the voice lands on'],
    kit: () => ['Fatten up the drums, bro', 'Make these drums hit'],
    kitAlt: () => ['Now a second drum kit. Go weirder', 'A second set of drum sounds, nastier'],
    bass: () => ['Squelch time', 'Make this bass screeeeam!', 'Squelch it up'],
    bassAlt: () => ['A second bass sound. Even squelchier', 'Same bass, evil twin. Dial it in'],
    drive: () => ['How filthy can the bass get?', 'Set the dirt on the bass at its dirtiest'],
    delay: () => ['Echo... echo... echo... how much, at most?', 'Set the bass echo at its most'],
    beat: () => ['Program the best beat of your life', "Let's do some acid. Start with a beat"],
    beat2: () => ['Bar two: same beat, new trick', 'Mess with the beat for its second bar'],
    beatB: () => ['Now a second beat, nothing like the first', 'Program another beat. A different animal'],
    beatB2: () => ['Second beat, bar two: twist it', 'Mess with the second beat for its second bar'],
    fill: (c) => [`Smash out a fill to end ${beatOf(c)}`, `Give ${beatOf(c)} a fill to trip over`],
    hats: () => ['Draw the hats: how loud, how long', 'Make the hats breathe. Draw it'],
    line: () => ["Let's do some acid. Write a bassline", 'Write a bassline that misbehaves'],
    line2: () => ['Bend the bassline into a second one', 'Same bassline, different mood. Change it'],
    line3: () => ['One more: twist the bassline into a third', 'A third bassline. Get strange'],
    feel: (c) => [`Make ${lineOf(c)} slither: accents and slides`, `Accents and slides on ${lineOf(c)}. Go`],
    transpose: (c) => [`Shove ${lineOf(c)} up or down`, `Move ${lineOf(c)} somewhere new`],
    sweep: (c) => [(c.draft || c.given).at ? 'Filter wide open: where does the sweep end?' : 'Filter shut: where does the sweep start?'],
    editBeat: (c) => [c.target.fill != null ? `Edit fill ${c.target.fill + 1}` : `Edit ${beatOf(c)}` + (song.beats[c.target.beat][0].length > 16 ? `, bar ${(c.target.bar || 0) + 1}` : '')],
    editLine: (c) => [`Edit ${lineOf(c)}`],
  };
  const ALT_TITLE = {
    arp: () => 'Too lazy to write a bassline? Arpeggiate one',
    draw: () => 'Draw a picture. It becomes your bassline',
    binary: (c) => `Type any number. In binary, it's a fill for ${beatOf(c)}`,
    spell: () => 'Type a word. The bassline spells it',
    date: () => "Type today's date. Congrats, it's a bassline",
    morse: (c) => `Type a word. Its Morse code is a fill for ${beatOf(c)}`,
    tapLine: () => "Tap the pad in time. That's your bassline",
    tapBeat: () => "Tap the pad in time. That's your kick",
    pong: () => 'Play Pong. The ball writes the bassline',
    tilt: () => 'Tilt the phone to set the bass. Shake it too',
  };
  const titleOf = (card) => { if (card.alt && !card.altOff) return ALT_TITLE[card.alt](card); const all = TITLE[card.task](card); return all[(card.seed >>> 0) % all.length]; };
  const ensureDraft = (card) => { if (card.draft === undefined && card.given !== undefined) card.draft = clone(card.given); };
  let cardEl = null, toolEl = null, toolRev = 0;
  const retitle = () => { if (cardEl && song.current) cardEl.querySelector('h2').textContent = titleOf(song.current); };
  function showCard(anim) {
    const card = song.current, table = $('#table');
    listen = null; typing(false);
    if (!card) { cardEl = toolEl = null; if (finalePending()) showFinale(anim); else showMap(anim); renderHeader(); renderStrip(); replan(true); return; }
    ensureDraft(card);
    barView = 0;
    const t = TASKS[card.task];
    const el = h('div', 'card');
    el.style.setProperty('--cc', catColor(t.cat));
    el.innerHTML = `<span class="corner">${glyph(t.cat, 24)}</span>
      <h2></h2>
      <div class="tool"></div>
      <div class="cardfoot">
        <button class="cap" id="rerollBtn" type="button" aria-label="Reroll: have this card generate something" title="Reroll"><span class="die" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><b class="mono" id="helperCount"></b></button><span></span>
        <button class="cap" id="doneBtn" type="button" aria-label="Done" title="Done"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>`;
    table.innerHTML = ''; table.appendChild(el);
    cardEl = el; toolEl = el.querySelector('.tool');
    retitle();
    el.querySelector('#doneBtn').addEventListener('click', finish);
    el.querySelector('#rerollBtn').addEventListener('click', rerollCard);
    refreshTool();
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
    renderHeader(); renderStrip(); replan(true);
  }
  function refreshTool() {
    const card = song.current; if (!card || !toolEl) return;
    toolEl.innerHTML = ''; toolRev++;
    (card.alt && !card.altOff ? ALT_TOOLS[card.alt] : TOOLS[card.task]).build(card, toolEl);
  }
  /* every edit: hear it (on the card's own loop), save it. Turning a knob
     calls this many times a second, so the new loop is worked out once a frame. */
  let replanQueued = false;
  function changed(commit) {
    const card = song.current;
    if (card && card.draft !== undefined && card.draft !== null) card.result = Object.assign({}, card.result, { draft: card.draft });
    if (listen) { listen = null; renderStrip(); replan(true); }
    else if (!replanQueued) { replanQueued = true; requestAnimationFrame(() => { replanQueued = false; replan(false); }); }
    if (commit) save();
  }
  let finishing = false;
  function leave(act) {
    const card = song.current; if (!card || finishing) return;
    finishing = true;
    const was = song.ended;
    act(card);
    listen = null;
    save(true);
    const next = () => {
      finishing = false;
      if (song.test) nextTest(song); // testing: the odd cards first, one after another
      if (!song.current && !song.ended) deal(song); // after the cards: back to the map
      if (!was && song.ended) { song.revealed = false; echoOut(); } // the last card: the loop rings out, and the track waits to be played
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
    if (song.current.alt) song.current.altOff = true; // a reroll is an idea for the ordinary editor
    save(true);
    ensureDraft(song.current);
    retitle(); refreshTool(); renderHeader(); replan(false);
    const c = song.current;
    if (c.task === 'bass' || c.task === 'bassAlt') autoAudition('bass');
  }

  /* ---------- after the cards: the arrangement the app wrote, and a way into every loop ---------- */
  const BEAT_KEY = { a: 'Beat A', b: 'Beat B' }, LINE_NO = { main: 1, b: 2, c: 3 };
  const DIE = '<span class="die" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>';
  /* the cards are done: one last one, with nothing on it but play */
  const finalePending = () => !!song.ended && song.revealed === false;
  function echoOut() {
    if (!playing || !actx || !engine || !sched.plan) return;
    engine.ringOut(actx.currentTime + 0.01, sched.plan.step);
    playing = false; $('#play').classList.remove('lit'); clearInterval(sched.timer);
  }
  function reveal() {
    song.revealed = true; save(true);
    if (playing) stop();
    showCard(true);
    setTimeout(start, 60);
  }
  function showFinale(anim) {
    const table = $('#table'), el = h('div', 'card finale');
    el.style.setProperty('--cc', 'var(--hold)');
    el.appendChild(h('h2', null, '')).textContent = "That's a track. Press play";
    const body = h('div', 'tool');
    cap(body, '<svg viewBox="0 0 24 24" width="64" height="64" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg>', reveal, { cls: 'bigplay', label: 'Play the track from the top' });
    body.appendChild(h('div', 'finalname mono', '')).textContent = song.name || '';
    el.appendChild(body); el.appendChild(h('div', 'cardfoot'));
    table.innerHTML = ''; table.appendChild(el);
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
  }
  function showMap(anim) {
    const table = $('#table'), el = h('div', 'card map');
    el.style.setProperty('--cc', 'var(--hold)');
    el.appendChild(h('h2', null, '')).textContent = song.name || 'Your track';
    const body = h('div', 'mapbody');
    const arr = h('div', 'arr');
    (song.arr || []).forEach((sc, k) => {
      const b = h('button', 'arrsec', `<b class="${sc.mute ? 'mt' : ''}">${sc.beat.toUpperCase()}</b><i class="${sc.flat ? 'mt' : ''}">${sc.line ? LINE_NO[sc.line] : '·'}</i><u class="${sc.sweep != null ? 'sw' : ''}"></u>`);
      if (sc.hold) { const m = h('s', 'hd'); m.style.width = (sc.hold.bars / sc.bars * 100) + '%'; b.appendChild(m); }
      for (const f of sc.fills || []) { const m = h('s', 'fl'); m.style.left = ((f.bar + 1) / sc.bars * 100) + '%'; b.appendChild(m); }
      b.type = 'button'; b.style.flexGrow = sc.bars; b.dataset.sec = k; b.setAttribute('aria-label', `Section ${k + 1}, ${sc.bars} bars`);
      b.addEventListener('click', () => { listen = listen && listen.sec === k ? null : { sec: k }; if (!playing) start(); else replan(true); });
      arr.appendChild(b);
    });
    body.appendChild(arr);
    const open = (id, target) => { if (finishing || !openTask(song, id, target)) return; laneSel = 0; save(true); showCard(true); };
    const row = (name, cat) => { const r = h('div', 'mrow'); r.appendChild(h('span', 'maprow', name)); const k = h('div', 'mkeys'); r.appendChild(k); r.style.setProperty('--cc', catColor(cat)); body.appendChild(r); return k; };
    const key = (into, label, id, target) => { if (canOpen(song, id, target)) cap(into, label, () => open(id, target), { cls: 'mapkey made', label }); };
    const dr = row('Drums', 'rhythm');
    for (const b of madeBeats(song)) { const bars = song.beats[b][0].length / 16; for (let k = 0; k < bars; k++) key(dr, BEAT_KEY[b] + (bars > 1 ? ' ' + (k + 1) : ''), 'editBeat', { beat: b, bar: k }); }
    song.fills.forEach((f, i) => key(dr, 'Fill ' + (i + 1), 'editBeat', { fill: i }));
    key(dr, 'Hats', 'hats', {});
    key(dr, 'Sounds', 'kit', {}); key(dr, 'Sounds 2', 'kitAlt', {});
    const bs = row('Bass', 'pitch');
    for (const l of madeLines(song)) key(bs, 'Line ' + LINE_NO[l], 'editLine', { line: l });
    key(bs, 'Sweep', 'sweep', {});
    key(bs, 'Sound 2', 'bassAlt', {});
    if (canOpen(song, 'words', {})) { const vo = row('Voice', 'movement'); key(vo, 'Words', 'words', {}); key(vo, 'Steps', 'voice', {}); }
    const sg = row('Track', 'song');
    for (const [id, label] of [['tempo', 'Tempo'], ['key', 'Key'], ['master', 'Master'], ['name', 'Name']]) key(sg, label, id, {});
    el.appendChild(body);
    const foot = h('div', 'cardfoot');
    cap(foot, DIE, () => { song.arr = arrange(song); listen = null; save(true); showMap(false); renderStrip(); replan(true); }, { label: 'Arrange it another way' }).id = 'rerollBtn';
    foot.appendChild(h('span'));
    el.appendChild(foot);
    table.innerHTML = ''; table.appendChild(el);
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
  }

  /* ---------- header and strip ---------- */
  /* tempo and swing are always in reach: drag a readout. While their card
     is on the table the readouts are that card's two numbers. */
  const headCard = () => (song.current && song.current.task === 'tempo' ? song.current : null);
  const headVal = (key) => { const c = headCard(); return c ? (c.draft || c.given)[key] : song[key]; };
  function renderHeader() {
    $('#tempoOut b').textContent = headVal('tempo');
    $('#swingOut b').textContent = headVal('swing');
    $('#meterOut b').textContent = METER_NAMES[barSteps(song)];
    const card = song.current;
    $('#tempoOut').classList.toggle('open', !!headCard());
    $('#swingOut').classList.toggle('open', !!headCard());
    if (cardEl && card) { cardEl.querySelector('#helperCount').textContent = song.helpers; cardEl.querySelector('#rerollBtn').disabled = song.helpers < 1; }
  }
  for (const [key, label, min, max, px] of HEAD_NUMS) dragNum($('#' + key + 'Out'), {
    label, min, max, px, get: () => headVal(key),
    set: (v) => {
      const c = headCard();
      if (c) { ensureDraft(c); c.draft[key] = v; changed(false); refreshTool(); }
      else { if (key === 'tempo') setTempo(song, v); else setSwing(song, v); replan(false); }
      renderHeader();
    },
    end: () => save(),
  });
  dragNum($('#meterOut'), { label: 'Time signature', min: 0, max: METERS.length - 1, px: 16, get: () => METERS.indexOf(barSteps(song)), set: (v) => { setMeter(song, METERS[v]); renderHeader(); refreshTool(); replan(false); }, end: () => save() });
  function pathCards(into) {
    into.innerHTML = '';
    const list = song.history.map((x) => ({ cat: x.cat, off: x.skipped }));
    if (song.current && !song.current.revisit) list.push({ cat: TASKS[song.current.task].cat, cur: true });
    const room = Math.max(8, Math.floor((into.clientWidth || 400) / 18));
    for (const x of list.slice(-room)) {
      const c = h('span', 'pc' + (x.off ? ' passed' : '') + (x.cur ? ' cur' : ''), glyph(x.cat, 11));
      c.style.setProperty('--cc', catColor(x.cat));
      into.appendChild(c);
    }
  }
  /* mute and solo are for listening only: they are not saved and don't change the export */
  const mon = { mute: {}, solo: {} };
  const audible = (t) => (TRACKS.some((x) => mon.solo[x]) ? !!mon.solo[t] : !mon.mute[t]);
  /* the strip: the two tracks, then every loop made so far. Yellow is the
     loop this card works on; tap another to hear the card against it. */
  function renderStrip() {
    const tr = $('#tracks'); tr.innerHTML = '';
    const card = song.current, scene = sceneFor(previewSong(), card ? song.current : null, listen && listen.sec == null ? listen : null);
    const shown = TRACKS.filter((t) => t !== 'voice' || hasVoice(song) || (card && TASKS[card.task].track === 'voice'));
    tr.style.gridTemplateColumns = `repeat(${shown.length}, minmax(0, 1fr))`;
    for (const t of shown) {
      const c = h('div', 'trk' + (card && TASKS[card.task].track === t ? ' target' : '') + (hasMaterial(song, t) ? ' has' : ''));
      c.appendChild(h('b', null, TRACK_NAMES[t]));
      const vol = h('div', 'vol', '<i></i>'); vol.tabIndex = 0; vol.setAttribute('role', 'slider'); vol.setAttribute('aria-label', TRACK_NAMES[t] + ' level');
      const show = () => { vol.firstChild.style.width = (song.levels[t].level * 100) + '%'; vol.setAttribute('aria-valuetext', Math.round(song.levels[t].level * 100)); };
      const put = (v) => { setLevel(song, t, v); show(); if (engine) engine.set(t, audible(t) ? song.levels[t].level : 0, song.levels[t].pan); };
      let id = null;
      const at = (e) => { const r = vol.getBoundingClientRect(); put((e.clientX - r.left - 4) / (r.width - 8)); };
      vol.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { vol.setPointerCapture(id); } catch (_) {} at(e); });
      vol.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
      const end = (e) => { if (e.pointerId !== id) return; id = null; save(); };
      vol.addEventListener('pointerup', end); vol.addEventListener('pointercancel', end);
      vol.addEventListener('keydown', (e) => { const dn = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0; if (!dn) return; e.preventDefault(); put(song.levels[t].level + dn * 0.05); save(); });
      show(); c.appendChild(vol);
      cap(c, 'M', () => { mon.mute[t] = !mon.mute[t]; replan(false); renderStrip(); }, { cls: 'ms', lit: !!mon.mute[t], label: 'Mute ' + TRACK_NAMES[t] });
      cap(c, 'S', () => { mon.solo[t] = !mon.solo[t]; replan(false); renderStrip(); }, { cls: 'ms', lit: !!mon.solo[t], label: 'Solo ' + TRACK_NAMES[t] });
      tr.appendChild(c);
    }
    const secs = $('#secs'); secs.innerHTML = '';
    const chip = (kind, id, label) => {
      const mine = !!card && card.target[kind] === id, on = !!card && scene[kind] === id;
      const b = h('div', 'sec loop' + (mine ? ' target' : on ? ' listen' : ''), `<b>${label}</b>`);
      b.dataset[kind] = id;
      b.addEventListener('click', () => {
        if (!song.current) return; // on the map the sections are the way to listen
        listen = Object.assign({}, listen && listen.sec == null ? listen : null); if (listen[kind] === id || mine) delete listen[kind]; else listen[kind] = id;
        if (!listen.beat && !listen.line) listen = null;
        if (!playing) start(); else replan(true); renderStrip();
      });
      secs.appendChild(b);
    };
    for (const b of madeBeats(song)) chip('beat', b, BEAT_KEY[b]);
    if (madeBeats(song).length && madeLines(song).length) secs.appendChild(h('span', 'gap'));
    for (const l of madeLines(song)) chip('line', l, 'Line ' + LINE_NO[l]);
    pathCards($('#path'));
  }

  /* ==========================================================================
     Sound: the preview is the song with the current card's draft applied
     (committing it to a copy), so the loop always plays what Done would keep
     ========================================================================== */
  function resultOf(card) { const r = Object.assign({}, card.result); if (card.draft != null && r.pick == null && r.tap == null) r.draft = card.draft; return r; }
  function previewSong() {
    const pv = clone(song), card = pv.current;
    if (card && touched(card, resultOf(card))) { // an untouched card changes nothing
      try { TASKS[card.task].commit(pv, card, resultOf(card)); } catch (e) { /* half-made draft: hear the song as it is */ }
    }
    return pv;
  }
  /* the loop for this moment: the card's own loop with the other track's
     latest (a fill card: just the fill's bar); with no card, the whole
     arrangement, or the one section being listened to. A tempo card with
     nothing sequenced yet gets a metronome. */
  function buildLoop(pv) {
    const card = pv.current, BS = barSteps(pv), bar = stepDur(pv.tempo) * BS;
    let sections;
    if (!card && pv.arr) sections = listen && listen.sec != null && pv.arr[listen.sec] ? [pv.arr[listen.sec]] : pv.arr;
    else sections = [sceneFor(pv, card, listen && listen.sec == null ? listen : null)];
    let plan = planSong(pv, { sections });
    if (!plan.events.length && card && card.task === 'tempo') plan = { events: [0, 1, 2, 3].map((k) => ({ click: true, hi: k === 0, t: k * bar / 4 })), length: bar, marks: [] };
    if (!plan.length) plan.length = bar;
    plan.bar = bar; plan.step = bar / BS; plan.sections = sections;
    return plan;
  }
  const sched = { timer: 0, t0: 0, done: 0, plan: null, len: 1, bar: 2, step: 0.125 };
  function ensureAudio() {
    if (!actx) { actx = new (window.AudioContext || window.webkitAudioContext)(); engine = new Engine(actx, song); }
    if (actx.state === 'suspended') actx.resume();
  }
  function tune(pv) {
    engine.update(pv);
    for (const t of TRACKS) engine.set(t, audible(t) ? pv.levels[t].level : 0, pv.levels[t].pan);
  }
  /* swap in what should play now. The place in the bar is always kept, so
     a new card (or a new tempo) never drops the groove. */
  function replan(restart) {
    if (!actx) return;
    const pv = previewSong();
    tune(pv);
    const plan = buildLoop(pv), len = plan.length;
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
    o.onended = () => g.disconnect();
  }
  /* voices are made a fifth of a second ahead. If the page was held up for
     longer than that, what was missed is let go instead of fired late in a burst. */
  const AHEAD = 0.2;
  function tick() {
    if (!playing || !sched.plan || actx.state !== 'running') return;
    const pos = actx.currentTime - sched.t0, horizon = pos + AHEAD, L = sched.len;
    if (horizon <= sched.done) return;
    const a = Math.max(sched.done, pos - 0.01), b = horizon;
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
  $('#play').addEventListener('click', () => { if (song && finalePending()) { reveal(); return; } if (freed && playing) { freed = false; return; } if (playing) stop(); else start(); });
  /* hearing a sound while shaping it. If the loop is already playing that
     track, the loop is the audition; otherwise the sound is struck now. */
  function loopPlays(track) {
    if (!playing || !sched.plan || !audible(track) || actx.state !== 'running') return false;
    return sched.plan.events.some((e) => e.track === track);
  }
  function voiceFor(lane) {
    const c = song.current;
    if (c && c.draft) {
      if (c.task === 'kit' || c.task === 'kitAlt') return c.draft[lane === OPEN ? HAT : lane];
      if (c.task === 'editBeat') return c.draft.voices[lane === OPEN ? HAT : lane];
    }
    return song.kit.voices[lane];
  }
  function acidNow() {
    const c = song.current;
    if (c && c.draft) { if (c.task === 'bass' || c.task === 'bassAlt') return c.draft; if (c.task === 'editLine') return c.draft.acid; }
    return song.acid;
  }
  function auditionDrum(lane, quiet) {
    ensureAudio();
    if (quiet && loopPlays('drums')) return;
    playDrum(actx, engine.chans.drums.input, engine.noise, lane, voiceFor(lane), 0.9, actx.currentTime + 0.01);
  }
  function bassNote(midi, v, t, step) { engine.play({ track: 'bass', P: acidNow(), midi, v, dur: step, tempo: 15 / step }, t); }
  function auditionNote(midi, vel) {
    ensureAudio();
    if (loopPlays('bass')) return;
    tune(previewSong());
    bassNote(midi, vel || PLAIN_V, actx.currentTime + 0.01, sched.step * 1.4);
  }
  function auditionSynth(force) {
    ensureAudio();
    if (!force && loopPlays('bass')) return;
    const pv = previewSong(); tune(pv);
    const step = stepDur(pv.tempo);
    let t = actx.currentTime + 0.01;
    if (playing && sched.plan && actx.state === 'running') { const pos = t - sched.t0; t = sched.t0 + Math.ceil(pos / (step * 2) - 1e-6) * step * 2; } // on the next eighth
    [[0, 7], [2, 14]].forEach(([i, s]) => bassNote(degreeMidi(pv.key, pv.scale, s, BASS_BASE), PLAIN_V, t + i * step, step * 2));
  }
  /* choosing a key runs its scale up the bass */
  function auditionScale(o) {
    ensureAudio();
    tune(previewSong());
    const step = 0.125, t = actx.currentTime + 0.02;
    for (let k = 0; k <= 7; k++) bassNote(degreeMidi(o.key, o.scale, 7 + k, BASS_BASE), PLAIN_V, t + k * step, step);
  }
  let auditionAt = 0;
  function autoAudition(track, lane) {
    const t = performance.now();
    if (t - auditionAt < 220 || loopPlays(track)) return;
    auditionAt = t;
    if (track === 'drums') auditionDrum(lane); else auditionSynth();
  }

  /* ---------- the playhead: on step columns, and on the section and loops that are playing ---------- */
  let shown = '';
  function frame() {
    requestAnimationFrame(frame);
    let pos = -1;
    if (playing && actx && sched.plan && actx.state === 'running') { pos = actx.currentTime - sched.t0; if (pos >= 0) pos %= sched.len; }
    const card = song.current, stepN = pos >= 0 ? Math.floor(pos / sched.step) : -1;
    let sec = -1;
    if (!card && pos >= 0 && sched.plan.marks) { if (listen && listen.sec != null) sec = listen.sec; else sched.plan.marks.forEach((m, k) => { if (m.t <= pos + 1e-6) sec = k; }); }
    const sig = [stepN, sec, toolRev, card ? 1 : 0, listen ? JSON.stringify(listen) : ''].join('|');
    if (sig === shown) return;
    shown = sig;
    if (toolEl) {
      const BS = barSteps(song), on = stepN >= 0 && !listen, s16 = stepN % BS, loopBars = Math.max(1, Math.round(sched.len / sched.bar)), cur = Math.floor(stepN / BS) % loopBars;
      for (const c of toolEl.querySelectorAll('[data-step]')) {
        const bar = c.dataset.bar == null ? null : +c.dataset.bar;
        c.classList.toggle('now', on && +c.dataset.step === s16 && (bar == null || loopBars <= bar || cur === bar));
      }
    }
    if (!card) {
      for (const c of document.querySelectorAll('.arrsec')) { c.classList.toggle('now', +c.dataset.sec === sec); c.classList.toggle('held', !!listen && listen.sec === +c.dataset.sec); }
      const sc = sec >= 0 && song.arr ? song.arr[sec] : null;
      for (const c of document.querySelectorAll('.sec.loop')) c.classList.toggle('playing', !!sc && (c.dataset.beat === sc.beat || (!!sc.line && c.dataset.line === sc.line)));
    }
  }

  /* ==========================================================================
     Export: one planned set of hits for the mix and every stem, as a zip of WAVs
     ========================================================================== */
  const EXPORT_SR = 44100;
  const fileSafe = (s) => (s || 'mono').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'mono';
  async function renderPlan(pv, plan, only) {
    const len = plan.length + 2.5;
    const off = new OfflineAudioContext(2, Math.ceil(len * EXPORT_SR), EXPORT_SR);
    const eng = new Engine(off, pv, { dry: !!only, only });
    /* voices are made a second ahead of the render, not all at once: thousands
       of idle nodes in the graph make an offline render many times slower */
    const evs = plan.events.filter((e) => !only || e.track === only).sort((a, b) => a.t - b.t);
    let next = 0;
    const feed = (until) => { for (; next < evs.length && evs[next].t < until; next++) eng.play(evs[next], evs[next].t + 0.02); };
    if (off.suspend) { feed(1.5); for (let t = 1; t < len; t++) off.suspend(t).then(() => { feed(t + 1.5); off.resume(); }); }
    else feed(Infinity);
    const buf = await off.startRendering();
    return [buf.getChannelData(0), buf.getChannelData(1)];
  }
  let exporting = false;
  async function exportSong() {
    if (exporting) return;
    const pv = clone(song); pv.current = null;
    if (!pv.arr) pv.arr = arrange(pv, pv.seed); // mid-cards: an arrangement of what there is so far
    const plan = planSong(pv);
    if (!plan.events.length) { toast('—'); return; }
    exporting = true; $('#exportBtn').classList.add('lit');
    try {
      const base = fileSafe(pv.name || 'mono-' + pv.seed.toString(36));
      toast('mix');
      const files = [{ name: `${base}/${base}-mix.wav`, data: encodeWav(await renderPlan(pv, plan, null), EXPORT_SR) }];
      const used = TRACKS.filter((t) => plan.events.some((e) => e.track === t));
      for (const [k, t] of used.entries()) {
        toast(`stem ${k + 1}/${used.length}`);
        files.push({ name: `${base}/stems/${k + 1}-${t}.wav`, data: encodeWav(await renderPlan(pv, plan, t), EXPORT_SR) });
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
    if (Math.round(card.secs * 4) % 20 === 0) save();
  }, 250);
  function newSong2(test) {
    song = newSong((Math.random() * 4294967295) >>> 0);
    song.created = Date.now();
    listen = null; mon.mute = {}; mon.solo = {};
    if (test) { startTest(song); nextTest(song); } else deal(song);
    save(true);
    $('#menu').classList.remove('open');
    showCard(true);
    if (!playing) start();
  }
  $('#menuBtn').addEventListener('click', () => $('#menu').classList.add('open'));
  $('#menu').addEventListener('click', (e) => { if (e.target.id === 'menu') $('#menu').classList.remove('open'); });
  $('#newOpen').addEventListener('click', () => newSong2(false));
  $('#testOpen').addEventListener('click', () => newSong2(true));
  /* the look: light or dark (the device's, until chosen), and a colour scheme */
  const SCHEMES = ['console', 'dark', 'pink', 'yellow', 'acid', 'indigo'];
  const look = { scheme: 'console', hi: null };
  try { Object.assign(look, JSON.parse(localStorage.getItem('mono.look') || '{}')); } catch (_) {}
  const HI = { yellow: '#FFD21F', pink: '#FF2E93', acid: '#B8FF1F', red: '#E8452C', violet: '#9B6BFF', blue: '#2F6BFF' };
  const HI_OWN = { console: 'yellow', dark: 'yellow', pink: 'blue', yellow: 'red', acid: 'violet', indigo: 'yellow' }; // a scheme's own highlight is one of these, never its own colour
  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  function applyLook(keep) {
    const root = document.documentElement;
    delete root.dataset.theme; root.dataset.scheme = SCHEMES.includes(look.scheme) ? look.scheme : 'console';
    const hiName = HI[look.hi] ? look.hi : HI_OWN[root.dataset.scheme], hi = HI[hiName]; // none chosen: the scheme's own
    if (hi) { root.style.setProperty('--hold', hi); root.style.setProperty('--on-ink', lum(hi) > 0.55 ? '#15120A' : '#FFFFFF'); } else { root.style.removeProperty('--hold'); root.style.removeProperty('--on-ink'); }
    for (const b of document.querySelectorAll('#look [data-scheme]')) b.classList.toggle('lit', b.dataset.scheme === root.dataset.scheme);
    for (const b of document.querySelectorAll('#look [data-hi]')) b.classList.toggle('lit', b.dataset.hi === hiName);
    if (keep) { try { localStorage.setItem('mono.look', JSON.stringify(look)); } catch (_) {} }
  }
  $('#lookBtn').addEventListener('click', () => $('#look').classList.add('open'));
  $('#look').addEventListener('click', (e) => { if (e.target.id === 'look') $('#look').classList.remove('open'); });
  for (const b of document.querySelectorAll('#look [data-scheme]')) b.addEventListener('click', () => { look.scheme = b.dataset.scheme; applyLook(true); });
  for (const b of document.querySelectorAll('#look [data-hi]')) b.addEventListener('click', () => { look.hi = b.dataset.hi; applyLook(true); });
  applyLook(false);
  let toastT = 0;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1600); }
  document.addEventListener('visibilitychange', () => { if (document.hidden && song) save(true); });
  window.addEventListener('resize', () => song && renderStrip());

  /* ---------- start: resume exactly where the song was, mid-card included ---------- */
  (async () => {
    song = await initStore();
    if (!song) { song = newSong((Math.random() * 4294967295) >>> 0); song.created = Date.now(); }
    if (!song.current && !song.ended) { if (song.test) nextTest(song); if (!song.current) deal(song); }
    save();
    showCard(true);
    requestAnimationFrame(frame);
    window.__mono = { alt: (name) => { const c = song.current; c.alt = name; c.altState = altStart(name); delete c.altOff; showCard(false); }, get song() { return song; }, finish, rerollCard, previewSong, exportSong, mon, sched, open: (id, target) => { if (openTask(song, id, target)) showCard(false); }, voices: () => (engine ? engine.voices || 0 : 0), phase: () => (actx && playing && actx.state === 'running' ? { frac: ((((actx.currentTime - sched.t0) % sched.bar) + sched.bar) % sched.bar) / sched.bar, t: actx.currentTime, bar: sched.bar } : null) }; // for tests
    try { if (!finalePending()) start(); } catch (e) { /* no sound until a touch */ }
  })();
})();

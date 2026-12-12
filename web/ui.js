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
  /* undo and redo: the song as it was at every change that was kept (a card's
     edits, Done, a Reroll, the header), the card on the table included */
  const hist = { past: [], future: [] };
  const snap = () => JSON.stringify(song, (k, v) => (k === 'secs' ? undefined : v));
  function histMark() {
    if (!song) return;
    const now = snap();
    if (hist.past[hist.past.length - 1] === now) return;
    hist.past.push(now); if (hist.past.length > 80) hist.past.shift();
    hist.future = []; histKeys();
  }
  function histKeys() { const u = $('#undoBtn'), r = $('#redoBtn'); if (u) u.disabled = hist.past.length < 2; if (r) r.disabled = !hist.future.length; }
  function histGo(back) {
    if (finishing) return;
    if (back) { if (hist.past.length < 2) return; hist.future.push(hist.past.pop()); } else { if (!hist.future.length) return; hist.past.push(hist.future.pop()); }
    song = JSON.parse(hist.past[hist.past.length - 1]);
    histKeys(); save(true, true); showCard(false);
  }
  function save(now, quiet) {
    if (!quiet) histMark();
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
  TOOLS.kit = {
    build(card, root) {
      const d = card.draft, box = h('div', 'kit'), head = h('div', 'kitrow kithead', '<span></span>');
      for (const [, label] of DRUM_KNOBS) head.appendChild(h('span', 'knob-label', label));
      head.appendChild(h('span', 'knob-label', card.task === 'kit' ? 'Pattern' : ''));
      box.appendChild(head);
      for (const lane of KIT_ROWS) {
        const row = h('div', 'kitrow'), pads = h('div', 'kitpads');
        for (const l of lane === HAT ? [HAT, OPEN] : [lane]) {
          const pad = cap(pads, `<b>${DRUM_SHORT[l]}</b>`, () => {}, { cls: 'pad', label: 'Hear the ' + DRUM_NAMES[l].toLowerCase() });
          pad.addEventListener('pointerdown', () => auditionDrum(l));
        }
        row.appendChild(pads);
        for (const [key, label] of DRUM_KNOBS) knob(row, { label, value: d[lane][key], onInput: (v) => { d[lane][key] = v; if (lane === HAT) d[OPEN][key] = v; changed(false); autoAudition('drums', lane); }, onEnd: () => changed(true) });
        if (lane === HAT && card.task === 'kit') knob(row, { label: 'Hat pattern', value: d[HAT].move || 0, min: 0, max: HAT_PRESETS - 1, step: 1, travel: 420, fmt: (v) => String(v), onInput: (v) => { d[HAT].move = v; d[OPEN].move = v; changed(false); }, onEnd: () => changed(true) });
        else row.appendChild(h('span'));
        box.appendChild(row);
      }
      root.appendChild(box);
    },
  };

  /* ---------- the acid bass: a 303's front panel ---------- */
  const ACID_LABEL = { wave: 'Wave', cutoff: 'Cutoff', res: 'Resonance', env: 'Env mod', dec: 'Decay', accent: 'Accent' };
  const ACID_SHORT = { wave: 'Wave', cutoff: 'Cutoff', res: 'Reso', env: 'Env', dec: 'Decay', accent: 'Accent' };
  const waveFmt = (v) => (v < 0.02 ? 'SAW' : v > 0.98 ? 'SQR' : Math.round(v * 100));
  /* the engine, then the sound's knobs. The first two knobs are the engine's own: their names and readouts follow it. */
  function acidKnobs(g, d, labels) {
    const els = {}, own = { wave: 0, color: 1 };
    const name = (k) => (k in own ? ENGINE_KNOBS[engineOf(d)][own[k]] : labels[k]);
    const fmt = (k) => (v) => (k === 'wave' && engineOf(d) === 'acid' ? waveFmt(v) : k === 'color' && engineOf(d) === 'fm' ? '×' + fmRatio(v) : Math.round(v * 100));
    const relabel = () => { for (const k in own) { els[k].querySelector('.knob-label').textContent = name(k); els[k].setAttribute('aria-label', name(k)); els[k].querySelector('.knob-value').textContent = fmt(k)(d[k] || 0); } };
    knob(g, { label: 'Engine', value: ENGINES.indexOf(engineOf(d)), min: 0, max: ENGINES.length - 1, step: 1, travel: 130, fmt: (v) => ENGINE_NAMES[ENGINES[v]], onInput: (v) => { d.engine = ENGINES[v]; relabel(); changed(false); autoAudition('bass'); }, onEnd: () => changed(true) });
    for (const k of ACID_KNOBS) els[k] = knob(g, { label: name(k), value: d[k] || 0, fmt: k in own ? fmt(k) : null, onInput: (v) => { d[k] = v; changed(false); autoAudition('bass'); }, onEnd: () => changed(true) });
  }
  const acidTool = {
    build(card, root) {
      const d = card.draft, keys = h('div', 'keys');
      const pad = cap(keys, padIcon, () => {}, { cls: 'pad', label: 'Hear it' });
      pad.addEventListener('pointerdown', () => auditionSynth(true));
      root.appendChild(keys);
      const g = h('div', 'knobgrid acid'); g.style.setProperty('--cols', 4);
      acidKnobs(g, d, ACID_LABEL);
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
  TOOLS.fill = { build: (card, root) => drumGrid(root, card.draft) };
  /* a roll: two rows, the snare over the kick. Every step is one or the other: touching a step in a row gives it to that drum. */
  TOOLS.roll = {
    build(card, root) {
      const lanes = card.draft, BS = barSteps(song), grid = h('div', 'grid drums roll'), els = {};
      grid.style.gridTemplateColumns = '30px repeat(' + BS + ', minmax(0, 1fr))';
      let down = false;
      const set = (li, i) => {
        if (isHit(lanes[li][i])) return;
        const other = li === 0 ? 1 : 0;
        lanes[li][i] = { v: 0.9 }; lanes[other][i] = null;
        els[li + ':' + i].classList.add('on'); els[other + ':' + i].classList.remove('on');
        auditionDrum(li, true); changed(false);
      };
      for (const li of [1, 0]) {
        grid.appendChild(h('span', 'lanelbl', DRUM_SHORT[li]));
        for (let i = 0; i < BS; i++) {
          const c = h('div', 'cell' + (i % 4 === 0 ? ' beat' : '') + (isHit(lanes[li][i]) ? ' on' : ''));
          c.dataset.step = i; els[li + ':' + i] = c;
          c.addEventListener('pointerdown', (e) => { e.preventDefault(); down = true; if (c.hasPointerCapture && c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId); set(li, i); });
          c.addEventListener('pointerenter', (e) => { if (down && e.buttons) set(li, i); });
          grid.appendChild(c);
        }
      }
      const stop = () => { if (down) { down = false; changed(true); } };
      grid.addEventListener('pointerup', stop); grid.addEventListener('pointerleave', stop); grid.addEventListener('pointercancel', stop);
      root.appendChild(grid);
    },
  };
  const HAT_ICON = {
    vel: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 13V9M8 13V6M13 13V3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    len: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 3v10h12C9 13 4 10 2 3z" fill="currentColor"/></svg>',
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
  const paintCol = (col, cell, lo = 0, n = BASS_DEGREES) => {
    const on = isHit(cell), s = cell && cell.n ? cell.n.s : null;
    col.classList.toggle('on', on); col.classList.toggle('none', s == null); col.classList.toggle('flag', isAccent(cell)); col.classList.toggle('tied', on && !!cell.tie);
    if (s != null) { const at = clamp(s - lo, 0, n - 1); col.firstChild.style.height = ((at + 0.5) / n * 100) + '%'; col.lastChild.style.bottom = (at / n * 100) + '%'; }
  };
  /* a card's register: the lowest scale step the sliders reach, and how many they span */
  const spanOf = (card) => { const [a, b] = cleanRange(card && card.range); return [a, b - a + 1]; };
  /* o.range: a card whose `range` the bar beside the sliders sets. The sliders' whole height is that register, and the line is kept inside it. */
  function lineEditor(root, cells, o) {
    const wrap = h('div', 'seq' + (o.edit ? '' : ' ref') + (o.cls ? ' ' + o.cls : '') + (o.range ? ' ranged' : '')), sl = h('div', 'sliders'), cols = [], rows = {};
    let [lo, span] = spanOf(o.range);
    const fit = (from) => { fitRange(from, [lo, lo + span - 1]).forEach((c, i) => { cells[i] = c; }); };
    if (o.range && o.range.range) fit(cells);
    const BS = barSteps(song); sl.style.gridTemplateColumns = 'repeat(' + BS + ', minmax(0, 1fr))';
    for (let i = 0; i < BS; i++) { const c = h('div', 'scol' + (i % 4 === 0 ? ' beat' : ''), '<i></i><b></b>'); c.dataset.step = i; sl.appendChild(c); cols.push(c); }
    const roots = [0, 7, 14].map((r) => { const ln = h('u', 'rootline'); sl.appendChild(ln); return [r, ln]; });
    const zoom = () => { sl.style.setProperty('--rows', span); for (const [r, ln] of roots) { ln.style.display = r >= lo && r < lo + span ? '' : 'none'; ln.style.bottom = ((r - lo + 0.5) / span * 100) + '%'; } };
    zoom();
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
        paintCol(cols[i], cells[i], lo, span);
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
      const at = (e) => { const b = sl.getBoundingClientRect(); put(clamp(Math.floor((e.clientX - b.left) / b.width * BS), 0, BS - 1), lo + clamp(Math.floor((1 - (e.clientY - b.top) / b.height) * span), 0, span - 1)); };
      sl.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { sl.setPointerCapture(id); } catch (_) {} at(e); });
      sl.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
      const end = (e) => { if (e.pointerId !== id) return; id = null; changed(true); };
      sl.addEventListener('pointerup', end); sl.addEventListener('pointercancel', end);
    }
    if (o.range) {
      // the register: a bar the height of the whole range, with a handle at each end of the part in use
      const bar = h('div', 'rangebar', '<i></i><b class="cap"></b><b class="cap"></b>'), seg = bar.firstChild, hs = bar.querySelectorAll('b');
      bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Register');
      for (const r of [0, 7, 14]) { const tk = h('u'); tk.style.bottom = ((r + 0.5) / BASS_DEGREES * 100) + '%'; bar.appendChild(tk); }
      const show = () => { const a = lo / BASS_DEGREES * 100, b = (lo + span) / BASS_DEGREES * 100; seg.style.bottom = a + '%'; seg.style.height = (b - a) + '%'; hs[0].style.bottom = a + '%'; hs[1].style.bottom = b + '%'; };
      let drag = null;
      const move = (e) => {
        const r = bar.getBoundingClientRect(), d = clamp((1 - (e.clientY - r.top) / r.height) * BASS_DEGREES, 0, BASS_DEGREES);
        let a = lo, b = lo + span - 1;
        if (drag.top) b = clamp(Math.ceil(d) - 1, a + RANGE_MIN, BASS_DEGREES - 1); else a = clamp(Math.floor(d), 0, b - RANGE_MIN);
        if (a === lo && b === lo + span - 1) return;
        lo = a; span = b - a + 1; o.range.range = [a, b];
        fit(drag.base); zoom(); show(); paint(); changed(false);
      };
      bar.addEventListener('pointerdown', (e) => {
        e.preventDefault(); try { bar.setPointerCapture(e.pointerId); } catch (_) {}
        const r = bar.getBoundingClientRect(), d = (1 - (e.clientY - r.top) / r.height) * BASS_DEGREES;
        drag = { id: e.pointerId, top: Math.abs(d - (lo + span)) < Math.abs(d - lo), base: clone(cells) }; // the nearer handle; the line as it was comes back if the register opens again
        hs[drag.top ? 1 : 0].classList.add('active'); move(e);
      });
      bar.addEventListener('pointermove', (e) => { if (drag && drag.id === e.pointerId) move(e); });
      const end = (e) => { if (!drag || drag.id !== e.pointerId) return; hs.forEach((x) => x.classList.remove('active')); drag = null; changed(true); };
      bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
      show(); wrap.insertBefore(bar, sl.nextSibling);
    }
    paint(); root.appendChild(wrap);
    return { paint };
  }
  TOOLS.line = TOOLS.line2 = { build: (card, root) => lineEditor(root, card.draft, { edit: true, rows: ['gate', 'accent', 'slide'], cls: 'full', range: card }) };
  /* after the cards: a bassline on one screen: its notes, accents and slides, and the bass's sound and effects */
  TOOLS.editLine = {
    build(card, root) {
      const d = card.draft;
      lineEditor(root, d.cells, { edit: true, rows: ['gate', 'accent', 'slide'], cls: 'tight' });
      const g = h('div', 'knobgrid mini'); g.style.setProperty('--cols', 7);
      acidKnobs(g, d.acid, ACID_SHORT);
      fxKnobs(g, d.drive, [['mix', 'Drive'], ['a', 'Heat']]);
      fxKnobs(g, d.delay, [['mix', 'Echo'], DELAY_KNOBS[1], ['fb', 'Feedbk'], ['tone', 'Tone']]);
      root.appendChild(g);
    },
  };

  /* ---------- odd ways to do a card: a slosh of acid, a picture, a number ---------- */
  /* our own keys, not the system's: a field is a box that shows what was
     typed, and the keys sit in the card under it. Nothing to scroll or cover. */
  const BACK_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8.5 5.5h12v13h-12L2.5 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M11 9.3l5.4 5.4M16.4 9.3l-5.4 5.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  let kbField = null;
  /* o: {value, max, label, ok: (ch) => allowed, hint, mono, title, onInput(value)} */
  function typeField(o) {
    const el = h('div', 'namefield typed' + (o.mono ? ' mono' : ''), '<span></span><i></i>'); el.tabIndex = 0; el.setAttribute('role', 'textbox'); el.setAttribute('aria-label', o.label);
    const f = { el, value: String(o.value == null ? '' : o.value), max: o.max || 16, onFull: null };
    const show = () => { el.firstChild.textContent = f.value || o.hint || ''; el.classList.toggle('hint', !f.value && !!o.hint); el.classList.toggle('small', f.value.length > 14); el.classList.toggle('tiny', f.value.length > 24); };
    f.put = (ch) => {
      if (ch === 'back') { if (!f.value) return; f.value = f.value.slice(0, -1); }
      else { if (f.value.length >= f.max || !o.ok(ch) || (ch === ' ' && (!f.value || f.value.endsWith(' ')))) return; f.value += ch; }
      show(); o.onInput(f.value);
      if (ch !== 'back' && f.value.length >= f.max && f.onFull) f.onFull();
    };
    f.focus = () => { kbField = f; for (const x of document.querySelectorAll('.namefield.typed')) x.classList.toggle('sel', x === el); };
    el.addEventListener('pointerdown', () => f.focus());
    show();
    return f;
  }
  /* kind: 'abc' (letters; o.space, o.digits, o.ask add keys) or '123' (one row of digits) */
  function keyboard(root, kind, o = {}) {
    const kb = h('div', 'kb');
    const key = (row, html, ch, cls) => {
      const b = h('button', 'cap kbk' + (cls ? ' ' + cls : ''), html); b.type = 'button'; b.tabIndex = -1; if (ch === 'back') b.setAttribute('aria-label', 'Delete'); if (ch === ' ') b.setAttribute('aria-label', 'Space');
      let rpt = 0; const stop = () => { clearTimeout(rpt); clearInterval(rpt); };
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); const f = kbField; if (!f || !f.el.isConnected) return; f.put(ch); if (ch === 'back') { stop(); rpt = setTimeout(() => { rpt = setInterval(() => f.put('back'), 70); }, 380); } });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, stop);
      row.appendChild(b);
    };
    const row = (chars, more) => { const r = h('div', 'kbrow'); for (const ch of chars) key(r, ch, ch); if (more) more(r); kb.appendChild(r); return r; };
    if (kind === '123') { row('1234567890'); row('', (r) => key(r, BACK_ICON, 'back', 'back')); }
    else {
      if (o.digits) row('1234567890');
      row('qwertyuiop'); row('asdfghjkl');
      row('zxcvbnm', (r) => key(r, BACK_ICON, 'back', 'back'));
      if (o.space) { const r = h('div', 'kbrow'); if (o.ask) key(r, "'", "'"); key(r, '', ' ', 'space'); if (o.ask) key(r, '?', '?'); kb.appendChild(r); }
    }
    if (o.more) o.more(kb.lastChild); // one more key at the end of the last row
    root.appendChild(kb);
    return kb;
  }
  // a real keyboard, where there is one, types into the same field
  document.addEventListener('keydown', (e) => {
    const f = kbField;
    if (!f || !f.el.isConnected || e.metaKey || e.ctrlKey || e.altKey) return;
    const a = document.activeElement; if (a && a !== f.el && a !== document.body && !a.classList.contains('kbk') && a.tagName !== 'BUTTON') return;
    if (e.key === 'Backspace') { e.preventDefault(); f.put('back'); }
    else if (e.key === 'Enter' && song.current && song.current.task === 'name') finish();
    else if (e.key.length === 1) { e.preventDefault(); f.put(/[A-Z]/.test(e.key) ? e.key.toLowerCase() : e.key); }
  });
  const isLetter = (ch) => /^[a-z]$/.test(ch), isDigit = (ch) => /^[0-9]$/.test(ch);
  const ALT_TOOLS = {};
  const EDIT_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4 20 7.5 8.5 19z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  const altMade = (card) => { card.draft = altDraft(card); };
  const altEdit = (into, card) => cap(into, EDIT_ICON, () => { card.altOff = true; ensureDraft(card); save(); retitle(); refreshTool(); }, { label: 'Edit it by hand' });
  /* a slosh of acid: tap and it freezes, its surface settles into the tops of
     the step sliders, and the rest of the bassline card comes up around them */
  ALT_TOOLS.slosh = {
    build(card, root) {
      const st = card.altState, BS = barSteps(song), rev = toolRev;
      lineEditor(root, card.draft, { edit: true, rows: ['gate', 'accent', 'slide'], cls: 'full veiled', range: card });
      const sl = root.querySelector('.sliders'), cv = h('canvas', 'slosh'); sl.appendChild(cv);
      const r = rngFrom(card.seed >>> 0), ph = [0, 1, 2, 3, 4].map(() => r() * 6.283), t00 = performance.now();
      // the surface: the tank rocking, a few standing waves, a ripple running across
      const surf = (x, t) => clamp(0.5 + 0.3 * Math.sin(t * 1.5 + ph[0]) * (x - 0.5) * 2 * Math.cos(t * 0.37 + ph[4]) + 0.15 * Math.cos(Math.PI * x) * Math.sin(t * 2.3 + ph[1]) + 0.11 * Math.cos(2 * Math.PI * x) * Math.sin(t * 3.4 + ph[2]) + 0.07 * Math.sin(5 * Math.PI * x - t * 4.6 + ph[3]) + 0.04 * Math.sin(9 * Math.PI * x + t * 6.1), 0.04, 0.97);
      let frozen = null, at = 0;
      const drainAt = Array.from({ length: 16 }, () => r());
      const paint = () => {
        if (!cv.isConnected || rev !== toolRev) return;
        const b = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, W = Math.round(b.width * dpr), H = Math.round(b.height * dpr);
        if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
        const g = cv.getContext('2d'), now = performance.now(), t = (frozen ? frozen.t : now - t00) / 1000, el = frozen ? now - at : 0, k = clamp(el / 1500, 0, 1), k1 = clamp(el / 380, 0, 1), e = k1 * k1 * (3 - 2 * k1);
        g.clearRect(0, 0, W, H);
        const top = (px) => {
          const x = px / W, y = surf(x, t);
          if (!frozen) return y;
          const i = Math.min(BS - 1, Math.floor(x * BS)), c = card.draft[i];
          // first the surface squares off into the steps; then it drains, each step's column sinking in its own time, and the sliders are left standing
          const lvl = y + ((isHit(c) ? (c.n.s + 0.5) / BASS_DEGREES : 0) - y) * e, w = clamp((el - 260 - drainAt[i] * 420) / 780, 0, 1);
          return lvl * (1 - w * w * (3 - 2 * w));
        };
        const fill = g.createLinearGradient(0, 0, 0, H); fill.addColorStop(0, '#C8FF3D'); fill.addColorStop(1, '#3FA80E');
        g.fillStyle = fill; g.globalAlpha = 1 - 0.35 * clamp((el - 260) / 1100, 0, 1);
        g.beginPath(); g.moveTo(0, H);
        for (let px = 0; px <= W; px += 2) g.lineTo(px, H - top(Math.min(px, W - 1)) * H);
        g.lineTo(W, H); g.closePath(); g.fill();
        g.globalAlpha = 1; g.strokeStyle = '#EAFFB0'; g.lineWidth = 2.5 * dpr; g.lineJoin = 'round';
        g.beginPath(); for (let px = 0; px <= W; px += 2) { const y = H - top(Math.min(px, W - 1)) * H; if (px) g.lineTo(px, y); else g.moveTo(px, y); } g.stroke();
        if (frozen && k >= 1) { card.altOff = true; save(); retitle(); refreshTool(); const q = toolEl.querySelector('.seq'); if (q && !reduceMotion) q.classList.add('reveal'); return; }
        requestAnimationFrame(paint);
      };
      const grab = (e) => {
        if (frozen || rev !== toolRev) { root.removeEventListener('pointerdown', grab); return; }
        e.preventDefault();
        frozen = { t: performance.now() - t00 }; at = performance.now();
        st.h = Array.from({ length: 16 }, (x, i) => Math.round(surf((i % BS + 0.5) / BS, frozen.t / 1000) * 1000) / 1000);
        altMade(card); changed(true);
        // the sliders are there under the liquid from now on, set to what was grabbed
        const seq = root.querySelector('.seq'); if (seq) { seq.querySelectorAll('.scol').forEach((col, i) => paintCol(col, card.draft[i], ...spanOf(card))); seq.classList.add('drain'); }
      };
      root.addEventListener('pointerdown', grab);
      requestAnimationFrame(paint);
    },
  };
  ALT_TOOLS.draw = {
    build(card, root) {
      const st = card.altState, pad = h('div', 'picture'), els = []; pad.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
      for (let r = PIC_ROWS - 1; r >= 0; r--) for (let i = 0; i < barSteps(song); i++) { const c = h('i', st.px[i].includes(r) ? 'on' : ''); c.dataset.step = i; els[r * 16 + i] = c; pad.appendChild(c); }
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
      const st = card.altState, row = h('div', 'gates bits'), cells = []; row.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
      for (let j = 0; j < barSteps(song); j++) { const c = h('i', j % 4 ? '' : 'beat'); c.dataset.step = j; row.appendChild(c); cells.push(c); }
      const paint = () => { const bits = binaryBits(st.num); cells.forEach((c, j) => { c.textContent = bits ? bits[j] : ''; c.classList.toggle('on', bits[j] === '1'); }); };
      const f = typeField({ value: st.num, max: 15, label: 'A number', mono: true, ok: isDigit, onInput: (v) => { st.num = v; altMade(card); paint(); changed(false); } });
      root.appendChild(f.el); root.appendChild(row); keyboard(root, '123', { more: (r) => altEdit(r, card) }); f.focus();
      paint();
    },
  };

  const linePeek = (root, card) => { const box = h('div', 'stack'); root.appendChild(box); const draw = () => { box.innerHTML = ''; lineEditor(box, card.draft, { rows: [], cls: 'short' }); }; draw(); return draw; };
  const altField = (card, key, o) => {
    const st = card.altState;
    return typeField({ value: st[key], max: o.max || 16, label: o.label, mono: !!o.digits, hint: o.hint, ok: o.digits ? isDigit : o.space ? (ch) => isLetter(ch) || ch === ' ' : isLetter, onInput: (v) => { st[key] = v; altMade(card); o.show(); changed(false); } });
  };
  const altFoot = (root, card, more) => { const k = h('div', 'keys altfoot'); if (more) more(k); altEdit(k, card); root.appendChild(k); return k; };
  /* a word, or a date, spelled out as a bassline */
  ALT_TOOLS.spell = { build(card, root) { let draw = () => {}; const f = altField(card, 'word', { label: 'A word', space: true, show: () => draw() }); root.appendChild(f.el); draw = linePeek(root, card); keyboard(root, 'abc', { space: true, more: (r) => altEdit(r, card) }); f.focus(); } };
  ALT_TOOLS.date = {
    build(card, root) {
      const row = h('div', 'datefields'), f = [];
      let draw = () => {};
      for (const [key, label, max] of [['d', 'Day', 2], ['m', 'Month', 2], ['y', 'Year', 4]]) {
        const i = altField(card, key, { label, digits: true, max, show: () => draw() }), box = h('label', 'datefield'); f.push(i); box.appendChild(i.el); box.appendChild(h('small', null, label)); row.appendChild(box);
      }
      f.forEach((i, k) => { i.onFull = () => { if (k < 2) f[k + 1].focus(); }; });
      root.appendChild(row); draw = linePeek(root, card); keyboard(root, '123', { more: (r) => altEdit(r, card) }); (f.find((i) => i.value.length < i.max) || f[2]).focus();
    },
  };
  /* Morse: the word's dots and dashes along the bar */
  ALT_TOOLS.morse = {
    build(card, root) {
      const row = h('div', 'gates bits'), cells = []; row.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
      for (let j = 0; j < barSteps(song); j++) { const c = h('i', j % 4 ? '' : 'beat'); c.dataset.step = j; row.appendChild(c); cells.push(c); }
      card.altState.n = barSteps(song);
      const paint = () => { const code = morseCode(card.altState.word, barSteps(song)); cells.forEach((c, j) => { const x = code[j] || ' '; c.textContent = x === '.' ? '·' : x === '-' ? '–' : ''; c.classList.toggle('on', x !== ' '); }); };
      const f = altField(card, 'word', { label: 'A word', max: 24, show: paint }); root.appendChild(f.el); root.appendChild(row); keyboard(root, 'abc', { more: (r) => altEdit(r, card) }); f.focus(); paint();
    },
  };
  /* Pong: move the bat, tap to serve. The ball writes the step it is over,
     out and back, for as long as the rally lasts; let it past and what it
     wrote stays. */
  ALT_TOOLS.pong = {
    build(card, root) {
      const st = card.altState, BS = barSteps(song), TOP = BASS_DEGREES - 1, field = h('div', 'pong'), bat = h('b'), ball = h('i'), dots = [];
      if (!Array.isArray(st.rows)) { st.rows = Array(16).fill(null); st.acc = Array(16).fill(false); }
      for (let j = 0; j < BS; j++) { const lane = h('s'); lane.dataset.step = j; lane.style.left = (j / BS * 100) + '%'; lane.style.width = (100 / BS) + '%'; field.appendChild(lane); const d = h('u'); field.appendChild(d); dots.push(d); }
      field.appendChild(bat); field.appendChild(ball); root.appendChild(field); altFoot(root, card);
      let batY = TOP / 2, serving = true, col = 0, y = batY, vy = 0, dir = 1, serve = -0.45, marks = [];
      const pr = rngFrom((card.seed ^ 0x9e37) >>> 0);
      // a crossing writes three to five notes, evenly spread, falling where it can on steps not yet written
      const plan = () => { let best = []; for (let t = 0; t < 3; t++) { const n = rint(pr, 3, 5), gap = BS / n, off = pr() * gap, cols = [...new Set(Array.from({ length: n }, (x, k) => clamp(Math.round(off + k * gap), 0, BS - 1)))]; if (!best.length || cols.filter((c) => st.rows[c] == null).length > best.filter((c) => st.rows[c] == null).length) best = cols; } marks = best; };
      const place = (el, c, row) => { el.style.left = ((c + 0.5) / BS * 100) + '%'; el.style.bottom = (row / TOP * 100) + '%'; };
      const trail = () => dots.forEach((d, j) => { const r = st.rows[j]; d.style.display = r == null ? 'none' : ''; d.classList.toggle('acc', !!st.acc[j]); if (r != null) place(d, j, clamp(r, 0, TOP)); });
      const mark = (bounced) => { if (!marks.includes(col)) return; st.rows[col] = Math.round(y); st.acc[col] = !!bounced; altMade(card); trail(); changed(false); };
      const steer = (v) => { v = clamp(v, -1.5, 1.5); return Math.abs(v) < 0.12 ? (v < 0 ? -0.12 : 0.12) : v; };
      const draw = () => { bat.style.bottom = (batY / TOP * 100) + '%'; ball.style.display = serving && st.rows.some((r) => r != null) ? 'none' : ''; place(ball, serving ? 0 : col, serving ? batY : y); };
      const step = () => {
        if (!field.isConnected) { clearInterval(timer); return; }
        if (!serving) {
          col += dir; y += vy;
          let b = false;
          if (y < 0) { y = -y; vy = -vy; b = true; } else if (y > TOP) { y = 2 * TOP - y; vy = -vy; b = true; }
          if (col <= 0 && dir < 0) {
            // back at the bat: returned, it goes round again, writing over what it wrote; missed, the line stays as it is
            if (Math.abs(y - batY) <= 3.2) { col = 0; dir = 1; vy = steer(vy * 0.7 + (y - batY) * 0.3); plan(); mark(b); } else { serving = true; changed(true); }
          } else { mark(b); if (col >= BS - 1) { dir = -1; plan(); } }
        }
        draw();
      };
      const timer = setInterval(step, 62);
      let id = null;
      const aim = (e) => { const r = field.getBoundingClientRect(); batY = clamp((1 - (e.clientY - r.top) / r.height) * TOP, 0, TOP); draw(); };
      field.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { field.setPointerCapture(id); } catch (_) {} aim(e); if (serving) { serving = false; col = 0; y = batY; dir = 1; serve = -serve; vy = serve; plan(); mark(false); draw(); } });
      field.addEventListener('pointermove', (e) => { if (e.pointerId === id) aim(e); });
      const end = (e) => { if (e.pointerId === id) id = null; };
      field.addEventListener('pointerup', end); field.addEventListener('pointercancel', end);
      trail(); draw();
    },
  };
  /* ---------- song ---------- */
  TOOLS.key = { build: pickTool((o) => `${NOTE_NAMES[o.key]}<small>${SCALE_NAMES[o.scale]}</small>`, (o) => auditionScale(o)) };
  /* tempo and swing: two boxes to drag. The header's readouts do the same at any time. */
  const HEAD_NUMS = [['tempo', 'BPM', TEMPO_MIN, TEMPO_MAX, 3], ['swing', 'SWING', 50, SWING_MAX, 7]];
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
      const f = typeField({ value: card.draft, max: 40, label: 'Words', ok: (ch) => isLetter(ch) || isDigit(ch) || ch === ' ' || ch === '?' || ch === "'", onInput: (v) => { card.draft = v; changed(false); } });
      root.appendChild(f.el); keyboard(root, 'abc', { space: true, digits: true, ask: true }); f.focus();
    },
  };
  /* the voice: sixteen steps, each one that is on says the next syllable;
     then its pitch, and how much it talks rather than drones */
  const FREE_ICON = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 5h16v10H10l-4 4v-4H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 10h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  TOOLS.voice = {
    build(card, root) {
      const d = card.draft, wrap = h('div', 'seq'), row = h('div', 'gates say'), syls = voiceSyls(song.voice.text), keys = []; row.style.gridTemplateColumns = 'repeat(' + barSteps(song) + ', minmax(0, 1fr))';
      // what each lit step says in the first bar: the phrase as often as it wholly fits before it starts again
      const paint = () => {
        const per = d.steps.slice(0, barSteps(song)).filter(Boolean).length, need = Math.ceil(syls.length / Math.max(1, per)), bars = need <= 1 ? 1 : need <= 2 ? 2 : need <= 4 ? 4 : Math.ceil(need / 4) * 4, fits = Math.max(1, Math.floor(bars * per / Math.max(1, syls.length))) * syls.length;
        tl.textContent = bars > 1 ? 'Speak in bars' : 'Speak in bar'; tk.forEach((b, k) => { b.firstChild.textContent = bars > 1 ? (k * bars + 1) + '–' + (k + 1) * bars : k + 1; });
        let q = 0; keys.forEach((b, i) => { b.classList.toggle('lit', !!d.steps[i]); const k = d.steps[i] ? q++ : -1; b.firstChild.textContent = k >= 0 && syls.length ? (d.free ? syls.map((y) => y.text).join(' ') : k < fits ? syls[k % syls.length].text : '') : ''; });
      };
      for (let i = 0; i < barSteps(song); i++) keys.push(cap(row, '<span></span>', () => { d.steps[i] = !d.steps[i]; paint(); changed(true); }, { cls: 'gate' + (i % 4 ? '' : ' beat'), label: 'Step ' + (i + 1), disabled: i >= barSteps(song) }));
      wrap.appendChild(row);
      // which turns of the phrase are spoken, in every four
      const turns = h('div', 'turns'), tk = []; if (!Array.isArray(d.bars)) d.bars = [true, true, true, true];
      const tl = h('small', 'turnlabel', 'Speak in bar'); wrap.appendChild(tl);
      for (let k = 0; k < 4; k++) tk.push(cap(turns, '<span></span>', () => { d.bars[k] = !d.bars[k]; if (!d.bars.some(Boolean)) d.bars[k] = true; tk.forEach((b, j) => b.classList.toggle('lit', !!d.bars[j])); changed(true); }, { cls: 'turn', lit: !!d.bars[k], label: 'Speak in bar ' + (k + 1) + ' of four' }));
      wrap.appendChild(turns); root.appendChild(wrap);
      const g = h('div', 'knobgrid voxknobs'); g.style.setProperty('--cols', 5);
      const VOX_LABEL = { pitch: 'Pitch', speak: 'Talk', human: 'Human', decay: 'Decay', size: 'Size', breath: 'Breath', crush: 'Crush', ring: 'Ring' };
      for (const key of VOICE_KNOBS) {
        if (key === 'pitch') knob(g, { label: 'Pitch', value: d.pitch, min: 0, max: BASS_DEGREES - 1, step: 1, fmt: (v) => { const m = degreeMidi(song.key, song.scale, v, BASS_BASE); return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }, onInput: (v) => { d.pitch = v; changed(false); }, onEnd: () => changed(true) });
        else knob(g, { label: VOX_LABEL[key], value: d[key], bipolar: key === 'size', onInput: (v) => { d[key] = v; changed(false); }, onEnd: () => changed(true) });
      }
      // spoken: a step starts the whole phrase, said at the speed of speech
      const fk = h('div', 'keys'); cap(fk, FREE_ICON, () => { d.free = !d.free; changed(true); refreshTool(); }, { lit: !!d.free, label: 'Spoken freely, off the grid' }); g.appendChild(fk);
      root.appendChild(g); paint();
    },
  };
  TOOLS.name = {
    build(card, root) {
      const f = typeField({ value: card.draft, max: 28, label: 'Name', ok: (ch) => isLetter(ch) || isDigit(ch) || ch === ' ', onInput: (v) => { card.draft = v; changed(false); } });
      root.appendChild(f.el); keyboard(root, 'abc', { space: true, digits: true }); f.focus();
    },
  };
  /* ==========================================================================
     The card on the table
     ========================================================================== */
  /* one bold line: what to do, and to which loop. Sections are never named:
     the player makes loops, the app arranges them. */
  const beatOf = (c) => BEAT_WORD[c.target.beat] || 'the beat', lineOf = (c) => LINE_WORD[c.target.line] || 'the bassline';
  const TITLE = {
    tempo: () => ['How fast are we going?', 'Crunch the numbers.', 'Giddyup!', 'Before we do acid we need to do speed.', 'Not quite my tempo.', 'We respect that these are very personal choices but we are watching and we are judging.', 'Warning: One number will cause your device to self-destruct. The rest should be fine though.'],
    key: () => ["Today's flavors:", 'We have notes:', 'Pick one of these things:'],
    kit: () => ['Fatten up the drums, bro.', 'Make it slap.', 'Tweak the things.', 'Go hameters on the parameters.', "Surgeon General's Warning: Weak drums are a leading cause of brain damage."],
    bass: () => ['Squelch time.', 'Make this bass screeeeam!', 'Squelch it up.', 'Dial it in.', "We're looking for a 6% improvement in bass tone by Q4.", 'No pressure, but you have to choose really good settings for these knobs.'],
    bassAlt: () => ['One more time!', 'Same but different.'],
    drive: () => ['Talk dirty to me.', 'Increase the grease.', 'Wow, look at these things. You can move them with your finger.'],
    delay: () => ['Try some echo, echo, echo, echo, echo!', 'We apologize for the delay.', 'This is not strictly necessary but we encourage it for international diplomacy purposes.'],
    beat: () => ['Program the best beat of your life.', 'Beat it. Just beat it.'],
    beatB: () => ["Let's go again.", 'One more for good measure.'],
    fill: () => ['Program a fill.', "It's time for another episode of Dr. Fill."],
    roll: () => ['Kick or snare?', 'Roll it.'],
    line: () => ["Let's do some acid.", 'Do bass to it.', 'And now this.', 'Drop some acid.', 'Program your bass.', 'Give me a proper filthy synth line.'],
    line2: () => ['Do you have what it takes to create a second bass part?', 'Another one.', 'Make a variation.', 'Another bass part.'],
    words: () => ['Enter some deeply profound lyrics.', "What's the robot going to say?", "What's your catch phrase?", 'A word, please:', 'Write something.'],
    voice: () => ['Robot language.', 'Robot rhythm.', 'Where do they go?', 'How should they go?'],
    master: () => ['Master effects:', 'Apply master effects.', 'Idk why everyone says mixing is so hard.', 'Last looks.', 'Finishing touches.', "You're almost there.", "Don't overdo it."],
    name: () => ['Name this monster.', 'What do we call this thing?', 'What are we naming this?', 'What do we call this?', 'Want to name it?'],
    editBeat: (c) => [c.target.fill != null ? `Edit fill ${c.target.fill + 1}` : `Edit ${beatOf(c)}` + (song.beats[c.target.beat][0].length > 16 ? `, bar ${(c.target.bar || 0) + 1}` : '')],
    editLine: (c) => [`Edit ${lineOf(c)}`],
  };
  const ALT_TITLE = {
    slosh: () => 'Grab some acid.',
    draw: () => 'This comes directly from upper management: We need you to draw a wiggly worm.',
    binary: () => 'Enter a number. We will convert it to binary and then to rhythm.',
    spell: () => 'Type a word. We have a fancy system for translating it into a bassline.',
    date: () => "Enter a date. Congrats, it's a bassline.",
    morse: () => 'Type a word. We will convert it to Morse code and then to rhythm.',
    pong: () => 'Play Pong.',
  };
  const titleOf = (card) => { if (card.alt && ALT_TITLE[card.alt]) return ALT_TITLE[card.alt](card); const all = TITLE[card.task](card); return all[((card.say == null ? card.seed : card.say) >>> 0) % all.length]; };
  const ensureDraft = (card) => { if (card.draft === undefined && card.given !== undefined) card.draft = clone(card.given); };
  let cardEl = null, toolEl = null, toolRev = 0;
  const retitle = () => { if (!cardEl || !song.current) return; const el = cardEl.querySelector('h2'), t = titleOf(song.current); el.textContent = t; el.classList.toggle('long', t.length > 44 && t.length <= 68); el.classList.toggle('xlong', t.length > 68); };
  function showCard(anim) {
    const card = song.current, table = $('#table');
    listen = null;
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
        <button class="cap die" id="rerollBtn" type="button" aria-label="Reroll: have this card generate something" title="Reroll"><i></i><i></i><i></i><i></i><i></i></button><span class="footmid"></span>
        <button class="cap" id="doneBtn" type="button" aria-label="Done" title="Done"><svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><path d="M4.5 12.5l5 5L19.5 7" fill="none" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>`;
    table.innerHTML = ''; table.appendChild(el);
    cardEl = el; toolEl = el.querySelector('.tool');
    retitle();
    el.querySelector('#doneBtn').addEventListener('click', finish);
    el.querySelector('#rerollBtn').addEventListener('click', rerollCard);
    // testing: a key that puts the card back as it was dealt
    if (song.testing) cap(el.querySelector('.footmid'), '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12a7 7 0 1 0 2.2-5.1"/><path d="M4.5 4.5v4h4"/></svg>', () => {
      const c = song.current; if (!c) return;
      c.draft = clone(c.given); delete c.result; delete c.altOff; if (c.alt) c.altState = altStart(c.alt);
      save(); showCard(false);
    }, { label: 'Start this card again', cls: 'again' });
    hearCard(card);
    refreshTool();
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
    renderHeader(); renderStrip(); replan(true);
  }
  /* a card must be heard: whatever mute or solo would silence its track is lifted */
  function hearCard(card) {
    const tr = TASKS[card.task].track, need = tr ? [tr] : TRACKS;
    let moved = false;
    for (const t of need) {
      if (mon.mute[t]) { mon.mute[t] = false; moved = true; }
      if (TRACKS.some((x) => mon.solo[x]) && !mon.solo[t]) { mon.solo = {}; moved = true; }
    }
    return moved;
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
  const BEAT_KEY = { a: 'Beat A', b: 'Beat B' }, LINE_NO = { main: 1, b: 2 };
  const DIE = '<i></i><i></i><i></i><i></i><i></i>';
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
      const b = h('button', 'arrsec', `<span><b class="${sc.mute ? 'mt' : ''}">${sc.beat.toUpperCase()}</b><i class="${sc.flat ? 'mt' : ''}">${sc.line ? LINE_NO[sc.line] : '·'}</i></span><canvas></canvas>`);
      b.type = 'button'; b.style.flexGrow = sc.bars; b.dataset.sec = k; b.setAttribute('aria-label', `Section ${k + 1}, ${sc.bars} bars`);
      b.addEventListener('click', () => { listen = listen && listen.sec === k ? null : { sec: k }; if (!playing) start(); else replan(true); });
      arr.appendChild(b);
    });
    arr.appendChild(h('em', 'playhead'));
    body.appendChild(arr);
    const open = (id, target) => { if (finishing || !openTask(song, id, target)) return; laneSel = 0; save(true); showCard(true); };
    const row = (name, cat) => { const r = h('div', 'mrow'); r.appendChild(h('span', 'maprow', name)); const k = h('div', 'mkeys'); r.appendChild(k); r.style.setProperty('--cc', catColor(cat)); body.appendChild(r); return k; };
    const key = (into, label, id, target) => { if (canOpen(song, id, target)) cap(into, label, () => open(id, target), { cls: 'mapkey made', label }); };
    const dr = row('Drums', 'rhythm');
    for (const b of madeBeats(song)) { const bars = song.beats[b][0].length / 16; for (let k = 0; k < bars; k++) key(dr, BEAT_KEY[b] + (bars > 1 ? ' ' + (k + 1) : ''), 'editBeat', { beat: b, bar: k }); }
    song.fills.forEach((f, i) => key(dr, 'Fill ' + (i + 1), 'editBeat', { fill: i }));
    key(dr, 'Sounds', 'kit', {});
    const bs = row('Bass', 'pitch');
    for (const l of madeLines(song)) key(bs, 'Line ' + LINE_NO[l], 'editLine', { line: l });
    key(bs, 'Sound', 'bass', {}); key(bs, 'Sound 2', 'bassAlt', {}); key(bs, 'Drive', 'drive', {}); key(bs, 'Echo', 'delay', {});
    if (canOpen(song, 'words', {})) { const vo = row('Voice', 'movement'); key(vo, 'Words', 'words', {}); key(vo, 'Steps', 'voice', {}); }
    const sg = row('Track', 'song');
    for (const [id, label] of [['tempo', 'Tempo'], ['key', 'Key'], ['master', 'Master'], ['name', 'Name']]) key(sg, label, id, {});
    el.appendChild(body);
    const foot = h('div', 'cardfoot');
    cap(foot, DIE, () => { song.arr = arrange(song); listen = null; save(true); showMap(false); renderStrip(); replan(true); }, { label: 'Arrange it another way', cls: 'die' }).id = 'rerollBtn';
    foot.appendChild(h('span'));
    el.appendChild(foot);
    table.innerHTML = ''; table.appendChild(el);
    if (anim && !reduceMotion) { el.classList.add('dealing'); el.addEventListener('animationend', () => el.classList.remove('dealing'), { once: true }); }
    requestAnimationFrame(() => drawArr(arr));
  }
  /* what each section plays, drawn from the plan itself: a row of ticks for
     every drum that sounds, the bassline's notes (brighter where the filter is
     more open) and the voice's syllables */
  function drawArr(arr) {
    if (!arr.isConnected || !song.arr) return;
    const pv = clone(song); pv.current = null;
    const plan = planSong(pv), css = getComputedStyle(arr), col = (v) => css.getPropertyValue(v).trim() || '#888', dpr = window.devicePixelRatio || 1;
    const lanes = LANE_ORDER.filter((l) => plan.events.some((e) => e.track === 'drums' && e.lane === l)), bass = plan.events.filter((e) => e.track === 'bass'), voice = plan.events.some((e) => e.track === 'voice');
    const lo = Math.min(...bass.map((e) => e.midi), 127), hi = Math.max(...bass.map((e) => e.midi), lo + 1);
    plan.marks.forEach((m, k) => {
      const cv = arr.querySelector(`.arrsec[data-sec="${k}"] canvas`); if (!cv) return;
      const r = cv.getBoundingClientRect(), W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr)), g = cv.getContext('2d');
      cv.width = W; cv.height = H;
      const end = k + 1 < plan.marks.length ? plan.marks[k + 1].t : plan.length, dur = end - m.t, x = (t) => (t - m.t) / dur * W;
      const dh = lanes.length ? H * 0.46 / lanes.length : 0, vh = voice ? H * 0.1 : 0, by = lanes.length * dh + dpr * 2, bh = H - by - vh - dpr * 2, tick = Math.max(dpr, W / (m.bars * 16) * 0.7);
      for (const e of plan.events) {
        if (e.t < m.t - 1e-6 || e.t >= end - 1e-6) continue;
        if (e.track === 'drums') { const row = lanes.indexOf(e.lane); g.globalAlpha = 0.35 + 0.65 * clamp(e.v, 0, 1); g.fillStyle = col('--c-rhythm'); g.fillRect(x(e.t), row * dh + dh * 0.12, tick, dh * 0.76); }
        else if (e.track === 'bass') { g.globalAlpha = 0.3 + 0.7 * clamp(e.P.cutoff * 1.4, 0, 1); g.fillStyle = col('--c-pitch'); const nh = Math.max(dpr * 1.5, bh / 14); g.fillRect(x(e.t), by + (1 - (e.midi - lo) / (hi - lo)) * (bh - nh), Math.max(tick, x(e.t + e.dur) - x(e.t) - dpr * 0.5), nh); }
        else { g.globalAlpha = 0.9; g.fillStyle = col('--c-movement'); g.fillRect(x(e.t), H - vh, Math.max(tick, x(e.t + e.dur) - x(e.t)), vh); }
      }
      g.globalAlpha = 1;
    });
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
  /* mute and solo are for listening only: they are not saved and don't change the export */
  const mon = { mute: {}, solo: {} };
  const audible = (t) => (TRACKS.some((x) => mon.solo[x]) ? !!mon.solo[t] : !mon.mute[t]);
  /* the strip: the two tracks, then every loop made so far. Yellow is the
     loop this card works on; tap another to hear the card against it. */
  function renderStrip() {
    const tr = $('#tracks'); tr.innerHTML = '';
    const card = song.current;
    const shown = TRACKS.filter((t) => t !== 'voice' || hasVoice(song) || (card && TASKS[card.task].track === 'voice'));
    tr.style.gridTemplateColumns = `repeat(${shown.length}, minmax(0, 1fr))`;
    for (const t of shown) {
      const c = h('div', 'trk' + (card && TASKS[card.task].track === t ? ' target' : '') + (hasMaterial(song, t) ? ' has' : ''));
      c.appendChild(h('b', null, TRACK_NAMES[t]));
      const put = (v) => { setLevel(song, t, v); if (engine) engine.set(t, audible(t) ? song.levels[t].level : 0, song.levels[t].pan); };
      knob(c, { label: TRACK_NAMES[t] + ' level', value: song.levels[t].level, travel: 140, onInput: put, onEnd: () => save() });
      cap(c, 'M', () => { mon.mute[t] = !mon.mute[t]; replan(false); renderStrip(); }, { cls: 'ms', lit: !!mon.mute[t], label: 'Mute ' + TRACK_NAMES[t] });
      cap(c, 'S', () => { mon.solo[t] = !mon.solo[t]; replan(false); renderStrip(); }, { cls: 'ms', lit: !!mon.solo[t], label: 'Solo ' + TRACK_NAMES[t] });
      tr.appendChild(c);
    }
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
      if (c.task === 'kit') return c.draft[lane === OPEN ? HAT : lane];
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
    [[0, 7, PLAIN_V], [2, 14, ACCENT_V]].forEach(([i, s, v]) => bassNote(degreeMidi(pv.key, pv.scale, s, BASS_BASE), v, t + i * step, step * 2)); // a plain note, then an accented one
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
      const ph = document.querySelector('.arr .playhead'), box = sec >= 0 ? document.querySelector(`.arrsec[data-sec="${sec}"]`) : null;
      if (ph) {
        ph.style.display = box ? 'block' : 'none';
        if (box) { const one = listen && listen.sec != null, m = one ? { t: 0 } : sched.plan.marks[sec], end = one ? sched.len : sec + 1 < sched.plan.marks.length ? sched.plan.marks[sec + 1].t : sched.plan.length; ph.style.left = (box.offsetLeft + clamp((pos - m.t) / (end - m.t), 0, 1) * box.offsetWidth) + 'px'; }
      }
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
  /* what: 'mix' (one WAV), 'stems' or 'both' (a zip) */
  async function exportSong(what = 'both') {
    if (exporting) return;
    const pv = clone(song); pv.current = null;
    if (!pv.arr) pv.arr = arrange(pv, pv.seed); // mid-cards: an arrangement of what there is so far
    const plan = planSong(pv);
    if (!plan.events.length) { toast('—'); return; }
    exporting = true; $('#exportBtn').classList.add('lit');
    try {
      const base = fileSafe(pv.name || 'mono-' + pv.seed.toString(36));
      const files = [];
      if (what !== 'stems') { toast('mix'); files.push({ name: what === 'mix' ? `${base}.wav` : `${base}/${base}-mix.wav`, data: encodeWav(await renderPlan(pv, plan, null), EXPORT_SR) }); }
      const used = what === 'mix' ? [] : TRACKS.filter((t) => plan.events.some((e) => e.track === t));
      for (const [k, t] of used.entries()) {
        toast(`stem ${k + 1}/${used.length}`);
        files.push({ name: `${base}/stems/${k + 1}-${t}.wav`, data: encodeWav(await renderPlan(pv, plan, t), EXPORT_SR) });
      }
      const one = what === 'mix', zip = one ? new Blob([files[0].data], { type: 'audio/wav' }) : new Blob([zipStore(files)], { type: 'application/zip' }), filename = one ? `${base}.wav` : `${base}.zip`;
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
  $('#exportBtn').addEventListener('click', () => { if (!exporting) $('#export').classList.add('open'); });
  $('#export').addEventListener('click', (e) => { if (e.target.id === 'export') $('#export').classList.remove('open'); });
  for (const b of document.querySelectorAll('#export [data-what]')) b.addEventListener('click', () => { $('#export').classList.remove('open'); exportSong(b.dataset.what); });

  /* ---------- timer, menu ---------- */
  setInterval(() => {
    const card = song && song.current;
    if (!card || document.hidden || finishing) return;
    card.secs = (card.secs || 0) + 0.25;
    if (Math.round(card.secs * 4) % 20 === 0) save();
  }, 250);
  function newSong2(test) {
    hist.past = []; hist.future = [];
    song = newSong((Math.random() * 4294967295) >>> 0);
    song.created = Date.now();
    listen = null; mon.mute = {}; mon.solo = {};
    if (test) { startTest(song); nextTest(song); } else deal(song);
    save(true);
    $('#menu').classList.remove('open');
    showCard(true);
    if (!playing) start();
  }
  $('#undoBtn').addEventListener('click', () => histGo(true)); $('#redoBtn').addEventListener('click', () => histGo(false));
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
    setTimeout(histMark, 0);
    if (!song) { song = newSong((Math.random() * 4294967295) >>> 0); song.created = Date.now(); }
    if (!song.current && !song.ended) { if (song.test) nextTest(song); if (!song.current) deal(song); }
    save();
    showCard(true);
    requestAnimationFrame(frame);
    window.__mono = { alt: (name) => { const c = song.current; c.alt = name; c.altState = altStart(name); delete c.altOff; showCard(false); }, get song() { return song; }, finish, rerollCard, previewSong, exportSong, mon, sched, open: (id, target) => { if (openTask(song, id, target)) showCard(false); }, voices: () => (engine ? engine.voices || 0 : 0), phase: () => (actx && playing && actx.state === 'running' ? { frac: ((((actx.currentTime - sched.t0) % sched.bar) + sched.bar) % sched.bar) / sched.bar, t: actx.currentTime, bar: sched.bar } : null) }; // for tests
    try { if (!finalePending()) start(); } catch (e) { /* no sound until a touch */ }
  })();
})();

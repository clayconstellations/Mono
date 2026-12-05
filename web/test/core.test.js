'use strict';
const test = require('node:test');
const assert = require('node:assert');
const c = require('../core.js');

/* play a song through with every card's generated idea */
function playThrough(seed, each) {
  const s = c.newSong(seed);
  let n = 0;
  while (c.deal(s)) {
    if (each) each(s, s.current);
    c.complete(s, c.defaultResult(s.current));
    assert.ok(++n < 100, 'the deck ends');
  }
  return s;
}
/* deal until a given task is on the table, finishing the others with their ideas */
function until(s, id, n = 100) {
  for (let i = 0; i < n; i++) {
    if (!s.current && !c.deal(s)) return null;
    if (s.current.task === id) return s.current;
    c.complete(s, c.defaultResult(s.current));
  }
  return null;
}

test('the plan: 28 points, no section names, no offered tempos', () => {
  const p = c.newSong(1).plan;
  assert.strictEqual(p.length, 28);
  for (const t of ['kit', 'kitAlt', 'bass', 'bassAlt', 'beat', 'beat2', 'beatB', 'beatB2', 'dynamics', 'delay']) assert.ok(p.some((x) => x.task === t), t);
  assert.ok(!p.some((x) => ['order', 'variation', 'sparse', 'busy', 'drop', 'perc', 'locks', 'lfo'].includes(x.task)));
  assert.deepStrictEqual(c.DRUM_LANES, ['kick', 'snare', 'clap', 'rim', 'hat', 'open']);
});

test('a song replays exactly from its seed', () => {
  const a = playThrough(99), b = playThrough(99);
  assert.deepStrictEqual(a.history.map((h) => h.task), b.history.map((h) => h.task));
  assert.deepStrictEqual(a.arr, b.arr);
  assert.deepStrictEqual(a.lines, b.lines);
});

test('order of cards: key before any line, edits after what they edit', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const seen = [];
    let prev = null;
    playThrough(seed, (s, card) => {
      const t = card.task;
      if (['line', 'line2', 'line3'].includes(t)) assert.ok(seen.includes('key'), 'key first');
      if (['beat2', 'beatB', 'beatB2', 'fill', 'dynamics'].includes(t)) assert.ok(seen.includes('beat'));
      if (t === 'beatB') assert.ok(seen.includes('beat2'));
      if (t === 'beatB2') assert.ok(seen.includes('beatB'));
      if (t === 'line2' || t === 'feel' || t === 'sweep' || t === 'drive' || t === 'delay') assert.ok(seen.includes('line'));
      if (t === 'line3') assert.ok(seen.includes('line2'));
      if (t === 'transpose') assert.ok(seen.includes('line2') || seen.includes('line3'));
      if (prev === t) assert.ok(c.readyPoints(s).length <= 2, 'never the same task twice in a row while others are ready');
      prev = t; seen.push(t);
    });
  }
});

test('tempo: tapped or dragged, 80 to 160, within three cards of the first sequence', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const tasks = [];
    let first = -1;
    playThrough(seed, (s, card) => { if (first < 0 && (c.hasMaterial(s, 'drums') || c.hasMaterial(s, 'bass'))) first = tasks.length; tasks.push(card.task); });
    const at = tasks.indexOf('tempo');
    assert.ok(at >= first && at - first < 3, `seed ${seed}: sequence made before card ${first}, tempo at ${at}`);
  }
  const s = c.newSong(3);
  c.openTask(s, 'tempo');
  assert.strictEqual(s.current.options, undefined);
  assert.strictEqual(s.current.given, s.tempo);
  c.complete(s, { draft: 300 }); assert.strictEqual(s.tempo, 160);
  c.openTask(s, 'tempo'); c.complete(s, { draft: 20 }); assert.strictEqual(s.tempo, 80);
});

test('an untouched card changes nothing and settles as skipped', () => {
  const s = c.newSong(5);
  for (let i = 0; i < 12 && c.deal(s); i++) {
    const before = JSON.stringify([s.beats, s.lines, s.kit, s.kitAlt, s.acid, s.acidAlt, s.fx, s.tempo, s.key, s.fills, s.sweep, s.glue]);
    const point = s.current.point;
    c.complete(s, { draft: c.clone(s.current.given) });
    assert.strictEqual(JSON.stringify([s.beats, s.lines, s.kit, s.kitAlt, s.acid, s.acidAlt, s.fx, s.tempo, s.key, s.fills, s.sweep, s.glue]), before);
    assert.strictEqual(s.plan[point].state, 'skipped');
  }
});

test('two beats, each one bar with a second bar that opens as a copy; dynamics per hit', () => {
  const s = c.newSong(11);
  until(s, 'beat');
  assert.strictEqual(s.current.given[0].length, 16);
  c.complete(s, c.defaultResult(s.current));
  const b2 = until(s, 'beat2');
  assert.deepStrictEqual(b2.given, c.barOf(s.beats.a, 0));
  c.complete(s, c.defaultResult(b2));
  assert.strictEqual(s.beats.a[0].length, 32);
  const bb = until(s, 'beatB');
  assert.strictEqual(c.lanesHits(bb.given), 0, 'the second beat starts empty');
  c.complete(s, c.defaultResult(bb));
  assert.ok(c.hasBeat(s, 'b'));
  s.current = null;
  const d = c.openTask(s, 'dynamics', { beat: 'a' });
  const hat = s.beats.a[c.HAT].findIndex(c.isHit), open = s.beats.a[c.OPEN].findIndex(c.isHit), lane = hat >= 0 ? c.HAT : c.OPEN, at = hat >= 0 ? hat : open;
  assert.strictEqual(d.given[lane][at], s.beats.a[lane][at].v);
  const draft = c.clone(d.given); draft[lane][at] = 0.3;
  c.complete(s, { draft });
  assert.strictEqual(s.beats.a[lane][at].v, 0.3);
  const ev = c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: null }] }).events.find((e) => e.lane === lane && Math.abs(e.t - at * c.stepDur(s.tempo)) < 0.05);
  assert.strictEqual(ev.v, 0.3);
});

test('closed and open hats never share a step, and the next hat cuts an open one', () => {
  const lanes = c.blankLanes(16);
  lanes[c.HAT][2] = { v: 0.8 }; lanes[c.OPEN][2] = { v: 0.8 }; lanes[c.OPEN][6] = { v: 0.8 }; lanes[c.HAT][8] = { v: 0.8 };
  const s = c.newSong(1);
  s.current = null; c.openTask(s, 'beat', { beat: 'a' }); c.complete(s, { draft: lanes });
  assert.ok(c.isHit(s.beats.a[c.HAT][2]) && !c.isHit(s.beats.a[c.OPEN][2]));
  for (let seed = 1; seed < 30; seed++) { const l = c.varyBeat(c.rngFrom(seed), c.genAcidBeat(c.rngFrom(seed))); for (let i = 0; i < 16; i++) assert.ok(!(c.isHit(l[c.HAT][i]) && c.isHit(l[c.OPEN][i]))); }
  const plan = c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: null }] });
  const open = plan.events.find((e) => e.lane === c.OPEN);
  assert.ok(Math.abs(open.choke - 2 * c.stepDur(s.tempo)) < 1e-9);
});

test('the bassline: sixteen cells on scale degrees; accents and slides on one card', () => {
  const s = c.newSong(21);
  const line = until(s, 'line');
  assert.strictEqual(line.given.length, 16);
  const cells = c.blankCells();
  cells[0] = { v: 0.7, n: { s: 7 } }; cells[1] = { v: 0.7, n: { s: 9 } }; cells[4] = { v: 0.7, n: { s: 17 } };
  c.complete(s, { draft: cells });
  const feel = c.openTask(s, 'feel', { line: 'main' });
  const d = c.clone(feel.given); d[1].tie = true; d[4].v = 1;
  c.complete(s, { draft: d });
  const plan = c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: 'main' }] });
  const bass = plan.events.filter((e) => e.track === 'bass');
  assert.strictEqual(bass.length, 2, 'the slid note is no new strike');
  assert.strictEqual(bass[0].midi, c.degreeMidi(s.key, s.scale, 7, c.BASS_BASE));
  assert.strictEqual(bass[0].bends[0].midi, c.degreeMidi(s.key, s.scale, 9, c.BASS_BASE));
  assert.ok(Math.abs(bass[0].dur - 2 * c.stepDur(s.tempo)) < 1e-9, 'an off step stops the note');
  assert.ok(c.isAccent(bass[1]));
});

test('second and third lines open as copies; transpose and octave flips stay in range', () => {
  const s = c.newSong(31);
  const l2 = until(s, 'line2');
  assert.deepStrictEqual(l2.given, s.lines.main);
  c.complete(s, c.defaultResult(l2));
  assert.ok(s.lines.b);
  const tr = until(s, 'transpose');
  assert.ok(['b', 'c'].includes(tr.target.line));
  const before = c.clone(s.lines[tr.target.line]);
  c.complete(s, { draft: 4 });
  s.lines[tr.target.line].forEach((x, i) => { if (c.isHit(x)) { assert.ok(x.n.s >= 0 && x.n.s < c.BASS_DEGREES); assert.strictEqual(c.mod(x.n.s - before[i].n.s, 7), 4); } });
  const up = c.shiftCells([{ v: 0.7, n: { s: 16 } }, { v: 0.7, n: { s: 1 } }], 7);
  assert.deepStrictEqual(up.map((x) => x.n.s), [16, 8]);
  for (let seed = 1; seed < 20; seed++) for (const x of c.genOctaves(c.rngFrom(seed), c.genAcidLine(c.rngFrom(seed)))) if (c.isHit(x)) assert.ok(x.n.s >= 0 && x.n.s < c.BASS_DEGREES);
});

test('a fill is made on a beat and loops alone on its card', () => {
  const s = c.newSong(41);
  const f = until(s, 'fill');
  assert.ok(s.beats[f.target.beat]);
  assert.deepStrictEqual(f.given, c.lastBar(s.beats[f.target.beat]));
  assert.strictEqual(c.sceneFor(s, f).bars, 1);
  c.complete(s, c.defaultResult(f));
  assert.strictEqual(s.fills.length, 1);
});

test('drop-outs are the arranger\'s: voices out for a section, part of a bar at a phrase end', () => {
  const s = c.newSong(1);
  s.beats.a = c.blankLanes(16);
  for (let i = 0; i < 16; i++) { s.beats.a[0][i] = { v: 0.9 }; s.beats.a[c.HAT][i] = { v: 0.6 }; }
  const fill = c.blankLanes(16); fill[0][15] = { v: 1 }; fill[1][14] = { v: 1 };
  s.fills = [{ of: 'a', lanes: fill }];
  const kicks = (sc) => c.planSong(s, { sections: [Object.assign({ bars: 2, beat: 'a', line: null }, sc)] }).events.filter((e) => e.lane === 0);
  assert.strictEqual(kicks({}).length, 32);
  assert.strictEqual(kicks({ mute: { lanes: [0], back: false } }).length, 0);
  assert.strictEqual(kicks({ mute: { lanes: [0], back: false }, fill: 0 }).length, 0, 'not back for the fill');
  assert.strictEqual(kicks({ mute: { lanes: [0], back: true }, fill: 0 }).length, 1, 'back for the fill');
  const cut = kicks({ cuts: [{ bar: 1, from: 4, len: 8, lanes: 'all' }] });
  assert.strictEqual(cut.length, 24);
  const step = c.stepDur(s.tempo);
  assert.ok(!cut.some((e) => e.t > (16 + 4 - 0.5) * step && e.t < (16 + 12 - 0.5) * step));
  const hatsOnly = c.planSong(s, { sections: [{ bars: 2, beat: 'a', line: null, cuts: [{ bar: 1, from: 0, len: 4, lanes: [c.HAT] }] }] }).events;
  assert.strictEqual(hatsOnly.filter((e) => e.lane === 0).length, 32);
  assert.strictEqual(hatsOnly.filter((e) => e.lane === c.HAT).length, 28);
  let muted = 0, low = 0, lowMuted = 0, cuts = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const t = playThrough(seed);
    for (const sc of t.arr) {
      const on = c.soundingLanes(t.beats[sc.beat]);
      if (sc.mute) { muted++; assert.ok(sc.mute.lanes.length >= 1 && sc.mute.lanes.every((l) => on.includes(l))); }
      for (const k of sc.cuts || []) { cuts++; assert.ok(k.len < 16 && k.from >= 0 && k.from + k.len <= 16 && k.bar < sc.bars); assert.ok(sc.fill == null || k.bar !== sc.bars - 1, 'never over a fill'); }
      if (sc.sweep != null) { low++; if (sc.mute) lowMuted++; }
    }
  }
  assert.ok(muted > 60 && cuts > 30);
  assert.ok(lowMuted / low > 0.7, `a low filter mostly goes with dropped drums (${lowMuted}/${low})`);
});

test('sounds: all drums on one card, shared hats, a second kit and bass that the arranger holds or morphs', () => {
  const s = c.newSong(51);
  const k = c.openTask(s, 'kit');
  assert.strictEqual(k.given.length, 6);
  const d = c.clone(k.given); d[c.HAT] = { tune: 0.2, decay: 0.3, tone: 0.9, drive: 0 }; d[1].tune = 0.9;
  c.complete(s, { draft: d });
  assert.deepStrictEqual(s.kit.voices[c.HAT], s.kit.voices[c.OPEN]);
  assert.strictEqual(s.kit.voices[1].tune, 0.9);
  assert.strictEqual(s.fx.drive.mix, 0); assert.strictEqual(s.fx.delay.mix, 0);
  const half = c.morph({ wave: 'saw', cutoff: 0.2 }, { wave: 'square', cutoff: 0.6 }, 0.25);
  assert.ok(half.wave === 'saw' && Math.abs(half.cutoff - 0.3) < 1e-9);
  assert.strictEqual(c.morph({ wave: 'saw', cutoff: 0.2 }, { wave: 'square', cutoff: 0.6 }, 0.75).wave, 'square');
  let ramps = 0, holds = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const t = playThrough(seed);
    assert.ok(t.acidAlt && t.kitAlt);
    assert.ok(t.arr.some((sc) => sc.bass != null) && t.arr.some((sc) => sc.kit != null), 'both second sounds are used');
    for (const sc of t.arr) for (const key of ['bass', 'kit']) if (sc[key] != null) { if (typeof sc[key] === 'number') holds++; else ramps++; }
    const ev = c.planSong(t).events;
    assert.ok(ev.some((e) => e.track === 'bass' && e.P.res !== t.acid.res), 'the second bass sound is heard');
    assert.ok(ev.some((e) => e.track === 'drums' && e.P.tune !== t.kit.voices[e.lane].tune), 'the second kit is heard');
  }
  assert.ok(ramps > 10 && holds > 10);
});

test('the echo is dry for most of the track: brought up over a section, then down or off', () => {
  let down = 0, snap = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const t = playThrough(seed);
    assert.ok(t.fx.delay.mix > 0.02);
    const wet = t.arr.filter((sc) => sc.echo);
    assert.ok(wet.length >= 1 && wet.length <= 4);
    t.arr.forEach((sc, k) => {
      if (!sc.echo || sc.echo.from !== 0) return;
      assert.ok(sc.echo.to === 1 && [0, 0.5, (sc.bars - 1) / sc.bars].includes(sc.echo.start));
      const next = t.arr[k + 1];
      if (next && next.echo && next.echo.from === 1) { down++; assert.strictEqual(next.echo.to, 0); } else snap++;
    });
    const plan = c.planSong(t), bass = plan.events.filter((e) => e.track === 'bass');
    assert.ok(bass.filter((e) => e.echo > 0).length < bass.length * 0.6);
    assert.ok(bass.some((e) => e.echo > 0.5));
  }
  assert.ok(down > 4 && snap > 4);
  const s = c.newSong(2);
  until(s, 'delay');
  assert.strictEqual(c.sceneFor(s, s.current).echo, 1, 'heard at its most while it is being set');
});

test('levels: two tracks and one glue control', () => {
  const s = playThrough(5);
  const l = c.openTask(s, 'levels');
  assert.strictEqual(l.given.glue, s.glue);
  const d = c.clone(l.given); d.glue = 0.9; d.bass.level = 0.5;
  c.complete(s, { draft: d });
  assert.strictEqual(s.glue, 0.9); assert.strictEqual(s.levels.bass.level, 0.5);
});

test('the sweep card: two ends; the loop plays the one being set', () => {
  const s = c.newSong(61);
  const sw = until(s, 'sweep');
  assert.strictEqual(sw.given.from, s.acid.cutoff);
  sw.draft = { from: 0.1, to: 0.9, at: 1 };
  const sc = c.sceneFor(s, sw);
  assert.strictEqual(sc.sweep, 0.9);
  const ev = c.planSong(s, { sections: [sc] }).events.filter((e) => e.track === 'bass');
  assert.ok(ev.length && ev.every((e) => e.P.cutoff === 0.9));
  c.complete(s, { draft: sw.draft });
  assert.deepStrictEqual(s.sweep, { from: 0.1, to: 0.9 });
});

test('the arranger: a whole track from the loops', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = playThrough(seed);
    assert.ok(s.done && s.ended && s.arr);
    const bars = c.arrBars(s.arr);
    assert.ok(bars >= 44 && bars <= 68, 'bars ' + bars);
    for (const sc of s.arr) {
      assert.ok(c.hasBeat(s, sc.beat));
      if (sc.line) assert.ok(c.hasLine(s, sc.line));
      if (sc.fill != null) assert.ok(s.fills[sc.fill]);
      for (const key of ['sweep', 'bass', 'kit', 'echo']) if (sc[key] && typeof sc[key] === 'object') assert.ok([0, 0.5, (sc.bars - 1) / sc.bars].includes(sc[key].start) && ['lin', 'exp'].includes(sc[key].shape));
    }
    for (const b of c.madeBeats(s)) assert.ok(s.arr.some((sc) => sc.beat === b), 'every beat is used');
    for (const l of c.madeLines(s)) assert.ok(s.arr.some((sc) => sc.line === l), 'every line is used');
    if (s.sweep && Math.abs(s.sweep.from - s.sweep.to) > 0.02) assert.ok(s.arr.some((sc) => sc.sweep != null));
    const plan = c.planSong(s);
    assert.ok(Math.abs(plan.length - bars * 16 * c.stepDur(s.tempo)) < 1e-6);
    assert.strictEqual(plan.marks.length, s.arr.length);
  }
  assert.notDeepStrictEqual(c.arrange(playThrough(3), 1), c.arrange(playThrough(3), 2));
});

test('a ramp holds, then moves in a straight line or a curve', () => {
  const r = { from: 0.2, to: 0.8, start: 0.5, shape: 'lin' };
  assert.strictEqual(c.rampAt(r, 0.25), 0.2);
  assert.ok(Math.abs(c.rampAt(r, 0.75) - 0.5) < 1e-9);
  assert.ok(c.rampAt(Object.assign({}, r, { shape: 'exp' }), 0.75) < 0.3);
  assert.strictEqual(c.rampAt(0.4, 0.9), 0.4);
  assert.strictEqual(c.rampAt(undefined, 0.5), null);
  const s = playThrough(7);
  s.arr = [{ bars: 4, beat: 'a', line: 'main', sweep: { from: 0.1, to: 0.9, start: 0, shape: 'lin' } }];
  const cuts = c.planSong(s).events.filter((e) => e.track === 'bass').map((e) => e.P.cutoff);
  assert.ok(new Set(cuts).size > 2 && cuts[0] < cuts[cuts.length - 1]);
});

test('reroll is the only source of generated material, and costs a helper', () => {
  const s = c.newSong(71);
  until(s, 'beat');
  assert.strictEqual(c.lanesHits(s.current.given), 0);
  const h = s.helpers;
  c.reroll(s);
  assert.strictEqual(s.helpers, h - 1);
  assert.ok(c.lanesHits(s.current.draft) > 0);
  s.helpers = 0;
  assert.strictEqual(c.reroll(s), null);
  const t = c.newSong(72);
  for (let i = 0; i < 4; i++) { c.deal(t); c.complete(t, c.defaultResult(t.current)); }
  assert.strictEqual(t.helpers, c.HELPER_START + 1);
});

test('after the cards: any loop opens on one screen, and writes only itself', () => {
  const s = playThrough(81);
  const hist = s.history.length, helpers = s.helpers, arr = JSON.stringify(s.arr);
  const e = c.openTask(s, 'editLine', { line: 'main' });
  assert.ok(e.revisit && e.given.cells && e.given.acid && e.given.drive && e.given.delay);
  const d = c.clone(e.given); d.cells[0] = { v: 1, n: { s: 3 } }; d.acid.cutoff = 0.9; d.delay.mix = 0.5;
  c.complete(s, { draft: d });
  assert.strictEqual(s.lines.main[0].n.s, 3); assert.strictEqual(s.acid.cutoff, 0.9); assert.strictEqual(s.fx.delay.mix, 0.5);
  assert.strictEqual(s.current, null);
  const b = c.openTask(s, 'editBeat', { beat: 'a', bar: 1 });
  assert.deepStrictEqual(b.given.lanes, c.barOf(s.beats.a, 1));
  const bd = c.clone(b.given); bd.lanes = c.blankLanes(16); bd.lanes[0][3] = { v: 0.9 }; bd.voices[1].tune = 0.05;
  c.complete(s, { draft: bd });
  assert.strictEqual(c.lanesHits(c.barOf(s.beats.a, 1)), 1);
  assert.strictEqual(s.kit.voices[1].tune, 0.05);
  assert.strictEqual(s.history.length, hist); assert.strictEqual(s.helpers, helpers); assert.strictEqual(JSON.stringify(s.arr), arr);
  assert.ok(c.canOpen(s, 'tempo') && c.canOpen(s, 'sweep') && !c.canOpen(s, 'editBeat', { beat: 'nope' }));
  if (s.fills.length) { const f = c.openTask(s, 'editBeat', { fill: 0 }); assert.strictEqual(c.sceneFor(s, f).bars, 1); c.complete(s, { draft: f.given }); }
});

test('a run ends after five cards with an arrangement, and can carry on', () => {
  const s = c.newSong(91, 'run');
  let n = 0;
  while (!s.ended && c.deal(s)) { c.complete(s, c.defaultResult(s.current)); n++; }
  assert.strictEqual(n, c.RUN_CARDS);
  assert.ok(s.arr && !s.done);
  assert.ok(c.keepGoing(s));
  assert.strictEqual(s.arr, null);
});

test('a song survives a save mid-card; older saves are refused', () => {
  const s = c.newSong(101);
  until(s, 'line'); c.reroll(s);
  const t = c.deserialize(c.serialize(s));
  assert.deepStrictEqual(t, JSON.parse(JSON.stringify(s)));
  c.complete(t, { draft: t.current.draft });
  assert.ok(c.hasLine(t, 'main'));
  assert.throws(() => c.deserialize('{"v":4}'));
});

test('core never calls Math.random', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'core.js'), 'utf8');
  assert.ok(!/Math\.random/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));
});

test('wav and zip helpers', () => {
  const wav = c.encodeWav([new Float32Array([0, 0.5]), new Float32Array([0, -0.5])], 44100);
  assert.strictEqual(wav.length, 44 + 8);
  const zip = c.zipStore([{ name: 'a.wav', data: wav }]);
  assert.strictEqual(String.fromCharCode(zip[0], zip[1]), 'PK');
});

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

test('the plan: 30 to 32 points, the second sounds only sometimes', () => {
  const sizes = new Set();
  let alts = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const p = c.newSong(seed).plan;
    sizes.add(p.length);
    assert.ok(p.length >= 30 && p.length <= 32);
    if (p.some((x) => x.task === 'bassAlt')) alts++;
    assert.ok(!p.some((x) => ['order', 'variation', 'dynamics', 'locks', 'lfo'].includes(x.task)));
  }
  assert.ok(sizes.size > 1);
  assert.ok(alts > 8 && alts < 36);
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
      if (t === 'beat2' || t === 'sparse' || t === 'busy' || t === 'fill' || t === 'drop') assert.ok(seen.includes('beat'));
      if (t === 'sparse' || t === 'busy') assert.ok(seen.includes('beat2'));
      if (t === 'line2' || t === 'feel' || t === 'sweep' || t === 'drive' || t === 'delay') assert.ok(seen.includes('line'));
      if (t === 'line3') assert.ok(seen.includes('line2'));
      if (t === 'transpose') assert.ok(seen.includes('line2') || seen.includes('line3'));
      if (prev === t) assert.ok(c.readyPoints(s).length <= 2, 'never the same task twice in a row while others are ready');
      prev = t; seen.push(t);
    });
  }
});

test('tempo: 80 to 160, two choices more than 15 apart, favoured once something is sequenced', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const [a, b] = c.genTempos(c.rngFrom(seed));
    assert.ok(a.bpm >= 80 && b.bpm <= 160 && b.bpm - a.bpm > 15, `${a.bpm} ${b.bpm}`);
  }
  let early = 0;
  for (let seed = 1; seed <= 60; seed++) { const s = c.newSong(seed); c.deal(s); if (s.current.task === 'tempo') early++; }
  assert.ok(early < 6);
  const s = c.newSong(3);
  s.current = null; c.openTask(s, 'tempo');
  c.complete(s, { tap: 300 }); assert.strictEqual(s.tempo, 160);
  c.openTask(s, 'tempo'); c.complete(s, { tap: 20 }); assert.strictEqual(s.tempo, 80);
});

test('an untouched card changes nothing and settles as skipped', () => {
  const s = c.newSong(5);
  for (let i = 0; i < 12 && c.deal(s); i++) {
    const before = JSON.stringify([s.beats, s.lines, s.kit, s.acid, s.fx, s.tempo, s.key, s.fills, s.drops, s.sweep]);
    const point = s.current.point;
    c.complete(s, { draft: c.clone(s.current.given) });
    assert.strictEqual(JSON.stringify([s.beats, s.lines, s.kit, s.acid, s.fx, s.tempo, s.key, s.fills, s.drops, s.sweep]), before);
    assert.strictEqual(s.plan[point].state, 'skipped');
  }
});

test('beats: one bar, a second bar that opens as a copy, sparser and busier edits', () => {
  const s = c.newSong(11);
  until(s, 'beat');
  assert.strictEqual(s.current.given[0].length, 16);
  c.complete(s, c.defaultResult(s.current));
  assert.strictEqual(s.beats.main[0].length, 16);
  const b2 = until(s, 'beat2');
  assert.deepStrictEqual(b2.given, c.barOf(s.beats.main, 0));
  c.complete(s, c.defaultResult(b2));
  assert.strictEqual(s.beats.main[0].length, 32);
  const sp = until(s, 'sparse');
  assert.deepStrictEqual(sp.given, s.beats.main);
  c.complete(s, c.defaultResult(sp));
  assert.ok(c.lanesHits(s.beats.sparse) < c.lanesHits(s.beats.main));
  const bz = until(s, 'busy');
  c.complete(s, c.defaultResult(bz));
  assert.ok(c.lanesHits(s.beats.busy) > c.lanesHits(s.beats.main));
});

test('closed and open hats never share a step, and the next hat cuts an open one', () => {
  const lanes = c.blankLanes(16);
  lanes[c.HAT][2] = { v: 0.8 }; lanes[c.OPEN][2] = { v: 0.8 }; lanes[c.OPEN][6] = { v: 0.8 }; lanes[c.HAT][8] = { v: 0.8 };
  const s = c.newSong(1);
  s.current = null; c.openTask(s, 'beat'); c.complete(s, { draft: lanes });
  assert.ok(c.isHit(s.beats.main[c.HAT][2]) && !c.isHit(s.beats.main[c.OPEN][2]));
  for (let seed = 1; seed < 30; seed++) { const l = c.thickenBeat(c.rngFrom(seed), c.genAcidBeat(c.rngFrom(seed))); for (let i = 0; i < 16; i++) assert.ok(!(c.isHit(l[c.HAT][i]) && c.isHit(l[c.OPEN][i]))); }
  const plan = c.planSong(s, { sections: [{ bars: 1, beat: 'main', line: null }] });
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
  const plan = c.planSong(s, { sections: [{ bars: 1, beat: 'main', line: 'main' }] });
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

test('fills and drop-outs are made on a beat; a fill plays whole and loops alone on its card', () => {
  const s = c.newSong(41);
  const f = until(s, 'fill');
  assert.ok(s.beats[f.target.beat]);
  assert.deepStrictEqual(f.given, c.lastBar(s.beats[f.target.beat]));
  const scene = c.sceneFor(s, f);
  assert.strictEqual(scene.bars, 1);
  c.complete(s, c.defaultResult(f));
  assert.strictEqual(s.fills.length, 1);
  const d = until(s, 'drop');
  const keys = c.mutables(s, d.target.beat).map((m) => m.key);
  assert.ok(keys.includes('lane0'));
  c.complete(s, { draft: { mutes: { lane0: true } } });
  const i = s.drops.length - 1;
  const plain = c.planSong(s, { sections: [{ bars: 2, beat: d.target.beat, line: null }] });
  const dropped = c.planSong(s, { sections: [{ bars: 2, beat: d.target.beat, line: null, drop: i }] });
  assert.ok(plain.events.some((e) => e.lane === 0) && !dropped.events.some((e) => e.lane === 0));
  const fill = c.blankLanes(16); fill[0][15] = { v: 1 };
  s.fills[0].lanes = fill;
  const both = c.planSong(s, { sections: [{ bars: 2, beat: d.target.beat, line: null, drop: i, fill: 0 }] });
  const kicks = both.events.filter((e) => e.lane === 0);
  assert.strictEqual(kicks.length, 1);
  assert.ok(Math.abs(kicks[0].t - 31 * c.stepDur(s.tempo)) < 1e-9);
});

test('sounds: shared hats, a wider snare, drive and delay open off, second sounds', () => {
  const s = c.newSong(51);
  s.current = null;
  c.openTask(s, 'hats'); c.complete(s, { draft: { tune: 0.2, decay: 0.3, tone: 0.9, drive: 0 } });
  assert.deepStrictEqual(s.kit.voices[c.HAT], s.kit.voices[c.OPEN]);
  assert.strictEqual(s.kit.voices.length, 6);
  assert.strictEqual(s.fx.drive.mix, 0); assert.strictEqual(s.fx.delay.mix, 0);
  assert.ok('tone' in s.fx.delay && 'fb' in s.fx.delay);
  const t = playThrough(52);
  const withAlt = [...Array(30).keys()].map((k) => playThrough(k + 60)).find((x) => x.acidAlt && x.kitAlt);
  assert.ok(withAlt, 'some songs get second sounds');
  assert.ok(withAlt.arr.some((sc) => sc.altBass) && withAlt.arr.some((sc) => sc.altDrums));
  const ev = c.planSong(withAlt).events;
  assert.ok(ev.some((e) => e.track === 'bass' && e.P.wave === withAlt.acidAlt.wave && e.P.res === withAlt.acidAlt.res));
  assert.ok(t.done);
});

test('the sweep card: two ends; the loop plays the one being set', () => {
  const s = c.newSong(61);
  const sw = until(s, 'sweep');
  assert.strictEqual(sw.given.from, s.acid.cutoff);
  sw.draft = { from: 0.1, to: 0.9, at: 1 };
  const sc = c.sceneFor(s, sw);
  assert.strictEqual(sc.cutoff, 0.9);
  const ev = c.planSong(s, { sections: [sc] }).events.filter((e) => e.track === 'bass');
  assert.ok(ev.length && ev.every((e) => e.P.cutoff === 0.9));
  c.complete(s, { draft: sw.draft });
  assert.deepStrictEqual(s.sweep, { from: 0.1, to: 0.9 });
});

test('the arranger: a whole track from the loops, with fills, drops and sweeps placed', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = playThrough(seed);
    assert.ok(s.done && s.ended && s.arr);
    const bars = c.arrBars(s.arr);
    assert.ok(bars >= 44 && bars <= 68, 'bars ' + bars);
    for (const sc of s.arr) {
      assert.ok(c.hasBeat(s, sc.beat));
      if (sc.line) assert.ok(c.hasLine(s, sc.line));
      if (sc.fill != null) assert.ok(s.fills[sc.fill]);
      if (sc.drop != null) assert.ok(s.drops[sc.drop]);
      if (sc.sweep) assert.ok([0, 0.5, (sc.bars - 1) / sc.bars].includes(sc.sweep.start) && ['lin', 'exp'].includes(sc.sweep.shape));
    }
    for (const b of c.madeBeats(s)) assert.ok(s.arr.some((sc) => sc.beat === b), 'every beat is used');
    for (const l of c.madeLines(s)) assert.ok(s.arr.some((sc) => sc.line === l), 'every line is used');
    if (s.fills.length) assert.ok(s.arr.some((sc) => sc.fill != null));
    if (s.sweep && Math.abs(s.sweep.from - s.sweep.to) > 0.02) assert.ok(s.arr.some((sc) => sc.sweep));
    const plan = c.planSong(s);
    assert.ok(Math.abs(plan.length - bars * 16 * c.stepDur(s.tempo)) < 1e-6);
    assert.strictEqual(plan.marks.length, s.arr.length);
  }
  assert.notDeepStrictEqual(c.arrange(playThrough(3), 1), c.arrange(playThrough(3), 2));
});

test('a sweep moves the cutoff across its section: held, then straight or curved', () => {
  const sc = { sweep: { from: 0.2, to: 0.8, start: 0.5, shape: 'lin' } };
  assert.strictEqual(c.cutoffAt(sc, 0.25), 0.2);
  assert.ok(Math.abs(c.cutoffAt(sc, 0.75) - 0.5) < 1e-9);
  sc.sweep.shape = 'exp';
  assert.ok(c.cutoffAt(sc, 0.75) < 0.3);
  assert.strictEqual(c.cutoffAt({}, 0.5), null);
  const s = playThrough(7);
  const plan = c.planSong(s), k = s.arr.findIndex((x) => x.sweep && x.line);
  const a = plan.marks[k].t, b = a + s.arr[k].bars * 16 * c.stepDur(s.tempo);
  const cuts = plan.events.filter((e) => e.track === 'bass' && e.t >= a - 1e-9 && e.t < b - 1e-9).map((e) => e.P.cutoff);
  assert.ok(new Set(cuts).size > 2);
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
  const b = c.openTask(s, 'editBeat', { beat: 'main', bar: 1 });
  assert.deepStrictEqual(b.given.lanes, c.barOf(s.beats.main, 1));
  const bd = c.clone(b.given); bd.lanes = c.blankLanes(16); bd.lanes[0][3] = { v: 0.9 }; bd.voices[1].tune = 0.05;
  c.complete(s, { draft: bd });
  assert.strictEqual(c.lanesHits(c.barOf(s.beats.main, 1)), 1);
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
  assert.throws(() => c.deserialize('{"v":3}'));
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

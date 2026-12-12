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

test('the plan: 17 points, dark scales only, no section names, no offered tempos', () => {
  const p = c.newSong(1).plan;
  assert.strictEqual(p.length, 17);
  assert.strictEqual(p.filter((x) => x.task === 'roll').length, 1, 'and one roll');
  assert.ok(!p.some((x) => ['kitAlt', 'beat2', 'beatB2', 'line3'].includes(x.task)) && p.filter((x) => x.task === 'fill').length === 1, 'one kit, two one-bar beats, one fill, two lines');
  assert.ok(!p.some((x) => x.task === 'hats' || x.task === 'sweep'), 'the hats are a knob on the drum sounds card; the filter is the arranger\'s');
  assert.ok(!p.some((x) => x.task === 'feel' || x.task === 'transpose'), 'accents and slides are on the line cards; no transpose card');
  for (const t of ['kit', 'bass', 'bassAlt', 'beat', 'beatB', 'line', 'line2', 'delay', 'master']) assert.ok(p.some((x) => x.task === t), t);
  assert.ok(!p.some((x) => ['order', 'variation', 'sparse', 'busy', 'drop', 'perc', 'locks', 'lfo', 'dynamics', 'octaves', 'swing', 'levels'].includes(x.task)));
  assert.deepStrictEqual(c.DRUM_LANES, ['kick', 'snare', 'clap', 'rim', 'hat', 'open', 'cow', 'tom']);
  for (let seed = 1; seed < 80; seed++) { const ks = c.genKeys(c.rngFrom(seed)); assert.strictEqual(new Set(ks.map((k) => k.scale)).size, 4, 'four different scales'); }
  for (let seed = 1; seed < 80; seed++) for (const k of c.genKeys(c.rngFrom(seed))) assert.ok(c.DARK_SCALES.includes(k.scale) && !['major', 'lydian', 'mixolydian'].includes(k.scale));
  assert.strictEqual(c.newSong(1).mode, undefined, 'one way to make a track');
  const tempos = new Set();
  for (let seed = 1; seed <= 200; seed++) { const t = c.newSong(seed).tempo; assert.ok(t >= 110 && t <= 135 && Number.isInteger(t)); tempos.add(t); }
  assert.ok(tempos.size > 15, 'a song starts at a random tempo between 110 and 135');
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
      if (t === 'line2' || t === 'drive' || t === 'delay') assert.ok(seen.includes('line'));
      if (prev === t) assert.ok(c.readyPoints(s).length <= 2, 'never the same task twice in a row while others are ready');
      prev = t; seen.push(t);
    });
  }
});

test('tempo and swing: one card, within three cards of the first sequence; also set directly', () => {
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
  assert.deepStrictEqual(s.current.given, { tempo: s.tempo, swing: 50 });
  c.complete(s, { draft: { tempo: 300, swing: 90 } }); assert.strictEqual(s.tempo, 160); assert.strictEqual(s.swing, 69);
  c.openTask(s, 'tempo'); c.complete(s, { draft: { tempo: 20, swing: 10 } }); assert.strictEqual(s.tempo, 80); assert.strictEqual(s.swing, 50);
  // the header and the track boxes set these without a card
  c.setTempo(s, 131.4); c.setSwing(s, 58); c.setLevel(s, 'bass', 1.4);
  assert.strictEqual(s.tempo, 131); assert.strictEqual(s.swing, 58); assert.strictEqual(s.levels.bass.level, 1);
  assert.ok(!c.TASKS.swing && !c.TASKS.levels);
});

test('an untouched card changes nothing and settles as skipped', () => {
  const s = c.newSong(5);
  for (let i = 0; i < 12 && c.deal(s); i++) {
    const before = JSON.stringify([s.beats, s.lines, s.kit, s.kitAlt, s.acid, s.acidAlt, s.fx, s.tempo, s.key, s.fills, s.glue]);
    const point = s.current.point;
    c.complete(s, { draft: c.clone(s.current.given) });
    assert.strictEqual(JSON.stringify([s.beats, s.lines, s.kit, s.kitAlt, s.acid, s.acidAlt, s.fx, s.tempo, s.key, s.fills, s.glue]), before);
    assert.strictEqual(s.plan[point].state, 'skipped');
  }
});

test('two beats, each one bar; the second starts empty', () => {
  const s = c.newSong(11);
  until(s, 'beat');
  assert.strictEqual(s.current.given[0].length, 16);
  c.complete(s, c.defaultResult(s.current));
  assert.strictEqual(s.beats.a[0].length, 16);
  const bb = until(s, 'beatB');
  assert.strictEqual(c.lanesHits(bb.given), 0, 'the second beat starts empty');
  c.complete(s, c.defaultResult(bb));
  assert.ok(c.hasBeat(s, 'b') && s.beats.b[0].length === 16);
  assert.strictEqual(c.sceneFor(s, c.openTask(s, 'beat', { beat: 'a' })).bars, 1);
});

test('the hats: a pattern for their level and length, chosen on the drum sounds card', () => {
  const s = c.newSong(12);
  assert.ok(!c.TASKS.hats && c.HAT_PRESETS > 100, 'a large number of presets');
  assert.deepStrictEqual(c.hatPreset(0), { vel: Array(16).fill(1), len: Array(16).fill(1) });
  const seen = new Set(); for (let k = 0; k < c.HAT_PRESETS; k++) { const h = c.hatPreset(k); assert.ok(h.vel.concat(h.len).every((v) => v >= c.HAT_MIN && v <= 1)); seen.add(JSON.stringify(h)); }
  assert.ok(seen.size > c.HAT_PRESETS * 0.9, 'and they differ');
  s.beats.a = c.blankLanes(16); s.beats.a[0][0] = { v: 0.9 };
  for (let i = 0; i < 16; i++) s.beats.a[i % 4 === 2 ? c.OPEN : c.HAT][i] = { v: 0.8 };
  const card = c.openTask(s, 'kit', {});
  assert.ok(card.idea[c.HAT].move >= 0 && card.idea[c.HAT].move < c.HAT_PRESETS);
  const one = (sc) => c.planSong(s, { sections: [Object.assign({ bars: 1, beat: 'a', line: null }, sc)] }).events;
  assert.ok(one({}).filter((e) => e.lane >= c.HAT).every((e) => e.v === 0.8 && e.len === 1), 'nothing moves until it is drawn');
  const d = c.clone(card.given); d[c.HAT].move = 7;
  c.complete(s, { draft: d });
  assert.deepStrictEqual(s.hats, c.hatPreset(7)); assert.strictEqual(s.kit.voices[c.OPEN].move, 7);
  s.hats.vel[1] = 0.25; s.hats.vel[2] = c.HAT_MIN; s.hats.len[0] = 0.5; s.hats.len[1] = 1; s.hats.vel[3] = 1; s.hats.vel[0] = 1;
  const step = c.stepDur(s.tempo), hat = (evs, j) => evs.find((e) => e.lane >= c.HAT && Math.abs(e.t - j * step) < 1e-6);
  let evs = one({});
  assert.ok(Math.abs(hat(evs, 1).v - 0.2) < 1e-9 && hat(evs, 3).v === 0.8 && hat(evs, 0).len === 0.5 && hat(evs, 1).len === 1);
  assert.ok(evs.filter((e) => e.lane === 0).every((e) => e.v === 0.9 && e.len == null), 'only the hats');
  // a section can use the levels, the lengths, both or neither
  evs = one({ hats: { vel: true, len: false } }); assert.ok(hat(evs, 1).v < 0.3 && hat(evs, 0).len === 1);
  evs = one({ hats: { vel: false, len: true } }); assert.ok(hat(evs, 1).v === 0.8 && hat(evs, 0).len === 0.5);
  evs = one({ hats: { vel: false, len: false } }); assert.ok(hat(evs, 1).v === 0.8 && hat(evs, 0).len === 1);
  const kinds = new Set();
  for (let seed = 1; seed <= 40; seed++) for (const sc of playThrough(seed).arr) kinds.add(sc.hats ? `${+sc.hats.vel}${+sc.hats.len}` : '11');
  assert.ok(kinds.size >= 3, 'the arranger varies it: ' + [...kinds]);
});

test('closed and open hats never share a step, and only a closed hat cuts an open one', () => {
  const lanes = c.blankLanes(16);
  lanes[c.HAT][2] = { v: 0.8 }; lanes[c.OPEN][2] = { v: 0.8 }; lanes[c.OPEN][6] = { v: 0.8 }; lanes[c.HAT][8] = { v: 0.8 };
  const s = c.newSong(1);
  s.current = null; c.openTask(s, 'beat', { beat: 'a' }); c.complete(s, { draft: lanes });
  assert.ok(c.isHit(s.beats.a[c.HAT][2]) && !c.isHit(s.beats.a[c.OPEN][2]));
  for (let seed = 1; seed < 30; seed++) { const l = c.varyBeat(c.rngFrom(seed), c.genAcidBeat(c.rngFrom(seed))); for (let i = 0; i < 16; i++) assert.ok(!(c.isHit(l[c.HAT][i]) && c.isHit(l[c.OPEN][i]))); }
  const plan = c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: null }] });
  const open = plan.events.find((e) => e.lane === c.OPEN);
  assert.ok(Math.abs(open.choke - 2 * c.stepDur(s.tempo)) < 1e-9);
  // another open hat, or any other drum, does not cut it
  s.beats.a[c.HAT] = Array(16).fill(null); s.beats.a[c.OPEN][8] = { v: 0.8 }; s.beats.a[0][7] = { v: 0.9 }; s.beats.a[c.COW][7] = { v: 0.9 };
  assert.ok(c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: null }] }).events.filter((e) => e.lane === c.OPEN).every((e) => e.choke == null));
});

test('the bassline: sixteen cells on scale degrees; accents and slides on the same card', () => {
  const s = c.newSong(21);
  const line = until(s, 'line');
  assert.strictEqual(line.given.length, 16);
  const cells = c.blankCells();
  cells[0] = { v: 0.7, n: { s: 7 } }; cells[1] = { v: 0.7, n: { s: 9 }, tie: true }; cells[4] = { v: 1, n: { s: 17 } };
  c.complete(s, { draft: cells });
  assert.ok(!c.TASKS.feel && !c.TASKS.transpose);
  const plan = c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: 'main' }] });
  const bass = plan.events.filter((e) => e.track === 'bass');
  assert.strictEqual(bass.length, 2, 'the slid note is no new strike');
  assert.strictEqual(bass[0].midi, c.degreeMidi(s.key, s.scale, 7, c.BASS_BASE));
  assert.strictEqual(bass[0].bends[0].midi, c.degreeMidi(s.key, s.scale, 9, c.BASS_BASE));
  assert.ok(Math.abs(bass[0].dur - 2 * c.stepDur(s.tempo)) < 1e-9, 'an off step stops the note');
  assert.ok(c.isAccent(bass[1]));
});

test('second and third lines open as copies', () => {
  const s = c.newSong(31);
  const l2 = until(s, 'line2');
  assert.deepStrictEqual(l2.given, s.lines.main);
  c.complete(s, c.defaultResult(l2));
  assert.ok(s.lines.b);
  const up = c.shiftCells([{ v: 0.7, n: { s: 16 } }, { v: 0.7, n: { s: 1 } }], 7);
  assert.deepStrictEqual(up.map((x) => x.n.s), [16, 8]);
  assert.ok(!c.TASKS.octaves && !c.TASKS.dynamics);
});

test('a fill is made on a beat and loops alone on its card', () => {
  const s = c.newSong(41);
  const f = until(s, 'fill');
  assert.ok(s.beats[f.target.beat]);
  assert.deepStrictEqual(f.given, c.lastBar(s.beats[f.target.beat]));
  assert.strictEqual(c.sceneFor(s, f).bars, 1);
  const before = s.fills.length;
  c.complete(s, c.defaultResult(f));
  assert.strictEqual(s.fills.length, before + 1);
});

test('a roll: only the kick and the snare, one of them on every step, all snares to begin with', () => {
  const s = c.newSong(41);
  const r = until(s, 'roll');
  assert.ok(s.beats[r.target.beat]);
  assert.strictEqual(c.sceneFor(s, r).bars, 1);
  for (let i = 0; i < 16; i++) assert.ok(c.isHit(r.given[1][i]) && !c.isHit(r.given[0][i]), 'all snares');
  const one = (lanes) => { for (let i = 0; i < 16; i++) { assert.strictEqual(lanes.filter((l) => c.isHit(l[i])).length, 1, 'one drum on step ' + i); assert.ok(c.isHit(lanes[0][i]) !== c.isHit(lanes[1][i])); } };
  for (let seed = 1; seed <= 30; seed++) { const g = c.genRoll(c.rngFrom(seed)); one(g); assert.ok(c.rollKicks(g).some(Boolean) && !c.rollKicks(g).every(Boolean)); }
  // whatever the draft holds, what is kept is a kick or a snare on every step
  const d = c.rollLanes([true, false, false, true]); d[0][5] = { v: 0.9 }; d[c.HAT][2] = { v: 0.9 }; d[1][9] = null;
  const n = s.fills.length;
  c.complete(s, { draft: d });
  assert.strictEqual(s.fills.length, n + 1);
  one(s.fills[n].lanes);
  assert.deepStrictEqual(c.rollKicks(s.fills[n].lanes).map((k, i) => (k ? i : -1)).filter((i) => i >= 0), [0, 3, 5]);
  assert.strictEqual(s.fills[n].of, r.target.beat);
  // untouched, it is left out
  const t = c.newSong(41); until(t, 'roll'); const m = t.fills.length;
  c.complete(t, { draft: JSON.parse(JSON.stringify(t.current.given)) });
  assert.strictEqual(t.fills.length, m);
});

test('a register for a line: notes outside it move by octaves, or to the nearest edge', () => {
  assert.deepStrictEqual(c.cleanRange(null), [0, c.BASS_DEGREES - 1]);
  assert.deepStrictEqual(c.cleanRange([5, 5]), [5, 5 + c.RANGE_MIN]);
  assert.deepStrictEqual(c.cleanRange([17, 17]), [c.BASS_DEGREES - 1 - c.RANGE_MIN, c.BASS_DEGREES - 1]);
  assert.strictEqual(c.foldDegree(16, 0, 8), 2); assert.strictEqual(c.foldDegree(0, 7, 17), 7); assert.strictEqual(c.foldDegree(1, 7, 17), 8);
  assert.strictEqual(c.foldDegree(17, 5, 8), 8, 'under an octave: the nearest edge'); assert.strictEqual(c.foldDegree(0, 5, 8), 7);
  const cells = [{ v: 0.7, n: { s: 16 } }, { r: 1 }, { v: 1, n: { s: 3 }, tie: true }, { r: 1, n: { s: 0 } }];
  const fit = c.fitRange(cells, [7, 13]);
  assert.deepStrictEqual(fit, [{ v: 0.7, n: { s: 9 } }, { r: 1 }, { v: 1, n: { s: 10 }, tie: true }, { r: 1, n: { s: 7 } }]);
  assert.strictEqual(cells[0].n.s, 16, 'the line it was given is left alone');
  assert.deepStrictEqual(c.fitRange(cells, null), cells);
  for (let seed = 1; seed <= 20; seed++) for (const x of c.fitRange(c.genAcidLine(c.rngFrom(seed)), [4, 9])) if (x.n) assert.ok(x.n.s >= 4 && x.n.s <= 9);
});

test('Heat: the clip in its lower half, folding above it, and old songs sound as they did', () => {
  for (let i = 0; i <= 2047; i += 23) { const x = i / 2047 * 2 - 1; assert.ok(Math.abs(c.heatCurve(c.HEAT_FOLD)[i] - c.driveCurve(1)[Math.round(i / 2047 * 1023)]) < 0.05); assert.ok(Math.abs(c.heatShape(1, x)) <= 1.0001); }
  assert.strictEqual(c.heatTrim(0.25), c.driveTrim(0.5, 0.125, c.BASS_TRIM), 'below the fold, the clip\'s own trim');
  // above it the wave turns back on itself: it no longer only rises
  const rises = (h) => { for (let k = 1; k <= 100; k++) if (c.heatShape(h, k / 100) < c.heatShape(h, (k - 1) / 100) - 1e-9) return false; return true; };
  assert.ok(rises(0.2) && rises(0.5) && !rises(0.75) && !rises(1));
  assert.ok(c.heatTrim(1) > 0 && Number.isFinite(c.heatTrim(1)) && c.heatTrim(0.8) !== c.heatTrim(0.5));
  assert.strictEqual(c.newSong(3).heat, 2);
  const old = c.newSong(3); delete old.heat; old.fx.drive = { a: 0.8, mix: 0.5 };
  const back = c.deserialize(c.serialize(old));
  assert.strictEqual(back.fx.drive.a, 0.4); assert.strictEqual(back.heat, 2);
  assert.strictEqual(c.deserialize(c.serialize(back)).fx.drive.a, 0.4, 'only once');
});

test('the bass has four engines; a reroll keeps the one chosen, and two sounds change over at the half', () => {
  assert.deepStrictEqual(c.ENGINES, ['acid', 'fm', 'add', 'table']);
  assert.strictEqual(c.engineOf({}), 'acid'); assert.strictEqual(c.engineOf({ engine: 'nope' }), 'acid'); assert.strictEqual(c.engineOf({ engine: 'fm' }), 'fm');
  assert.strictEqual(c.defaultAcid().engine, 'acid'); assert.strictEqual(c.defaultAcid().color, 0);
  for (const e of c.ENGINES) { assert.strictEqual(c.ENGINE_KNOBS[e].length, 2); assert.ok(c.ENGINE_NAMES[e]); const g = c.genAcid(c.rngFrom(4), e); assert.strictEqual(g.engine, e); for (const k of c.ACID_KNOBS) assert.ok(g[k] >= 0 && g[k] <= 1, e + ' ' + k); }
  assert.strictEqual(c.genAcid(c.rngFrom(4)).color, 0, 'an idea for the 303 leaves the sub off');
  assert.strictEqual(c.fmRatio(0), 0.5); assert.strictEqual(c.fmRatio(1), 7);
  for (const sp of c.TABLE.concat([c.tableSpectrum(0.37), c.addSpectrum(0, 0), c.addSpectrum(1, 1)])) { assert.strictEqual(sp.length, 40); assert.ok(sp.every(Number.isFinite) && sp.some((v) => v !== 0)); }
  assert.deepStrictEqual(c.tableSpectrum(0), c.TABLE[0]); assert.ok(c.tableSpectrum(1).every((v, n) => Math.abs(v - c.TABLE[c.TABLE.length - 1][n]) < 1e-9));
  const s = c.newSong(8);
  c.openTask(s, 'bass', {});
  s.current.draft = Object.assign(c.defaultAcid(), { engine: 'fm' });
  c.reroll(s);
  assert.strictEqual(s.current.draft.engine, 'fm');
  JSON.parse(JSON.stringify(s));
  const a = { engine: 'acid', wave: 0, cutoff: 0.2 }, b = { engine: 'table', wave: 1, color: 0.5, cutoff: 0.6 };
  assert.strictEqual(c.morph(a, b, 0.25).engine, 'acid'); assert.strictEqual(c.morph(a, b, 0.75).engine, 'table');
  assert.ok(Math.abs(c.morph(a, b, 0.5).cutoff - 0.4) < 1e-9); assert.strictEqual(c.morph(a, b, 0.5).color, 0.5, 'a setting only one sound has is kept');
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
  assert.strictEqual(kicks({ mute: { lanes: [0], back: false }, fills: [{ bar: 1, fill: 0 }] }).length, 0, 'not back for the fill');
  assert.strictEqual(kicks({ mute: { lanes: [0], back: true }, fills: [{ bar: 1, fill: 0 }] }).length, 1, 'back for the fill');
  // fills the arranger makes of the beat: only the kick, or only the hats
  const bareFill = (fill) => c.planSong(s, { sections: [{ bars: 2, beat: 'a', line: null, fills: [{ bar: 1, fill }] }] }).events.filter((e) => e.t >= 16 * c.stepDur(s.tempo) - 1e-6);
  assert.ok(bareFill('kick').length === 16 && bareFill('kick').every((e) => e.lane === 0));
  assert.ok(bareFill('hats').length === 16 && bareFill('hats').every((e) => e.lane === c.HAT));
  // only a fill's last steps: the beat plays until then
  const tail = c.planSong(s, { sections: [{ bars: 2, beat: 'a', line: null, fills: [{ bar: 1, fill: 0, last: 6 }] }] }).events.filter((e) => e.lane === 0 && e.t >= 16 * c.stepDur(s.tempo) - 1e-6);
  assert.strictEqual(tail.length, 11, 'ten steps of the beat, then the fill (one kick, on its last step)');
  const bareTail = c.planSong(s, { sections: [{ bars: 2, beat: 'a', line: null, fills: [{ bar: 1, fill: 'kick', last: 4 }] }] }).events.filter((e) => e.t >= 16 * c.stepDur(s.tempo) - 1e-6);
  assert.strictEqual(bareTail.filter((e) => e.lane === c.HAT).length, 12, 'the hats play until the kick-only fill starts');
  // a drop-out can land on a fill
  assert.strictEqual(kicks({ fills: [{ bar: 1, fill: 0 }], cuts: [{ bar: 1, from: 12, len: 4, lanes: 'all' }] }).length, 16);
  const cut = kicks({ cuts: [{ bar: 1, from: 4, len: 8, lanes: 'all' }] });
  assert.strictEqual(cut.length, 24);
  const step = c.stepDur(s.tempo);
  assert.ok(!cut.some((e) => e.t > (16 + 4 - 0.5) * step && e.t < (16 + 12 - 0.5) * step));
  const hatsOnly = c.planSong(s, { sections: [{ bars: 2, beat: 'a', line: null, cuts: [{ bar: 1, from: 0, len: 4, lanes: [c.HAT] }] }] }).events;
  assert.strictEqual(hatsOnly.filter((e) => e.lane === 0).length, 32);
  assert.strictEqual(hatsOnly.filter((e) => e.lane === c.HAT).length, 28);
  let muted = 0, low = 0, lowMuted = 0, cuts = 0, fills = 0, mid = 0, tails = 0, onFill = 0, bare = 0, secs = 0, introLines = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const t = playThrough(seed);
    const out = (sc) => (sc && sc.mute ? sc.mute.lanes.length : 0) + (sc && sc.hold ? sc.hold.lanes.length : 0);
    const thin = (sc) => !!sc && out(sc) > 0 && out(sc) * 2 >= c.soundingLanes(t.beats[sc.beat]).length;
    t.arr.forEach((sc, k) => {
      const on = c.soundingLanes(t.beats[sc.beat]);
      secs++;
      if (sc.mute) { muted++; assert.ok(sc.mute.lanes.length >= 1 && sc.mute.lanes.every((l) => on.includes(l))); }
      if (k < t.arr.length - 1 && on.length) assert.ok((sc.fills || []).some((f) => f.bar === sc.bars - 1) || (sc.cuts || []).some((x) => x.bar === sc.bars - 1), 'every section end has a fill, a drop-out or both');
      if (k === 0) { if (sc.line) introLines++; if (sc.mute) assert.ok(sc.mute.lanes.length <= Math.max(1, Math.floor(on.length / 2)), 'the intro keeps at least half its drums'); }
      for (const f of sc.fills || []) {
        fills++; if (f.bar !== sc.bars - 1) mid++;
        if (f.last != null) { tails++; assert.ok(Number.isInteger(f.last) && f.last >= 4 && f.last <= 10); }
        assert.strictEqual((f.bar + 1) % 4, 0, 'fills only on the fourth bar of a four-bar cycle');
        if (typeof f.fill === 'string') { bare++; assert.ok(['kick', 'hats'].includes(f.fill)); assert.ok(!(f.bar === sc.bars - 1 && thin(t.arr[k + 1])), 'no bare fill into a thin section'); }
        else assert.ok(t.fills[f.fill]);
      }
      for (const x of sc.cuts || []) {
        cuts++;
        assert.ok(x.len < 16 && x.from >= 0 && x.from + x.len <= 16 && x.bar < sc.bars && (x.bar + 1) % 4 === 0);
        const withFill = (sc.fills || []).some((f) => f.bar === x.bar);
        if (withFill) onFill++;
        if (x.bar === sc.bars - 1 && thin(t.arr[k + 1])) assert.ok(!withFill && x.lanes !== 'all' && x.lanes.length === 1 && x.len <= 4, 'no big drop into a section that drops a lot');
      }
    });
  }
  assert.ok(muted > 90 && cuts > 45);
  assert.ok(fills / secs > 0.7 && mid > 20 && onFill > 10 && bare > 10, `fills ${fills}, mid-section ${mid}, cut ${onFill}, kick- or hat-only ${bare}`);
  assert.ok(tails > 0 && tails / fills > 0.05 && tails / fills < 0.3, `a small share of fills are only their last steps: ${tails} of ${fills}`);
  assert.ok(introLines >= 45, 'the intro mostly has the bassline');
});

test('keeping sections interesting: drums that wait out the first half, lines without their accents, cuts that follow the fill', () => {
  const s = c.newSong(1);
  s.beats.a = c.blankLanes(16);
  for (let i = 0; i < 16; i++) { if (i % 4 === 0) s.beats.a[0][i] = { v: 0.9 }; s.beats.a[c.HAT][i] = { v: 0.6 }; }
  const evs = c.planSong(s, { sections: [{ bars: 4, beat: 'a', line: null, hold: { lanes: [0], bars: 2 } }] }).events, half = 32 * c.stepDur(s.tempo) - 1e-6;
  assert.ok(!evs.some((e) => e.lane === 0 && e.t < half) && evs.filter((e) => e.lane === 0).length === 8 && evs.filter((e) => e.lane === c.HAT).length === 64);
  s.lines.main = c.blankCells(); s.lines.main[0] = { v: 1, n: { s: 7 } }; s.lines.main[1] = { v: 1, n: { s: 9 }, tie: true }; s.lines.main[4] = { v: 0.7, n: { s: 7 } };
  const flat = c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: 'main', flat: true }] }).events.filter((e) => e.track === 'bass');
  assert.ok(flat.every((e) => e.v === 0.7) && flat[0].bends[0].v === 0.7);
  assert.strictEqual(c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: 'main' }] }).events.find((e) => e.track === 'bass').v, 1);
  let holds = 0, drums = 0, tops = 0, flats = 0, onFill = 0, common = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const t = playThrough(seed);
    for (const sc of t.arr) {
      const on = c.soundingLanes(t.beats[sc.beat]);
      if (sc.hold) {
        holds++; assert.ok(sc.role !== 'peak' && !(typeof sc.drive === 'number' && sc.drive >= 0.85), 'never in a full section');
        assert.ok(!sc.mute && sc.bars >= 8 && sc.hold.bars === sc.bars / 2 && sc.hold.lanes.length < on.length && sc.hold.lanes.every((l) => on.includes(l)));
        const core = sc.hold.lanes.every((l) => l <= 2); assert.ok(core || sc.hold.lanes.every((l) => l > 2), 'the kick and backbeat, or the rest: never a mix');
        if (core) drums++; else tops++;
      }
      if (sc.flat) { flats++; assert.ok(sc.line && t.lines[sc.line].some(c.isAccent)); }
      for (const x of sc.cuts || []) {
        const f = (sc.fills || []).find((y) => y.bar === x.bar);
        if (!f || typeof f.fill !== 'number' || x.lanes === 'all') continue;
        onFill++;
        const lanes = t.beats[sc.beat], fl = t.fills[f.fill].lanes;
        const both = (l) => { for (let j = x.from; j < x.from + x.len; j++) if (c.isHit(fl[l][j]) && c.isHit(lanes[l][(x.bar * 16 + j) % lanes[l].length])) return true; return false; };
        if (x.lanes.every(both)) common++;
      }
    }
  }
  assert.ok(holds > 30 && drums > 8 && tops > 8 && flats > 10, `holds ${holds} (${drums}/${tops}), flat ${flats}`);
  assert.ok(common / onFill > 0.5, `cuts on a fill mostly take what hits in both (${common}/${onFill})`);
});

test('the master card: glue and a smile curve, near the end', () => {
  const s = playThrough(5);
  const m = c.openTask(s, 'master');
  assert.deepStrictEqual(m.given, { glue: s.glue, smile: s.smile });
  c.complete(s, { draft: { glue: 0.9, smile: 2 } });
  assert.strictEqual(s.glue, 0.9); assert.strictEqual(s.smile, 1);
  let late = 0;
  for (let seed = 1; seed <= 30; seed++) { const h = playThrough(seed).history.map((x) => x.task); if (h.indexOf('master') > h.length / 2) late++; }
  assert.ok(late >= 22, 'mostly in the second half: ' + late);
});

test('variations the arranger makes of the loops', () => {
  const s = c.newSong(1), step = c.stepDur(s.tempo), K = 0, SN = 1;
  s.beats.a = c.blankLanes(16); s.beats.b = c.blankLanes(16);
  for (let i = 0; i < 16; i += 4) s.beats.a[K][i] = { v: 0.9 };
  s.beats.a[SN][4] = { v: 0.9 }; s.beats.a[SN][12] = { v: 0.9 }; s.beats.a[c.COW][3] = { v: 0.7 };
  for (const i of [0, 6, 10]) s.beats.b[K][i] = { v: 0.9 };
  s.beats.b[SN][0] = { v: 0.9 }; s.beats.b[c.RIM][2] = { v: 0.9 }; s.beats.b[c.HAT][2] = { v: 0.9 };
  const drums = (sc) => c.planSong(s, { sections: [Object.assign({ bars: 1, beat: 'a', line: null }, sc)] }).events;
  // the cowbell takes the snare's rhythm; the snare and the cowbell's own hits sit out
  let ev = drums({ swap: { from: 1, to: c.COW } });
  assert.ok(!ev.some((e) => e.lane === SN) && ev.filter((e) => e.lane === c.COW).length === 2 && ev.filter((e) => e.lane === c.COW).every((e) => [4, 12].includes(Math.round(e.t / step))));
  // a borrowed lane plays the other beat's rhythm
  ev = drums({ borrow: [c.RIM] });
  assert.ok(ev.filter((e) => e.lane === c.RIM).length === 1 && ev.filter((e) => e.lane === K).length === 4);
  s.lines.main = c.blankCells(); s.lines.b = c.blankCells();
  for (const i of [0, 2, 4, 6, 8, 10, 12, 14]) s.lines.main[i] = { v: 0.7, n: { s: 7 } };
  for (let i = 0; i < 16; i++) s.lines.b[i] = { v: 0.7, n: { s: 10 } };
  const bass = (sc) => c.planSong(s, { sections: [Object.assign({ bars: 4, beat: 'a', line: 'main' }, sc)] }).events.filter((e) => e.track === 'bass');
  const at = (e) => Math.round(e.t / step), root = c.degreeMidi(s.key, s.scale, 7, c.BASS_BASE);
  assert.strictEqual(bass({}).length, 32);
  ev = bass({ splice: { line: 'b', at: 8 } });
  assert.ok(ev.filter((e) => at(e) % 16 < 8).every((e) => e.midi === root) && ev.filter((e) => at(e) % 16 >= 8).length === 32 && ev.filter((e) => at(e) % 16 >= 8).every((e) => e.midi !== root));
  ev = bass({ sparse: [4, 8] });
  assert.strictEqual(ev.length, 28); assert.ok(!ev.some((e) => [4, 8, 36, 40].includes(at(e))) && ev.some((e) => at(e) === 20));
  ev = bass({ lastDrop: [0, 2, 4] });
  assert.strictEqual(ev.length, 29); assert.ok(!ev.some((e) => [48, 50, 52].includes(at(e))));
  ev = bass({ climb: { by: 6, stages: 4 } });
  assert.deepStrictEqual([0, 16, 32, 48].map((t) => ev.find((e) => at(e) === t).midi), [7, 9, 11, 13].map((d) => c.degreeMidi(s.key, s.scale, d, c.BASS_BASE)));
  // how often, and within the rules
  const n = { swap: 0, borrow: 0, splice: 0, sparse: 0, climb: 0, lastDrop: 0, secs: 0, lined: 0, two: 0, ends: 0 };
  for (let seed = 1; seed <= 12; seed++) {
    const t = playThrough(seed), two = c.hasBeat(t, 'a') && c.hasBeat(t, 'b');
    for (let k = 1; k <= 25; k++) c.arrange(t, seed * 100 + k).forEach((sc, idx, arr) => {
      const lanes = t.beats[sc.beat], other = t.beats[sc.beat === 'a' ? 'b' : 'a'];
      n.secs++; if (two) n.two++; if (sc.line) { n.lined++; if (idx < arr.length - 1) n.ends++; }
      if (sc.swap) { n.swap++; assert.ok(sc.swap.from === 1 && [2, c.RIM, c.COW].includes(sc.swap.to) && lanes[1].some(c.isHit)); }
      if (sc.borrow) {
        n.borrow++; assert.ok(two && sc.borrow.length >= 1 && sc.borrow.length <= 4);
        const src = (l) => (sc.borrow.includes(l) ? other : lanes)[l];
        for (let i = 0; i < 32; i++) assert.ok(!(c.isHit(src(0)[i % src(0).length]) && c.isHit(src(1)[i % src(1).length])), 'no kick on a snare');
      }
      const cells = c.sectionCells(t, sc), notes = cells ? cells.map((x, i) => (c.isHit(x) ? i : -1)).filter((i) => i >= 0) : [];
      if (sc.splice) { n.splice++; assert.ok(sc.line && sc.splice.line !== sc.line && c.hasLine(t, sc.splice.line) && sc.splice.at >= 4 && sc.splice.at <= 12); }
      if (sc.sparse) { n.sparse++; assert.ok(sc.sparse.length >= 2 && sc.sparse.length <= 4 && sc.sparse.every((i) => notes.includes(i)) && !sc.sparse.includes(notes[0]), 'the first note stays'); }
      if (sc.climb) { n.climb++; assert.ok(sc.climb.by >= 2 && sc.climb.by <= (sc.climb.chromatic ? 12 : 7) && sc.climb.stages >= 2 && [0, 0.5, (sc.bars - 1) / sc.bars].includes(sc.climb.start) && (sc.role === 'lift' || c.isRamp(sc.sweep) || c.isRamp(sc.drive))); }
      if (sc.lastDrop) { n.lastDrop++; assert.ok(idx < arr.length - 1 && sc.lastDrop.length <= Math.max(1, notes.length * 0.6) && sc.lastDrop.every((i) => notes.includes(i))); }
    });
  }
  const near = (got, of, p) => assert.ok(Math.abs(got / of - p) < p * 0.45 + 0.02, `${got}/${of} is not near ${p}`);
  near(n.borrow, n.two, 0.45); near(n.splice, n.lined, 0.3); near(n.sparse, n.lined, 0.33); near(n.lastDrop, n.ends, 0.07);
  assert.ok(n.swap > 20 && n.swap / n.secs < 0.14 && n.climb > 3, `swap ${n.swap}, climb ${n.climb}`);
});

test('the filter, the resonance, the drive and the two bass sounds can all move at once; the filter wins', () => {
  const s = c.newSong(5);
  s.lines.main = c.blankCells().map(() => ({ v: 0.7, n: { s: 7 } }));
  s.acid = Object.assign(c.defaultAcid(), { cutoff: 0.2, res: 0.5, wave: 0 }); s.acidAlt = Object.assign(c.defaultAcid(), { cutoff: 0.8, res: 0.5, wave: 1 });
  const sc = { bars: 1, beat: 'a', line: 'main', bass: { from: 0, to: 1, start: 0, shape: 'lin' }, sweep: { from: 0.1, to: 0.5, start: 0, shape: 'lin' }, res: { from: 0, to: 0.3, start: 0, shape: 'lin' }, drive: { from: 0.4, to: 1, start: 0, shape: 'lin' } };
  const evs = c.planSong(s, { sections: [sc] }).events;
  assert.strictEqual(evs.length, 16);
  evs.forEach((e, i) => {
    const u = i / 16;
    assert.ok(Math.abs(e.P.cutoff - (0.1 + 0.4 * u)) < 1e-9, 'the sweep, not the morphing cutoff');
    assert.ok(Math.abs(e.P.wave - u) < 1e-9, 'the waveform morphs with the sound');
    assert.ok(Math.abs(e.P.res - (0.5 + 0.3 * u)) < 1e-9);
    assert.ok(Math.abs(e.drive - (0.4 + 0.6 * u)) < 1e-9);
  });
  const plain = c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: 'main', bass: 0.5 }] }).events[0];
  assert.ok(Math.abs(plain.P.cutoff - 0.5) < 1e-9 && plain.drive === 1, 'without a sweep the sound morphs whole; drive is at its most unless said');
  let res = 0, drive = 0, driveRamp = 0, last = 0, grad = 0, both = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const t = playThrough(seed);
    for (const x of t.arr) {
      if (x.res) { res++; assert.ok(c.isRamp(x.sweep) && x.res.start === x.sweep.start && x.res.to > 0 && x.res.to <= 0.3); }
      if (x.drive != null) { drive++; assert.ok(!!x.line); if (c.isRamp(x.drive)) driveRamp++; }
      if (c.isRamp(x.sweep) && x.bass != null) both++;
      for (const k of ['sweep', 'bass', 'kit', 'drive', 'echo']) if (c.isRamp(x[k])) { if (x[k].start > 0.5) last++; else grad++; }
    }
  }
  assert.ok(res > 15 && drive > 100 && driveRamp > 30 && both > 5, `res ${res}, drive ${drive}/${driveRamp}, sweep with a morph ${both}`);
  assert.ok(grad > last * 4, `gradual ramps are favoured (${grad} to ${last})`);
  // more drive is not more level
  for (const a of [0, 0.5, 1]) assert.ok(Math.abs(c.driveGain(a, 0.25) * 0.25 - c.driveCurve(a)[Math.round((0.25 + 1) / 2 * 1023)]) < 0.02);
  assert.ok(c.driveTrim(1, 0.125) * c.driveGain(1, 0.125) > 1 && c.driveTrim(1, 0.125) < 1, 'most of the gain is taken back, not all');
  assert.ok(c.driveGain(1, 0.125) > c.driveGain(0.5, 0.125) && c.driveGain(0.5, 0.125) > c.driveGain(0, 0.125) && c.driveGain(0, 0.125) > 1);
});

test('the bass sound with no bassline: two notes an octave apart, in the loop; a slide carries its accent', () => {
  const s = c.newSong(8);
  c.openTask(s, 'bass', {});
  const sc = c.sceneFor(s, s.current);
  assert.ok(sc.demo);
  const evs = c.planSong(s, { sections: [sc] }).events.filter((e) => e.track === 'bass');
  assert.strictEqual(evs.length, 8);
  assert.deepStrictEqual([...new Set(evs.map((e) => e.midi))].sort((a, b) => a - b), [c.degreeMidi(s.key, s.scale, 7, c.BASS_BASE), c.degreeMidi(s.key, s.scale, 14, c.BASS_BASE)]);
  assert.strictEqual(evs[1].midi - evs[0].midi, 12);
  assert.ok(!c.isAccent(evs[0]) && c.isAccent(evs[1]), 'the upper note is accented, to hear the Accent knob by');
  c.skip(s);
  s.lines.main = c.blankCells(); s.lines.main[0] = { v: 0.7, n: { s: 7 } }; s.lines.main[1] = { v: 1, n: { s: 9 }, tie: true };
  c.openTask(s, 'bass', {});
  assert.ok(!c.sceneFor(s, s.current).demo, 'with a line, the line is the preview');
  const ev = c.planSong(s, { sections: [c.sceneFor(s, s.current)] }).events.find((e) => e.track === 'bass');
  assert.strictEqual(ev.bends.length, 1); assert.strictEqual(ev.bends[0].v, 1);
});

test('sounds: all drums on one card, shared hats, a second kit and bass that the arranger holds or morphs', () => {
  const s = c.newSong(51);
  assert.ok(!c.TASKS.kit.ready(s), 'no shaping the drums before a beat is sequenced');
  s.beats.a = c.blankLanes(16); s.beats.a[0][0] = { v: 0.9 }; assert.ok(c.TASKS.kit.ready(s));
  const k = c.openTask(s, 'kit');
  assert.strictEqual(k.given.length, 8);
  const d = c.clone(k.given); d[c.HAT] = { tune: 0.2, decay: 0.3, tone: 0.9, drive: 0 }; d[1].tune = 0.9;
  c.complete(s, { draft: d });
  assert.deepStrictEqual(s.kit.voices[c.HAT], s.kit.voices[c.OPEN]);
  assert.strictEqual(s.kit.voices[1].tune, 0.9);
  assert.strictEqual(s.fx.drive.mix, 0); assert.strictEqual(s.fx.delay.mix, 0);
  const half = c.morph({ wave: 'saw', cutoff: 0.2 }, { wave: 'square', cutoff: 0.6 }, 0.25);
  assert.ok(half.wave === 'saw' && Math.abs(half.cutoff - 0.3) < 1e-9);
  assert.strictEqual(c.morph({ wave: 'saw', cutoff: 0.2 }, { wave: 'square', cutoff: 0.6 }, 0.75).wave, 'square');
  let ramps = 0, holds = 0, lows = 0, secs = 0, rise = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const t = playThrough(seed);
    assert.ok(t.acidAlt && !('kitAlt' in t));
    assert.ok(t.arr.some((sc) => sc.bass != null), 'the second bass sound is used');
    for (const sc of t.arr) if (sc.bass != null) { if (typeof sc.bass === 'number') holds++; else ramps++; }
    const ev = c.planSong(t).events;
    assert.ok(ev.some((e) => e.track === 'bass' && e.P.res !== t.acid.res), 'the second bass sound is heard');
    // the drums as set are the most there is: a section can only have less of them
    for (let k = 1; k <= 10; k++) for (const sc of c.arrange(t, seed * 50 + k)) {
      secs++;
      if (sc.kit == null) { assert.ok(!sc.low); continue; }
      lows++; if (c.isRamp(sc.kit)) { rise++; assert.ok(sc.kit.from === 1 && sc.kit.to === 0); }
      assert.ok(sc.role !== 'peak' && sc.low && Object.keys(sc.low).length >= 1 && Object.keys(sc.low).every((x) => ['drive', 'decay', 'tone'].includes(x) && sc.low[x] >= 0.35 && sc.low[x] <= 1));
    }
    for (const e of ev) if (e.track === 'drums') { const P = t.kit.voices[e.lane]; assert.ok(e.P.tune === P.tune && e.P.drive <= P.drive + 1e-9 && e.P.decay <= P.decay + 1e-9 && e.P.tone <= P.tone + 1e-9); }
  }
  assert.ok(ramps > 5 && holds > 5 && lows / secs > 0.2 && lows / secs < 0.55 && rise > 0, `${lows} of ${secs}`);
  const lv = c.lowVoice({ tune: 0.5, decay: 0.8, tone: 0.6, drive: 0.4 }, { drive: 1, tone: 0.5 });
  assert.ok(lv.drive === 0 && lv.decay === 0.8 && Math.abs(lv.tone - 0.42) < 1e-9 && lv.tune === 0.5);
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
    assert.ok(bass.reduce((a, e) => a + e.echo, 0) / bass.length < 0.5, 'mostly dry');
    assert.ok(bass.some((e) => e.echo > 0.5));
  }
  assert.ok(down > 4 && snap > 4);
  const s = c.newSong(2);
  until(s, 'delay');
  assert.strictEqual(c.sceneFor(s, s.current).echo, 1, 'heard at its most while it is being set');
});

test('the filter is the arranger\'s: from the sound\'s own cutoff, lower where the drums are sparse', () => {
  let sparse = 0, sparseLow = 0, low = 0, lowSparse = 0, held = 0, lined = 0, amounts = new Set(), darkPairs = 0, darkOf = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const s = playThrough(seed);
    assert.ok(!('sweep' in s) && !c.TASKS.sweep);
    const hits = (sc, all) => { let n = 0; s.beats[sc.beat].forEach((l, li) => { if (all || !(sc.mute && sc.mute.lanes.includes(li))) n += l.filter(c.isHit).length / (l.length / 16); }); return n; };
    const most = Math.max(1, ...s.arr.map((sc) => hits(sc, true)));
    const dark = s.acidAlt && Math.abs(s.acidAlt.cutoff - s.acid.cutoff) > 0.05 ? (s.acidAlt.cutoff < s.acid.cutoff ? 1 : 0) : null;
    assert.ok(s.arr.some((sc) => c.isRamp(sc.sweep)), 'the filter moves somewhere');
    for (const sc of s.arr) {
      if (!sc.line) continue;
      lined++;
      const end = sc.bass == null ? 0 : c.isRamp(sc.bass) ? sc.bass.to : sc.bass, base = Math.round((s.acid.cutoff + ((s.acidAlt || s.acid).cutoff - s.acid.cutoff) * end) * 100) / 100;
      const isSparse = hits(sc) <= most * 0.72, start = sc.sweep == null ? base : c.isRamp(sc.sweep) ? Math.min(sc.sweep.from, sc.sweep.to) : sc.sweep, isLow = start < base - 0.03;
      if (sc.sweep == null) held++; else { amounts.add(Math.round(Math.abs(start - base) * 100)); assert.ok(start >= 0 && start <= 1); }
      if (isSparse) { sparse++; if (isLow) sparseLow++; }
      if (isLow) { low++; if (isSparse) lowSparse++; }
      if (dark != null) { darkOf++; if ((end === dark) === isSparse) darkPairs++; }
    }
  }
  assert.ok(sparseLow / sparse > 0.6, `sparse drums usually get a lower filter (${sparseLow}/${sparse})`);
  assert.ok(lowSparse / low > 0.6, `and a low filter is usually over sparse drums (${lowSparse}/${low})`);
  assert.ok(held / lined > 0.25, `the player's own setting is often simply held (${held}/${lined})`);
  assert.ok(amounts.size > 12, 'how far it moves differs from section to section');
  assert.ok(darkOf > 50 && darkPairs / darkOf > 0.6, `the darker bass sound goes with the sparse sections (${darkPairs}/${darkOf})`);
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
      for (const key of ['sweep', 'res', 'bass', 'kit', 'drive', 'echo']) if (sc[key] && typeof sc[key] === 'object') assert.ok([0, 0.5, (sc.bars - 1) / sc.bars].includes(sc[key].start) && ['lin', 'exp'].includes(sc[key].shape));
    }
    for (const b of c.madeBeats(s)) assert.ok(s.arr.some((sc) => sc.beat === b), 'every beat is used');
    for (const l of c.madeLines(s)) assert.ok(s.arr.some((sc) => sc.line === l), 'every line is used');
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

test('reroll is the only source of generated material, and it is free', () => {
  const s = c.newSong(71);
  until(s, 'beat');
  assert.strictEqual(c.lanesHits(s.current.given), 0);
  const seed = s.current.seed;
  for (let i = 0; i < 12; i++) assert.ok(c.reroll(s), 'as often as you like');
  assert.ok(c.lanesHits(s.current.draft) > 0);
  assert.ok(!('helpers' in s));
  assert.strictEqual(s.current.say, seed, 'the card keeps the line it was dealt with');
});

test('after the cards: any loop opens on one screen, and writes only itself', () => {
  const s = playThrough(81);
  const hist = s.history.length, arr = JSON.stringify(s.arr);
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
  assert.strictEqual(s.history.length, hist); assert.strictEqual(JSON.stringify(s.arr), arr);
  assert.ok(c.canOpen(s, 'tempo') && c.canOpen(s, 'kit') && !c.canOpen(s, 'editBeat', { beat: 'nope' }));
  if (s.fills.length) { const f = c.openTask(s, 'editBeat', { fill: 0 }); assert.strictEqual(c.sceneFor(s, f).bars, 1); c.complete(s, { draft: f.given }); }
});

test('a song survives a save mid-card; older saves are refused', () => {
  const s = c.newSong(101);
  until(s, 'line'); c.reroll(s);
  const t = c.deserialize(c.serialize(s));
  assert.deepStrictEqual(t, JSON.parse(JSON.stringify(s)));
  c.complete(t, { draft: t.current.draft });
  assert.ok(c.hasLine(t, 'main'));
  assert.throws(() => c.deserialize('{"v":7}'));
});

test('words to syllables: a dictionary, spelling rules, one vowel a syllable', () => {
  const syl = (t) => c.voxSyllables(t).map((x) => x.phones.join(' '));
  assert.deepStrictEqual(syl('acid'), ['AE', 'S IH D']);
  assert.deepStrictEqual(syl('move your body'), ['M UW V', 'Y AO R', 'B AA', 'D IY']);
  assert.deepStrictEqual(syl('make'), ['M EY K']);
  assert.deepStrictEqual(syl('dancing'), ['D AE N', 'S IH NG']);
  assert.deepStrictEqual(syl('303'), ['TH R IY', 'OW', 'TH R IY']);
  for (const t of ['The quick brown fox!', 'strange lights flashing', 'xylophone zzz qwrt', "don't stop"]) {
    for (const x of c.voxSyllables(t)) { assert.ok(x.text.length || x.phones.length); for (const ph of x.phones) assert.ok(c.VOX_PHONES[ph], ph); }
  }
  for (const x of c.voxSyllables('everybody in the house tonight')) assert.strictEqual(x.phones.filter((ph) => ['vowel', 'diph'].includes(c.VOX_PHONES[ph].kind)).length, 1);
  assert.strictEqual(c.cleanWords('  Hello,   WORLD!! <b> '), 'Hello WORLD b');
  assert.deepStrictEqual(c.voiceSyls(''), []);
});

test('the voice: typed words, a syllable on each chosen step, in the sections the arranger picks', () => {
  const s = c.newSong(31);
  assert.ok(!c.hasVoice(s));
  assert.ok(until(s, 'words'), 'the words card comes once there are drums');
  assert.ok(c.hasMaterial(s, 'drums'));
  assert.strictEqual(s.current.given, '');
  c.complete(s, { draft: 'this is acid' });
  assert.strictEqual(s.voice.text, 'this is acid');
  const card = until(s, 'voice');
  assert.ok(card);
  assert.deepStrictEqual(card.given.steps.map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [0, 4, 8, 12], 'with nothing chosen the syllables fall on the beats');
  const steps = Array(16).fill(false); for (const i of [0, 3, 6, 10, 14]) steps[i] = true;
  // the loop on the card speaks
  assert.strictEqual(card.given.pitch, 14); assert.ok(card.idea.pitch >= 0 && card.idea.pitch < c.BASS_DEGREES && card.idea.speak >= 0 && card.idea.speak <= 1);
  s.current.draft = { steps, pitch: 14, speak: 0.6 };
  c.complete(s, { draft: { steps, pitch: 10, speak: 0.8 } });
  assert.strictEqual(s.voice.pitch, 10); assert.strictEqual(s.voice.speak, 0.8); assert.ok(!('mode' in s.voice), 'the bassline no longer speaks');
  while (c.deal(s)) c.complete(s, c.defaultResult(s.current));
  assert.ok(s.arr.some((sc) => sc.voice), 'some section has the voice');
  assert.ok(!s.arr.every((sc) => sc.voice) || s.arr.length < 4);
  const plan = c.planSong(s), vo = plan.events.filter((e) => e.track === 'voice');
  assert.ok(vo.length > 0);
  const step = 15 / s.tempo;
  let t0 = 0;
  for (const sc of s.arr) {
    const mine = vo.filter((e) => e.t >= t0 - 1e-6 && e.t < t0 + sc.bars * 16 * step - 1e-6);
    if (!sc.voice) assert.strictEqual(mine.length, 0);
    else {
      // five steps a bar and four syllables: the phrase once a bar, starting on the bar line, in one bar of every so many
      assert.strictEqual(sc.voice, true);
      assert.strictEqual(mine.length, sc.bars * 4);
      mine.forEach((e, k) => assert.strictEqual(e.syl.phones.join(' '), ['DH IH S', 'IH Z', 'AE', 'S IH D'][k % 4], 'the phrase keeps to the bar'));
      for (let k = 0; k < mine.length; k += 4) { const bar = Math.round((mine[k].t - t0) / (16 * step)); assert.ok(Math.abs(mine[k].t - t0 - bar * 16 * step) < 1e-6, 'on a bar line'); }
      assert.strictEqual(mine[0].pos, 0); assert.strictEqual(mine[3].pos, 1, 'where each syllable is in the phrase');
      for (const e of mine) { assert.strictEqual(e.midi, c.degreeMidi(s.key, s.scale, 10, c.BASS_BASE)); assert.strictEqual(e.speak, 0.8); assert.ok(e.dur > 0 && e.dur <= 4 * step); assert.ok(Number.isFinite(e.midi)); }
    }
    t0 += sc.bars * 16 * step;
  }
  // no words: no voice anywhere
  const q = playThrough(32, (song, card) => { if (card.task === 'words') card.idea = ''; });
  if (!c.hasVoice(q)) { assert.ok(!q.arr.some((sc) => sc.voice)); assert.ok(!c.planSong(q).events.some((e) => e.track === 'voice')); }
  const r = playThrough(33);
  assert.ok(c.hasVoice(r) && JSON.parse(c.serialize(r)).voice.text === r.voice.text);
});

test('the time signature: a shorter bar plays the first steps of every loop; sections stay whole bars', () => {
  const s = playThrough(41);
  const full = c.planSong(s);
  c.setMeter(s, 14);
  assert.strictEqual(c.barSteps(s), 14); assert.strictEqual(c.METER_NAMES[14], '7/8');
  s.arr = c.arrange(s, 5);
  const plan = c.planSong(s), step = 15 / s.tempo, bars = s.arr.reduce((a, sc) => a + sc.bars, 0);
  assert.ok(Math.abs(plan.length - bars * 14 * step) < 1e-6, 'every bar is fourteen steps');
  for (const sc of s.arr) { assert.strictEqual(sc.bars % 4, 0); for (const cut of sc.cuts || []) assert.ok(cut.from >= 0 && cut.from + cut.len <= 14 && cut.len < 14); }
  // one bar of the first beat: only steps 0 to 13 of the loop, and the second bar starts on its own step 0
  const one = c.planSong(s, { sections: [{ bars: 2, beat: 'a', line: null }] });
  const lanes = s.beats.a, per = lanes[0].length / 16;
  for (let li = 0; li < lanes.length; li++) {
    const want = []; for (let b = 0; b < 2; b++) for (let j = 0; j < 14; j++) if (c.isHit(lanes[li][(b % per) * 16 + j])) want.push(b * 14 + j);
    const got = one.events.filter((e) => e.track === 'drums' && e.lane === li).map((e) => Math.round((e.t - (e.t / step % 14 % 2 >= 0.5 ? 0 : 0)) / step));
    if (s.swing === 50) assert.deepStrictEqual(got, want, 'lane ' + li);
  }
  c.setMeter(s, 3); assert.strictEqual(c.barSteps(s), 10); c.setMeter(s, 99); assert.strictEqual(c.barSteps(s), 16);
  assert.ok(full.length > 0);
});

test('the arranger loops a few steps of a bassline against the bar; a climb can be late, or in semitones', () => {
  const s = c.newSong(43); s.swing = 50;
  s.lines.main = c.blankCells().map((x, i) => ({ v: 0.7, n: { s: i } }));
  const deg = (d) => c.degreeMidi(s.key, s.scale, d, c.BASS_BASE);
  let notes = c.planSong(s, { sections: [{ bars: 2, beat: 'a', line: 'main', chunk: { from: 6, len: 5 } }] }).events.filter((e) => e.track === 'bass');
  assert.strictEqual(notes.length, 32);
  notes.forEach((e, i) => assert.strictEqual(e.midi, deg(6 + i % 5)));
  assert.strictEqual(notes[16].midi, deg(7), 'bar two starts a step into the chunk');
  // a climb over the last bar only, in semitones
  notes = c.planSong(s, { sections: [{ bars: 4, beat: 'a', line: 'main', climb: { by: 12, stages: 4, start: 0.75, chromatic: true } }] }).events.filter((e) => e.track === 'bass');
  assert.deepStrictEqual([0, 47, 48, 52, 56, 60].map((i) => notes[i].midi - deg(i % 16)), [0, 0, 0, 4, 8, 12]);
  notes = c.planSong(s, { sections: [{ bars: 8, beat: 'a', line: 'main', climb: { by: 7, stages: 2, start: 0.5 } }] }).events.filter((e) => e.track === 'bass');
  assert.strictEqual(notes[0].midi, deg(0)); assert.strictEqual(notes[64].midi, deg(0)); assert.strictEqual(notes[96].midi, deg(7));
  let chunks = 0, lined = 0, chrom = 0, climbs = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const t = playThrough(seed);
    for (const sc of t.arr) {
      if (!sc.line) continue;
      lined++;
      if (sc.climb) { climbs++; if (sc.climb.chromatic) chrom++; }
      if (!sc.chunk) continue;
      chunks++;
      assert.ok(sc.chunk.len >= 3 && sc.chunk.len <= 8 && sc.chunk.from >= 0 && sc.chunk.from + sc.chunk.len <= 16);
      assert.ok(c.sectionCells(t, sc).slice(sc.chunk.from, sc.chunk.from + sc.chunk.len).filter(c.isHit).length >= 2, 'two notes at least');
      for (const k of ['sparse', 'lastDrop']) for (const i of sc[k] || []) assert.ok(i >= sc.chunk.from && i < sc.chunk.from + sc.chunk.len);
    }
  }
  assert.ok(chunks / lined > 0.2 && chunks / lined < 0.42, `${chunks} of ${lined}`);
  assert.ok(climbs > 20 && chrom > 0 && chrom < climbs / 2, `${chrom} of ${climbs}`);
});

test('odd ways to do a card: a slosh of acid, a picture, a number in binary', () => {
  let alt = 0, cards = 0, sessions = 0, withAlt = 0;
  for (let seed = 1; seed <= 60; seed++) {
    let any = false;
    playThrough(seed, (s, card) => {
      if (c.ALTS[card.task]) { cards++; if (card.alt) { alt++; any = true; assert.ok(c.ALTS[card.task].includes(card.alt)); assert.deepStrictEqual(c.altDraft(card), card.given, 'nothing entered: nothing changes'); JSON.stringify(card.altState); } }
      else assert.ok(!card.alt);
    });
    sessions++; if (any) withAlt++;
  }
  assert.ok(alt > 10 && alt / cards < 0.35, `${alt} of ${cards}`);
  assert.ok(withAlt < sessions && withAlt > sessions * 0.2, 'not in every session');
  assert.ok(!c.ALTS.bass && !c.ALTS.line.includes('arp') && !c.ALTS.line.includes('tapLine'));
  const wave = Array.from({ length: 16 }, (x, i) => 0.5 + 0.5 * Math.sin(i / 16 * Math.PI * 2)), sl = c.sloshLine(wave);
  assert.strictEqual(sl.length, 16); assert.ok(sl.every(c.isHit), 'the surface is a note on every step');
  assert.strictEqual(sl[4].n.s, c.BASS_DEGREES - 1); assert.strictEqual(sl[12].n.s, 0); assert.ok(c.isAccent(sl[4]) && !c.isAccent(sl[5]), 'the crest is the accent');
  assert.strictEqual(c.sloshLine(null), null);
  const dc = { task: 'line', alt: 'date', given: c.blankCells(), altState: { d: '05', m: '12', y: '2026' } };
  assert.deepStrictEqual(c.altDraft(dc), c.dateLine('05122026'), 'day, month and year, one after the other');
  const px = Array.from({ length: 16 }, () => []); px[0] = [0]; px[3] = [11]; px[5] = [4, 5, 6];
  const pic = c.pictureLine(px);
  assert.strictEqual(pic[0].n.s, 0); assert.strictEqual(pic[3].n.s, c.BASS_DEGREES - 1); assert.ok(c.isAccent(pic[5]) && !c.isAccent(pic[0])); assert.ok(!c.isHit(pic[1]));
  assert.strictEqual(c.binaryBits('5'), '1011011011011011');
  assert.strictEqual(c.binaryBits('303'), '1001011111001011');
  assert.strictEqual(c.binaryBits(''), '');
  const lanes = c.blankLanes(16); lanes[0][0] = { v: 0.9 }; lanes[1][4] = { v: 0.9 };
  const f = c.binaryFill(lanes, '5');
  assert.ok(c.isHit(f[0][0]), 'the rest of the bar stays'); assert.deepStrictEqual(f[1].map((x) => (x ? 1 : 0)).join(''), '1011011011011011');
  assert.strictEqual(c.binaryFill(lanes, 'abc'), null);
  // a word, a date, taps, a rally, Morse, a tilt
  const sp = c.spellLine('ab c');
  assert.deepStrictEqual(sp.slice(0, 5).map((x) => (c.isHit(x) ? x.n.s : null)), [7, 8, null, 9, 7]); assert.strictEqual(c.spellLine('123'), null);
  assert.deepStrictEqual(c.dateLine('05/12/2026').slice(0, 9).map((x) => (c.isHit(x) ? x.n.s : null)), [null, 11, 7, 8, 8, null, 8, 12, null]); assert.strictEqual(c.dateLine(''), null);
  assert.ok(!c.ALTS.beat && c.voiceSyls('yes')[0].phones.join(' ') === 'Y EH S');
  const rows = Array(16).fill(null), acc = Array(16).fill(false); rows[0] = 3; rows[1] = 4.4; rows[2] = 40; acc[2] = true;
  const rally = c.pongLine(rows, acc);
  assert.strictEqual(rally.length, 16); assert.deepStrictEqual(rally.slice(0, 4).map((x) => (c.isHit(x) ? x.n.s : null)), [3, 4, c.BASS_DEGREES - 1, null]); assert.ok(c.isAccent(rally[2]) && !c.isAccent(rally[0]), 'a bounce is an accent');
  assert.strictEqual(c.pongLine(Array(16).fill(null)), null); assert.strictEqual(c.pongLine(null), null);
  // Morse keeps the last letters that fit, whole
  assert.strictEqual(c.morseCode('sos'), '... --- ...'); assert.strictEqual(c.morseCode('acidhouse'), '--- ..- ... .'); assert.ok(c.morseCode('abcdefgh').length <= 16 && c.morseCode('abcdefgh').endsWith('....'));
  assert.strictEqual(c.morseCode('q', 3), '');
  assert.strictEqual(c.morseCode('sos'), '... --- ...');
  const mf = c.morseFill(lanes, 'sos');
  assert.deepStrictEqual(mf[c.HAT].map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [0, 1, 2, 8, 9, 10]); assert.deepStrictEqual(mf[1].map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [4, 5, 6]); assert.ok(c.isHit(mf[0][0]));
  // testing mode: every one of them once, then the ordinary cards
  const t = c.startTest(c.newSong(9)), seen = [];
  for (let card = c.nextTest(t); card; card = c.nextTest(t)) { seen.push(card.alt); assert.ok(card.revisit && c.ALTS[card.task].includes(card.alt)); assert.deepStrictEqual(c.altDraft(card), card.given); c.complete(t, { draft: c.altDraft(card) }); }
  assert.deepStrictEqual(seen.slice().sort(), Object.values(c.ALTS).flat().sort());
  assert.ok(!t.test && c.deal(t));
});

test('the filter can hold high for a section; a climb goes a few steps or as far as an octave', () => {
  let high = 0, secs = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const s = playThrough(seed);
    for (const sc of s.arr) {
      secs++;
      const end = sc.bass == null ? 0 : c.isRamp(sc.bass) ? sc.bass.to : sc.bass, base = s.acid.cutoff + ((s.acidAlt || s.acid).cutoff - s.acid.cutoff) * end;
      if (typeof sc.sweep === 'number' && sc.sweep > base + 0.045) { high++; assert.ok(sc.line && !sc.hold, 'a full section: no drums waiting out its first half'); }
    }
  }
  assert.ok(high > 3 && high / secs < 0.35, `${high} of ${secs}`);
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

test('the voice: decay, a question, stress, and the phrase spoken freely', () => {
  const s = c.newSong(5); s.beats.a = c.genAcidBeat(c.rngFrom(5)); s.tempo = 120;
  s.voice = Object.assign(c.defaultWords(), { text: c.cleanWords('can you feel the acid?') });
  assert.strictEqual(s.voice.text, 'can you feel the acid?'); assert.ok(c.voiceAsks(s.voice) && !c.voiceAsks({ text: 'acid' }));
  assert.strictEqual(c.voiceSyls(s.voice.text).length, 6, 'the question mark is not said');
  const say = () => c.planSong(s, { sections: [{ bars: 1, beat: 'a', line: null, voice: true }] }).events.filter((e) => e.track === 'voice');
  let vo = say();
  assert.strictEqual(vo.length, 4); assert.ok(vo.every((e) => e.fx && e.fx.size === 0.5 && e.fx.crush === 0 && !e.ask));
  const full = vo[0].dur; s.voice.decay = 0; vo = say();
  assert.ok(vo[0].dur < full * 0.2 && vo[0].dur > 0, 'decay shortens every syllable');
  s.voice.decay = 1; s.voice.free = true; vo = say();
  assert.strictEqual(vo.length, 6, 'one step, the whole phrase');
  assert.deepStrictEqual(vo.map((e) => e.syl.text.toLowerCase()).join(' '), c.voiceSyls(s.voice.text).map((y) => y.text.toLowerCase()).join(' '));
  const step = c.stepDur(s.tempo);
  assert.ok(vo.some((e) => Math.abs(e.t / step - Math.round(e.t / step)) > 0.05), 'off the grid');
  for (let k = 1; k < vo.length; k++) assert.ok(vo[k].t > vo[k - 1].t + 0.05);
  assert.ok(vo[5].ask && !vo[0].ask && vo[0].stress && !vo[3].stress, 'the last syllable asks; "the" is not stressed');
  s.voice.steps[0] = s.voice.steps[4] = true; vo = say();
  assert.ok(vo.filter((e) => e.t < 4 * step - 1e-6).every((e) => e.t + e.dur <= 4 * step + 1e-6), 'a new start cuts the phrase before it');
  const tm = c.voxTimes(c.voiceSyls('strong')[0], 120); assert.ok(tm.pre > 0.1 && tm.vowel > 0 && tm.coda > 0);
  const card = c.openTask(Object.assign(s, { done: true }), 'voice', {});
  if (card) { for (const k of c.VOICE_KNOBS) assert.ok(k in card.given && k in card.idea, k); assert.ok('free' in card.idea); }
});

test('round 11: the Human knob, the intro may start on a lower filter, the phrase keeps to the bars', () => {
  const s = c.newSong(5); s.beats.a = c.genAcidBeat(c.rngFrom(5)); s.lines.main = c.genAcidLine(c.rngFrom(6));
  s.voice = Object.assign(c.defaultWords(), { text: 'can you feel the acid' });
  assert.ok(c.VOICE_KNOBS.includes('human') && c.defaultWords().human === 0.5);
  // six syllables on four steps a bar: two bars, then it starts again on the bar line
  assert.strictEqual(c.voiceBars(s), 2);
  const vo = c.planSong(s, { sections: [{ bars: 4, beat: 'a', line: null, voice: true }] }).events.filter((e) => e.track === 'voice'), bar = 16 * 15 / s.tempo;
  assert.strictEqual(vo.length, 12); assert.ok(vo.every((e) => e.fx.human === 0.5));
  assert.ok(Math.abs(vo[6].t - 2 * bar) < 1e-6 && vo[6].pos === 0 && vo[5].pos === 1, 'the phrase starts again with the third bar');
  // the player's bar placement: which turns of the phrase, in every four, are spoken
  assert.deepStrictEqual(c.voiceTurns(s.voice), [true, true, true, true]); assert.deepStrictEqual(c.voiceTurns({ bars: [false, false, false, false] }), [true, true, true, true]);
  s.voice.bars = [false, true, false, false];
  const some = c.planSong(s, { sections: [{ bars: 8, beat: 'a', line: null, voice: true }] }).events.filter((e) => e.track === 'voice');
  assert.strictEqual(some.length, 6); assert.ok(some.every((e) => e.t >= 2 * bar - 1e-6 && e.t < 4 * bar));
  s.voice.bars = [false, false, false, true]; // the fourth turn starts at bar 7: only a sixteen-bar section reaches it
  for (let seed = 1; seed < 40; seed++) { const arr = c.arrange(s, seed), on = arr.filter((sc) => sc.voice); assert.ok(on.length > 0); s.arr = arr; assert.ok(c.planSong(s).events.some((e) => e.track === 'voice') || on.every((sc) => sc.bars < 8), 'seed ' + seed); }
  s.voice.bars = [true, true, true, true];
  const vc = c.openTask(Object.assign(c.clone(s), { done: true }), 'voice', {}); assert.strictEqual(vc.given.bars.length, 4); assert.strictEqual(vc.idea.bars.length, 4); assert.ok(vc.idea.bars.some(Boolean));
  s.voice.steps = Array.from({ length: 16 }, (x, i) => i % 2 === 0); assert.strictEqual(c.voiceBars(s), 1);
  s.voice.human = 0; s.voice.free = true; assert.strictEqual(c.voiceBars(s), 1);
  // the intro: a lower filter more often than not, whatever its drums
  let low = 0, n = 0;
  for (let seed = 1; seed <= 300; seed++) { const sc = c.arrange(s, seed)[0]; if (!sc.line) continue; n++; const from = c.isRamp(sc.sweep) ? sc.sweep.from : sc.sweep; if (from != null && from < s.acid.cutoff - 0.03) low++; }
  assert.ok(low / n > 0.4 && low / n < 0.95, 'intro low ' + low / n);
});

test('the master is one of the last three cards, the words and the voice among the last six', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const order = [];
    playThrough(seed, (s, card) => order.push(card.task));
    const n = order.length, at = (t) => n - order.indexOf(t);
    assert.strictEqual(n, 17);
    assert.ok(at('master') <= 3, `master ${at('master')} from the end (seed ${seed})`);
    assert.ok(at('words') <= 6 && at('voice') <= 6, `voice cards (seed ${seed}): ${order.join(' ')}`);
  }
});

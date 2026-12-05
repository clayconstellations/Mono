'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

/* play a song by dealing and completing cards with default results */
function playThrough(seed, cards = 999, mode = 'open', onCard) {
  const song = C.newSong(seed, mode);
  const dealt = [];
  for (let i = 0; i < cards; i++) {
    const card = C.deal(song);
    if (!card) break;
    dealt.push(card);
    if (onCard) onCard(song, card);
    C.complete(song, C.defaultResult(card));
    if (song.ended) break;
  }
  return { song, dealt };
}
const dealCard = (song, task, target, extra = {}) => {
  song.current = Object.assign({ task, target, point: song.plan.findIndex((p) => p.task === task && C.targetKey(p.target) === C.targetKey(target) && p.state === 'todo'), mode: C.TASKS[task].mode(song, target), kind: C.TASKS[task].kinds[0], seed: 7, secs: 0 }, extra);
  C.generate(song, song.current);
  return song.current;
};

test('the plan is a fixed set of points, each dealt exactly once', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const { song, dealt } = playThrough(seed);
    assert.equal(song.plan.length, 33);
    // what is left can't run (no off-beat 16ths to swing, no beat to fill), so the song is done
    const left = song.plan.filter((p) => p.state === 'todo');
    assert.ok(left.every((p) => !C.TASKS[p.task].ready(song, p.target)), `seed ${seed} ${left.map((p) => p.task)}`);
    assert.equal(new Set(dealt.map((c) => c.point)).size, dealt.length);
    assert.equal(dealt.length, 33 - left.length);
    assert.equal(song.done, true);
    assert.deepEqual(song.sections.map((s) => s.id), ['A', 'B', 'C']);
  }
});

test('the same task is never dealt twice in a row while anything else is ready', () => {
  for (let seed = 1; seed <= 40; seed++) {
    let prev = null;
    playThrough(seed, 999, 'open', (song, card) => {
      if (card.task === prev) assert.ok(C.readyPoints(song).every((x) => x.p.task === prev), `seed ${seed} ${prev}`);
      prev = card.task;
    });
  }
});

test('a point that is not ready is never dealt', () => {
  for (let seed = 1; seed <= 30; seed++) {
    playThrough(seed, 999, 'open', (song, card) => {
      const t = card.target;
      assert.ok(C.TASKS[card.task].ready(song, song.plan[card.point].target), card.task);
      if (t.section) assert.ok(C.section(song, t.section), `${card.task} ${t.section}`);
      if (card.task === 'swing') assert.ok(C.swingable(song));
      if (card.task === 'order') assert.ok(C.clips(song).length >= 4);
      if (card.task === 'fx' || card.task === 'lfo') assert.ok(C.trackHasMaterial(song, t.track));
      if (['accents', 'locks', 'ties', 'fill'].includes(card.task)) assert.ok(C.hasPattern(C.patternOf(song, t.track, t.section)));
      if (card.task === 'variation') assert.ok(C.materialSettled(song, t.section));
    });
  }
});

test('skip is free, changes nothing and settles the point', () => {
  const song = C.newSong(4);
  const card = C.deal(song);
  const before = C.clone({ tracks: song.tracks, sections: song.sections, tempo: song.tempo, key: song.key });
  C.skip(song);
  assert.deepEqual({ tracks: song.tracks, sections: song.sections, tempo: song.tempo, key: song.key }, before);
  assert.equal(song.plan[card.point].state, 'skipped');
  assert.equal(song.helpers, C.HELPER_START); assert.equal(song.cardsDone, 0);
  assert.equal(song.history[0].skipped, true);
  // Done on a card nothing was changed on is the same thing: every card opens on the song as it is
  for (let seed = 1; seed <= 12; seed++) {
    const s = C.newSong(seed);
    for (let i = 0; i < 60 && !s.ended; i++) {
      const c = C.deal(s); if (!c) break;
      const was = C.serialize({ tracks: s.tracks, sections: s.sections, tempo: s.tempo, key: s.key, swing: s.swing, order: s.order, name: s.name });
      if (i % 2) { C.complete(s, c.given !== undefined ? { draft: C.clone(c.given) } : {}); assert.equal(s.history[s.history.length - 1].skipped, true, c.task);
        assert.equal(C.serialize({ tracks: s.tracks, sections: s.sections.slice(0, 1).concat(s.sections.slice(1, JSON.parse(was).sections.length)), tempo: s.tempo, key: s.key, swing: s.swing, order: s.order.filter((x) => JSON.parse(was).order.includes(x)), name: s.name }), was, c.task); }
      else C.complete(s, C.defaultResult(c));
    }
  }
  // skipping everything still ends the song
  let n = 1; while (C.deal(song)) { C.skip(song); n++; assert.ok(n < 60); }
  assert.equal(song.done, true);
});

test('every draw is reproducible from a seed', () => {
  for (const seed of [1, 77, 123456]) {
    const a = playThrough(seed), b = playThrough(seed);
    assert.deepEqual(a.dealt.map((c) => [c.task, C.targetKey(c.target), c.kind]), b.dealt.map((c) => [c.task, C.targetKey(c.target), c.kind]));
    assert.equal(C.serialize(a.song), C.serialize(b.song));
  }
  assert.notDeepEqual(playThrough(1).dealt.map((c) => c.point), playThrough(2).dealt.map((c) => c.point));
});

test('key and scale changes move scale-degree material', () => {
  const song = C.newSong(1);
  song.key = 0; song.scale = 'major';
  const notes = [{ s: 0 }, { s: 2 }, { s: 4 }, { s: 7 }];
  assert.deepEqual(notes.map((n) => C.noteMidi(song, n, null, 60)), [60, 64, 67, 72]);
  song.key = 2;
  assert.deepEqual(notes.map((n) => C.noteMidi(song, n, null, 60)), [62, 66, 69, 74]);
  song.scale = 'minor';
  assert.deepEqual(notes.map((n) => C.noteMidi(song, n, null, 60)), [62, 65, 69, 74]);
});

test('chord changes move chord-following material', () => {
  const song = C.newSong(1);
  song.key = 0; song.scale = 'major';
  const bass = [{ c: 0, o: 0 }, { c: 2, o: 0 }, { c: 0, o: 1 }];
  const I = { d: 0, shape: 'triad' }, IV = { d: 3, shape: 'triad' }, V7 = { d: 4, shape: 'seven' };
  assert.deepEqual(bass.map((n) => C.noteMidi(song, n, I, 36)), [36, 43, 48]);
  assert.deepEqual(bass.map((n) => C.noteMidi(song, n, IV, 36)), [41, 48, 53]);
  assert.deepEqual(bass.map((n) => C.noteMidi(song, n, V7, 36)), [43, 50, 55]);
  song.key = 5;
  assert.deepEqual(bass.map((n) => C.noteMidi(song, n, IV, 36)), [46, 53, 58]);
  assert.equal(C.noteMidi(song, { c: 3 }, I, 36), C.noteMidi(song, { c: 0 }, I, 36) + 12);
});

test('a reshaped rhythm keeps note order and drops only the locks on removed steps', () => {
  const p = C.freshPattern(16, 1);
  p.lanes[0][0] = { v: 1, locks: { cutoff: 0.2 } };
  p.lanes[0][4] = { v: 1, locks: { cutoff: 0.4 } };
  p.lanes[0][8] = { v: 1, locks: { cutoff: 0.6 } };
  p.notes = [{ s: 0 }, { s: 1 }, { s: 2 }];
  const next = Array(16).fill(null);
  next[0] = { v: 0.9 }; next[6] = { v: 0.9 }; next[8] = { v: 0.9 }; next[10] = { v: 0.9 }; next[12] = { v: 0.9 };
  C.reshapePattern(p, [next]);
  const l = p.lanes[0];
  assert.deepEqual(l[0].locks, { cutoff: 0.2 });
  assert.deepEqual(l[8].locks, { cutoff: 0.6 });
  assert.equal(l[4], null);
  assert.equal(l[6].locks, undefined);
  const song = C.newSong(1); song.key = 0; song.scale = 'major';
  C.section(song, 'A').patterns.lead = p;
  const ev = C.planSong(song).events.filter((e) => e.track === 'lead' && e.t < C.stepDur(song.tempo) * 16);
  assert.deepEqual(ev.map((e) => e.midi[0]), [72, 74, 76, 72, 74]);
  assert.deepEqual(p.notes, [{ s: 0 }, { s: 1 }, { s: 2 }]);
});

test('ties hold and bend; slides strike and glide in', () => {
  const song = C.newSong(1); song.key = 0; song.scale = 'major';
  const p = C.freshPattern(16, 1);
  p.lanes[0][0] = { v: 1 }; p.lanes[0][4] = { v: 1, tie: true }; p.lanes[0][8] = { v: 1, slide: true }; p.lanes[0][12] = { v: 1 };
  p.notes = [{ s: 0 }, { s: 2 }, { s: 4 }, { s: 7 }];
  C.section(song, 'A').patterns.lead = p;
  const d = C.stepDur(song.tempo);
  const ev = C.planSong(song).events.filter((e) => e.t < 16 * d - 1e-9);
  assert.equal(ev.length, 3); // the tied hit does not strike
  assert.deepEqual(ev[0].bends, [{ dt: 4 * d, midi: [76] }]);
  assert.ok(Math.abs(ev[0].dur - 8 * d) < 1e-9);
  assert.deepEqual(ev[1].from, [76]); // the slide starts from where the tied note ended
  assert.deepEqual(ev[1].midi, [79]);
  assert.equal(ev[2].from, undefined);
  // without them, four plain strikes
  delete p.lanes[0][4].tie; delete p.lanes[0][8].slide;
  assert.equal(C.planSong(song).events.filter((e) => e.t < 16 * d - 1e-9).length, 4);
});

test('swing waits for off-beat 16ths and is asked once', () => {
  const song = C.newSong(1);
  const p = C.freshPattern(16, 5); for (const i of [0, 4, 8, 12]) p.lanes[0][i] = { v: 1 };
  C.section(song, 'A').patterns.drums = p;
  assert.equal(C.swingable(song), false);
  for (const i of [1, 3, 7]) p.lanes[2][i] = { v: 1 };
  assert.equal(C.swingable(song), true);
  for (let seed = 1; seed <= 20; seed++) assert.ok(playThrough(seed).dealt.filter((c) => c.task === 'swing').length <= 1);
});

test('locks are offered only on steps that have notes', () => {
  const song = C.newSong(1);
  const p = C.freshPattern(16, 1); p.lanes[0][0] = { v: 1 }; p.lanes[0][5] = { v: 1 }; p.lanes[0][6] = { r: 1 }; p.notes = [{ c: 0 }];
  C.section(song, 'A').patterns.bass = p;
  song.plan.find((x) => x.task === 'locks').target.track = 'bass';
  const card = dealCard(song, 'locks', { track: 'bass', section: 'A' });
  assert.deepEqual(card.given.map((v, i) => (v === false ? null : i)).filter((v) => v != null), [0, 5]);
  const d = card.given.slice(); d[5] = 0.7;
  C.complete(song, { draft: d });
  assert.deepEqual(p.lanes[0][5].locks, { [card.param]: 0.7 });
  assert.equal(p.lanes[0][0].locks, undefined);
});

test('order arrives after the variations and takes clips freely, duplicates included', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { dealt } = playThrough(seed);
    const o = dealt.findIndex((c) => c.task === 'order');
    for (const c of dealt.slice(o)) assert.notEqual(c.task, 'variation');
  }
  const { song } = playThrough(2);
  song.current = { task: 'order', target: {}, point: -1, mode: 'new', kind: 'make', seed: 1 };
  C.generate(song, song.current);
  C.complete(song, { draft: ['A', 'A', 'B', 'A', 'Z', 'C', 'C'] });
  assert.deepEqual(song.order, ['A', 'A', 'B', 'A', 'C', 'C']);
});

test('clips join the order as they are made, and Order opens on that sequence', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { song, dealt } = playThrough(seed, 999, 'open', (s, card) => {
      if (card.task !== 'order') return;
      assert.deepEqual(card.given, s.order);
      for (const id of ['A', 'B', 'C']) if (s.order.includes(id + "'")) assert.ok(s.order.indexOf(id + "'") > s.order.indexOf(id), s.order.join(' '));
      assert.deepEqual(s.order.slice(0, 3), ['A', 'B', 'C']);
      assert.ok(s.plan.every((p) => !p.target.section || p.state !== 'todo')); // every section is settled first
    });
    assert.ok(dealt.length && song.order.length);
  }
});

test('save and reload round-trips a song mid-card', () => {
  const { song } = playThrough(21, 14);
  const card = C.deal(song);
  card.draft = C.clone(card.given); card.secs = 33;
  const back = C.deserialize(C.serialize(song));
  assert.deepEqual(back, song);
  C.complete(song); C.complete(back);
  assert.equal(C.serialize(back), C.serialize(song));
  assert.deepEqual(C.deal(back), C.deal(song));
  assert.throws(() => C.deserialize(JSON.stringify({ v: 1 })));
});

test('run mode ends after its cards, skips included', () => {
  const song = C.newSong(4, 'run');
  for (let i = 0; i < 5; i++) { C.deal(song); if (i % 2) C.skip(song); else C.complete(song); }
  assert.equal(song.ended, true);
  assert.equal(song.run.secs, 90);
});

test('every committed card leaves a song that plans without errors', () => {
  for (let seed = 1; seed <= 15; seed++) {
    playThrough(seed, 999, 'open', (song) => {
      for (const ids of [song.order, C.clips(song)]) for (const e of C.planSong(song, { sections: ids }).events) {
        assert.ok(Number.isFinite(e.t) && e.t >= 0);
        assert.ok(Number.isFinite(e.dur) && e.dur > 0, `${e.track} dur ${e.dur}`);
        if (e.midi) for (const m of e.midi) assert.ok(m > 12 && m < 120, `${e.track} midi ${m}`);
      }
    });
  }
});

test('locks survive in the plan and LFOs move the sound', () => {
  const song = C.newSong(1);
  const p = C.freshPattern(16, 1);
  p.lanes[0][0] = { v: 1, locks: { cutoff: 0.9 } }; p.lanes[0][8] = { v: 1 }; p.notes = [{ s: 0 }];
  C.section(song, 'A').patterns.lead = p;
  song.tracks.lead.sound.cutoff = 0.3;
  const ev = C.planSong(song).events.filter((e) => e.track === 'lead');
  assert.equal(ev[0].P.cutoff, 0.9);
  assert.equal(ev[1].P.cutoff, 0.3);
  song.tracks.lead.mods.push({ shape: 'square', rate: 2, param: 'cutoff', depth: 0.4 });
  assert.notEqual(C.planSong(song).events.filter((e) => e.track === 'lead')[1].P.cutoff, 0.3);
});

test('zip and wav encoders produce valid headers', () => {
  const wav = C.encodeWav([new Float32Array([0, 0.5, -0.5]), new Float32Array([0, 0.5, -0.5])], 44100);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(wav.length, 44 + 3 * 2 * 2);
  const zip = C.zipStore([{ name: 'a.wav', data: wav }]);
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4b);
});

/* ---------- the acid track ---------- */
const settle = (song, task, sec) => { song.plan.find((p) => p.task === task && (!sec || p.target.section === sec)).state = 'done'; };
const line = (pairs) => { const c = C.blankCells(); for (const [i, deg] of pairs) c[i] = { v: 0.7, n: { s: deg } }; return c; };
function withBass(seed = 1, pairs = [[0, 7], [3, 9], [4, 7], [10, 14]]) {
  const song = C.newSong(seed); settle(song, 'key');
  dealCard(song, 'bassline', { track: 'bass', section: 'A' });
  C.complete(song, { draft: line(pairs) });
  return song;
}

test('an empty song offers only what can run on it, and no notes before the key', () => {
  const song = C.newSong(3);
  const ids = new Set(C.readyPoints(song).map((x) => x.p.task));
  for (const never of ['swing', 'fill', 'bassline', 'accents', 'slides', 'dynamics', 'locks', 'lfo', 'drive', 'variation', 'order', 'levels', 'name']) assert.ok(!ids.has(never), never);
  for (const can of ['tempo', 'key', 'kick', 'snare', 'hats', 'perc', 'bass', 'beat']) assert.ok(ids.has(can), can);
  for (let seed = 1; seed <= 30; seed++) {
    const { dealt } = playThrough(seed);
    assert.ok(dealt.findIndex((c) => c.task === 'key') < dealt.findIndex((c) => c.task === 'bassline'), `seed ${seed}`);
    assert.ok(dealt.every((c) => !['chords', 'melody', 'comp', 'sound', 'fx'].includes(c.task)));
    assert.ok(dealt.every((c) => !c.target.track || C.LIVE.includes(c.target.track)));
  }
});

test('tempo is mostly dealt once there is something to hear it on, and offers two acid tempos', () => {
  let early = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { dealt } = playThrough(seed, 999, 'open', (s, card) => { if (card.task === 'tempo') { assert.equal(card.options.length, 2); for (const o of card.options) assert.ok(o.bpm >= 118 && o.bpm <= 144); if (!C.tracksWithMaterial(s).length) early++; } });
    assert.ok(dealt.some((c) => c.task === 'tempo'));
  }
  assert.ok(early < 12, `tempo came first in ${early} of 60`);
  const s = C.newSong(1); dealCard(s, 'tempo', {}); C.complete(s, { tap: 133 });
  assert.equal(s.tempo, 133); // tapped or set by hand
});

test('B and C open as copies of A once its beat and bassline are settled', () => {
  const { song } = playThrough(5, 999, 'open', (s, card) => { if (s.sections.length === 1) assert.ok(!card.target.section || card.target.section === 'A'); });
  assert.equal(song.sections.length, 3);
  const s2 = C.newSong(9);
  dealCard(s2, 'beat', { track: 'drums', section: 'A' }); C.complete(s2, C.defaultResult(s2.current));
  assert.equal(s2.sections.length, 1); // not before the bassline, even though it can't be dealt yet
  settle(s2, 'key');
  dealCard(s2, 'bassline', { track: 'bass', section: 'A' }); C.complete(s2, C.defaultResult(s2.current));
  assert.equal(s2.sections.length, 1); // accents and slides still to come
  dealCard(s2, 'accents', { track: 'bass', section: 'A' }); C.complete(s2, C.defaultResult(s2.current));
  dealCard(s2, 'slides', { track: 'bass', section: 'A' }); C.skip(s2);
  assert.equal(s2.sections.length, 3);
  assert.deepEqual(s2.sections[1].patterns, s2.sections[0].patterns);
  assert.deepEqual(s2.order, ['A', 'B', 'C']);
});

test('the mix, order and name come near the end', () => {
  let late = 0, k = 0;
  for (let seed = 1; seed <= 40; seed++) { const { dealt } = playThrough(seed); for (const t of ['levels', 'order', 'name']) { late += dealt.findIndex((c) => c.task === t); k++; } }
  assert.ok(late / k > 24, `late cards at ${late / k}`);
});

test('the bassline is a 16-step sequencer on scale degrees; it reopens exactly as written', () => {
  const song = withBass();
  const p = C.patternOf(song, 'bass', 'A');
  assert.equal(p.len, 16);
  assert.deepEqual(p.notes, [{ s: 7 }, { s: 9 }, { s: 7 }, { s: 14 }]);
  assert.ok(p.lanes[0].every((st, i) => ([0, 3, 4, 10].includes(i) ? C.isHit(st) : st.r === 1))); // off steps stop the note
  settle(song, 'bassline', 'A'); song.plan.find((x) => x.task === 'bassline' && x.target.section === 'A').state = 'todo';
  const again = dealCard(song, 'bassline', { track: 'bass', section: 'A' });
  assert.deepEqual(again.given.map((c) => (c.n ? c.n.s : null)), line([[0, 7], [3, 9], [4, 7], [10, 14]]).map((c) => (c.n ? c.n.s : null)));
  assert.ok(!C.touched(again, { draft: C.clone(again.given) }));
  // the whole range plays, in key, from the low root up two and a half octaves
  const ev = C.planSong(song, { sections: ['A'] }).events.filter((e) => e.track === 'bass');
  assert.equal(ev[0].P.engine, 'acid');
  assert.deepEqual(ev.slice(0, 4).map((e) => e.midi[0] - ev[0].midi[0]), [0, C.degreeMidi(0, song.scale, 9) - C.degreeMidi(0, song.scale, 7), 0, 12]);
  for (let d = 0; d < C.BASS_DEGREES; d++) { const m = C.degreeMidi(song.key, song.scale, d, C.TRACK_BASE.bass); assert.ok(m >= 24 && m <= 24 + 11 + 30); }
  assert.ok(C.genAcidLine(C.rngFrom(3), 0.6).every((c) => c.r === 1 || (c.n.s >= 0 && c.n.s < C.BASS_DEGREES)));
});

test('accents and slides are set per step that has a note', () => {
  const song = withBass();
  const a = dealCard(song, 'accents', { track: 'bass', section: 'A' });
  assert.deepEqual(a.given.map((v, i) => (v == null ? null : i)).filter((v) => v != null), [0, 3, 4, 10]);
  const d = a.given.slice(); d[3] = 1;
  C.complete(song, { draft: d });
  const l = C.patternOf(song, 'bass', 'A').lanes[0];
  assert.ok(C.isAccent(l[3]) && !C.isAccent(l[0]));
  const sl = dealCard(song, 'slides', { track: 'bass', section: 'A' });
  const d2 = sl.given.slice(); d2[4] = 1;
  C.complete(song, { draft: d2 });
  const ev = C.planSong(song, { sections: ['A'] }).events.filter((e) => e.track === 'bass' && e.t < C.stepDur(song.tempo) * 16);
  assert.equal(ev.length, 3); // the slid note doesn't strike again
  assert.equal(ev[1].bends.length, 1);
  assert.equal(ev[1].v, 1); // and the accent reached the plan
  assert.ok(ev[1].dur > C.stepDur(song.tempo) * 1.9);
});

test('drum sound cards: one per drum, and the hats share one set of settings', () => {
  const { dealt } = playThrough(3);
  for (const id of ['kick', 'snare', 'hats', 'perc', 'bass']) assert.equal(dealt.filter((c) => c.task === id).length, 1);
  const s = C.newSong(2), kit = C.clone(s.tracks.drums.sound);
  const card = dealCard(s, 'hats', { track: 'drums' });
  assert.deepEqual(card.given, kit.voices[2]); // one set, opening on the kit as it is
  const d = C.clone(card.given); d.tone = 0.11; d.decay = 0.93;
  C.complete(s, { draft: d });
  assert.deepEqual(s.tracks.drums.sound.voices[2], s.tracks.drums.sound.voices[3]);
  assert.equal(s.tracks.drums.sound.voices[3].tone, 0.11);
  assert.deepEqual(s.tracks.drums.sound.voices[0], kit.voices[0]);
});

test('the bass card shapes the 303, and drive is the one effect, off until turned up', () => {
  const s = withBass(4);
  const b = dealCard(s, 'bass', { track: 'bass' });
  assert.deepEqual(b.given, s.tracks.bass.sound);
  assert.equal(b.idea.engine, 'acid');
  C.complete(s, { draft: Object.assign(C.clone(b.given), { res: 0.9, wave: 'square' }) });
  assert.equal(s.tracks.bass.sound.res, 0.9); assert.equal(s.tracks.bass.sound.wave, 'square');
  const d = dealCard(s, 'drive', { track: 'bass' });
  assert.equal(d.given.mix, 0);
  C.complete(s, { draft: Object.assign(C.clone(d.given), { mix: 0.6, a: 0.8 }) });
  assert.deepEqual(s.tracks.bass.fx.map((f) => f.type), ['drive']);
  s.plan.find((p) => p.task === 'drive').state = 'todo';
  const d2 = dealCard(s, 'drive', { track: 'bass' });
  assert.equal(d2.given.mix, 0.6);
  C.complete(s, { draft: Object.assign(C.clone(d2.given), { mix: 0 }) }); // turned back down: no effect
  assert.equal(s.tracks.bass.fx.length, 0);
  assert.equal(s.tracks.drums.fx.length, 0);
});

test('a variation mutes individual drums or the bass, deletes nothing, and becomes a clip', () => {
  const song = withBass(8), s = C.section(song, 'A');
  const dp = C.freshPattern(16, 5); dp.lanes[0][0] = { v: 1 }; dp.lanes[2][2] = { v: 1 }; dp.lanes[2][6] = { v: 1 }; s.patterns.drums = dp;
  const before = C.clone(s.patterns);
  assert.deepEqual(C.mutables(song, 'A').map((m) => m.key), ['lane0', 'lane2', 'bass']); // only what plays
  song.current = { task: 'variation', target: { section: 'A' }, point: -1, mode: 'new', kind: 'make', seed: 3 };
  C.generate(song, song.current);
  assert.deepEqual(song.current.given, { mutes: {} });
  C.complete(song, { draft: { mutes: { lane2: true } } });
  assert.deepEqual(s.patterns, before);
  assert.deepEqual(song.order.slice(0, 2), ['A', "A'"]);
  const full = C.planSong(song, { sections: ['A'] }).events, alt = C.planSong(song, { sections: ["A'"] }).events;
  assert.ok(full.some((e) => e.track === 'drums' && e.lane === 2));
  assert.ok(!alt.some((e) => e.track === 'drums' && e.lane === 2));
  assert.ok(alt.some((e) => e.track === 'drums' && e.lane === 0) && alt.some((e) => e.track === 'bass'));
  assert.equal(alt.length, full.filter((e) => !(e.track === 'drums' && e.lane === 2)).length);
});

test('rerolls are earned on schedule, stay with their song, and are the one way to have a card generate', () => {
  const a = C.newSong(10), b = C.newSong(11);
  for (let i = 1; i <= 12; i++) { const c = C.deal(a); C.complete(a, C.defaultResult(c)); assert.equal(a.helpers, C.HELPER_START + Math.floor(a.cardsDone / C.HELPER_EVERY)); }
  assert.equal(b.helpers, C.HELPER_START);
  assert.equal(C.pass, undefined);
  const s = C.newSong(3); settle(s, 'key');
  const card = dealCard(s, 'bassline', { track: 'bass', section: 'A' });
  assert.ok(card.given.every((c) => c.r === 1)); // an empty part opens empty
  const seed = card.seed;
  assert.ok(C.reroll(s));
  assert.equal(s.helpers, C.HELPER_START - 1);
  assert.notEqual(s.current.seed, seed);
  assert.ok(s.current.draft.some(C.isHit));
  assert.ok(C.touched(s.current, s.current.result));
  const pickCard = dealCard(s, 'tempo', {}), opts = C.clone(pickCard.options);
  C.reroll(s);
  assert.notDeepEqual(s.current.options, opts);
  assert.equal(C.reroll(s), null);
  for (let seed2 = 1; seed2 <= 8; seed2++) for (const c of playThrough(seed2).dealt) assert.ok(c.idea !== undefined || c.options, c.task);
});

test('after the cards, any part can be opened again and edited', () => {
  const { song } = playThrough(6);
  assert.equal(song.ended, true);
  const hist = song.history.length, helpers = song.helpers, done = song.cardsDone;
  const i = song.plan.findIndex((p) => p.task === 'bassline' && p.target.section === 'B');
  assert.ok(C.canRevisit(song, i));
  const card = C.revisit(song, i);
  assert.equal(card.revisit, true);
  assert.deepEqual(card.given, C.patternCells(song, C.patternOf(song, 'bass', 'B'))); // it opens on what is there
  const d = C.clone(card.given); d[5] = { v: 0.7, n: { s: 3 } }; d[6] = { r: 1 };
  C.complete(song, { draft: d });
  assert.equal(song.current, null);
  assert.ok(C.isHit(C.patternOf(song, 'bass', 'B').lanes[0][5]));
  assert.equal(song.history.length, hist); assert.equal(song.helpers, helpers); assert.equal(song.cardsDone, done);
  assert.equal(song.ended, true);
  // untouched: nothing changes; every point of a finished song can be opened
  const snap = C.serialize(song.sections);
  for (let k = 0; k < song.plan.length; k++) if (C.canRevisit(song, k)) { const c = C.revisit(song, k); assert.ok(c, song.plan[k].task); C.complete(song, c.given !== undefined ? { draft: C.clone(c.given) } : {}); }
  assert.equal(C.serialize(song.sections), snap);
});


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
    assert.equal(song.plan.length, 40);
    // what is left can't run (no off-beat 16ths to swing, no beat to fill), so the song is done
    const left = song.plan.filter((p) => p.state === 'todo');
    assert.ok(left.every((p) => !C.TASKS[p.task].ready(song, p.target)), `seed ${seed} ${left.map((p) => p.task)}`);
    assert.equal(new Set(dealt.map((c) => c.point)).size, dealt.length);
    assert.equal(dealt.length, 40 - left.length);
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

test('an empty song offers only what can run on it', () => {
  const song = C.newSong(3);
  const ids = new Set(C.readyPoints(song).map((x) => x.p.task));
  for (const never of ['swing', 'fill', 'accents', 'ties', 'locks', 'lfo', 'fx', 'variation', 'order', 'levels', 'name']) assert.ok(!ids.has(never), never);
  for (const can of ['tempo', 'key', 'kick', 'snare', 'hats', 'perc', 'sound', 'beat', 'chords', 'comp', 'bassline', 'melody']) assert.ok(ids.has(can), can);
  assert.ok(C.readyPoints(song).every((x) => !x.p.target.section || x.p.target.section === 'A'));
});

test('B and C open as copies of A once A is settled', () => {
  const { song } = playThrough(5, 999, 'open', (s, card) => {
    if (s.sections.length === 1) assert.ok(!card.target.section || card.target.section === 'A');
  });
  assert.equal(song.sections.length, 3);
  const s2 = C.newSong(9);
  for (const [task, track] of [['beat', 'drums'], ['chords', 'chords'], ['comp', 'chords'], ['bassline', 'bass']]) { dealCard(s2, task, { track, section: 'A' }, { kind: task === 'chords' ? 'pick' : 'shape' }); C.complete(s2, C.defaultResult(s2.current)); assert.equal(s2.sections.length, 1); }
  dealCard(s2, 'melody', { track: 'lead', section: 'A' }); C.skip(s2);
  assert.equal(s2.sections.length, 3);
  assert.ok(C.hasPattern(s2.sections[0].patterns.bass));
  assert.deepEqual(s2.sections[1].patterns, s2.sections[0].patterns);
  assert.deepEqual(s2.sections[2].chords, s2.sections[0].chords);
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

test('prerequisites the app can make are made', () => {
  const song = C.newSong(5);
  dealCard(song, 'chords', { track: 'chords', section: 'A' });
  C.complete(song, { pick: 0 });
  assert.ok(C.section(song, 'A').chords.length >= 1);
  assert.ok(C.hasPattern(C.patternOf(song, 'chords', 'A'))); // something to hear them on
});

test('every draw is reproducible from a seed', () => {
  for (const seed of [1, 77, 123456]) {
    const a = playThrough(seed), b = playThrough(seed);
    assert.deepEqual(a.dealt.map((c) => [c.task, C.targetKey(c.target), c.kind]), b.dealt.map((c) => [c.task, C.targetKey(c.target), c.kind]));
    assert.equal(C.serialize(a.song), C.serialize(b.song));
  }
  assert.notDeepEqual(playThrough(1).dealt.map((c) => c.point), playThrough(2).dealt.map((c) => c.point));
});

test('the deck stays with a track and keeps the mix, order and name for the end', () => {
  let same = 0, n = 0, lateSum = 0, fxSum = 0, k = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { dealt } = playThrough(seed);
    for (let i = 1; i < dealt.length; i++) if (dealt[i].target.track) { n++; if (dealt[i].target.track === dealt[i - 1].target.track) same++; }
    for (const t of ['levels', 'order', 'name']) lateSum += dealt.findIndex((c) => c.task === t);
    fxSum += dealt.filter((c) => c.task === 'fx').reduce((a, c) => a + dealt.indexOf(c), 0) / 4; k++;
  }
  assert.ok(same / n > 0.36, `same-track follow-on ${same / n}`);
  assert.ok(lateSum / (k * 3) > 30, `late cards at ${lateSum / (k * 3)}`);
  assert.ok(fxSum / k > 22, `effects at ${fxSum / k}`);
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

test('the plan follows the section chords, the key and a re-written progression', () => {
  const song = C.newSong(1);
  song.key = 0; song.scale = 'major';
  const s = C.section(song, 'A');
  s.chords = [{ d: 0, shape: 'triad' }, { d: 3, shape: 'triad' }];
  const p = C.freshPattern(16, 1); p.lanes[0][0] = { v: 1 }; p.notes = [{ c: 0 }];
  s.patterns.bass = p;
  const roots = () => C.planSong(song).events.filter((e) => e.track === 'bass').map((e) => e.midi[0]);
  assert.deepEqual(roots(), [36, 41, 36, 41]);
  s.chords = [{ d: 4, shape: 'triad' }];
  assert.deepEqual(roots(), [43, 43, 43, 43]);
  song.key = 7;
  assert.deepEqual(roots(), [50, 50, 50, 50]);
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

test('a melody card on existing notes leaves them as they were', () => {
  const song = C.newSong(1); song.key = 0; song.scale = 'major';
  const p = C.freshPattern(16, 1);
  p.lanes[0][0] = { v: 1, locks: { cutoff: 0.3 } }; p.lanes[0][3] = { v: 0.8 }; p.lanes[0][6] = { r: 1 }; p.lanes[0][8] = { v: 0.7, slide: true };
  p.notes = [{ s: 0 }, { s: 4 }, { s: 2 }];
  C.section(song, 'A').patterns.lead = p;
  const before = C.clone(p);
  const card = dealCard(song, 'melody', { track: 'lead', section: 'A' });
  assert.equal(card.mode, 'reshape');
  assert.deepEqual(card.given.filter(C.isHit).map((c) => c.n), [{ s: 0 }, { s: 4 }, { s: 2 }]);
  C.complete(song);
  assert.deepEqual(C.patternOf(song, 'lead', 'A'), before);
});

test('the roll writes timing and pitch together; deleting a note deletes its pitch', () => {
  const song = C.newSong(1);
  const card = dealCard(song, 'bassline', { track: 'bass', section: 'A' }, { kind: 'make' });
  assert.ok(card.given.every((c) => c === null));
  const cells = Array(16).fill(null);
  cells[0] = { v: 0.9, n: { c: 0, o: 0 } }; cells[4] = { v: 0.9, n: { c: 2, o: 0 } }; cells[6] = { r: 1 }; cells[8] = { v: 0.9, n: { c: 0, o: 1 } };
  C.complete(song, { draft: cells });
  let p = C.patternOf(song, 'bass', 'A');
  assert.deepEqual(p.notes, [{ c: 0, o: 0 }, { c: 2, o: 0 }, { c: 0, o: 1 }]);
  assert.deepEqual(p.lanes[0][6], { r: 1 });
  assert.equal(p.lanes[0][4].n, undefined);
  // round trip, then delete the middle note
  song.plan.find((x) => x.task === 'bassline' && x.target.section === 'A').state = 'todo';
  const again = dealCard(song, 'bassline', { track: 'bass', section: 'A' });
  const d2 = C.clone(again.given); d2[4] = null;
  C.complete(song, { draft: d2 });
  p = C.patternOf(song, 'bass', 'A');
  assert.deepEqual(p.notes, [{ c: 0, o: 0 }, { c: 0, o: 1 }]);
});

test('notes in another form are shown at their nearest row, not lost', () => {
  const song = C.newSong(1); song.key = 0; song.scale = 'major';
  const I = { d: 0, shape: 'triad' };
  assert.deepEqual(C.toLadder(song, { s: 4 }, I), { c: 2, o: 0 });
  assert.deepEqual(C.toDegree(song, { c: 1, o: 0 }, I), { s: 2 });
  assert.deepEqual(C.toDegree(song, { s: 40 }, I), { s: C.MEL_HI });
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

test('effects fit the role, with one wild option', () => {
  for (const track of C.LIVE) {
    const song = C.newSong(1);
    const p = C.freshPattern(16, track === 'drums' ? 5 : 1); p.lanes[0][0] = { v: 1 }; C.section(song, 'A').patterns[track] = p;
    for (let seed = 1; seed <= 40; seed++) {
      const card = dealCard(song, 'fx', { track }, { seed });
      assert.equal(card.options.length, 4);
      for (const o of card.options.slice(0, 3)) assert.ok(C.FX_ROLE[track].includes(o.type), `${track} ${o.type}`);
      assert.equal(card.options[3].wild, true);
      assert.equal(new Set(card.options.map((o) => o.type)).size, 4);
    }
    // nothing chosen: no effect is added
    C.complete(song);
    assert.equal(song.tracks[track].fx.length, 0);
  }
  assert.ok(!C.FX_ROLE.bass.includes('echo') && !C.FX_ROLE.bass.includes('thin'));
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

test('each drum has its own sound card; a track gets one sound card', () => {
  const { song, dealt } = playThrough(3);
  for (const id of ['kick', 'snare', 'hats', 'perc']) assert.equal(dealt.filter((c) => c.task === id).length, 1);
  assert.deepEqual(dealt.filter((c) => c.task === 'sound').map((c) => c.target.track).sort(), ['bass', 'chords', 'lead']);
  const s = C.newSong(2), kit = C.clone(s.tracks.drums.sound);
  const card = dealCard(s, 'hats', { track: 'drums' });
  assert.equal(card.given.length, 2);
  assert.deepEqual(card.given, [kit.voices[2], kit.voices[3]]); // it opens on the kit as it is
  const d = C.clone(card.given); d[0].tone = 0.11; d[1].decay = 0.93;
  C.complete(s, { draft: d });
  assert.equal(s.tracks.drums.sound.voices[2].tone, 0.11);
  assert.equal(s.tracks.drums.sound.voices[3].decay, 0.93);
  assert.deepEqual(s.tracks.drums.sound.voices[0], kit.voices[0]); // the kick is untouched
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

test('a variation mutes, deletes nothing, and becomes a clip', () => {
  const song = C.newSong(8), s = C.section(song, 'A');
  const dp = C.freshPattern(16, 5); dp.lanes[0][0] = { v: 1 }; dp.lanes[2][2] = { v: 1 }; s.patterns.drums = dp;
  const bp = C.freshPattern(16, 1); bp.lanes[0][0] = { v: 1 }; bp.notes = [{ c: 0 }]; s.patterns.bass = bp;
  const before = C.clone(s.patterns);
  song.current = { task: 'variation', target: { section: 'A' }, point: -1, mode: 'new', kind: 'make', seed: 3 };
  song.plan.filter((p) => p.target.section === 'A').forEach((p) => { if (C.MATERIAL_TASKS.includes(p.task)) p.state = 'done'; });
  C.generate(song, song.current);
  assert.deepEqual(song.current.given, { mutes: {} }); // it opens with nothing muted
  C.complete(song, { draft: { mutes: { drums: true } } });
  assert.deepEqual(s.patterns, before);
  assert.deepEqual(song.order.slice(0, 2), ['A', "A'"]); // after the section it was made from
  assert.deepEqual(s.alt, { mutes: { drums: true } });
  assert.ok(C.clips(song).includes("A'"));
  const full = C.planSong(song, { sections: ['A'] }).events, alt = C.planSong(song, { sections: ["A'"] }).events;
  assert.ok(full.some((e) => e.track === 'drums'));
  assert.ok(!alt.some((e) => e.track === 'drums'));
  assert.equal(alt.length, full.filter((e) => e.track !== 'drums').length);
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

test('rerolls are earned on schedule, stay with their song, and are the one way to have a card generate', () => {
  const a = C.newSong(10), b = C.newSong(11);
  for (let i = 1; i <= 12; i++) { const c = C.deal(a); C.complete(a, C.defaultResult(c)); assert.equal(a.helpers, C.HELPER_START + Math.floor(a.cardsDone / C.HELPER_EVERY)); }
  assert.equal(b.helpers, C.HELPER_START);
  assert.equal(C.pass, undefined); // no Pass
  const s = C.newSong(3);
  const card = dealCard(s, 'melody', { track: 'lead', section: 'A' });
  assert.ok(card.given.every((c) => c === null)); // an empty track opens empty
  s.current = card; const seed = card.seed;
  assert.ok(C.reroll(s));
  assert.equal(s.helpers, C.HELPER_START - 1);
  assert.notEqual(s.current.seed, seed);
  assert.ok(s.current.draft.some(C.isHit)); // the reroll wrote a melody into the draft
  assert.ok(C.touched(s.current, s.current.result));
  const pickCard = dealCard(s, 'tempo', {});
  const opts = C.clone(pickCard.options);
  C.reroll(s);
  assert.notDeepEqual(s.current.options, opts); // on a choice card: new options
  assert.equal(s.helpers, C.HELPER_START - 2);
  assert.equal(C.reroll(s), null);
  // every card with a draft has an idea to reroll into
  for (let seed2 = 1; seed2 <= 8; seed2++) for (const c of playThrough(seed2).dealt) assert.ok(c.idea !== undefined || c.options, c.task);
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

test('offers cover a wide range, lean toward past choices and keep one wild option', () => {
  const song = C.newSong(1), rng = C.rngFrom(5);
  let lo = 999, hi = 0;
  for (let i = 0; i < 30; i++) for (const o of C.offer(rng, song, C.genTempo, 4)) { lo = Math.min(lo, o.bpm); hi = Math.max(hi, o.bpm); }
  assert.ok(lo < 90 && hi > 160 && lo >= 75 && hi <= 175, `${lo}..${hi}`);
  assert.equal(C.offer(rng, song, C.genTempo, 4)[3].wild, true);
  for (let i = 0; i < 6; i++) C.learn(song, { energy: 0.05 });
  let sum = 0, n = 0;
  for (let i = 0; i < 40; i++) for (const x of C.offer(rng, song, C.genTempo, 4).slice(0, 3)) { sum += x.bpm; n++; }
  assert.ok(sum / n < 110, `mean ${sum / n}`);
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

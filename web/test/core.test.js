'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

/* play a whole song by dealing and completing cards with default results */
function playThrough(seed, cards, mode = 'open', onCard) {
  const song = C.newSong(seed, mode);
  const dealt = [];
  for (let i = 0; i < cards; i++) {
    const card = C.deal(song);
    if (!card) break;
    dealt.push(card);
    if (onCard) onCard(song, card);
    C.complete(song);
  }
  return { song, dealt };
}

test('the same task is never dealt twice in a row, for any target or version', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const { dealt } = playThrough(seed, 80);
    for (let i = 1; i < dealt.length; i++) assert.notEqual(dealt[i].task, dealt[i - 1].task, `seed ${seed} card ${i}`);
  }
});

test('a pass never deals the passed task again straight away', () => {
  const song = C.newSong(9);
  song.helpers = 20;
  for (let i = 0; i < 20; i++) {
    const a = C.deal(song); const b = C.pass(song);
    assert.notEqual(b.task, a.task);
    C.complete(song);
  }
});

test('ineligible tasks are never dealt', () => {
  for (let seed = 1; seed <= 30; seed++) {
    playThrough(seed, 70, 'open', (song, card) => {
      const t = C.TASKS[card.task];
      // before the card is committed, its target must be one the task allows
      const keys = t.targets(song).map(C.targetKey);
      assert.ok(keys.includes(C.targetKey(card.target)), `${card.task} ${C.targetKey(card.target)} seed ${seed}`);
      if (card.task === 'order' || card.task === 'mutes') assert.ok(song.sections.length >= 2);
      if (card.task === 'levels') assert.ok(C.tracksWithMaterial(song).length >= 2);
      if (card.task === 'bassline') assert.ok(C.section(song, card.target.section).chords);
      if (card.task === 'accents' || card.task === 'fill' || card.task === 'locks') assert.ok(C.hasPattern(C.patternOf(song, card.target.track, card.target.section)));
      if (card.task === 'fxedit') assert.ok(song.tracks[card.target.track].fx.length);
    });
  }
});

test('an empty song offers only tasks that can run on it', () => {
  const song = C.newSong(3);
  const ids = C.eligible(song).map((e) => e.task.id).sort();
  for (const never of ['accents', 'fill', 'ties', 'order', 'mutes', 'levels', 'fxedit', 'fx', 'lfo', 'locks', 'variation', 'resample', 'bassline', 'swing', 'name', 'judge']) assert.ok(!ids.includes(never), never);
  for (const can of ['rhythm', 'chords', 'melody', 'sound', 'design', 'kit', 'key', 'tempo']) assert.ok(ids.includes(can), can);
});

test('prerequisites the app can make are made', () => {
  // a chord card on an empty song leaves the chords track something to play them on
  const song = C.newSong(5);
  song.current = { task: 'chords', target: { track: 'chords', section: 'A' }, mode: 'new', kind: 'pick', seed: 42 };
  C.generate(song, song.current);
  C.complete(song);
  assert.ok(C.section(song, 'A').chords.length >= 1);
  assert.ok(C.hasPattern(C.patternOf(song, 'chords', 'A')));
  // a melody card on an empty track gives it a rhythm to sing on
  song.current = { task: 'melody', target: { track: 'lead', section: 'A' }, mode: 'new', kind: 'make', seed: 7 };
  C.generate(song, song.current);
  C.complete(song);
  const p = C.patternOf(song, 'lead', 'A');
  assert.ok(C.hasPattern(p));
  assert.ok(p.notes.length >= C.patternHits(p));
  // a pitched rhythm card on an empty track gives it notes to play
  song.current = { task: 'rhythm', target: { track: 'bass', section: 'A' }, mode: 'new', kind: 'shape', seed: 11 };
  C.generate(song, song.current);
  C.complete(song);
  assert.ok(C.patternOf(song, 'bass', 'A').notes.length > 0);
});

test('every draw is reproducible from a seed', () => {
  for (const seed of [1, 77, 123456]) {
    const a = playThrough(seed, 50), b = playThrough(seed, 50);
    assert.deepEqual(a.dealt.map((c) => [c.task, C.targetKey(c.target), c.kind, c.mode]), b.dealt.map((c) => [c.task, C.targetKey(c.target), c.kind, c.mode]));
    assert.equal(C.serialize(a.song), C.serialize(b.song));
  }
  const x = playThrough(1, 30), y = playThrough(2, 30);
  assert.notDeepEqual(x.dealt.map((c) => c.task), y.dealt.map((c) => c.task));
});

test('key and scale changes move scale-degree material', () => {
  const song = C.newSong(1);
  song.key = 0; song.scale = 'major';
  const notes = [{ s: 0 }, { s: 2 }, { s: 4 }, { s: 7 }];
  assert.deepEqual(notes.map((n) => C.noteMidi(song, n, null, 60)), [60, 64, 67, 72]);
  song.key = 2; // D major: everything moves up a tone
  assert.deepEqual(notes.map((n) => C.noteMidi(song, n, null, 60)), [62, 66, 69, 74]);
  song.scale = 'minor'; // D minor: the third flattens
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
  song.key = 5; // F major: IV is now Bb
  assert.deepEqual(bass.map((n) => C.noteMidi(song, n, IV, 36)), [46, 53, 58]);
  // chord tones past the top wrap up an octave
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
  assert.equal(l[4], null); // removed step: its lock is gone
  assert.equal(l[6].locks, undefined);
  // the notes play in order on the new hits, cycling past the end
  const song = C.newSong(1); song.key = 0; song.scale = 'major';
  C.section(song, 'A').patterns.lead = p;
  const ev = C.planSong(song).events.filter((e) => e.track === 'lead' && e.t < C.stepDur(song.tempo) * 16);
  assert.deepEqual(ev.map((e) => e.midi[0]), [72, 74, 76, 72, 74]);
  assert.deepEqual(p.notes, [{ s: 0 }, { s: 1 }, { s: 2 }]); // nothing deleted
});

test('a reshape that grows the pattern keeps locks on surviving positions', () => {
  const p = C.freshPattern(16, 1);
  p.lanes[0][3] = { v: 1, locks: { res: 0.9 } };
  const next = Array(32).fill(null); next[3] = { v: 1 }; next[19] = { v: 1 };
  C.reshapePattern(p, [next]);
  assert.equal(p.len, 32);
  assert.deepEqual(p.lanes[0][3].locks, { res: 0.9 });
  assert.deepEqual(p.lanes[0][19].locks, { res: 0.9 }); // the looped copy of step 3
});

test('helpers are earned on schedule and stay with their song', () => {
  const a = C.newSong(10), b = C.newSong(11);
  for (let i = 1; i <= 12; i++) {
    C.deal(a); C.complete(a);
    assert.equal(a.helpers, Math.floor(i / C.HELPER_EVERY), `after ${i} cards`);
  }
  assert.equal(b.helpers, 0);
  const before = a.helpers;
  C.deal(a);
  const passed = C.pass(a);
  assert.ok(passed);
  assert.equal(a.helpers, before - 1);
  assert.equal(b.helpers, 0);
  const seed = a.current.seed;
  C.reroll(a);
  assert.equal(a.helpers, before - 2);
  assert.notEqual(a.current.seed, seed);
  // no helpers, no pass
  assert.equal(C.pass(b), null);
  C.deal(b);
  assert.equal(C.pass(b), null);
  assert.equal(C.reroll(b), null);
  // a new song starts with none
  assert.equal(C.newSong(10).helpers, 0);
});

test('save and reload round-trips a song mid-card', () => {
  const { song } = playThrough(21, 14);
  const card = C.deal(song);
  card.result = { pick: 1 }; card.draft = card.given; card.secs = 33;
  const text = C.serialize(song);
  const back = C.deserialize(text);
  assert.deepEqual(back, song);
  assert.deepEqual(back.current, card);
  // finishing the reloaded card gives the same song as finishing the original
  C.complete(song); C.complete(back);
  assert.equal(C.serialize(back), C.serialize(song));
  // and the next draw is the same too
  assert.deepEqual(C.deal(back), C.deal(song));
});

test('open mode: playing on reaches a complete song, then keeps dealing', () => {
  let completes = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const { song, dealt } = playThrough(seed, 220);
    assert.equal(dealt.length, 220);
    if (song.done) completes++;
    assert.equal(song.done, C.songComplete(song));
  }
  assert.ok(completes >= 16, `${completes}/20 songs completed`);
});

test('run mode ends after its cards', () => {
  const { song } = playThrough(4, 5, 'run');
  assert.equal(song.run.total, 5);
  assert.equal(song.run.secs, 90);
  assert.equal(song.ended, true);
});

test('all seven categories come up in a song', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 5; seed++) playThrough(seed, 120).song.history.forEach((h) => seen.add(h.cat));
  for (const c of C.CATS) assert.ok(seen.has(c), c);
  assert.ok(seen.has('judge'));
});

test('every first-build task gets dealt across many songs', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 30; seed++) playThrough(seed, 120).dealt.forEach((c) => seen.add(c.task));
  for (const t of C.TASK_LIST) assert.ok(seen.has(t.id), t.id);
  assert.equal(C.TASK_LIST.length, 24);
});

test('making leans toward empty tracks as the song grows', () => {
  const { song } = playThrough(2, 60);
  const t = C.TASKS.rhythm;
  const full = C.TRACK_IDS.find((x) => C.trackHasMaterial(song, x));
  for (const x of C.TRACK_IDS) if (!C.trackHasMaterial(song, x)) {
    assert.ok(C.targetWeight(song, t, { track: x, section: 'A' }) > C.targetWeight(song, t, { track: full, section: 'A' }));
  }
});

test('name the song starts rare and grows likelier', () => {
  const song = C.newSong(1);
  const t = C.TASKS.name;
  const early = C.taskWeight(song, t, [{}]);
  const { song: late } = playThrough(1, 80);
  late.name = '';
  assert.ok(C.taskWeight(late, t, [{}]) > early * 5);
});

test('offers cover a wide range and keep one wild option', () => {
  const song = C.newSong(1);
  const rng = C.rngFrom(5);
  let lo = 999, hi = 0;
  for (let i = 0; i < 30; i++) for (const o of C.offer(rng, song, C.genTempo, 4)) { lo = Math.min(lo, o.bpm); hi = Math.max(hi, o.bpm); }
  assert.ok(lo < 90 && hi > 160, `${lo}..${hi}`);
  assert.ok(lo >= 75 && hi <= 175);
  const opts = C.offer(rng, song, C.genTempo, 4);
  assert.equal(opts.length, 4);
  assert.equal(opts[3].wild, true);
});

test('the profile leans offers toward past choices', () => {
  const song = C.newSong(1);
  for (let i = 0; i < 6; i++) C.learn(song, { energy: 0.05 });
  const rng = C.rngFrom(3);
  let leaning = 0, n = 0;
  for (let i = 0; i < 40; i++) { const o = C.offer(rng, song, C.genTempo, 4); for (const x of o.slice(0, 3)) { leaning += x.bpm; n++; } }
  assert.ok(leaning / n < 110, `mean ${leaning / n}`);
});

test('every committed card leaves a song that plans without errors', () => {
  for (let seed = 1; seed <= 15; seed++) {
    playThrough(seed, 120, 'open', (song) => {
      const plan = C.planSong(song);
      for (const e of plan.events) {
        assert.ok(Number.isFinite(e.t) && e.t >= 0);
        assert.ok(Number.isFinite(e.dur) && e.dur > 0, `${e.track} dur ${e.dur}`);
        if (e.midi) for (const m of e.midi) assert.ok(m > 12 && m < 120, `${e.track} midi ${m}`);
      }
    });
  }
});

test('variation subtracts only by muting; nothing made is deleted', () => {
  const { song } = playThrough(8, 40);
  const src = song.sections.find(C.sectionHasMaterial);
  const before = C.clone(src);
  if (song.sections.length >= C.MAX_SECTIONS) return;
  song.current = { task: 'variation', target: { section: src.id }, mode: 'new', kind: 'make', seed: 3 };
  C.generate(song, song.current);
  song.current.given.drops = { drums: true };
  const n = song.sections.length;
  C.complete(song);
  assert.equal(song.sections.length, n + 1);
  const made = song.sections[n];
  assert.equal(made.mutes.drums, true);
  assert.deepEqual(src, before); // the source is untouched
  assert.deepEqual(made.patterns.drums, before.patterns.drums);
  assert.ok(song.order.includes(made.id));
});

test('sections stop at the limit', () => {
  const song = C.newSong(1);
  const p = C.freshPattern(16, 5); p.lanes[0][0] = { v: 1 };
  C.section(song, 'A').patterns.drums = p;
  for (let i = 1; i < C.MAX_SECTIONS; i++) {
    song.current = { task: 'variation', target: { section: 'A' }, mode: 'new', kind: 'make', seed: i };
    C.generate(song, song.current); C.complete(song);
  }
  assert.equal(song.sections.length, C.MAX_SECTIONS);
  assert.equal(C.TASKS.variation.targets(song).length, 0);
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
  const ev2 = C.planSong(song).events.filter((e) => e.track === 'lead');
  assert.notEqual(ev2[1].P.cutoff, 0.3);
});

test('zip and wav encoders produce valid headers', () => {
  const wav = C.encodeWav([new Float32Array([0, 0.5, -0.5]), new Float32Array([0, 0.5, -0.5])], 44100);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(wav.length, 44 + 3 * 2 * 2);
  const zip = C.zipStore([{ name: 'a.wav', data: wav }]);
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4b);
});

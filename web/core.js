'use strict';

/* ==========================================================================
   Mono core: the song model, the deck and its drawing rules, the option
   generators, the playback plan and the sound engines. No DOM or Canvas:
   this is the portable layer (Node tests, a future iOS port).

   Song layout
     song.tracks    five fixed tracks (TRACK_IDS); a role guides offers only
     song.sections  [{id, chords, patterns: {trackId: pattern|null}, mutes}]
     song.order     arrangement: section ids in playing order
     song.current   the card on screen (saved mid-card)
     song.history   [{task, target, kind, mode, t}]: the path strip

   Material is stored relative wherever a later card could move it:
     scale-degree notes  {s: degree}        follow key and scale
     chord-relative      {c: tone, o: oct}  follow the section's chords too
     locks               belong to step positions
   ========================================================================== */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

/* ---------- seeded randomness: every draw replays from song.seed ---------- */
function mulberry(a) {
  a |= 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
/* a stream of seeds that lives in the song, so a save carries it */
function nextSeed(song) {
  const r = mulberry(song.rng);
  const s = Math.floor(r() * 4294967296) >>> 0;
  song.rng = (Math.floor(r() * 4294967296) | 0);
  return s;
}
const rngFrom = (seed) => mulberry(seed);
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];
const rint = (rng, a, b) => a + Math.floor(rng() * (b - a + 1));
const chance = (rng, p) => rng() < p;
function weighted(rng, items, w) {
  const tot = w.reduce((a, b) => a + b, 0);
  if (!(tot > 0)) return items[Math.floor(rng() * items.length)];
  let x = rng() * tot;
  for (let i = 0; i < items.length; i++) { x -= w[i]; if (x < 0) return items[i]; }
  return items[items.length - 1];
}

/* ==========================================================================
   Theory
   ========================================================================== */
const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  phrygdom: [0, 1, 4, 5, 7, 8, 10],
};
const SCALE_NAMES = { major: 'Major', minor: 'Minor', dorian: 'Dorian', phrygian: 'Phrygian', lydian: 'Lydian', mixolydian: 'Mixo', harmonic: 'Harmonic', phrygdom: 'Phryg Dom' };
const SCALE_BRIGHT = { lydian: 0.95, major: 0.8, mixolydian: 0.65, dorian: 0.5, minor: 0.35, harmonic: 0.3, phrygdom: 0.25, phrygian: 0.15 };
/* chord shapes, as scale-degree offsets stacked on the chord's root degree,
   so a key or scale change carries every chord with it */
const SHAPES = {
  power: [0, 4], triad: [0, 2, 4], sus2: [0, 1, 4], sus4: [0, 3, 4], six: [0, 2, 4, 5],
  seven: [0, 2, 4, 6], add9: [0, 2, 4, 8], nine: [0, 2, 4, 6, 8], eleven: [0, 2, 4, 6, 8, 10], cluster: [0, 1, 2, 4],
};
const SHAPE_RICH = { power: 0, triad: 0.15, sus2: 0.3, sus4: 0.3, six: 0.45, seven: 0.5, add9: 0.55, nine: 0.75, eleven: 0.9, cluster: 0.85 };
const SHAPE_LABEL = { power: '5', triad: '', sus2: 'sus2', sus4: 'sus4', six: '6', seven: '7', add9: 'add9', nine: '9', eleven: '11', cluster: 'cl' };
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const mod = (n, m) => ((n % m) + m) % m;

/* scale degree -> MIDI. Degree 0 is the tonic at `base`; 7 is an octave up. */
function degreeMidi(key, scale, deg, base = 60) {
  const sc = SCALES[scale] || SCALES.minor;
  return base + key + 12 * Math.floor(deg / 7) + sc[mod(deg, 7)];
}
/* a chord's tones as scale degrees, lowest first */
const chordDegrees = (ch) => (SHAPES[ch.shape] || SHAPES.triad).map((o) => ch.d + o);
function chordMidi(song, ch, base = 48) {
  const degs = chordDegrees(ch), inv = ch.inv || 0;
  const out = degs.map((d, i) => degreeMidi(song.key, song.scale, d + (i < inv ? 7 : 0), base));
  return out.sort((a, b) => a - b);
}
const DEFAULT_CHORD = { d: 0, shape: 'triad' };
/* the chord sounding at a step of a section (one chord per bar, cycling) */
function chordAt(section, step) {
  const prog = section && section.chords;
  if (!prog || !prog.length) return DEFAULT_CHORD;
  return prog[Math.floor(step / 16) % prog.length];
}
/* a stored note -> MIDI, against the song's key and the chord at that step.
   {s}: scale degree. {c, o}: chord tone c (wrapping up in octaves), octave o. */
function noteMidi(song, note, chord, base) {
  if (note.s != null) return degreeMidi(song.key, song.scale, note.s, base);
  const degs = chordDegrees(chord || DEFAULT_CHORD), n = degs.length;
  const c = note.c || 0, wrap = Math.floor(c / n);
  return degreeMidi(song.key, song.scale, degs[mod(c, n)] + 7 * wrap, base) + 12 * (note.o || 0);
}
const chordName = (song, ch) => NOTE_NAMES[mod(song.key + (SCALES[song.scale] || SCALES.minor)[mod(ch.d, 7)], 12)] + SHAPE_LABEL[ch.shape];

/* ==========================================================================
   Song model
   ========================================================================== */
const TRACK_IDS = ['drums', 'bass', 'chords', 'lead', 'resample'];
const PITCHED = ['bass', 'chords', 'lead'];
const TRACK_NAMES = { drums: 'Drums', bass: 'Bass', chords: 'Chords', lead: 'Lead', resample: 'Resample' };
const TRACK_BASE = { bass: 36, chords: 48, lead: 72, resample: 60 };
const SECTION_BARS = 4;
const SECTION_STEPS = SECTION_BARS * 16;
const MAX_SECTIONS = 6;
const SECTION_LETTERS = 'ABCDEF';
const DRUM_LANES = ['kick', 'snare', 'hat', 'open', 'perc'];
const HELPER_EVERY = 4;
const RUN_CARDS = 5, RUN_SECS = 90;
const MAX_FX = 3, MAX_MODS = 2;

/* steps: null = nothing new (a pitched note holds), {v, tie?, slide?, locks?}
   = a hit, {r: 1} = rest (a pitched note stops). Patterns are 16, 32 or 64
   steps and loop through the section. */
const isHit = (s) => !!(s && s.v != null);
const freshPattern = (len, lanes) => ({ len, lanes: Array.from({ length: lanes }, () => Array(len).fill(null)), notes: [], fill: null });
const patternHits = (p) => (p ? p.lanes.reduce((a, l) => a + l.filter(isHit).length, 0) : 0);
const hasPattern = (p) => patternHits(p) > 0;

function defaultSynth(role) {
  return {
    engine: 'synth', chosen: false,
    osc: role === 'chords' ? 'tri' : 'saw', voices: role === 'lead' ? 3 : 1, detune: 0.2, sub: role === 'bass' ? 0.5 : 0,
    cutoff: role === 'bass' ? 0.35 : 0.55, res: 0.15, fenv: 0.35, drive: 0.1,
    atk: role === 'chords' ? 0.25 : 0.02, dec: 0.4, sus: 0.6, rel: role === 'chords' ? 0.45 : 0.2,
    oct: 0, glide: 0.1, wobble: 0, wobRate: 2, tape: 0,
  };
}
function defaultKit() {
  return { engine: 'kit', chosen: false, style: 0.5, voices: DRUM_LANES.map((n) => ({ tune: 0.5, decay: 0.5, tone: 0.5, drive: 0.2 })) };
}
const defaultSampler = () => ({ engine: 'sampler', chosen: false, src: null, slices: 8, pitch: 0, reverse: false, gate: 0.8, tone: 0.7 });
function freshTrack(id) {
  return {
    id, role: id,
    sound: id === 'drums' ? defaultKit() : id === 'resample' ? defaultSampler() : defaultSynth(id),
    fx: [], level: 0.8, pan: 0, width: 0.5, sends: {}, mods: [],
  };
}
function freshSection(id) {
  return { id, chords: null, patterns: Object.fromEntries(TRACK_IDS.map((t) => [t, null])), mutes: {} };
}
function newSong(seed, mode = 'open') {
  seed = (seed >>> 0) || 1;
  return {
    v: 1, seed, rng: seed | 0,
    tempo: 110, swing: 50, key: 9, scale: 'minor', name: '',
    master: [], tracks: Object.fromEntries(TRACK_IDS.map((t) => [t, freshTrack(t)])),
    sections: [freshSection('A')], order: ['A'],
    history: [], current: null, lastTask: null,
    cardsDone: 0, helpers: 0, mode,
    run: mode === 'run' ? { total: RUN_CARDS, secs: RUN_SECS } : null,
    profile: { bright: 0.5, dens: 0.5, complex: 0.5, energy: 0.5, n: 0 },
    set: {}, done: false, ended: false, created: 0,
  };
}
const section = (song, id) => song.sections.find((s) => s.id === id);
const patternOf = (song, track, sec) => { const s = section(song, sec); return s ? s.patterns[track] : null; };
function trackHasMaterial(song, t) {
  if (t === 'resample' && !song.tracks.resample.sound.src) return false;
  return song.sections.some((s) => hasPattern(s.patterns[t]));
}
const tracksWithMaterial = (song) => TRACK_IDS.filter((t) => trackHasMaterial(song, t));
const sectionHasMaterial = (s) => TRACK_IDS.some((t) => hasPattern(s.patterns[t]));
/* Open mode's finish line: every track has material, Resample included */
const songComplete = (song) => TRACK_IDS.every((t) => trackHasMaterial(song, t));
/* hidden progress 0..1: building -> arranging -> mixing */
function progress(song) {
  const tm = tracksWithMaterial(song).length / TRACK_IDS.length;
  const secs = Math.min(1, (song.sections.length - 1) / 2);
  const cards = Math.min(1, song.cardsDone / 70);
  return clamp(0.35 * tm + 0.2 * secs + 0.45 * cards, 0, 1);
}

/* ---------- the taste profile: offers lean toward past choices ---------- */
const TRAITS = ['bright', 'dens', 'complex', 'energy'];
function learn(song, traits) {
  if (!traits) return;
  const p = song.profile, k = 0.3;
  for (const t of TRAITS) if (traits[t] != null) p[t] = lerp(p[t], traits[t], k);
  p.n++;
}
const traitDist = (a, b) => { let d = 0, n = 0; for (const t of TRAITS) if (a[t] != null && b[t] != null) { d += (a[t] - b[t]) ** 2; n++; } return n ? Math.sqrt(d / n) : 0; };
/* n options from a generator: n-1 lean toward the profile (and away from
   each other, so the set stays wide), the last is wild and ignores it */
function offer(rng, song, make, n = 4, lean = 1) {
  const pool = Array.from({ length: 14 }, () => make(rng));
  const prof = song.profile, strength = lean * Math.min(1, prof.n / 3) * 4;
  const out = [];
  for (let k = 0; k < n - 1 && pool.length; k++) {
    const w = pool.map((o) => {
      const near = Math.exp(-strength * traitDist(o.traits || {}, prof));
      const apart = out.length ? Math.min(...out.map((q) => traitDist(o.traits || {}, q.traits || {}))) : 1;
      return near * (0.15 + apart);
    });
    const o = weighted(rng, pool, w);
    pool.splice(pool.indexOf(o), 1);
    out.push(o);
  }
  const wild = make(rng); wild.wild = true; out.push(wild);
  return out;
}

/* ==========================================================================
   Generators: everything the app offers or gives comes from here
   ========================================================================== */
const SYNTH_PARAMS = ['cutoff', 'res', 'fenv', 'drive', 'detune', 'sub', 'atk', 'dec', 'sus', 'rel', 'glide', 'wobble', 'wobRate', 'tape'];
const LOCK_PARAMS = { synth: ['cutoff', 'res', 'drive', 'dec', 'fenv'], kit: ['tune', 'decay', 'tone', 'drive'], sampler: ['pitch', 'tone', 'gate'] };
const OSCS = ['saw', 'square', 'tri', 'sine', 'pulse', 'fm'];
function genSynth(rng, role) {
  const bassy = role === 'bass', padish = role === 'chords';
  const s = defaultSynth(role);
  s.osc = pick(rng, OSCS);
  s.voices = chance(rng, padish ? 0.6 : 0.35) ? rint(rng, 2, 7) : 1;
  s.detune = rng();
  s.sub = bassy ? rng() : chance(rng, 0.2) ? rng() * 0.6 : 0;
  s.cutoff = clamp(bassy ? 0.1 + rng() * 0.6 : 0.2 + rng() * 0.8, 0, 1);
  s.res = rng() * 0.8;
  s.fenv = rng();
  s.drive = rng() ** 2;
  s.atk = padish && chance(rng, 0.6) ? 0.2 + rng() * 0.6 : rng() ** 3 * 0.4;
  s.dec = 0.1 + rng() * 0.8;
  s.sus = rng();
  s.rel = padish ? 0.3 + rng() * 0.6 : rng() * 0.5;
  s.oct = bassy ? (chance(rng, 0.3) ? -1 : 0) : rint(rng, -1, 1) * (chance(rng, 0.3) ? 1 : 0);
  s.glide = chance(rng, 0.4) ? rng() : 0;
  s.wobble = chance(rng, bassy ? 0.3 : 0.12) ? 0.3 + rng() * 0.7 : 0;
  s.wobRate = pick(rng, [0.5, 1, 2, 3, 4, 6]);
  s.tape = chance(rng, 0.25) ? rng() * 0.8 : 0;
  s.chosen = true;
  return s;
}
const synthTraits = (s) => ({ bright: clamp(s.cutoff * 0.7 + s.fenv * 0.2 + (s.osc === 'saw' || s.osc === 'square' ? 0.1 : 0), 0, 1), complex: clamp((s.voices - 1) / 6 * 0.5 + s.wobble * 0.3 + s.tape * 0.2, 0, 1), energy: clamp(s.drive * 0.6 + (1 - s.atk) * 0.4, 0, 1) });
/* a sound near another: for Judge and reshaping */
function mutateSynth(rng, s, amt) {
  const o = clone(s);
  for (const k of SYNTH_PARAMS) if (typeof o[k] === 'number' && k !== 'wobRate' && chance(rng, 0.5)) o[k] = clamp(o[k] + (rng() * 2 - 1) * amt, 0, 1);
  if (chance(rng, amt)) o.osc = pick(rng, OSCS);
  if (chance(rng, amt * 0.6)) o.voices = rint(rng, 1, 7);
  return o;
}
function genKit(rng) {
  const style = rng(); // 0 dusty .. 1 glossy
  const hard = rng();
  return {
    engine: 'kit', chosen: true, style,
    voices: DRUM_LANES.map((n, i) => ({
      tune: clamp(0.5 + (rng() - 0.5) * 0.8, 0, 1),
      decay: clamp(0.25 + rng() * 0.6 + (i === 0 ? hard * 0.2 : 0), 0, 1),
      tone: clamp(style * 0.6 + rng() * 0.4, 0, 1),
      drive: clamp(hard * 0.8 + rng() * 0.2, 0, 1),
    })),
  };
}
const kitTraits = (k) => ({ bright: k.voices.reduce((a, v) => a + v.tone, 0) / k.voices.length, energy: k.voices.reduce((a, v) => a + v.drive, 0) / k.voices.length });
function mutateKit(rng, k, amt, only) {
  const o = clone(k);
  o.voices.forEach((v, i) => { if (only != null && i !== only) return; for (const p of Object.keys(v)) if (chance(rng, 0.6)) v[p] = clamp(v[p] + (rng() * 2 - 1) * amt, 0, 1); });
  return o;
}

/* rhythms: sparse to busy, straight to syncopated. density 0..1 */
const KICK_TYPICAL = [[0, 8], [0, 10], [0, 6, 8], [0, 3, 8, 11], [0, 4, 8, 12], [0, 7, 10], [0, 9], [0, 3, 6, 10, 13]];
function genDrumLanes(rng, len, dens) {
  const lanes = DRUM_LANES.map(() => Array(len).fill(null));
  const kick = pick(rng, KICK_TYPICAL), half = chance(rng, 0.3);
  const hatEvery = dens > 0.75 ? 1 : dens > 0.4 ? 2 : 4, hatOff = chance(rng, 0.25) ? hatEvery / 2 : 0;
  for (let i = 0; i < len; i++) {
    const b = i % 16;
    if (kick.includes(b) || (dens > 0.6 && chance(rng, dens * 0.12))) lanes[0][i] = { v: b === 0 ? 1 : 0.85 };
    if ((half ? b === 8 : b === 4 || b === 12) || (dens > 0.5 && chance(rng, 0.05 * dens))) lanes[1][i] = { v: 0.9 };
    if (hatEvery && (b - hatOff) % hatEvery === 0 && Number.isInteger(hatOff) && chance(rng, 0.7 + 0.3 * dens)) lanes[2][i] = { v: b % 4 === 0 ? 0.8 : 0.55 };
    if (b === 14 && chance(rng, 0.35)) lanes[3][i] = { v: 0.7 };
    if (chance(rng, dens * 0.09)) lanes[4][i] = { v: 0.5 + rng() * 0.4 };
  }
  if (hatOff && !Number.isInteger(hatOff)) for (let i = 0; i < len; i++) if (i % 2 === 1 && chance(rng, 0.8)) lanes[2][i] = { v: 0.6 };
  return lanes;
}
/* a pitched rhythm: hits, with rests where a note should stop */
function genPitchedLane(rng, len, dens, role) {
  const lane = Array(len).fill(null);
  if (role === 'chords' && dens < 0.35) { for (let i = 0; i < len; i += 16) lane[i] = { v: 0.8 }; return lane; }
  const grid = dens > 0.7 ? 1 : dens > 0.35 ? 2 : 4;
  const motif = Array.from({ length: 16 }, (_, b) => (b % grid === 0 && chance(rng, 0.3 + dens * 0.6)) || (b === 0 && chance(rng, 0.8)));
  const restp = role === 'lead' ? 0.35 : 0.25;
  for (let i = 0; i < len; i++) {
    const b = i % 16, bar = Math.floor(i / 16);
    const on = bar === 0 || chance(rng, 0.75) ? motif[b] : (b % grid === 0 && chance(rng, 0.35 + dens * 0.4));
    if (on) lane[i] = { v: 0.65 + rng() * 0.35 };
    else if (chance(rng, restp * 0.4) && i > 0 && isHit(lane[i - 1])) lane[i] = { r: 1 };
  }
  if (!lane.some(isHit)) lane[0] = { v: 0.9 };
  return lane;
}
function genRhythm(rng, track, len, dens) {
  if (dens == null) dens = rng();
  const lanes = track === 'drums' ? genDrumLanes(rng, len, dens) : [genPitchedLane(rng, len, dens, track)];
  return { lanes, traits: { dens } };
}
const rhythmDensity = (lanes) => { let h = 0, n = 0; for (const l of lanes) { h += l.filter(isHit).length; n += l.length; } return n ? clamp(h / n * (lanes.length > 1 ? 4 : 2.5), 0, 1) : 0; };

/* melodies in scale degrees: mostly steps, some leaps, a home to return to */
function genMelody(rng, count, opts = {}) {
  const lo = opts.lo ?? -3, hi = opts.hi ?? 9, leap = opts.leap ?? rng() * 0.5;
  const notes = [];
  let d = pick(rng, [0, 2, 4, 4, 7]);
  const motifLen = rint(rng, 3, 6);
  for (let i = 0; i < count; i++) {
    if (i >= motifLen && chance(rng, 0.45)) { notes.push({ s: notes[i - motifLen].s + (chance(rng, 0.3) ? pick(rng, [-1, 1, 2]) : 0) }); continue; }
    const step = chance(rng, leap) ? pick(rng, [-4, -3, 3, 4, 5, -5]) : pick(rng, [-2, -1, -1, 0, 1, 1, 2]);
    d = clamp(d + step, lo, hi);
    notes.push({ s: d });
  }
  return notes;
}
/* bass in chord tones: roots, fifths, octaves, and an approach now and then */
function genBassNotes(rng, count, busy = rng()) {
  const notes = [];
  for (let i = 0; i < count; i++) {
    if (i % 4 === 0 || chance(rng, 1 - busy)) notes.push({ c: 0, o: 0 });
    else notes.push(pick(rng, [{ c: 2, o: 0 }, { c: 0, o: 1 }, { c: 1, o: 0 }, { c: 2, o: -1 }, { c: 0, o: 0 }]));
  }
  return notes;
}
/* progressions: plain triads to lush 9ths, dark clusters and modal colours */
const MOVES = [[0, 5, 3, 4], [0, 3, 4, 3], [0, 4, 5, 3], [5, 3, 0, 4], [0, 6, 5, 6], [0, 2, 5, 4], [1, 4, 0, 0], [0, 3], [0, 6], [0, 4], [0, 1], [3, 4, 5, 5], [0, 5, 1, 4], [0]];
function genProgression(rng, song) {
  const base = pick(rng, MOVES);
  const n = pick(rng, [1, 2, 4, 4, 4].filter((k) => k <= Math.max(base.length, 1)).concat([base.length]));
  const rich = rng();
  const palette = rich < 0.25 ? ['power', 'triad', 'triad', 'sus2'] : rich < 0.55 ? ['triad', 'sus4', 'seven', 'six'] : rich < 0.8 ? ['seven', 'nine', 'add9', 'six'] : ['nine', 'eleven', 'cluster', 'sus2'];
  const one = chance(rng, 0.5) ? pick(rng, palette) : null;
  const chords = Array.from({ length: n }, (_, i) => ({ d: base[i % base.length] + (chance(rng, 0.12) ? pick(rng, [-1, 1]) : 0), shape: one || pick(rng, palette), inv: chance(rng, 0.3) ? rint(rng, 1, 2) : 0 }));
  const complex = chords.reduce((a, c) => a + SHAPE_RICH[c.shape], 0) / chords.length;
  return { chords, traits: { complex, bright: SCALE_BRIGHT[song.scale] ?? 0.5 } };
}
function genKey(rng) {
  const scale = pick(rng, Object.keys(SCALES)), key = rint(rng, 0, 11);
  return { key, scale, traits: { bright: SCALE_BRIGHT[scale] } };
}
function genTempo(rng) {
  const bpm = Math.round(75 + rng() * 100);
  return { bpm, traits: { energy: (bpm - 75) / 100 } };
}
const FX_TYPES = ['thin', 'filter', 'crush', 'drive', 'delay', 'reverb', 'echo', 'chorus'];
function genFx(rng, type) {
  type = type || pick(rng, FX_TYPES);
  return { type, a: 0.2 + rng() * 0.7, b: rng(), mix: 0.3 + rng() * 0.6 };
}
const LFO_SHAPES = ['sine', 'tri', 'saw', 'square', 'random'];
const LFO_RATES = [0.25, 0.5, 1, 2, 4, 8, 16]; // cycles per bar
function genLfo(rng, track) {
  const engine = track.sound.engine;
  return { shape: pick(rng, LFO_SHAPES), rate: rint(rng, 0, LFO_RATES.length - 1), param: pick(rng, LOCK_PARAMS[engine]), depth: 0.2 + rng() * 0.6 };
}
const NAME_A = ['Night', 'Glass', 'Copper', 'Velvet', 'Paper', 'Static', 'Hollow', 'Neon', 'Salt', 'Amber', 'Low', 'Slow', 'Silver', 'Quiet', 'Wild', 'Iron', 'Soft', 'Lunar', 'Dust', 'Echo'];
const NAME_B = ['Signal', 'Garden', 'Engine', 'Tide', 'Room', 'Weather', 'Motel', 'Orbit', 'Machine', 'Season', 'Harbor', 'Window', 'Fever', 'Circuit', 'Field', 'Drift', 'River', 'Static', 'Mirror', 'Arcade'];
const genName = (rng) => (chance(rng, 0.2) ? pick(rng, NAME_B) : pick(rng, NAME_A) + ' ' + pick(rng, NAME_B));

/* ==========================================================================
   Editing rules
   ========================================================================== */
/* A reshaped rhythm keeps the pattern's notes in order on the new hits
   (notes cycle by hit index, so that comes free), keeps the locks of steps
   that are still hits and drops the locks of steps that are not. */
function reshapeLane(oldLane, newLane) {
  return newLane.map((s, i) => {
    if (!isHit(s)) return s ? { r: 1 } : null;
    const old = oldLane[i], out = { v: s.v };
    if (isHit(old)) { if (old.locks) out.locks = clone(old.locks); if (old.tie) out.tie = true; if (old.slide) out.slide = true; }
    if (s.tie) out.tie = true; if (s.slide) out.slide = true;
    if (s.locks) out.locks = Object.assign(out.locks || {}, s.locks);
    return out;
  });
}
function reshapePattern(p, lanes) {
  const len = lanes[0].length;
  const fitted = p.lanes.map((l) => (l.length === len ? l : Array.from({ length: len }, (_, i) => l[i % l.length])));
  p.len = len;
  p.lanes = lanes.map((l, k) => reshapeLane(fitted[k] || [], l));
  return p;
}
/* the note for the k-th hit of a pattern */
const noteForHit = (p, k) => (p.notes && p.notes.length ? p.notes[k % p.notes.length] : null);

/* ==========================================================================
   The deck
   Every task: id, name, cat, kinds, base weight per phase [build, arrange,
   mix], follows (tasks it follows on from), makes (writes new material),
   targets(song) -> eligible targets, mode(song, target) -> new | reshape,
   kind(rng, mode) -> one of kinds, gen(song, card, rng) -> card.given /
   card.options, commit(song, card, result). The card's screen offers only
   what commit writes.
   ========================================================================== */
const CATS = ['sound', 'rhythm', 'pitch', 'structure', 'movement', 'mix', 'song'];
const TASKS = {};
const TASK_LIST = [];
function task(def) { def.follows = def.follows || []; TASKS[def.id] = def; TASK_LIST.push(def); }
/* targets are plain objects {track?, section?, subject?}; keys print them */
const targetKey = (t) => [t.track, t.section, t.subject, t.variant].filter(Boolean).join('@') || 'song';
const pairs = (song, tracks, test) => { const out = []; for (const s of song.sections) for (const t of tracks) if (!test || test(s, t)) out.push({ track: t, section: s.id }); return out; };
const hitPat = (s, t) => hasPattern(s.patterns[t]);
const defaultPick = (card) => ({ pick: 0 });
const setDone = (song, k) => { song.set[k] = true; };

task({
  id: 'sound', name: 'Sound', cat: 'sound', kinds: ['pick'], base: [3, 1, 0.5], makes: false,
  targets: (song) => PITCHED.map((t) => ({ track: t })),
  mode: (song, t) => (song.tracks[t.track].sound.chosen ? 'reshape' : 'new'),
  gen(song, card, rng) {
    const role = card.target.track, cur = song.tracks[role].sound;
    const make = card.mode === 'reshape' ? (r) => { const s = mutateSynth(r, cur, 0.35); return { sound: s, traits: synthTraits(s) }; } : (r) => { const s = genSynth(r, role); return { sound: s, traits: synthTraits(s) }; };
    card.options = offer(rng, song, make, 4);
    if (card.mode === 'reshape') card.options[3] = (() => { const s = genSynth(rng, role); return { sound: s, traits: synthTraits(s), wild: true }; })();
  },
  commit(song, card, res) { const o = card.options[res.pick]; song.tracks[card.target.track].sound = Object.assign(clone(o.sound), { chosen: true }); learn(song, o.traits); },
});
task({
  id: 'design', name: 'Design', cat: 'sound', kinds: ['make', 'shape'], base: [2, 1, 0.6], makes: false, follows: ['sound'],
  targets: (song) => PITCHED.map((t) => ({ track: t })),
  mode: (song, t) => (song.tracks[t.track].sound.chosen ? 'reshape' : 'new'),
  kind: (rng, mode) => (mode === 'reshape' ? 'shape' : chance(rng, 0.5) ? 'make' : 'shape'),
  gen(song, card, rng) {
    const role = card.target.track, cur = song.tracks[role].sound;
    card.given = card.mode === 'reshape' ? clone(cur) : card.kind === 'make' ? Object.assign(defaultSynth(role), { osc: 'saw', voices: 1, cutoff: 0.5, fenv: 0, res: 0, drive: 0, sub: 0, chosen: true }) : genSynth(rng, role);
  },
  commit(song, card, res) { const s = clone(res.draft || card.given); s.chosen = true; song.tracks[card.target.track].sound = s; learn(song, synthTraits(s)); },
});
task({
  id: 'kit', name: 'Drums', cat: 'sound', kinds: ['pick', 'shape'], base: [2.5, 0.8, 0.5], makes: false,
  targets: () => [{ track: 'drums' }],
  mode: (song) => (song.tracks.drums.sound.chosen ? 'reshape' : 'new'),
  kind: (rng, mode) => (mode === 'new' || chance(rng, 0.4) ? 'pick' : 'shape'),
  gen(song, card, rng) {
    if (card.kind === 'pick') card.options = offer(rng, song, (r) => { const k = genKit(r); return { kit: k, traits: kitTraits(k) }; }, 4);
    else { card.given = clone(song.tracks.drums.sound); card.focus = rint(rng, 0, DRUM_LANES.length - 1); }
  },
  commit(song, card, res) {
    const k = card.kind === 'pick' ? clone(card.options[res.pick].kit) : clone(res.draft || card.given);
    k.chosen = true; song.tracks.drums.sound = k; learn(song, kitTraits(k));
  },
});
task({
  id: 'fx', name: 'Effect', cat: 'sound', kinds: ['pick'], base: [0.6, 1.2, 1.5], makes: false,
  targets(song) {
    const tm = tracksWithMaterial(song), out = tm.map((t) => ({ track: t, variant: 'choose' }));
    if (tm.length >= 2) out.push({ variant: 'where' });
    return out;
  },
  mode: (song, t) => (t.track && song.tracks[t.track].fx.length ? 'reshape' : 'new'),
  gen(song, card, rng) {
    if (card.target.variant === 'where') { card.given = genFx(rng); card.options = tracksWithMaterial(song).map((t) => ({ track: t })); }
    else { const types = FX_TYPES.slice(); card.options = Array.from({ length: 4 }, () => genFx(rng, types.splice(Math.floor(rng() * types.length), 1)[0])); }
  },
  commit(song, card, res) {
    const where = card.target.variant === 'where';
    const tr = song.tracks[where ? card.options[res.pick].track : card.target.track];
    const fx = clone(where ? card.given : card.options[res.pick]);
    if (tr.fx.length >= MAX_FX) tr.fx[tr.fx.length - 1] = fx; else tr.fx.push(fx);
  },
});
task({
  id: 'fxedit', name: 'Effect', cat: 'sound', kinds: ['shape'], base: [0.3, 1, 1.1], makes: false, follows: ['fx'],
  targets: (song) => TRACK_IDS.filter((t) => song.tracks[t].fx.length).map((t) => ({ track: t })),
  mode: () => 'reshape',
  gen(song, card, rng) { const fx = song.tracks[card.target.track].fx; card.focus = rint(rng, 0, fx.length - 1); card.given = clone(fx[card.focus]); },
  commit(song, card, res) { song.tracks[card.target.track].fx[card.focus] = clone(res.draft || card.given); },
});
task({
  id: 'resample', name: 'Resample', cat: 'sound', kinds: ['make'], base: [0.6, 1.5, 0.6], makes: true,
  targets: (song) => song.sections.filter((s) => TRACK_IDS.some((t) => t !== 'resample' && hasPattern(s.patterns[t]))).map((s) => ({ track: 'resample', section: s.id })),
  mode: (song, t) => (hasPattern(patternOf(song, 'resample', t.section)) && song.tracks.resample.sound.src ? 'reshape' : 'new'),
  gen(song, card, rng) {
    const s = section(song, card.target.section);
    const src = TRACK_IDS.filter((t) => t !== 'resample' && hasPattern(s.patterns[t]));
    const slices = pick(rng, [4, 8, 8, 16]);
    const r = genRhythm(rng, 'resample', 16, 0.3 + rng() * 0.6);
    const hits = r.lanes[0].filter(isHit).length;
    card.given = {
      src: { section: s.id, tracks: src.filter(() => chance(rng, 0.6)).concat(src.length ? [] : []), bars: pick(rng, [1, 2]) },
      slices, pitch: chance(rng, 0.3) ? pick(rng, [-12, -7, -5, 5, 7, 12]) : 0, reverse: chance(rng, 0.2), gate: 0.5 + rng() * 0.5, tone: 0.4 + rng() * 0.6,
      lanes: r.lanes, order: Array.from({ length: Math.max(1, hits) }, () => rint(rng, 0, slices - 1)),
    };
    if (!card.given.src.tracks.length) card.given.src.tracks = [pick(rng, src)];
  },
  commit(song, card, res) {
    const d = res.draft || card.given, tr = song.tracks.resample;
    tr.sound = { engine: 'sampler', chosen: true, src: clone(d.src), slices: d.slices, pitch: d.pitch, reverse: d.reverse, gate: d.gate, tone: d.tone };
    const s = section(song, card.target.section), p = s.patterns.resample;
    if (p) { reshapePattern(p, clone(d.lanes)); p.notes = d.order.map((n) => ({ n })); }
    else { const np = freshPattern(d.lanes[0].length, 1); np.lanes = clone(d.lanes); np.notes = d.order.map((n) => ({ n })); s.patterns.resample = np; }
    setDone(song, 'resample');
  },
});
/* given notes for a pitched track that has a rhythm but nothing to play */
function givenNotes(song, track, count, rng) {
  if (track === 'bass') return genBassNotes(rng, Math.max(4, count));
  if (track === 'chords') return [{ c: 0 }];
  return genMelody(rng, Math.max(4, count));
}
task({
  id: 'rhythm', name: 'Rhythm', cat: 'rhythm', kinds: ['make', 'shape'], base: [4, 1.5, 0.5], makes: true,
  targets: (song) => pairs(song, TRACK_IDS, (s, t) => t !== 'resample' || !!song.tracks.resample.sound.src),
  mode: (song, t) => (hasPattern(patternOf(song, t.track, t.section)) ? 'reshape' : 'new'),
  kind: (rng, mode) => (mode === 'reshape' ? 'shape' : chance(rng, 0.5) ? 'make' : 'shape'),
  gen(song, card, rng) {
    const p = patternOf(song, card.target.track, card.target.section);
    if (card.mode === 'reshape') { card.given = clone(p.lanes); return; }
    const len = pick(rng, [16, 16, 32]);
    const lanesN = card.target.track === 'drums' ? DRUM_LANES.length : 1;
    card.given = card.kind === 'make' ? Array.from({ length: lanesN }, () => Array(len).fill(null)) : genRhythm(rng, card.target.track, len, lerp(rng(), song.profile.dens, 0.4)).lanes;
    if (card.target.track !== 'drums') card.notes = givenNotes(song, card.target.track, 16, rng);
  },
  commit(song, card, res) {
    const lanes = clone(res.draft || card.given), s = section(song, card.target.section), t = card.target.track;
    if (!lanes.some((l) => l.some(isHit))) lanes[0][0] = { v: 0.9 }; // a rhythm card always leaves a rhythm
    if (s.patterns[t]) reshapePattern(s.patterns[t], lanes);
    else { const p = freshPattern(lanes[0].length, lanes.length); p.lanes = lanes; p.notes = clone(card.notes || []); s.patterns[t] = p; }
    if (t === 'resample') setDone(song, 'resample');
    learn(song, { dens: rhythmDensity(lanes) });
  },
});
task({
  id: 'accents', name: 'Accents', cat: 'rhythm', kinds: ['shape'], base: [1, 1.5, 0.8], makes: false, follows: ['rhythm'],
  targets: (song) => pairs(song, TRACK_IDS, hitPat), mode: () => 'reshape',
  gen(song, card) { card.given = patternOf(song, card.target.track, card.target.section).lanes.map((l) => l.map((s) => (isHit(s) ? s.v : null))); },
  commit(song, card, res) {
    const vs = res.draft || card.given, p = patternOf(song, card.target.track, card.target.section);
    p.lanes.forEach((l, k) => l.forEach((s, i) => { if (isHit(s) && vs[k] && vs[k][i] != null) s.v = clamp(vs[k][i], 0.05, 1); }));
  },
});
task({
  id: 'fill', name: 'Fill', cat: 'rhythm', kinds: ['make'], base: [0.2, 1.3, 0.8], makes: true, follows: ['rhythm'],
  targets: (song) => pairs(song, TRACK_IDS, hitPat),
  mode: (song, t) => (patternOf(song, t.track, t.section).fill ? 'reshape' : 'new'),
  gen(song, card, rng) {
    const p = patternOf(song, card.target.track, card.target.section);
    if (p.fill) { card.given = clone(p.fill); return; }
    const last = p.lanes.map((l) => l.slice(l.length - 16));
    const busy = genRhythm(rng, card.target.track, 16, 0.75 + rng() * 0.25).lanes;
    card.given = last.map((l, k) => l.map((s, i) => (i >= 8 && chance(rng, 0.7) ? busy[k][i] : clone(s))));
  },
  commit(song, card, res) { patternOf(song, card.target.track, card.target.section).fill = clone(res.draft || card.given); },
});
task({
  id: 'chords', name: 'Chords', cat: 'pitch', kinds: ['pick', 'make'], base: [3, 1.2, 0.4], makes: true,
  targets: (song) => song.sections.map((s) => ({ track: 'chords', section: s.id })),
  mode: (song, t) => (section(song, t.section).chords ? 'reshape' : 'new'),
  gen(song, card, rng) {
    if (card.kind === 'pick') card.options = offer(rng, song, (r) => genProgression(r, song), 4);
    else card.given = section(song, card.target.section).chords ? clone(section(song, card.target.section).chords) : genProgression(rng, song).chords;
  },
  commit(song, card, res) {
    const s = section(song, card.target.section);
    const o = card.kind === 'pick' ? card.options[res.pick] : { chords: res.draft || card.given };
    s.chords = clone(o.chords);
    learn(song, o.traits || { complex: o.chords.reduce((a, c) => a + SHAPE_RICH[c.shape], 0) / o.chords.length });
    // prerequisite the app can make: something to hear the chords on
    if (!hasPattern(s.patterns.chords)) { const p = freshPattern(16, 1); p.lanes[0][0] = { v: 0.8 }; p.notes = [{ c: 0 }]; p.given = true; s.patterns.chords = p; }
  },
});
task({
  id: 'melody', name: 'Melody', cat: 'pitch', kinds: ['make'], base: [3, 1.5, 0.4], makes: true, follows: ['chords', 'rhythm'],
  targets: (song) => pairs(song, ['lead', 'bass']),
  mode: (song, t) => (hasPattern(patternOf(song, t.track, t.section)) ? 'reshape' : 'new'),
  gen(song, card, rng) {
    const p = patternOf(song, card.target.track, card.target.section);
    if (!hasPattern(p)) card.rhythm = genRhythm(rng, card.target.track, 16, lerp(rng(), song.profile.dens, 0.3)).lanes;
    const hits = (hasPattern(p) ? p.lanes[0] : card.rhythm[0]).filter(isHit).length;
    const lo = card.target.track === 'bass' ? -7 : -3, hi = card.target.track === 'bass' ? 4 : 9;
    card.given = hasPattern(p) && p.notes.length && p.notes[0].s != null ? clone(p.notes) : genMelody(rng, Math.max(hits, 1), { lo, hi });
    while (card.given.length < hits) card.given.push(clone(card.given[card.given.length % Math.max(1, card.given.length)]));
  },
  commit(song, card, res) {
    const s = section(song, card.target.section), t = card.target.track;
    if (!hasPattern(s.patterns[t])) { const p = freshPattern(card.rhythm[0].length, 1); p.lanes = clone(card.rhythm); s.patterns[t] = p; }
    s.patterns[t].notes = clone(res.draft || card.given);
    delete s.patterns[t].given;
  },
});
task({
  id: 'bassline', name: 'Bassline', cat: 'pitch', kinds: ['make'], base: [2.5, 1.2, 0.4], makes: true, follows: ['chords'],
  targets: (song) => song.sections.filter((s) => s.chords).map((s) => ({ track: 'bass', section: s.id })),
  mode: (song, t) => (hasPattern(patternOf(song, 'bass', t.section)) ? 'reshape' : 'new'),
  gen(song, card, rng) {
    const p = patternOf(song, 'bass', card.target.section);
    if (!hasPattern(p)) card.rhythm = genRhythm(rng, 'bass', 16, lerp(rng(), song.profile.dens, 0.3)).lanes;
    const hits = (hasPattern(p) ? p.lanes[0] : card.rhythm[0]).filter(isHit).length;
    card.given = hasPattern(p) && p.notes.length && p.notes[0].c != null ? clone(p.notes) : genBassNotes(rng, Math.max(hits, 1));
  },
  commit(song, card, res) {
    const s = section(song, card.target.section);
    if (!hasPattern(s.patterns.bass)) { const p = freshPattern(card.rhythm[0].length, 1); p.lanes = clone(card.rhythm); s.patterns.bass = p; }
    s.patterns.bass.notes = clone(res.draft || card.given);
  },
});
task({
  id: 'ties', name: 'Ties', cat: 'pitch', kinds: ['shape'], base: [0.6, 1.2, 0.6], makes: false, follows: ['melody', 'bassline'],
  targets: (song) => pairs(song, PITCHED, (s, t) => patternHits(s.patterns[t]) >= 2), mode: () => 'reshape',
  gen(song, card) { card.given = patternOf(song, card.target.track, card.target.section).lanes[0].map((s) => (isHit(s) ? (s.slide ? 2 : s.tie ? 1 : 0) : null)); },
  commit(song, card, res) {
    const d = res.draft || card.given, l = patternOf(song, card.target.track, card.target.section).lanes[0];
    l.forEach((s, i) => { if (!isHit(s) || d[i] == null) return; delete s.tie; delete s.slide; if (d[i] === 1) s.tie = true; if (d[i] === 2) s.slide = true; });
  },
});
task({
  id: 'key', name: 'Key', cat: 'pitch', kinds: ['pick'], base: [1, 0.4, 0.2], makes: false,
  targets: () => [{}], mode: (song) => (song.set.key ? 'reshape' : 'new'),
  gen(song, card, rng) { card.options = offer(rng, song, genKey, 4); },
  commit(song, card, res) { const o = card.options[res.pick]; song.key = o.key; song.scale = o.scale; setDone(song, 'key'); learn(song, o.traits); },
});
/* variation: a new section from one that exists, by dropping elements
   (muting them: subtraction only ever happens as variation) or changing one */
const VAR_CHANGES = ['rhythm', 'notes', 'chords', 'none'];
task({
  id: 'variation', name: 'Variation', cat: 'structure', kinds: ['make'], base: [0.5, 3, 1], makes: true,
  targets: (song) => (song.sections.length < MAX_SECTIONS ? song.sections.filter(sectionHasMaterial).map((s) => ({ section: s.id })) : []),
  mode: () => 'new',
  gen(song, card, rng) {
    const s = section(song, card.target.section), live = TRACK_IDS.filter((t) => hasPattern(s.patterns[t]));
    const drops = {}; if (live.length > 1) for (const t of live) if (chance(rng, 0.3)) drops[t] = true;
    if (live.length && Object.keys(drops).length === live.length) delete drops[live[0]];
    const change = { what: pick(rng, VAR_CHANGES), track: pick(rng, live.length ? live : ['drums']), seed: Math.floor(rng() * 1e9) };
    card.given = { drops, change };
  },
  commit(song, card, res) {
    const d = res.draft || card.given, src = section(song, card.target.section);
    const id = SECTION_LETTERS[song.sections.length], s = clone(src); s.id = id;
    s.mutes = Object.assign({}, src.mutes); for (const t of Object.keys(d.drops || {})) if (d.drops[t]) s.mutes[t] = true;
    const ch = d.change || { what: 'none' }, rng = rngFrom(ch.seed || 1), p = s.patterns[ch.track];
    if (ch.what === 'rhythm' && hasPattern(p)) reshapePattern(p, genRhythm(rng, ch.track, p.len, rhythmDensity(p.lanes)).lanes);
    if (ch.what === 'notes' && hasPattern(p) && ch.track !== 'drums' && ch.track !== 'resample') p.notes = ch.track === 'bass' ? genBassNotes(rng, p.notes.length || 4) : genMelody(rng, p.notes.length || 4);
    if (ch.what === 'chords') s.chords = genProgression(rng, song).chords;
    song.sections.push(s);
    const at = song.order.lastIndexOf(src.id);
    song.order.splice(at < 0 ? song.order.length : at + 1, 0, id);
  },
});
task({
  id: 'order', name: 'Order', cat: 'structure', kinds: ['make'], base: [0.2, 2, 0.8], makes: false, follows: ['variation'],
  targets: (song) => (song.sections.length >= 2 ? [{}] : []), mode: (song) => (song.set.order ? 'reshape' : 'new'),
  gen(song, card) { card.given = song.order.slice(); },
  commit(song, card, res) {
    const o = (res.draft || card.given).filter((id) => section(song, id));
    song.order = o.length ? o : song.order; setDone(song, 'order');
  },
});
task({
  id: 'mutes', name: 'Mutes', cat: 'structure', kinds: ['shape'], base: [0.2, 2, 1], makes: false, follows: ['variation'],
  targets: (song) => (song.sections.length >= 2 ? [{}] : []), mode: () => 'reshape',
  gen(song, card) { card.given = Object.fromEntries(song.sections.map((s) => [s.id, Object.assign({}, s.mutes)])); },
  commit(song, card, res) { const d = res.draft || card.given; for (const s of song.sections) if (d[s.id]) s.mutes = Object.fromEntries(Object.entries(d[s.id]).filter(([, v]) => v)); },
});
task({
  id: 'lfo', name: 'LFO', cat: 'movement', kinds: ['make'], base: [0.5, 1.5, 1.2], makes: false,
  targets: (song) => tracksWithMaterial(song).map((t) => ({ track: t })),
  mode: (song, t) => (song.tracks[t.track].mods.length ? 'reshape' : 'new'),
  gen(song, card, rng) { const tr = song.tracks[card.target.track]; card.given = tr.mods.length && chance(rng, 0.5) ? clone(tr.mods[0]) : genLfo(rng, tr); },
  commit(song, card, res) {
    const tr = song.tracks[card.target.track], m = clone(res.draft || card.given);
    const at = tr.mods.findIndex((x) => x.param === m.param);
    if (at >= 0) tr.mods[at] = m; else if (tr.mods.length >= MAX_MODS) tr.mods[0] = m; else tr.mods.push(m);
  },
});
task({
  id: 'locks', name: 'Locks', cat: 'movement', kinds: ['make'], base: [0.5, 1.5, 1.2], makes: false, follows: ['rhythm'],
  targets: (song) => pairs(song, TRACK_IDS, hitPat), mode: () => 'new',
  gen(song, card, rng) {
    const tr = song.tracks[card.target.track], p = patternOf(song, card.target.track, card.target.section);
    card.param = pick(rng, LOCK_PARAMS[tr.sound.engine]);
    card.lane = tr.id === 'drums' ? weighted(rng, p.lanes.map((_, i) => i), p.lanes.map((l) => l.filter(isHit).length)) : 0;
    card.given = p.lanes[card.lane].map((s) => (isHit(s) ? (s.locks && s.locks[card.param] != null ? s.locks[card.param] : null) : undefined));
  },
  commit(song, card, res) {
    const d = res.draft || card.given, l = patternOf(song, card.target.track, card.target.section).lanes[card.lane];
    l.forEach((s, i) => { if (!isHit(s) || d[i] === undefined) return; if (d[i] == null) { if (s.locks) delete s.locks[card.param]; } else (s.locks = s.locks || {})[card.param] = clamp(d[i], 0, 1); });
  },
});
task({
  id: 'levels', name: 'Levels', cat: 'mix', kinds: ['shape'], base: [0.2, 0.8, 2.2], makes: false,
  targets: (song) => (tracksWithMaterial(song).length >= 2 ? [{}] : []), mode: (song) => (song.set.levels ? 'reshape' : 'new'),
  gen(song, card) { card.given = Object.fromEntries(TRACK_IDS.map((t) => [t, { level: song.tracks[t].level, pan: song.tracks[t].pan }])); },
  commit(song, card, res) { const d = res.draft || card.given; for (const t of TRACK_IDS) if (d[t]) { song.tracks[t].level = clamp(d[t].level, 0, 1); song.tracks[t].pan = clamp(d[t].pan, -1, 1); } setDone(song, 'levels'); },
});
task({
  id: 'tempo', name: 'Tempo', cat: 'song', kinds: ['pick'], base: [1, 0.4, 0.3], makes: false,
  targets: () => [{}], mode: (song) => (song.set.tempo ? 'reshape' : 'new'),
  gen(song, card, rng) { card.options = offer(rng, song, genTempo, 4).sort((a, b) => a.bpm - b.bpm); },
  commit(song, card, res) { const o = res.tap ? { bpm: clamp(Math.round(res.tap), 60, 200) } : card.options[res.pick]; song.tempo = o.bpm; setDone(song, 'tempo'); learn(song, { energy: clamp((o.bpm - 75) / 100, 0, 1) }); },
});
task({
  id: 'swing', name: 'Swing', cat: 'song', kinds: ['shape'], base: [0.5, 0.8, 0.6], makes: false,
  targets: (song) => (song.sections.some((s) => TRACK_IDS.some((t) => hitPat(s, t))) ? [{}] : []), mode: (song) => (song.set.swing ? 'reshape' : 'new'),
  gen(song, card) { card.given = song.swing; },
  commit(song, card, res) { song.swing = clamp(Math.round(res.draft ?? card.given), 50, 75); setDone(song, 'swing'); },
});
task({
  id: 'name', name: 'Name', cat: 'song', kinds: ['make'], base: [0, 0, 0], makes: false,
  targets: (song) => (tracksWithMaterial(song).length >= 2 ? [{}] : []), mode: (song) => (song.name ? 'reshape' : 'new'),
  gen(song, card, rng) { card.given = genName(rng); },
  commit(song, card, res) { song.name = String(res.draft || card.given).trim().slice(0, 40) || card.given; },
});
/* Judge: hear two versions, keep one. Subjects: a track's sound, a fill. */
task({
  id: 'judge', name: 'Keep', cat: 'judge', kinds: ['judge'], base: [0.4, 1.2, 1], makes: false, follows: ['design', 'sound', 'fill', 'kit'],
  targets(song) {
    const out = TRACK_IDS.filter((t) => t !== 'resample' && song.tracks[t].sound.chosen).map((t) => ({ track: t, subject: 'sound' }));
    for (const s of song.sections) for (const t of TRACK_IDS) if (s.patterns[t] && s.patterns[t].fill) out.push({ track: t, section: s.id, subject: 'fill' });
    return out;
  },
  mode: () => 'reshape',
  gen(song, card, rng) {
    const t = card.target;
    if (t.subject === 'sound') { const cur = song.tracks[t.track].sound; card.options = [{ sound: clone(cur) }, { sound: cur.engine === 'kit' ? mutateKit(rng, cur, 0.3) : mutateSynth(rng, cur, 0.3) }]; }
    else { const p = patternOf(song, t.track, t.section); const alt = genRhythm(rng, t.track, 16, 0.6 + rng() * 0.4).lanes; card.options = [{ fill: clone(p.fill) }, { fill: p.fill.map((l, k) => l.map((s, i) => (i >= 8 ? alt[k][i] : clone(s)))) }]; }
    if (chance(rng, 0.5)) card.options.reverse();
  },
  commit(song, card, res) {
    const o = card.options[res.pick], t = card.target;
    if (t.subject === 'sound') song.tracks[t.track].sound = Object.assign(clone(o.sound), { chosen: true });
    else patternOf(song, t.track, t.section).fill = clone(o.fill);
  },
});

/* ---------- drawing ---------- */
/* each task's own weight: phase blend, follow-on boost, Make->Pick/Judge,
   and Name's slow rise. Nothing is ever fully excluded by phase. */
function taskWeight(song, t, targets) {
  const p = progress(song);
  const phase = [(1 - p) ** 2, 2 * p * (1 - p), p * p];
  let w = 0.06 + t.base[0] * phase[0] + t.base[1] * phase[1] + t.base[2] * phase[2];
  if (t.id === 'name') w = 0.02 + 1.6 * p ** 3 * (song.name ? 0.25 : 1);
  else if (t.id === 'levels' && song.set.levels) w *= 0.6;
  const last = song.history[song.history.length - 1];
  if (last && t.follows.includes(last.task)) w *= 1.8;
  if (last && last.kind === 'make' && last.secs > 45 && (t.kinds.includes('pick') || t.kinds.includes('judge'))) w *= 1.3;
  if (t.makes && targets.some((x) => x.track && !trackHasMaterial(song, x.track))) w *= 1 + 1.5 * p;
  return w;
}
/* each target's weight: making leans toward empty tracks, more so as the song
   grows; material that was just made gets picked up again */
function targetWeight(song, t, x) {
  let w = 1;
  if (t.makes && x.track) w *= trackHasMaterial(song, x.track) ? 1 : 1 + 6 * progress(song);
  const last = song.history[song.history.length - 1];
  if (last && last.target && t.follows.includes(last.task)) {
    if (x.track && x.track === last.target.track) w *= 2;
    if (x.section && x.section === last.target.section) w *= 1.5;
  }
  if (x.section && !trackHasMaterial(song, x.track || 'drums') && x.section !== song.order[0]) w *= 0.7;
  return w;
}
/* the tasks that could be dealt right now, with their targets and weights */
function eligible(song) {
  const out = [];
  for (const t of TASK_LIST) {
    if (t.id === song.lastTask) continue; // never the task just dealt, whatever it targeted
    const targets = t.targets(song);
    if (!targets.length) continue;
    out.push({ task: t, targets, w: taskWeight(song, t, targets) });
  }
  return out;
}
/* deal the next card: seeded from the song, so a path replays exactly */
function deal(song, exclude) {
  const rng = rngFrom(nextSeed(song));
  let pool = eligible(song);
  if (exclude) pool = pool.filter((e) => e.task.id !== exclude);
  if (!pool.length) return null;
  const e = weighted(rng, pool, pool.map((x) => x.w));
  const target = weighted(rng, e.targets, e.targets.map((x) => targetWeight(song, e.task, x)));
  const mode = e.task.mode(song, target);
  const kind = e.task.kind ? e.task.kind(rng, mode) : pick(rng, e.task.kinds);
  const card = { n: song.cardsDone + song.history.filter((h) => h.passed).length, task: e.task.id, target, mode, kind, seed: nextSeed(song), started: null, secs: 0 };
  generate(song, card);
  song.current = card;
  song.lastTask = card.task;
  return card;
}
function generate(song, card) {
  for (const k of ['given', 'options', 'notes', 'rhythm', 'focus', 'param', 'lane']) delete card[k];
  TASKS[card.task].gen(song, card, rngFrom(card.seed));
}
const defaultResult = (card) => (card.options && card.kind !== 'make' && card.kind !== 'shape' ? { pick: 0 } : {});
/* finish the current card: write its one part of the song, earn helpers */
function complete(song, res) {
  const card = song.current;
  if (!card) return null;
  res = res || card.result || defaultResult(card);
  TASKS[card.task].commit(song, card, res);
  song.history.push({ task: card.task, cat: TASKS[card.task].cat, target: clone(card.target), kind: card.kind, mode: card.mode, secs: Math.round(card.secs || 0) });
  song.cardsDone++;
  if (song.cardsDone % HELPER_EVERY === 0) song.helpers++;
  song.current = null;
  if (!song.done && songComplete(song)) song.done = true;
  if (song.mode === 'run' && song.cardsDone >= song.run.total) song.ended = true;
  return card;
}
/* helpers belong to one song: spending one never touches another */
function pass(song) {
  if (!song.current || song.helpers < 1) return null;
  song.helpers--;
  const was = song.current.task;
  song.history.push({ task: was, cat: TASKS[was].cat, target: clone(song.current.target), kind: song.current.kind, mode: song.current.mode, passed: true });
  song.current = null;
  return deal(song, was);
}
function reroll(song) {
  if (!song.current || song.helpers < 1) return null;
  song.helpers--;
  song.current.seed = nextSeed(song);
  delete song.current.result; delete song.current.draft;
  generate(song, song.current);
  return song.current;
}

/* ---------- saving ---------- */
const serialize = (song) => JSON.stringify(song);
function deserialize(text) {
  const s = JSON.parse(text);
  if (!s || s.v !== 1) throw new Error('not a Mono song');
  for (const t of TRACK_IDS) if (!s.tracks[t]) s.tracks[t] = freshTrack(t);
  s.set = s.set || {};
  return s;
}

/* ==========================================================================
   Playback plan: the song (or one section) as a list of timed events. Both
   live playback and the offline render read the same plan, so the export
   is the song as heard. Each event carries its sound with locks and LFOs
   already applied (read once, at the strike).
   ========================================================================== */
const stepDur = (tempo) => 60 / tempo / 4;
const swingOffset = (i, swing, dur) => (i % 2 === 1 ? (swing - 50) / 50 * dur : 0);
function lfoValue(m, bars) {
  const rate = LFO_RATES[clamp(m.rate, 0, LFO_RATES.length - 1)], ph = bars * rate, f = ph - Math.floor(ph);
  switch (m.shape) {
    case 'tri': return 1 - 4 * Math.abs(f - 0.5);
    case 'saw': return 2 * f - 1;
    case 'square': return f < 0.5 ? 1 : -1;
    case 'random': { const x = Math.sin(Math.floor(ph) * 91.7 + 13.1) * 43758.5453; return 2 * (x - Math.floor(x)) - 1; }
    default: return Math.sin(2 * Math.PI * f);
  }
}
function soundAt(track, lane, locks, bars) {
  const s = track.sound;
  let P = s.engine === 'kit' ? Object.assign({ style: s.style }, s.voices[lane]) : Object.assign({}, s);
  if (locks) Object.assign(P, locks);
  for (const m of track.mods) if (P[m.param] != null) P[m.param] = clamp(P[m.param] + m.depth * 0.5 * lfoValue(m, bars), 0, 1);
  return P;
}
/* opts: {sections: [ids] (default the arrangement), loops, tracks, solo} */
function planSong(song, opts = {}) {
  const ids = opts.sections || song.order;
  const dur = stepDur(song.tempo), events = [];
  let t0 = 0, barsBefore = 0;
  for (const id of ids) {
    const s = section(song, id);
    if (!s) continue;
    for (const tid of TRACK_IDS) {
      if (opts.tracks && !opts.tracks.includes(tid)) continue;
      if (s.mutes[tid] && !opts.ignoreMutes) continue;
      const p = s.patterns[tid], tr = song.tracks[tid];
      if (!hasPattern(p)) continue;
      p.lanes.forEach((lane, li) => {
        let hitN = 0, open = null;
        for (let i = 0; i < SECTION_STEPS; i++) {
          const inFill = p.fill && i >= SECTION_STEPS - 16;
          const st = inFill ? p.fill[li] && p.fill[li][i % 16] : lane[i % p.len];
          const t = t0 + i * dur + swingOffset(i, song.swing, dur);
          if (st && st.r && open) { open.dur = t - open.t; open = null; continue; }
          if (!isHit(st)) continue;
          const bars = barsBefore + i / 16;
          const P = soundAt(tr, li, st.locks, bars);
          const ev = { t, track: tid, lane: li, v: st.v, P, dur: dur, tempo: song.tempo };
          if (tid === 'drums') { events.push(ev); continue; }
          const note = noteForHit(p, hitN++);
          if (tid === 'resample') { ev.slice = note && note.n != null ? note.n : hitN - 1; ev.dur = dur * 2; events.push(ev); continue; }
          const ch = chordAt(s, i), base = TRACK_BASE[tid] + 12 * (tr.sound.oct || 0);
          ev.midi = tid === 'chords' && (!note || note.c === 0 || note.c == null) ? chordMidi(song, ch, base) : [noteMidi(song, note || { c: 0 }, ch, base)];
          if (open && (st.tie || st.slide)) { open.dur = t - open.t; ev.legato = true; ev.slide = !!st.slide; }
          else if (open) open.dur = t - open.t;
          open = ev; events.push(ev);
        }
        if (open) open.dur = t0 + SECTION_STEPS * dur - open.t;
      });
    }
    t0 += SECTION_STEPS * dur; barsBefore += SECTION_BARS;
  }
  events.sort((a, b) => a.t - b.t);
  return { events, length: t0 };
}

/* ==========================================================================
   Engines (first build: compact voices to hear the loop; the ports of
   Tessera's synth, Pixy and Drumroll's drums and Orbital's chain replace
   these behind the same calls)
   ========================================================================== */
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const expMap = (v, lo, hi) => lo * Math.pow(hi / lo, clamp(v, 0, 1));
function noiseBuffer(ctx) {
  const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
  let x = 12345; for (let i = 0; i < d.length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; d[i] = x / 0x3fffffff - 1; }
  return b;
}
function driveCurve(amt) {
  const n = 1024, c = new Float32Array(n), k = 1 + amt * 30;
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  return c;
}
function crushCurve(bits) {
  const n = 2048, c = new Float32Array(n), q = Math.pow(2, bits);
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.round(x * q) / q; }
  return c;
}
function reverbIR(ctx, secs) {
  const len = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let x = 777 + ch; for (let i = 0; i < len; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; d[i] = (x / 0x3fffffff - 1) * Math.pow(1 - i / len, 3); } }
  return b;
}
/* one effect -> {input, output} */
function buildFx(ctx, fx, tempo) {
  const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  input.connect(dry); dry.connect(output); wet.connect(output);
  dry.gain.value = 1 - fx.mix * (fx.type === 'reverb' || fx.type === 'delay' || fx.type === 'echo' || fx.type === 'chorus' ? 0.4 : 1);
  wet.gain.value = fx.mix;
  let node;
  switch (fx.type) {
    case 'thin': node = ctx.createBiquadFilter(); node.type = 'highpass'; node.frequency.value = expMap(fx.a, 80, 2500); node.Q.value = 0.5 + fx.b * 4; break;
    case 'filter': node = ctx.createBiquadFilter(); node.type = fx.b > 0.5 ? 'bandpass' : 'lowpass'; node.frequency.value = expMap(fx.a, 200, 12000); node.Q.value = 0.7 + fx.b * 8; break;
    case 'crush': node = ctx.createWaveShaper(); node.curve = crushCurve(Math.round(lerp(8, 2, fx.a))); break;
    case 'drive': node = ctx.createWaveShaper(); node.curve = driveCurve(fx.a); node.oversample = '2x'; break;
    case 'reverb': node = ctx.createConvolver(); node.buffer = reverbIR(ctx, 0.6 + fx.a * 3.5); break;
    case 'chorus': { node = ctx.createDelay(0.05); node.delayTime.value = 0.012 + fx.b * 0.01; const lfo = ctx.createOscillator(), g = ctx.createGain(); lfo.frequency.value = 0.3 + fx.a * 3; g.gain.value = 0.004; lfo.connect(g); g.connect(node.delayTime); lfo.start(); break; }
    default: { // delay and echo: tempo-synced feedback; echo darkens each repeat
      node = ctx.createDelay(4); const beats = [0.25, 0.5, 0.75, 1, 1.5][Math.floor(fx.b * 4.99)];
      node.delayTime.value = beats * 60 / tempo;
      const fb = ctx.createGain(); fb.gain.value = 0.2 + fx.a * 0.6;
      if (fx.type === 'echo') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200; node.connect(lp); lp.connect(fb); } else node.connect(fb);
      fb.connect(node);
    }
  }
  input.connect(node); node.connect(wet);
  return { input, output };
}
/* the song's audio graph: a channel per track (fx chain, pan, level) into a
   master bus. opts.only: one track sounds (stems) but every hit is planned */
class Engine {
  constructor(ctx, song, opts = {}) {
    this.ctx = ctx; this.opts = opts; this.noise = noiseBuffer(ctx);
    this.master = ctx.createGain(); this.master.gain.value = 0.8;
    if (opts.dry) this.master.connect(ctx.destination);
    else { const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -10; comp.ratio.value = 4; this.master.connect(comp); comp.connect(ctx.destination); }
    this.samples = opts.samples || {};
    this.rebuild(song);
  }
  rebuild(song) {
    const ctx = this.ctx;
    if (this.chans) for (const c of Object.values(this.chans)) { try { c.out.disconnect(); } catch (e) { /* gone */ } }
    this.chans = {};
    for (const id of TRACK_IDS) {
      const tr = song.tracks[id], input = ctx.createGain();
      let head = input;
      for (const fx of tr.fx) { const f = buildFx(ctx, fx, song.tempo); head.connect(f.input); head = f.output; }
      const pan = ctx.createStereoPanner(); pan.pan.value = tr.pan;
      const out = ctx.createGain(); out.gain.value = this.opts.only && this.opts.only !== id ? 0 : tr.level;
      head.connect(pan); pan.connect(out); out.connect(this.master);
      this.chans[id] = { input, out, pan };
    }
  }
  set(id, level, pan) { const c = this.chans[id]; if (!c) return; c.out.gain.value = level; c.pan.pan.value = pan; }
  play(ev, t) {
    const dest = this.chans[ev.track].input;
    if (ev.track === 'drums') return playDrum(this.ctx, dest, this.noise, ev.lane, ev.P, ev.v, t);
    if (ev.track === 'resample') return playSlice(this.ctx, dest, this.samples.resample, ev, t);
    for (const m of ev.midi) playSynth(this.ctx, dest, this.noise, ev.P, m, ev.v * (ev.midi.length > 1 ? 0.45 : 1), t, ev.dur, ev);
  }
}
function playSynth(ctx, out, noise, P, midi, vel, t, dur, ev) {
  const f = midiHz(midi), atk = 0.002 + P.atk * 1.2, dec = 0.03 + P.dec * 1.5, rel = 0.02 + P.rel * 2;
  const g = ctx.createGain(), filt = ctx.createBiquadFilter(), amp = ctx.createGain();
  filt.type = 'lowpass'; filt.Q.value = 0.5 + P.res * 14;
  const cut = expMap(P.cutoff, 120, 14000), peak = Math.min(18000, cut * (1 + P.fenv * 8));
  filt.frequency.setValueAtTime(peak, t); filt.frequency.setTargetAtTime(cut, t + atk, dec / 3);
  const voices = Math.max(1, P.voices | 0), oscs = [];
  for (let k = 0; k < voices; k++) {
    const o = ctx.createOscillator();
    o.type = { saw: 'sawtooth', square: 'square', tri: 'triangle', sine: 'sine', pulse: 'square', fm: 'sine' }[P.osc] || 'sawtooth';
    const spread = voices > 1 ? (k / (voices - 1) - 0.5) * P.detune * 50 : 0;
    o.frequency.setValueAtTime(f, t); o.detune.setValueAtTime(spread, t);
    if (P.osc === 'fm') { const m = ctx.createOscillator(), mg = ctx.createGain(); m.frequency.value = f * 2; mg.gain.value = f * (0.5 + P.fenv * 3); m.connect(mg); mg.connect(o.frequency); m.start(t); m.stop(t + dur + rel + 0.1); }
    if (P.tape > 0) { const w = ctx.createOscillator(), wg = ctx.createGain(); w.frequency.value = 0.6 + P.tape * 3; wg.gain.value = P.tape * 25; w.connect(wg); wg.connect(o.detune); w.start(t); w.stop(t + dur + rel + 0.1); }
    o.connect(g); oscs.push(o);
  }
  if (P.sub > 0) { const s = ctx.createOscillator(), sg = ctx.createGain(); s.type = 'sine'; s.frequency.value = f / 2; sg.gain.value = P.sub; s.connect(sg); sg.connect(amp); oscs.push(s); }
  g.gain.value = 0.35 / Math.sqrt(voices);
  if (P.drive > 0.02) { const ws = ctx.createWaveShaper(); ws.curve = driveCurve(P.drive); g.connect(ws); ws.connect(filt); } else g.connect(filt);
  if (P.wobble > 0) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = (ev && ev.tempo ? ev.tempo : 120) / 60 * P.wobRate / 2; lg.gain.value = cut * P.wobble * 2; l.connect(lg); lg.connect(filt.frequency); l.start(t); l.stop(t + dur + rel + 0.1); }
  filt.connect(amp); amp.connect(out);
  const lvl = vel * 0.9, sus = lvl * P.sus;
  amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(lvl, t + atk); amp.gain.setTargetAtTime(sus, t + atk, dec / 3);
  const end = t + Math.max(dur, atk + 0.01);
  amp.gain.setTargetAtTime(0, end, rel / 4);
  for (const o of oscs) { o.start(t); o.stop(end + rel + 0.05); }
}
/* five drum voices; the kit's style runs dusty (dark, soft) to glossy */
function playDrum(ctx, out, noise, lane, P, vel, t) {
  const g = ctx.createGain(); g.connect(out);
  const dec = 0.04 + P.decay * (lane === 0 ? 0.9 : lane === 3 ? 0.8 : 0.4), tone = P.tone, tune = Math.pow(2, (P.tune - 0.5) * 1.5);
  let head = g;
  if (P.drive > 0.1) { const ws = ctx.createWaveShaper(); ws.curve = driveCurve(P.drive * 0.6); ws.connect(g); head = ws; }
  const env = (node, lvl, d) => { const a = ctx.createGain(); a.gain.setValueAtTime(lvl * vel, t); a.gain.exponentialRampToValueAtTime(0.0005, t + d); node.connect(a); a.connect(head); return a; };
  const nz = (f1, type, q) => { const s = ctx.createBufferSource(); s.buffer = noise; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = f1; f.Q.value = q || 0.7; s.connect(f); s.start(t, Math.random() * 0.5); s.stop(t + 1.2); return f; };
  if (lane === 0) {
    const o = ctx.createOscillator(); o.type = 'sine';
    const f = 48 * tune; o.frequency.setValueAtTime(f * (3 + tone * 4), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.03 + (1 - tone) * 0.04);
    env(o, 1, dec + 0.1); o.start(t); o.stop(t + dec + 0.2);
    env(nz(3000 + tone * 4000, 'highpass'), 0.15 * tone, 0.01);
  } else if (lane === 1) {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(190 * tune, t); o.frequency.exponentialRampToValueAtTime(150 * tune, t + 0.05);
    env(o, 0.6, 0.08 + dec * 0.3); o.start(t); o.stop(t + 0.4);
    env(nz(1200 + tone * 5000, tone > 0.5 ? 'highpass' : 'bandpass', 0.8), 0.7, dec);
  } else if (lane === 2 || lane === 3) {
    env(nz(6000 + tone * 4000, 'highpass', 0.9), lane === 2 ? 0.45 : 0.4, lane === 2 ? 0.02 + dec * 0.12 : 0.12 + dec * 0.8);
  } else {
    const o = ctx.createOscillator(); o.type = tone > 0.5 ? 'square' : 'sine'; o.frequency.setValueAtTime(320 * tune * (1 + tone), t); o.frequency.exponentialRampToValueAtTime(260 * tune, t + 0.06);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 800 + tone * 2400; o.connect(f);
    env(f, 0.7, 0.05 + dec * 0.25); o.start(t); o.stop(t + 0.5);
  }
}
/* the Resample track's sampler: plays one slice of the bounced buffer */
function playSlice(ctx, out, buf, ev, t) {
  if (!buf) return;
  const P = ev.P, n = Math.max(1, P.slices | 0), len = buf.duration / n, k = ((ev.slice | 0) % n + n) % n;
  const src = ctx.createBufferSource(); src.buffer = P.reverse && buf.rev ? buf.rev : buf;
  src.playbackRate.value = Math.pow(2, ((P.pitch || 0) + ((P.tune != null ? P.tune : 0.5) - 0.5) * 0) / 12);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = expMap(P.tone, 300, 18000);
  const g = ctx.createGain(), hold = Math.max(0.03, ev.dur * 2 * P.gate);
  g.gain.setValueAtTime(ev.v, t); g.gain.setTargetAtTime(0, t + hold, 0.02);
  src.connect(lp); lp.connect(g); g.connect(out);
  const at = (P.reverse ? n - 1 - k : k) * len;
  src.start(t, at, Math.min(len, hold + 0.1));
}

/* ---------- export ---------- */
function encodeWav(channels, sampleRate) {
  const nch = channels.length, n = channels[0].length, buf = new ArrayBuffer(44 + n * 2 * nch), v = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2 * nch, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2 * nch, true); v.setUint16(32, 2 * nch, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2 * nch, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) { v.setInt16(o, Math.round(clamp(channels[c][i], -1, 1) * 32767), true); o += 2; }
  return new Uint8Array(buf);
}
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
/* files: [{name, data: Uint8Array}] -> one zip (method 0, stored) */
function zipStore(files) {
  const enc = (s) => new TextEncoder().encode(s), parts = [], central = [];
  let off = 0;
  const u16 = (a, v) => a.push(v & 255, (v >>> 8) & 255), u32 = (a, v) => a.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
  for (const f of files) {
    const name = enc(f.name), crc = crc32(f.data), h = [];
    u32(h, 0x04034b50); u16(h, 20); u16(h, 0x0800); u16(h, 0); u16(h, 0); u16(h, 0x21);
    u32(h, crc); u32(h, f.data.length); u32(h, f.data.length); u16(h, name.length); u16(h, 0); h.push(...name);
    parts.push(new Uint8Array(h), f.data);
    const c = [];
    u32(c, 0x02014b50); u16(c, 20); u16(c, 20); u16(c, 0x0800); u16(c, 0); u16(c, 0); u16(c, 0x21);
    u32(c, crc); u32(c, f.data.length); u32(c, f.data.length); u16(c, name.length); u16(c, 0); u16(c, 0); u16(c, 0); u16(c, 0); u32(c, 0); u32(c, off);
    c.push(...name); central.push(new Uint8Array(c));
    off += h.length + f.data.length;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0), e = [];
  u32(e, 0x06054b50); u16(e, 0); u16(e, 0); u16(e, files.length); u16(e, files.length); u32(e, cdSize); u32(e, off); u16(e, 0);
  const all = [...parts, ...central, new Uint8Array(e)], out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}



// --- Node export (stripped by build.py) ---
if (typeof module !== "undefined") module.exports = {
  clamp, lerp, clone, mulberry, nextSeed, rngFrom, weighted,
  NOTE_NAMES, SCALES, SCALE_NAMES, SCALE_BRIGHT, SHAPES, SHAPE_LABEL, ROMAN, degreeMidi, chordDegrees, chordMidi, chordAt, noteMidi, chordName, DEFAULT_CHORD,
  TRACK_IDS, PITCHED, TRACK_NAMES, TRACK_BASE, SECTION_BARS, SECTION_STEPS, MAX_SECTIONS, DRUM_LANES, HELPER_EVERY, RUN_CARDS, RUN_SECS, MAX_FX, MAX_MODS,
  isHit, freshPattern, patternHits, hasPattern, defaultSynth, defaultKit, defaultSampler, freshTrack, freshSection, newSong, section, patternOf,
  trackHasMaterial, tracksWithMaterial, sectionHasMaterial, songComplete, progress, TRAITS, learn, offer,
  SYNTH_PARAMS, LOCK_PARAMS, OSCS, genSynth, synthTraits, mutateSynth, genKit, kitTraits, mutateKit, genRhythm, rhythmDensity, genMelody, genBassNotes, genProgression, genKey, genTempo,
  FX_TYPES, genFx, LFO_SHAPES, LFO_RATES, genLfo, genName,
  reshapeLane, reshapePattern, noteForHit,
  CATS, TASKS, TASK_LIST, targetKey, taskWeight, targetWeight, eligible, deal, generate, defaultResult, complete, pass, reroll, serialize, deserialize,
  stepDur, swingOffset, lfoValue, soundAt, planSong, midiHz, Engine, buildFx, playSynth, playDrum, playSlice, encodeWav, crc32, zipStore,
};

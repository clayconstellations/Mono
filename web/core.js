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
const TRACK_BASE = { bass: 24, chords: 48, lead: 72, resample: 60 };
const SECTION_BARS = 4;
const SECTION_STEPS = SECTION_BARS * 16;
const MAX_SECTIONS = 6;
const SECTION_LETTERS = 'ABCDEF';
const DRUM_LANES = ['kick', 'snare', 'hat', 'open', 'perc'];
const HELPER_EVERY = 4, HELPER_START = 2;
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
/* the bass is a 303-style voice: one oscillator, a resonant low-pass with
   its own decaying envelope, accents and slides */
const defaultAcid = () => ({ engine: 'acid', chosen: false, wave: 'saw', cutoff: 0.35, res: 0.7, env: 0.55, dec: 0.4, accent: 0.6, oct: 0 });
const ACID_KNOBS = ['cutoff', 'res', 'env', 'dec', 'accent'];
const BASS_DEGREES = 18; // the step sequencer's range: two and a half octaves of the scale
const defaultSampler = () => ({ engine: 'sampler', chosen: false, src: null, slices: 8, pitch: 0, reverse: false, gate: 0.8, tone: 0.7 });
function freshTrack(id) {
  return {
    id, role: id,
    sound: id === 'drums' ? defaultKit() : id === 'bass' ? defaultAcid() : id === 'resample' ? defaultSampler() : defaultSynth(id),
    fx: [], level: 0.8, pan: 0, width: 0.5, sends: {}, mods: [],
  };
}
function freshSection(id) {
  return { id, chords: null, patterns: Object.fromEntries(TRACK_IDS.map((t) => [t, null])), mutes: {}, alt: null };
}
function newSong(seed, mode = 'open') {
  seed = (seed >>> 0) || 1;
  return {
    v: 3, seed, rng: seed | 0, plan: buildPlan(mulberry(seed ^ 0x5bd1e995)),
    tempo: 110, swing: 50, key: 9, scale: 'minor', name: '',
    master: [], tracks: Object.fromEntries(TRACK_IDS.map((t) => [t, freshTrack(t)])),
    sections: [freshSection('A')], order: ['A'],
    history: [], current: null, lastTask: null,
    cardsDone: 0, helpers: HELPER_START, mode,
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
const LOCK_PARAMS = { acid: ['cutoff', 'cutoff', 'res', 'env', 'dec'], synth: ['cutoff', 'res', 'drive', 'dec', 'fenv'], kit: ['tune', 'decay', 'tone', 'drive'], sampler: ['pitch', 'tone', 'gate'] };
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
/* acid: a 303 patch, a four-on-the-floor beat, a 16-step line */
function genAcid(rng) {
  return { engine: 'acid', chosen: true, wave: chance(rng, 0.65) ? 'saw' : 'square', cutoff: 0.15 + rng() * 0.45, res: 0.45 + rng() * 0.5, env: 0.3 + rng() * 0.65, dec: 0.15 + rng() * 0.6, accent: 0.4 + rng() * 0.55, oct: 0 };
}
const acidTraits = (a) => ({ bright: clamp(a.cutoff * 0.6 + a.env * 0.4, 0, 1), energy: clamp(a.res * 0.5 + a.accent * 0.5, 0, 1) });
function genAcidBeat(rng, len, dens) {
  const lanes = DRUM_LANES.map(() => Array(len).fill(null));
  const hat = pick(rng, ['off', 'off', 'eighths', 'sixteenths']), clap = chance(rng, 0.8), busy = dens > 0.55;
  for (let i = 0; i < len; i++) {
    const b = i % 16;
    if (b % 4 === 0) lanes[0][i] = { v: 0.95 };
    else if (busy && (b === 14 || b === 7) && chance(rng, 0.25)) lanes[0][i] = { v: 0.7 };
    if (clap && (b === 4 || b === 12)) lanes[1][i] = { v: 0.9 };
    if (b % 4 === 2) lanes[chance(rng, 0.75) ? 3 : 2][i] = { v: 0.8 };
    else if (hat === 'sixteenths' || (hat === 'eighths' && b % 2 === 0)) lanes[2][i] = { v: b % 4 === 0 ? 0.5 : 0.65 };
    if (b % 4 !== 0 && chance(rng, dens * 0.18)) lanes[4][i] = { v: 0.7 };
  }
  return lanes;
}
/* cells for the bass step sequencer: each step is a note {v, n: {s}} or off {r: 1} */
function genAcidLine(rng, dens) {
  const home = 7, near = [0, 0, 0, 2, 4, 6, -1, 3, 7, 7, -7], cells = [];
  let cur = home;
  for (let i = 0; i < 16; i++) {
    if (i > 0 && !chance(rng, 0.45 + dens * 0.5)) { cells.push({ r: 1 }); continue; }
    cur = chance(rng, 0.55) ? home + pick(rng, near) : clamp(cur + rint(rng, -2, 2), 0, BASS_DEGREES - 1);
    cells.push({ v: 0.7, n: { s: clamp(cur, 0, BASS_DEGREES - 1) } });
  }
  return cells;
}
function genKey(rng) {
  const scale = pick(rng, Object.keys(SCALES)), key = rint(rng, 0, 11);
  return { key, scale, traits: { bright: SCALE_BRIGHT[scale] } };
}
function genTempo(rng) {
  const bpm = Math.round(118 + rng() * 26);
  return { bpm, traits: { energy: (bpm - 118) / 26 } };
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
   Mono is a track starter: every song has the same fixed plan of points
   (song.plan), each dealt once, in a random but sensible order. A point is
   {task, target, state: todo | done | skipped}. A task has: id, name, cat,
   kinds, ready(song, target) -> can it be dealt now, optional resolve (fill
   in the section at deal time), mode -> new | reshape, optional kind,
   gen(song, card, rng) -> card.given / card.options, commit(song, card,
   result). commit is the only place a card writes the song.
   ========================================================================== */
const CATS = ['sound', 'rhythm', 'pitch', 'structure', 'movement', 'mix', 'song'];
const LIVE = ['drums', 'bass']; // an acid track: a drum machine and a 303
const PLAN_SECTIONS = ['A', 'B', 'C'];
const MATERIAL = [['beat', 'drums'], ['bassline', 'bass'], ['accents', 'bass'], ['slides', 'bass']];
const MATERIAL_TASKS = MATERIAL.map((m) => m[0]);
const TASKS = {};
const TASK_LIST = [];
function task(def) { TASKS[def.id] = def; TASK_LIST.push(def); }
const targetKey = (t) => [t.track, t.section].filter(Boolean).join('@') || 'song';
const setDone = (song, k) => { song.set[k] = true; };
function buildPlan() {
  const pts = [], add = (task, target = {}) => pts.push({ task, target, state: 'todo' });
  add('tempo'); add('key'); add('swing');
  for (const d of ['kick', 'snare', 'hats', 'perc']) add(d, { track: 'drums' });
  add('bass', { track: 'bass' });
  for (const s of PLAN_SECTIONS) {
    for (const [id, track] of MATERIAL) add(id, { track, section: s });
    add('variation', { section: s }); add('fill', { track: 'drums', section: s });
  }
  add('drive', { track: 'bass' }); add('dynamics', { track: 'drums' }); add('locks', { track: 'bass' }); add('lfo', { track: 'bass' });
  add('levels'); add('order'); add('name');
  return pts;
}
/* a section's parts are settled when each of its part cards has been played, or can't be (no notes to accent) */
function materialSettled(song, s) {
  if (!section(song, s)) return false;
  const pts = song.plan.filter((p) => p.target.section === s && MATERIAL_TASKS.includes(p.task));
  const core = pts.filter((p) => p.task === 'beat' || p.task === 'bassline');
  if (core.some((p) => p.state === 'todo')) return false;
  return pts.every((p) => p.state !== 'todo' || !TASKS[p.task].ready(song, p.target));
}
/* swing only matters once something plays on the off 16ths */
const swingable = (song) => song.sections.some((s) => LIVE.some((t) => { const p = s.patterns[t]; return !!p && p.lanes.some((l) => l.filter((x, i) => isHit(x) && i % 2 === 1).length >= 3); }));
/* the clips the arrangement is built from: each section and, once made, its variation */
const clips = (song) => song.sections.flatMap((s) => (s.alt ? [s.id, s.id + "'"] : [s.id]));
/* points that name a track but not a section pick one when dealt: where the
   player just was if it qualifies, else any section that does */
function resolveSection(song, target, rng, test) {
  const ok = song.sections.filter((s) => test(s.patterns[target.track])).map((s) => s.id);
  const last = [...song.history].reverse().find((h) => h.target && h.target.section);
  target.section = last && ok.includes(last.target.section) ? last.target.section : pick(rng, ok);
  return target;
}
const anySection = (song, track, test) => song.sections.some((s) => test(s.patterns[track]));

/* ---------- song ---------- */
task({
  id: 'tempo', name: 'Tempo', cat: 'song', kinds: ['pick'], ready: () => true, mode: () => 'new',
  gen(song, card, rng) { card.options = offer(rng, song, genTempo, 2).sort((a, b) => a.bpm - b.bpm); },
  commit(song, card, res) {
    if (res.tap == null && res.pick == null) return;
    const o = res.tap ? { bpm: clamp(Math.round(res.tap), 60, 200) } : card.options[res.pick]; song.tempo = o.bpm; learn(song, { energy: clamp((o.bpm - 75) / 100, 0, 1) });
  },
});
task({
  id: 'key', name: 'Key', cat: 'pitch', kinds: ['pick'], ready: () => true, mode: () => 'new',
  gen(song, card, rng) { card.options = offer(rng, song, genKey, 4); },
  commit(song, card, res) { if (res.pick == null) return; const o = card.options[res.pick]; song.key = o.key; song.scale = o.scale; learn(song, o.traits); },
});
task({
  id: 'swing', name: 'Swing', cat: 'song', kinds: ['shape'], ready: (song) => swingable(song), mode: () => 'new',
  gen(song, card, rng) { card.given = song.swing; card.idea = 52 + Math.floor(rng() * 16); },
  commit(song, card, res) { song.swing = clamp(Math.round(res.draft ?? card.given), 50, 75); },
});
task({
  id: 'name', name: 'Name', cat: 'song', kinds: ['make'], ready: (song) => tracksWithMaterial(song).length >= 2, mode: () => 'new',
  gen(song, card, rng) { card.given = song.name || ''; card.idea = genName(rng); },
  commit(song, card, res) { song.name = String(res.draft ?? card.given).trim().slice(0, 40); },
});

/* ---------- sound ---------- */
/* one card per drum (hats: closed and open together), each with that
   drum's own knobs */
const DRUM_CARDS = { kick: [0], snare: [1], hats: [2, 3], perc: [4] };
for (const [id, lanes] of Object.entries(DRUM_CARDS)) task({
  id, name: id[0].toUpperCase() + id.slice(1), cat: 'sound', kinds: ['shape'], lanes, ready: () => true,
  mode: (song) => (song.set[id] ? 'reshape' : 'new'),
  gen(song, card, rng) { const kit = song.tracks.drums.sound, fresh = genKit(rng); card.given = clone(kit.voices[lanes[0]]); card.idea = clone(fresh.voices[lanes[0]]); },
  commit(song, card, res) {
    const d = res.draft || card.given, kit = song.tracks.drums.sound;
    for (const l of lanes) kit.voices[l] = clone(d); // the hats share one set of settings
    kit.chosen = true; setDone(song, id);
    learn(song, { bright: d.tone, energy: d.drive });
  },
});
task({
  id: 'bass', name: 'Bass', cat: 'sound', kinds: ['shape'], ready: () => true, mode: (song) => (song.tracks.bass.sound.chosen ? 'reshape' : 'new'),
  gen(song, card, rng) { card.given = clone(song.tracks.bass.sound); card.idea = Object.assign(genAcid(rng), { oct: card.given.oct || 0 }); },
  commit(song, card, res) { const a = clone(res.draft || card.given); a.engine = 'acid'; a.chosen = true; song.tracks.bass.sound = a; learn(song, acidTraits(a)); },
});
/* the one effect: drive on the bass. It opens off (mix 0). */
task({
  id: 'drive', name: 'Drive', cat: 'sound', kinds: ['shape'], ready: (song, t) => trackHasMaterial(song, t.track), mode: () => 'new',
  gen(song, card, rng) {
    const cur = song.tracks[card.target.track].fx.find((f) => f.type === 'drive');
    card.given = cur ? clone(cur) : { type: 'drive', a: 0.5, b: 0.5, mix: 0 };
    card.idea = { type: 'drive', a: 0.35 + rng() * 0.6, b: 0.5, mix: 0.4 + rng() * 0.6 };
  },
  commit(song, card, res) {
    const tr = song.tracks[card.target.track], d = clone(res.draft || card.given);
    tr.fx = tr.fx.filter((f) => f.type !== 'drive');
    if (d.mix > 0.005) tr.fx.push({ type: 'drive', a: clamp(d.a, 0, 1), b: 0.5, mix: clamp(d.mix, 0, 1) });
  },
});

/* ---------- rhythm ---------- */
const lanesOrNull = (song, t) => { const p = patternOf(song, t.track, t.section); return hasPattern(p) ? p : null; };
function writeLanes(song, t, lanes, notes) {
  const s = section(song, t.section);
  if (!lanes.some((l) => l.some(isHit))) { if (!s.patterns[t.track]) return; }
  if (s.patterns[t.track]) reshapePattern(s.patterns[t.track], lanes);
  else { const p = freshPattern(lanes[0].length, lanes.length); p.lanes = lanes; p.notes = notes || []; s.patterns[t.track] = p; }
  delete s.patterns[t.track].given;
}
task({
  id: 'beat', name: 'Beat', cat: 'rhythm', kinds: ['make', 'shape'], ready: (song, t) => !!section(song, t.section),
  mode: (song, t) => (lanesOrNull(song, t) ? 'reshape' : 'new'),
  kind: (rng, mode) => (mode === 'reshape' ? 'shape' : chance(rng, 0.4) ? 'make' : 'shape'),
  gen(song, card, rng) {
    const p = lanesOrNull(song, card.target);
    const len = p ? p.len : pick(rng, [16, 16, 32]);
    card.given = p ? clone(p.lanes) : DRUM_LANES.map(() => Array(len).fill(null));
    card.idea = genAcidBeat(rng, len, lerp(rng(), song.profile.dens, 0.4));
  },
  commit(song, card, res) { const lanes = clone(res.draft || card.given); writeLanes(song, card.target, lanes); learn(song, { dens: rhythmDensity(lanes) }); },
});
task({
  id: 'fill', name: 'Fill', cat: 'rhythm', kinds: ['make'],
  ready: (song, t) => !!lanesOrNull(song, t) && song.plan.some((p) => p.task === 'beat' && p.target.section === t.section && p.state !== 'todo'),
  mode: (song, t) => (patternOf(song, t.track, t.section).fill ? 'reshape' : 'new'),
  gen(song, card, rng) {
    const p = patternOf(song, card.target.track, card.target.section);
    const last = p.lanes.map((l) => clone(l.slice(l.length - 16)));
    const busy = genRhythm(rng, 'drums', 16, 0.75 + rng() * 0.25).lanes;
    card.given = p.fill ? clone(p.fill) : last; // the last bar as it is: no fill yet
    card.idea = last.map((l, k) => l.map((s, i) => (i >= 8 && chance(rng, 0.7) ? busy[k][i] : clone(s))));
  },
  commit(song, card, res) { patternOf(song, card.target.track, card.target.section).fill = clone(res.draft || card.given); },
});
/* how hard each drum hits */
task({
  id: 'dynamics', name: 'Dynamics', cat: 'rhythm', kinds: ['shape'], ready: (song, t) => anySection(song, t.track, hasPattern),
  resolve: (song, t, rng) => resolveSection(song, t, rng, hasPattern), mode: () => 'reshape',
  gen(song, card, rng) { card.given = patternOf(song, card.target.track, card.target.section).lanes.map((l) => l.map((s) => (isHit(s) ? s.v : null))); card.idea = card.given.map((l) => l.map((v, i) => (v == null ? null : clamp((i % 4 === 0 ? 0.75 : 0.35) + rng() * 0.3, 0.05, 1)))); },
  commit(song, card, res) {
    const vs = res.draft || card.given, p = patternOf(song, card.target.track, card.target.section);
    p.lanes.forEach((l, k) => l.forEach((s, i) => { if (isHit(s) && vs[k] && vs[k][i] != null) s.v = clamp(vs[k][i], 0.05, 1); }));
  },
});

/* ---------- the bass line ---------- */
/* The bassline card is a step sequencer: sixteen steps, each a note on a
   scale degree (0 .. BASS_DEGREES - 1 above the key's low root) or off.
   Its draft is a cell per step: {v, n: {s}, tie?, locks?} or {r: 1}.
   Accents and slides are cards of their own, per step that has a note. */
const ACCENT_V = 1, PLAIN_V = 0.7;
const isAccent = (st) => isHit(st) && st.v >= 0.95;
const lanesOrNull2 = (song, t) => { const p = patternOf(song, t.track, t.section); return hasPattern(p) ? p : null; };
function patternCells(song, p) {
  let k = 0;
  return p.lanes[0].slice(0, 16).map((st) => {
    if (!isHit(st)) return { r: 1 };
    const n = noteForHit(p, k++) || { s: 7 };
    return Object.assign(clone(st), { n: { s: clamp(n.s != null ? n.s : 7, 0, BASS_DEGREES - 1) } });
  });
}
const blankCells = () => Array.from({ length: 16 }, () => ({ r: 1 }));
function writeCells(song, t, cells) {
  const s = section(song, t.section);
  if (!cells.some(isHit)) { s.patterns[t.track] = null; return; }
  const p = s.patterns[t.track] || freshPattern(16, 1);
  p.len = 16;
  p.lanes = [cells.map((c) => { if (!isHit(c)) return { r: 1 }; const o = clone(c); delete o.n; return o; })];
  p.notes = cells.filter(isHit).map((c) => ({ s: clamp(Math.round(c.n.s), 0, BASS_DEGREES - 1) }));
  s.patterns[t.track] = p;
}
const keySettled = (song) => song.plan.every((p) => p.task !== 'key' || p.state !== 'todo');
task({
  id: 'bassline', name: 'Bassline', cat: 'pitch', kinds: ['shape'],
  ready: (song, t) => !!section(song, t.section) && keySettled(song), // the key comes before any notes
  mode: (song, t) => (lanesOrNull2(song, t) ? 'reshape' : 'new'),
  gen(song, card, rng) {
    const p = lanesOrNull2(song, card.target);
    card.given = p ? patternCells(song, p) : blankCells(); // what's there stays as it is
    card.idea = genAcidLine(rng, lerp(rng(), song.profile.dens, 0.3));
  },
  commit(song, card, res) { writeCells(song, card.target, clone(res.draft || card.given)); },
});
/* one value per step: null where there is no note, else 0 or 1 */
const stepFlags = (p, test) => p.lanes[0].slice(0, 16).map((st) => (isHit(st) ? (test(st) ? 1 : 0) : null));
const hasNotes = (n) => (p) => patternHits(p) >= n;
task({
  id: 'accents', name: 'Accents', cat: 'pitch', kinds: ['shape'], ready: (song, t) => !!lanesOrNull2(song, t), mode: () => 'reshape',
  gen(song, card, rng) { card.given = stepFlags(patternOf(song, 'bass', card.target.section), isAccent); card.idea = card.given.map((v) => (v == null ? null : chance(rng, 0.3) ? 1 : 0)); },
  commit(song, card, res) {
    const d = res.draft || card.given;
    patternOf(song, 'bass', card.target.section).lanes[0].forEach((st, i) => { if (isHit(st) && d[i] != null) st.v = d[i] ? ACCENT_V : PLAIN_V; });
  },
});
/* a slide carries the note before it into this one without a new strike */
task({
  id: 'slides', name: 'Slides', cat: 'pitch', kinds: ['shape'], ready: (song, t) => hasNotes(2)(patternOf(song, t.track, t.section)), mode: () => 'reshape',
  gen(song, card, rng) {
    card.given = stepFlags(patternOf(song, 'bass', card.target.section), (st) => !!st.tie);
    card.idea = card.given.map((v, i) => (v == null ? null : i > 0 && card.given[i - 1] != null && chance(rng, 0.4) ? 1 : 0));
  },
  commit(song, card, res) {
    const d = res.draft || card.given;
    patternOf(song, 'bass', card.target.section).lanes[0].forEach((st, i) => { if (!isHit(st) || d[i] == null) return; delete st.slide; if (d[i]) st.tie = true; else delete st.tie; });
  },
});

/* ---------- structure ---------- */
/* a variation is the section with tracks muted: subtraction only ever
   happens this way, and nothing the player made is deleted */
/* what a variation can mute: each drum that plays, and the bass */
function mutables(song, sec) {
  const s = section(song, sec), out = [];
  if (!s) return out;
  const d = s.patterns.drums;
  if (d) d.lanes.forEach((l, i) => { if (l.some(isHit)) out.push({ key: 'lane' + i, lane: i }); });
  if (hasPattern(s.patterns.bass)) out.push({ key: 'bass', track: 'bass' });
  return out;
}
task({
  id: 'variation', name: 'Variation', cat: 'structure', kinds: ['make'],
  ready: (song, t) => materialSettled(song, t.section) && mutables(song, t.section).length >= 2,
  mode: (song, t) => (section(song, t.section).alt ? 'reshape' : 'new'),
  gen(song, card, rng) {
    const s = section(song, card.target.section), all = mutables(song, card.target.section).map((m) => m.key);
    card.given = { mutes: s.alt ? Object.assign({}, s.alt.mutes) : {} }; // nothing muted: no variation yet
    const mutes = {}; for (const k of all) if (chance(rng, 0.35)) mutes[k] = true;
    if (!Object.keys(mutes).length) mutes[pick(rng, all)] = true;
    if (Object.keys(mutes).length === all.length) delete mutes[pick(rng, all)];
    card.idea = { mutes };
  },
  commit(song, card, res) {
    const d = res.draft || card.given, s = section(song, card.target.section);
    const mutes = Object.fromEntries(Object.entries(d.mutes || {}).filter(([, v]) => v));
    s.alt = Object.keys(mutes).length ? { mutes } : null;
    // clips join the order as they are made, so a variation comes after what it was made from
    const id = s.id + "'";
    if (!s.alt) song.order = song.order.filter((x) => x !== id);
    else if (!song.set.order && !song.order.includes(id)) song.order.push(id);
  },
});
task({
  id: 'order', name: 'Order', cat: 'structure', kinds: ['make'], ready: (song) => clips(song).length >= 2 && song.plan.every((p) => !p.target.section || p.state !== 'todo' || !TASKS[p.task].ready(song, p.target)), mode: () => 'new',
  gen(song, card, rng) {
    card.given = song.order.slice(); // the clips in the sequence they were made
    const ids = clips(song), n = 6 + Math.floor(rng() * 5); card.idea = [];
    for (let i = 0; i < n; i++) card.idea.push(pick(rng, ids));
  },
  commit(song, card, res) { const ok = clips(song), o = (res.draft || card.given).filter((id) => ok.includes(id)); if (o.length) song.order = o; setDone(song, 'order'); },
});

/* ---------- movement and mix ---------- */
task({
  id: 'lfo', name: 'LFO', cat: 'movement', kinds: ['make'], ready: (song, t) => trackHasMaterial(song, t.track), mode: () => 'new',
  gen(song, card, rng) { card.idea = genLfo(rng, song.tracks[card.target.track]); card.given = Object.assign(clone(card.idea), { depth: 0 }); },
  commit(song, card, res) {
    const tr = song.tracks[card.target.track], m = clone(res.draft || card.given);
    const at = tr.mods.findIndex((x) => x.param === m.param);
    if (at >= 0) tr.mods[at] = m; else if (tr.mods.length >= MAX_MODS) tr.mods[0] = m; else tr.mods.push(m);
  },
});
task({
  id: 'locks', name: 'Locks', cat: 'movement', kinds: ['make'], ready: (song, t) => anySection(song, t.track, hasPattern),
  resolve: (song, t, rng) => resolveSection(song, t, rng, hasPattern), mode: () => 'new',
  gen(song, card, rng) {
    const tr = song.tracks[card.target.track], p = patternOf(song, card.target.track, card.target.section);
    card.param = pick(rng, LOCK_PARAMS[tr.sound.engine]); card.lane = 0;
    // one value per step that has a note; steps without one are false (a value that survives saving)
    card.given = p.lanes[0].map((s) => (isHit(s) ? (s.locks && s.locks[card.param] != null ? s.locks[card.param] : null) : false));
    card.idea = card.given.map((v) => (v === false ? false : chance(rng, 0.6) ? Math.round(rng() * 100) / 100 : v));
  },
  commit(song, card, res) {
    const d = res.draft || card.given, l = patternOf(song, card.target.track, card.target.section).lanes[card.lane];
    l.forEach((s, i) => { if (!isHit(s) || d[i] === false || d[i] === undefined) return; if (d[i] == null) { if (s.locks) delete s.locks[card.param]; } else (s.locks = s.locks || {})[card.param] = clamp(d[i], 0, 1); });
  },
});
task({
  id: 'levels', name: 'Levels', cat: 'mix', kinds: ['shape'], ready: (song) => tracksWithMaterial(song).length >= 2, mode: () => 'new',
  gen(song, card, rng) {
    card.given = Object.fromEntries(LIVE.map((t) => [t, { level: song.tracks[t].level, pan: song.tracks[t].pan }]));
    card.idea = Object.fromEntries(LIVE.map((t) => [t, { level: Math.round((0.55 + rng() * 0.4) * 100) / 100, pan: t === 'drums' || t === 'bass' ? 0 : Math.round((rng() * 1.2 - 0.6) * 100) / 100 }]));
  },
  commit(song, card, res) { const d = res.draft || card.given; for (const t of LIVE) if (d[t]) { song.tracks[t].level = clamp(d[t].level, 0, 1); song.tracks[t].pan = clamp(d[t].pan, -1, 1); } },
});

/* ---------- drawing ---------- */
const settled = (song) => song.plan.filter((p) => p.state !== 'todo').length;
const progress = (song) => settled(song) / song.plan.length;
/* the points that could be dealt right now */
const readyPoints = (song) => song.plan.map((p, i) => ({ p, i })).filter(({ p }) => p.state === 'todo' && TASKS[p.task].ready(song, p.target));
/* sensible order without a fixed one: the foundations and section A come
   early, effects and movement later, the mix, order and name near the end,
   and the deck stays with the track and section it was just on */
const LATE = { levels: 3, order: 4, name: 5 };
function pointWeight(song, p) {
  const f = progress(song), t = p.task;
  let w = 1;
  if (t === 'key') w = 4 + 6 * (1 - f) ** 2; // the key comes before any notes
  else if (t === 'tempo') w = tracksWithMaterial(song).length ? 6 : 0.25; // better with something to hear it on
  else if (MATERIAL_TASKS.includes(t)) w = p.target.section === 'A' ? 3 : 2.5;
  else if (DRUM_CARDS[t] || t === 'bass') w = 2;
  else if (t === 'variation' || t === 'fill') w = 1.5;
  else if (LATE[t]) w = 0.02 + 3 * f ** LATE[t];
  else if (t !== 'swing') w = 0.08 + 2.5 * f * f; // drive, dynamics, locks, lfo
  const last = song.history[song.history.length - 1];
  if (last && last.target) {
    if (p.target.track && p.target.track === last.target.track) w *= 6;
    if (p.target.section && p.target.section === last.target.section) w *= 1.5;
  }
  return w;
}
/* deal the next card: seeded from the song, so a path replays exactly.
   Never the task that was just dealt, unless nothing else is left. */
function deal(song, exclude) {
  const rng = rngFrom(nextSeed(song));
  const all = readyPoints(song);
  if (!all.length) { song.current = null; song.done = true; song.ended = true; return null; }
  let pool = all.filter((x) => x.p.task !== song.lastTask && x.i !== exclude);
  if (!pool.length) pool = all.filter((x) => x.i !== exclude);
  if (!pool.length) pool = all;
  const { p, i } = weighted(rng, pool, pool.map((x) => pointWeight(song, x.p)));
  const t = TASKS[p.task];
  const target = t.resolve ? t.resolve(song, clone(p.target), rng) : clone(p.target);
  const mode = t.mode(song, target);
  const kind = t.kind ? t.kind(rng, mode) : pick(rng, t.kinds);
  const card = { n: song.history.length, point: i, task: p.task, target, mode, kind, seed: nextSeed(song), secs: 0 };
  generate(song, card);
  song.current = card;
  song.lastTask = card.task;
  return card;
}
function generate(song, card) {
  for (const k of ['given', 'idea', 'options', 'flat', 'preset', 'param', 'lane']) delete card[k];
  TASKS[card.task].gen(song, card, rngFrom(card.seed));
}
/* a card opens on the song as it is. Its idea is generated material the
   player can ask for with a Reroll; defaultResult takes it (or the first
   option), for runs and tests that play a song through. */
const defaultResult = (card) => (card.idea !== undefined ? { draft: clone(card.idea) } : { pick: 0 });
/* has the player changed anything? Done on an untouched card is a skip. */
const touched = (card, res) => !!res && (res.pick != null || res.tap != null || (res.draft != null && JSON.stringify(res.draft) !== JSON.stringify(card.given)));
/* when A's parts are settled, B and C open as copies of it to be reshaped */
function unlock(song) {
  if (song.sections.length > 1 || !materialSettled(song, 'A')) return;
  const a = section(song, 'A');
  for (const id of PLAN_SECTIONS.slice(1)) {
    const s = clone(a); s.id = id; s.alt = null;
    for (const t of TRACK_IDS) if (s.patterns[t]) s.patterns[t].fill = null;
    song.sections.push(s);
  }
  if (!song.set.order) for (const id of PLAN_SECTIONS.slice(1)) if (!song.order.includes(id)) song.order.push(id);
}
function settle(song, state, entry) {
  const card = song.current;
  if (card.revisit) { if (state === 'done' && song.plan[card.point]) song.plan[card.point].state = 'done'; song.current = null; return card; }
  if (song.plan[card.point]) song.plan[card.point].state = state;
  song.history.push(Object.assign({ task: card.task, cat: TASKS[card.task].cat, target: clone(card.target), kind: card.kind, mode: card.mode, secs: Math.round(card.secs || 0) }, entry));
  song.current = null;
  unlock(song);
  if (!readyPoints(song).length) song.done = song.ended = true;
  if (song.mode === 'run' && song.history.filter((h) => !h.passed).length >= song.run.total) song.ended = true;
  return card;
}
/* finish the current card: write its one part of the song, earn helpers */
function complete(song, res) {
  const card = song.current;
  if (!card) return null;
  res = res || card.result || {};
  if (!touched(card, res)) return skip(song); // nothing changed: the player is happy with it as it is
  TASKS[card.task].commit(song, card, res);
  if (card.revisit) return settle(song, 'done');
  song.cardsDone++;
  if (song.cardsDone % HELPER_EVERY === 0) song.helpers++;
  return settle(song, 'done');
}
/* skip: the song stays as it is and the point is settled */
function skip(song) { return song.current ? settle(song, 'skipped', { skipped: true }) : null; }
/* the helper, kept in the song: Reroll spends one to have the card generate
   something (new options to choose from, or new material in the draft) */
function reroll(song) {
  const card = song.current;
  if (!card || song.helpers < 1) return null;
  song.helpers--;
  card.seed = nextSeed(song);
  delete card.result; delete card.draft;
  generate(song, card);
  if (card.idea !== undefined) { card.draft = clone(card.idea); card.result = { draft: card.draft }; if (card.task === 'sound') card.preset = 0; }
  return card;
}

/* after the cards: open any point of the plan again, to edit that part */
const canRevisit = (song, i) => { const p = song.plan[i]; return !!p && (!p.target.section || !!section(song, p.target.section)) && TASKS[p.task].ready(song, p.target) !== false && (p.task !== 'order' || clips(song).length >= 2); };
function revisit(song, i) {
  const p = song.plan[i];
  if (!p || song.current) return null;
  const t = TASKS[p.task], rng = rngFrom(nextSeed(song));
  let target = clone(p.target);
  if (t.resolve) { try { target = t.resolve(song, target, rng); } catch (e) { return null; } if (!target.section) return null; }
  const mode = t.mode(song, target);
  const card = { n: song.history.length, point: i, task: p.task, target, mode, kind: t.kinds[0], seed: nextSeed(song), secs: 0, revisit: true };
  generate(song, card);
  song.current = card;
  return card;
}

/* ---------- saving ---------- */
const serialize = (song) => JSON.stringify(song);
function deserialize(text) {
  const s = JSON.parse(text);
  if (!s || s.v !== 3) throw new Error('not a Mono song');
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
/* opts: {sections: [clip ids] (default the arrangement), tracks}. A clip
   id is a section ("A") or its variation ("A'").
   Tie: the hit doesn't strike again; the held note bends to the new pitch.
   Slide: the hit strikes and its pitch glides in from the note before. */
function planSong(song, opts = {}) {
  const ids = opts.sections || song.order;
  const dur = stepDur(song.tempo), events = [];
  let t0 = 0, barsBefore = 0;
  for (const id of ids) {
    const s = section(song, id[0]);
    if (!s) continue;
    const mutes = id.length > 1 && s.alt ? Object.assign({}, s.mutes, s.alt.mutes) : s.mutes;
    if (id.length > 1 && s.alt && s.alt.mutes.bass) mutes.bass = true;
    for (const tid of TRACK_IDS) {
      if (opts.tracks && !opts.tracks.includes(tid)) continue;
      if (mutes[tid] && !opts.ignoreMutes) continue;
      const p = s.patterns[tid], tr = song.tracks[tid];
      if (!hasPattern(p)) continue;
      p.lanes.forEach((lane, li) => {
        if (tid === 'drums' && mutes['lane' + li] && !opts.ignoreMutes) return;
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
          const midi = tid === 'chords' && (!note || note.c === 0 || note.c == null) ? chordMidi(song, ch, base) : [noteMidi(song, note || { c: 0 }, ch, base)];
          if (open && st.tie) { (open.bends = open.bends || []).push({ dt: t - open.t, midi }); continue; }
          ev.midi = midi;
          if (open) { open.dur = t - open.t; if (st.slide) ev.from = open.bends ? open.bends[open.bends.length - 1].midi : open.midi; }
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
/* one effect -> {input, output, set(fx)}: set() moves its controls without
   rebuilding, so turning a knob never cuts the sound */
const WET_FX = ['reverb', 'delay', 'echo', 'chorus'];
const DELAY_BEATS = [0.25, 0.5, 0.75, 1, 1.5];
function buildFx(ctx, fx, tempo) {
  const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  input.connect(dry); dry.connect(output); wet.connect(output);
  let node, set, size = -1;
  const mix = (f) => { dry.gain.value = 1 - f.mix * (WET_FX.includes(f.type) ? 0.4 : 1); wet.gain.value = f.mix; };
  switch (fx.type) {
    case 'thin': node = ctx.createBiquadFilter(); node.type = 'highpass'; set = (f) => { node.frequency.value = expMap(f.a, 80, 2500); node.Q.value = 0.5 + f.b * 4; }; break;
    case 'filter': node = ctx.createBiquadFilter(); set = (f) => { node.type = f.b > 0.5 ? 'bandpass' : 'lowpass'; node.frequency.value = expMap(f.a, 200, 12000); node.Q.value = 0.7 + f.b * 8; }; break;
    case 'crush': node = ctx.createWaveShaper(); set = (f) => { const bits = Math.round(lerp(7, 2, f.a)); if (bits !== size) { size = bits; node.curve = crushCurve(bits); } }; break;
    case 'drive': node = ctx.createWaveShaper(); node.oversample = '2x'; set = (f) => { const k = Math.round(f.a * 40); if (k !== size) { size = k; node.curve = driveCurve(k / 40); } }; break;
    case 'reverb': node = ctx.createConvolver(); set = (f) => { const k = Math.round(f.a * 12); if (k !== size) { size = k; node.buffer = reverbIR(ctx, 0.6 + k / 12 * 3.5); } }; break;
    case 'chorus': { node = ctx.createDelay(0.05); const lfo = ctx.createOscillator(), g = ctx.createGain(); g.gain.value = 0.004; lfo.connect(g); g.connect(node.delayTime); lfo.start(); set = (f) => { node.delayTime.value = 0.012 + f.b * 0.01; lfo.frequency.value = 0.3 + f.a * 3; }; break; }
    default: { // delay and echo: tempo-synced feedback; echo darkens each repeat
      node = ctx.createDelay(4); const fb = ctx.createGain();
      if (fx.type === 'echo') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200; node.connect(lp); lp.connect(fb); } else node.connect(fb);
      fb.connect(node);
      set = (f, bpm) => { node.delayTime.value = DELAY_BEATS[Math.floor(f.b * 4.99)] * 60 / bpm; fb.gain.value = 0.2 + f.a * 0.6; };
    }
  }
  input.connect(node); node.connect(wet);
  const api = { input, output, type: fx.type, set: (f, bpm) => { set(f, bpm); mix(f); } };
  api.set(fx, tempo);
  return api;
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
    this.chans = {};
    this.rebuild(song);
  }
  /* bring the graph in line with the song. A chain is only rebuilt when its
     list of effects changes; the old one rings out before it is dropped. */
  rebuild(song) {
    const ctx = this.ctx;
    for (const id of TRACK_IDS) {
      const tr = song.tracks[id], key = tr.fx.map((f) => f.type).join(','), old = this.chans[id];
      if (old && old.key === key) { old.fx.forEach((f, i) => f.set(tr.fx[i], song.tempo)); continue; }
      const input = ctx.createGain(), fx = tr.fx.map((f) => buildFx(ctx, f, song.tempo));
      let head = input;
      for (const f of fx) { head.connect(f.input); head = f.output; }
      const pan = ctx.createStereoPanner(); pan.pan.value = tr.pan;
      const out = ctx.createGain(); out.gain.value = this.opts.only && this.opts.only !== id ? 0 : tr.level;
      head.connect(pan); pan.connect(out); out.connect(this.master);
      this.chans[id] = { input, out, pan, fx, key };
      if (old && !this.opts.offline && typeof setTimeout === 'function') { old.out.gain.setTargetAtTime(0, ctx.currentTime + 0.3, 0.4); setTimeout(() => { try { old.out.disconnect(); } catch (e) { /* gone */ } }, 4000); }
    }
  }
  set(id, level, pan) { const c = this.chans[id]; if (!c) return; c.out.gain.value = level; c.pan.pan.value = pan; }
  play(ev, t) {
    const dest = this.chans[ev.track].input;
    if (ev.track === 'drums') return playDrum(this.ctx, dest, this.noise, ev.lane, ev.P, ev.v, t);
    if (ev.track === 'resample') return playSlice(this.ctx, dest, this.samples.resample, ev, t);
    if (ev.P.engine === 'acid') return playAcid(this.ctx, dest, ev.P, ev.midi[0], ev.v, t, ev.dur, { tempo: ev.tempo, bends: ev.bends ? ev.bends.map((b) => ({ dt: b.dt, midi: b.midi[0] })) : null });
    ev.midi.forEach((m, i) => {
      const at = (list) => (list[i] != null ? list[i] : list[list.length - 1]);
      playSynth(this.ctx, dest, this.noise, ev.P, m, ev.v * (ev.midi.length > 1 ? 0.45 : 1), t, ev.dur, {
        tempo: ev.tempo, from: ev.from ? at(ev.from) : null, bends: ev.bends ? ev.bends.map((b) => ({ dt: b.dt, midi: at(b.midi) })) : null,
      });
    });
  }
}
function playSynth(ctx, out, noise, P, midi, vel, t, dur, ev) {
  const f = midiHz(midi), atk = 0.002 + P.atk * 1.2, dec = 0.03 + P.dec * 1.5, rel = 0.02 + P.rel * 2;
  const g = ctx.createGain(), filt = ctx.createBiquadFilter(), amp = ctx.createGain();
  filt.type = 'lowpass'; filt.Q.value = 0.5 + P.res * 14;
  const cut = expMap(P.cutoff, 120, 14000), peak = Math.min(18000, cut * (1 + P.fenv * 8));
  filt.frequency.setValueAtTime(peak, t); filt.frequency.setTargetAtTime(cut, t + atk, dec / 3);
  const voices = Math.max(1, P.voices | 0), oscs = [];
  const glideT = 0.03 + P.glide * 0.25;
  const tune = (o, ratio) => {
    if (ev && ev.from != null) { o.frequency.setValueAtTime(midiHz(ev.from) * ratio, t); o.frequency.exponentialRampToValueAtTime(f * ratio, t + glideT); } else o.frequency.setValueAtTime(f * ratio, t);
    if (ev && ev.bends) for (const b of ev.bends) o.frequency.setTargetAtTime(midiHz(b.midi) * ratio, t + b.dt, 0.01 + P.glide * 0.06);
  };
  for (let k = 0; k < voices; k++) {
    const o = ctx.createOscillator();
    o.type = { saw: 'sawtooth', square: 'square', tri: 'triangle', sine: 'sine', pulse: 'square', fm: 'sine' }[P.osc] || 'sawtooth';
    const spread = voices > 1 ? (k / (voices - 1) - 0.5) * P.detune * 50 : 0;
    tune(o, 1); o.detune.setValueAtTime(spread, t);
    if (P.osc === 'fm') { const m = ctx.createOscillator(), mg = ctx.createGain(); m.frequency.value = f * 2; mg.gain.value = f * (0.5 + P.fenv * 3); m.connect(mg); mg.connect(o.frequency); m.start(t); m.stop(t + dur + rel + 0.1); }
    if (P.tape > 0) { const w = ctx.createOscillator(), wg = ctx.createGain(); w.frequency.value = 0.6 + P.tape * 3; wg.gain.value = P.tape * 25; w.connect(wg); wg.connect(o.detune); w.start(t); w.stop(t + dur + rel + 0.1); }
    o.connect(g); oscs.push(o);
  }
  if (P.sub > 0) { const s = ctx.createOscillator(), sg = ctx.createGain(); s.type = 'sine'; tune(s, 0.5); sg.gain.value = P.sub; s.connect(sg); sg.connect(amp); oscs.push(s); }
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
/* the 303: one saw or square, a 24 dB resonant low-pass whose envelope
   snaps open and decays, a short gate. An accent hits harder, opens the
   filter further and closes it faster; a slide glides the pitch with the
   gate held, so the envelope doesn't strike again. One voice at a time. */
function playAcid(ctx, out, P, midi, vel, t, dur, ev) {
  const step = stepDur((ev && ev.tempo) || 120), acc = vel >= 0.95 ? P.accent : 0;
  const o = ctx.createOscillator(), f1 = ctx.createBiquadFilter(), f2 = ctx.createBiquadFilter(), amp = ctx.createGain();
  o.type = P.wave === 'square' ? 'square' : 'sawtooth';
  o.frequency.setValueAtTime(midiHz(midi + 12 * (P.oct || 0)), t);
  if (ev && ev.bends) for (const b of ev.bends) o.frequency.setTargetAtTime(midiHz(b.midi + 12 * (P.oct || 0)), t + b.dt, 0.018);
  const base = expMap(P.cutoff, 70, 4500), peak = Math.min(16000, base * (1 + (P.env * 7 + acc * 6)));
  const dec = acc > 0 ? 0.05 + (1 - acc) * 0.1 : 0.06 + P.dec * 0.9;
  for (const f of [f1, f2]) { f.type = 'lowpass'; f.frequency.setValueAtTime(peak, t); f.frequency.setTargetAtTime(base, t + 0.004, dec / 2.5); }
  f1.Q.value = 0.6; f2.Q.value = 1 + P.res * 19 + acc * 4;
  const lvl = (P.wave === 'square' ? 0.22 : 0.3) * (0.75 + acc * 0.6) / (1 + P.res * 0.6);
  const end = t + Math.max(step * 0.5, dur - step * 0.45);
  amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(lvl, t + 0.003);
  amp.gain.setTargetAtTime(lvl * 0.7, t + 0.003, 0.25); amp.gain.setTargetAtTime(0, end, 0.006);
  o.connect(f1); f1.connect(f2); f2.connect(amp); amp.connect(out);
  o.start(t); o.stop(end + 0.08);
}
/* five drum voices; the kit's style runs dusty (dark, soft) to glossy */
function playDrum(ctx, out, noise, lane, P, vel, t) {
  const g = ctx.createGain(); g.connect(out);
  const dec = 0.04 + P.decay * (lane === 0 ? 0.9 : lane === 3 ? 0.8 : 0.4), tone = P.tone, tune = Math.pow(2, (P.tune - 0.5) * 1.5);
  const env = (node, lvl, d) => {
    const a = ctx.createGain(); a.gain.setValueAtTime(lvl * vel, t); a.gain.exponentialRampToValueAtTime(0.0005, t + d);
    if (P.drive > 0.05) { const ws = ctx.createWaveShaper(); ws.curve = driveCurve(P.drive * 0.3); node.connect(ws); ws.connect(a); } else node.connect(a);
    a.connect(g); return a;
  };
  const nz = (f1, type, q) => { const s = ctx.createBufferSource(); s.buffer = noise; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = f1; f.Q.value = q || 0.7; s.connect(f); s.start(t, Math.random() * 0.5); s.stop(t + 1.2); return f; };
  if (lane === 0) {
    const o = ctx.createOscillator(); o.type = 'sine';
    const f = 52 * Math.pow(2, (P.tune - 0.5) * 2.4); o.frequency.setValueAtTime(f * (2.5 + tone * 6), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.02 + (1 - tone) * 0.09);
    env(o, 1, dec + 0.1); o.start(t); o.stop(t + dec + 0.2);
    env(nz(2000 + tone * 5000, 'highpass'), 0.5 * tone, 0.012);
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
  TRACK_IDS, PITCHED, TRACK_NAMES, TRACK_BASE, SECTION_BARS, SECTION_STEPS, MAX_SECTIONS, DRUM_LANES, HELPER_EVERY, HELPER_START, RUN_CARDS, RUN_SECS, MAX_FX, MAX_MODS,
  isHit, freshPattern, patternHits, hasPattern, defaultSynth, defaultKit, defaultSampler, freshTrack, freshSection, newSong, section, patternOf,
  trackHasMaterial, tracksWithMaterial, sectionHasMaterial, TRAITS, learn, offer, genPitchedLane,
  SYNTH_PARAMS, LOCK_PARAMS, OSCS, genSynth, synthTraits, mutateSynth, genKit, kitTraits, mutateKit, genRhythm, rhythmDensity, genMelody, genBassNotes, genProgression, genKey, genTempo,
  FX_TYPES, genFx, LFO_SHAPES, LFO_RATES, genLfo, genName,
  reshapeLane, reshapePattern, noteForHit,
  CATS, LIVE, PLAN_SECTIONS, MATERIAL_TASKS, TASKS, TASK_LIST, targetKey, buildPlan, materialSettled, swingable, clips, DRUM_CARDS,
  patternCells, writeCells, progress, readyPoints, pointWeight, deal, generate, defaultResult, touched, unlock, complete, skip, reroll, revisit, canRevisit, mutables, defaultAcid, genAcid, genAcidBeat, genAcidLine, playAcid, ACID_KNOBS, BASS_DEGREES, isAccent, blankCells, keySettled, serialize, deserialize,
  stepDur, swingOffset, lfoValue, soundAt, planSong, midiHz, Engine, buildFx, playSynth, playDrum, playSlice, encodeWav, crc32, zipStore,
};

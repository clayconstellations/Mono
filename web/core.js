'use strict';

/* ==========================================================================
   Mono core: the song model, the deck and its drawing rules, the
   generators, the arranger, the playback plan and the sound engines. No DOM
   or Canvas: this is the portable layer (Node tests, a future iOS port).

   An acid track is a handful of one-bar loops and the sounds they play on:
     song.beats   {a, b}: two drum loops, 6 lanes of 16 or 32 steps
     song.fills   [{of, lanes}]: one bar that can end a phrase
     song.lines   {main, b, c}: basslines, 16 cells each
     song.voice   {text, steps, mode}: typed words, spoken by a formant
                  synth, a syllable on each chosen step
     song.kit, song.acid / acidAlt: one set of drum sounds, two
                  bass sounds; song.fx, song.hats, song.levels, song.glue
     song.arr     the arrangement, written by arrange(): sections that pair
                  a beat with a line and say where fills and drop-outs go,
                  how the filter, the sounds and the echo move
   The player never names a section: the cards make loops, the app arranges.
   ========================================================================== */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const mod = (n, m) => ((n % m) + m) % m;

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
   Theory and the model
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
  locrian: [0, 1, 3, 5, 6, 8, 10],
};
const DARK_SCALES = ['minor', 'dorian', 'phrygian', 'harmonic', 'phrygdom', 'locrian']; // the ones the key card offers
const SCALE_NAMES = { major: 'Major', minor: 'Minor', dorian: 'Dorian', phrygian: 'Phrygian', lydian: 'Lydian', mixolydian: 'Mixo', harmonic: 'Harmonic', phrygdom: 'Phryg Dom', locrian: 'Locrian' };
/* scale degree -> MIDI. Degree 0 is the tonic at `base`; 7 is an octave up. */
function degreeMidi(key, scale, deg, base = 60) {
  const sc = SCALES[scale] || SCALES.minor;
  return base + key + 12 * Math.floor(deg / 7) + sc[mod(deg, 7)];
}

const TRACKS = ['drums', 'bass', 'voice'];
const TRACK_NAMES = { drums: 'Drums', bass: 'Bass', voice: 'Voice' };
const BASS_BASE = 24;
const BASS_DEGREES = 18; // the step sequencer's range: two and a half octaves of the scale
const DRUM_LANES = ['kick', 'snare', 'clap', 'rim', 'hat', 'open', 'cow', 'tom'];
const RIM = 3, HAT = 4, OPEN = 5, COW = 6, TOM = 7;
const BEATS = ['a', 'b'];
const LINES = ['main', 'b'];
const TEMPO_MIN = 80, TEMPO_MAX = 160;
/* the time signature, as sixteenth steps in a bar. Loops are stored sixteen
   steps to the bar; a shorter bar plays the first of them. */
const METERS = [10, 11, 12, 13, 14, 16];
const METER_NAMES = { 10: '5/8', 11: '11/16', 12: '3/4', 13: '13/16', 14: '7/8', 16: '4/4' };
const barSteps = (song) => (METERS.includes(song.meter) ? song.meter : 16);
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const DELAY_STEPS = [2, 3, 4, 6, 8]; // the echo's time in sixteenths

/* a drum step is {v} or null. A bass cell is a note {v, n: {s}, tie?} or
   off {r: 1, n?} (an off step can remember where its slider was). */
const isHit = (s) => !!(s && s.v != null);
const ACCENT_V = 1, PLAIN_V = 0.7;
const isAccent = (st) => isHit(st) && st.v >= 0.95;
const blankLanes = (len = 16) => DRUM_LANES.map(() => Array(len).fill(null));
const blankCells = () => Array.from({ length: 16 }, () => ({ r: 1 }));
const lanesHits = (lanes) => (lanes ? lanes.reduce((a, l) => a + l.filter(isHit).length, 0) : 0);
const cellsNotes = (cells) => (cells ? cells.filter(isHit).length : 0);
const hasBeat = (song, id) => lanesHits(song.beats[id]) > 0;
const hasLine = (song, id) => cellsNotes(song.lines[id]) > 0;
const soundingLanes = (lanes) => (lanes ? lanes.map((l, i) => (l.some(isHit) ? i : -1)).filter((i) => i >= 0) : []);
const barOf = (lanes, k) => lanes.map((l) => l.slice(k * 16, k * 16 + 16));
const lastBar = (lanes) => barOf(lanes, lanes[0].length / 16 - 1);
/* the hats are one voice: a step holds a closed hat or an open one, not both */
function exclusiveHats(lanes, keep = HAT) {
  const other = keep === HAT ? OPEN : HAT;
  for (let i = 0; i < lanes[keep].length; i++) if (isHit(lanes[keep][i]) && isHit(lanes[other][i])) lanes[other][i] = null;
  return lanes;
}
function setBar(song, id, k, bar) {
  let cur = song.beats[id] || blankLanes(16);
  if (k * 16 >= cur[0].length) cur = cur.map((l) => l.concat(l.slice(0, 16)));
  song.beats[id] = cur.map((l, li) => { const out = l.slice(); for (let i = 0; i < 16; i++) out[k * 16 + i] = bar[li][i] || null; return out; });
}
const cleanCells = (cells) => cells.map((c, i) => {
  if (!isHit(c)) return c && c.n ? { r: 1, n: { s: c.n.s } } : { r: 1 };
  const o = { v: isAccent(c) ? ACCENT_V : PLAIN_V, n: { s: clamp(c.n ? c.n.s | 0 : 7, 0, BASS_DEGREES - 1) } };
  if (c.tie && i > 0) o.tie = true;
  return o;
});
/* move every note by a number of scale degrees, folding by octaves to stay in range */
function shiftCells(cells, n) {
  return cells.map((c) => {
    if (!c || !c.n) return c;
    let s = c.n.s + n;
    while (s > BASS_DEGREES - 1) s -= 7;
    while (s < 0) s += 7;
    return Object.assign({}, c, { n: { s } });
  });
}

const defaultVoice = () => ({ tune: 0.5, decay: 0.5, tone: 0.5, drive: 0.2 });
const defaultAcid = () => ({ engine: 'acid', wave: 0, color: 0, cutoff: 0.35, res: 0.7, env: 0.55, dec: 0.4, accent: 0.6 });
/* what makes the bass's tone before its filter: the 303's saw and square, two
   sines in FM, a drawn set of harmonics, or a table of waves. Each reads the
   same two knobs, `wave` and `color`, its own way (ENGINE_KNOBS names them). */
const ENGINES = ['acid', 'fm', 'add', 'table'];
const ENGINE_NAMES = { acid: '303', fm: 'FM', add: 'ADD', table: 'WAVE' };
const ENGINE_KNOBS = { acid: ['Wave', 'Sub'], fm: ['FM', 'Ratio'], add: ['Bright', 'Formant'], table: ['Table', 'Scan'] };
const FM_RATIOS = [0.5, 1, 1.5, 2, 3, 4, 5, 7];
const engineOf = (P) => (P && ENGINES.includes(P.engine) ? P.engine : 'acid');
const fmRatio = (color) => FM_RATIOS[clamp(Math.round((color || 0) * (FM_RATIOS.length - 1)), 0, FM_RATIOS.length - 1)];
const ACID_KNOBS = ['wave', 'color', 'cutoff', 'res', 'env', 'dec', 'accent']; // on the 303, wave: 0 a saw, 1 a square, and everything between; color: a sub an octave down
/* the hats' movement, drawn by the player: for each of the sixteen steps,
   how loud a hat there is (vel) and how long it rings (len), each 0 to 1
   of the hat as it was set. HAT_PATS are shapes Reroll draws from. */
const HAT_PATS = [
  [0.4, 0, 1, 0, 0.4, 0, 1, 0, 0.4, 0, 1, 0, 0.4, 0, 1, 0],            // the off-beat leads
  [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],                    // every other
  [1, 0.2, 0.6, 0.2, 1, 0.2, 0.6, 0.2, 1, 0.2, 0.6, 0.2, 1, 0.2, 0.6, 0.2], // the beat leads
  [0, 0.33, 0.66, 1, 0, 0.33, 0.66, 1, 0, 0.33, 0.66, 1, 0, 0.33, 0.66, 1], // up through each beat
  [1, 0.66, 0.33, 0, 1, 0.66, 0.33, 0, 1, 0.66, 0.33, 0, 1, 0.66, 0.33, 0], // down through each beat
  Array.from({ length: 16 }, (x, i) => Math.round(i / 15 * 100) / 100),      // up through the bar
  [1, 0.2, 0.2, 1, 0.2, 0.2, 1, 0.2, 0.2, 1, 0.2, 0.2, 1, 0.2, 0.2, 1],      // in threes
  [0.2, 0.5, 1, 0, 0.2, 0.5, 1, 0.6, 0.2, 0.5, 1, 0, 0.2, 0.5, 1, 0.8],      // pushing
  [1, 0.1, 0.7, 0.4, 0.2, 0.9, 0, 0.6, 1, 0.3, 0.5, 0.1, 0.8, 0, 0.6, 0.35], // scattered
  [1, 0.5, 0.75, 0.5, 1, 0.5, 0.75, 0.5, 1, 0.5, 0.75, 0.5, 1, 0.5, 0.75, 0.5], // a gentle beat
  [0.3, 1, 0.3, 1, 0.3, 1, 0.3, 1, 0.3, 1, 0.3, 1, 0.3, 1, 0.3, 1],          // the sixteenths between
  Array.from({ length: 16 }, (x, i) => Math.round((1 - i / 15) * 100) / 100), // down through the bar
  Array.from({ length: 16 }, (x, i) => Math.round((0.5 + 0.5 * Math.cos(i / 8 * Math.PI)) * 100) / 100), // a wave over the bar
  [1, 0.3, 0.3, 0.6, 0.3, 0.3, 1, 0.3, 0.3, 0.6, 0.3, 0.3, 1, 0.3, 0.6, 0.3],  // a three against the four
  [0.2, 0.2, 1, 0.2, 0.2, 0.2, 1, 0.5, 0.2, 0.2, 1, 0.2, 0.2, 0.2, 1, 0.7],    // off-beats and a push
  [1, 0, 0, 0.5, 1, 0, 0, 0.5, 1, 0, 0, 0.5, 1, 0, 0.5, 0.25],                 // gallop
];
/* the presets the drum sounds card's Pattern knob turns through: 0 is flat,
   then every shape on the level, on the length, on both, and on the level
   with another shape on the length, each at two depths */
const HAT_SETS = (() => {
  const out = [[null, null, 0]], n = HAT_PATS.length;
  for (const depth of [0.5, 0.85]) {
    for (let i = 0; i < n; i++) out.push([i, null, depth]);
    for (let i = 0; i < n; i++) out.push([null, i, depth]);
    for (let i = 0; i < n; i++) out.push([i, i, depth]);
    for (let i = 0; i < n; i++) out.push([i, (i + 5) % n, depth]);
  }
  return out;
})();
const HAT_PRESETS = HAT_SETS.length;
function hatPreset(k) {
  const [v, l, depth] = HAT_SETS[clamp(Math.round(k) || 0, 0, HAT_PRESETS - 1)];
  const row = (i) => (i == null ? Array(16).fill(1) : hatRow(HAT_PATS[i].map((x) => 1 - depth * (1 - x))));
  return { vel: row(v), len: row(l) };
}
const HAT_MIN = 0.1;
const defaultHats = () => ({ vel: Array(16).fill(1), len: Array(16).fill(1) });
const hatRow = (row) => Array.from({ length: 16 }, (x, j) => Math.round(clamp(row && row[j] != null ? row[j] : 1, HAT_MIN, 1) * 100) / 100);
const hatsMove = (hats, key) => !!hats && !!hats[key] && hats[key].some((v) => v < 0.99);
const hatHits = (lanes) => (lanes ? lanes[HAT].filter(isHit).length + lanes[OPEN].filter(isHit).length : 0);
/* what the movement does to a hat on step j: {v: its level scaled, len: its
   length scaled}. `use` {vel, len}: a section can leave either out. */
function hatFeel(hats, j, use) {
  const at = (key) => (hats && hats[key] && !(use && use[key] === false) ? clamp(hats[key][mod(j, 16)], HAT_MIN, 1) : 1);
  return { v: at('vel'), len: at('len') };
}
function newSong(seed) {
  seed = (seed >>> 0) || 1;
  return {
    v: 14, seed, rng: seed | 0, plan: buildPlan(), meter: 16,
    tempo: 110 + Math.floor(mulberry(seed ^ 0x5bd1e995)() * 26), swing: 50, key: 9, scale: 'minor', name: '',
    kit: { voices: DRUM_LANES.map(defaultVoice) },
    acid: defaultAcid(), acidAlt: null,
    heat: 2, fx: { drive: { a: 0.25, mix: 0 }, delay: { time: 1, fb: 0.4, tone: 0.5, mix: 0 } },
    levels: { drums: { level: 0.8, pan: 0 }, bass: { level: 0.8, pan: 0 }, voice: { level: 0.7, pan: 0 } },
    voice: defaultWords(), glue: 0.25, smile: 0,
    beats: { a: null, b: null }, fills: [], hats: defaultHats(),
    lines: { main: null, b: null }, arr: null,
    last: { beat: 'a', line: 'main' }, seqAt: null,
    history: [], current: null, lastTask: null,
    cardsDone: 0,
    done: false, ended: false, created: 0,
  };
}
const hasMaterial = (song, track) => (track === 'drums' ? BEATS.some((b) => hasBeat(song, b)) : track === 'voice' ? hasVoice(song) : LINES.some((l) => hasLine(song, l)));

/* ---------- the voice: typed words, a syllable on each chosen step ---------- */
/* song.voice {text, steps, free, pitch, speak, decay, size, breath, crush, ring}.
   `steps` are sixteen on/off steps: each one that is on starts the next
   syllable of the text, and the text comes round again when it runs out. With
   `free` on, a step starts the whole phrase instead, and its syllables run at
   the speed of speech, off the grid. `pitch` is the scale step the voice sits
   on, and `speak` (Talk) how far it moves from there the way talk does: 0 a
   monotone robot, 1 a voice that leans on stressed syllables, falls through
   every syllable and sinks to the end of the phrase (or rises, if the words
   end in a question mark). `decay` shortens every syllable; `size` is the
   size of the mouth (0.5 as it is: lower is a bigger, deeper one); `breath`
   turns the buzz into a whisper; `crush` cuts the bits; `ring` is a ring
   modulator. With no step chosen the syllables fall on the beats. */
const VOICE_KNOBS = ['pitch', 'speak', 'human', 'decay', 'size', 'breath', 'crush', 'ring'];
const defaultWords = () => ({ text: '', steps: Array(16).fill(false), bars: [true, true, true, true], free: false, pitch: 14, speak: 0.6, human: 0.5, decay: 1, size: 0.5, breath: 0, crush: 0, ring: 0 });
const VOX_WEAK = ['a', 'an', 'the', 'of', 'to', 'in', 'is', 'it', 'and', 'or', 'on', 'at', 'for', 'as', 'be', 'by'];
const cleanWords = (t) => String(t == null ? '' : t).replace(/[^a-zA-Z0-9'? ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
const SYL_CACHE = new Map();
function voiceSyls(text) {
  text = cleanWords(text).replace(/\?/g, ' ').trim();
  if (!SYL_CACHE.has(text)) {
    if (SYL_CACHE.size > 300) SYL_CACHE.clear();
    let syl = [];
    try { syl = voxSyllables(text).filter((x) => x.phones.length && x.phones.every((ph) => VOX_PHONES[ph])); } catch (e) { syl = []; }
    SYL_CACHE.set(text, syl);
  }
  return SYL_CACHE.get(text);
}
const voiceSteps = (voice) => (voice && voice.steps && voice.steps.some(Boolean) ? voice.steps : Array.from({ length: 16 }, (x, i) => (voice && voice.free ? i === 0 : i % 4 === 0)));
const voiceAsks = (voice) => /\?\s*$/.test(cleanWords(voice && voice.text));
const hasVoice = (song) => !!song.voice && voiceSyls(song.voice.text).length > 0;
/* which turns of the phrase are spoken, in every four: the player's choice (none chosen: all of them) */
const voiceTurns = (voice) => { const b = voice && Array.isArray(voice.bars) ? [0, 1, 2, 3].map((k) => !!voice.bars[k]) : []; return b.some(Boolean) ? b : [true, true, true, true]; };
/* how many bars the phrase takes: it starts again on a bar line, every one,
   two or four bars (longer only if the words need it), never drifting
   against the beat. Spoken freely, every bar starts it afresh. */
function voiceBars(song) {
  const vo = song.voice, n = voiceSyls(vo && vo.text).length, per = voiceSteps(vo).slice(0, barSteps(song)).filter(Boolean).length;
  if (!n || !per || (vo && vo.free)) return 1;
  const need = Math.ceil(n / per);
  return need <= 1 ? 1 : need <= 2 ? 2 : need <= 4 ? 4 : Math.ceil(need / 4) * 4;
}

/* ==========================================================================
   Generators: everything Reroll can give comes from here. Acid by default.
   ========================================================================== */
const genVoice = (rng) => ({ tune: 0.3 + rng() * 0.4, decay: 0.2 + rng() * 0.6, tone: 0.2 + rng() * 0.6, drive: rng() * 0.5 });
/* a patch for the engine in hand (the 303 unless the player chose another): the same filter ranges for all of them */
function genAcid(rng, engine) {
  const e = ENGINES.includes(engine) ? engine : 'acid';
  const wave = e === 'acid' ? (chance(rng, 0.5) ? 0 : chance(rng, 0.5) ? 1 : Math.round(rng() * 100) / 100) : Math.round(rng() * 100) / 100;
  const o = { engine: e, wave, color: 0, cutoff: 0.15 + rng() * 0.45, res: 0.45 + rng() * 0.5, env: 0.3 + rng() * 0.65, dec: 0.15 + rng() * 0.6, accent: 0.4 + rng() * 0.55 };
  if (e !== 'acid') o.color = Math.round(rng() * 100) / 100; // the 303's sub stays off: an idea is a plain 303
  return o;
}
/* one bar: four on the floor, a backbeat, off-beat hats */
function genAcidBeat(rng, dens = rng()) {
  const lanes = blankLanes(16);
  const hat = pick(rng, ['off', 'off', 'eighths', 'sixteenths']), back = pick(rng, [2, 2, 2, 1, 1, -1]);
  for (let i = 0; i < 16; i++) {
    if (i % 4 === 0) lanes[0][i] = { v: 0.95 };
    else if (dens > 0.55 && (i === 14 || i === 7) && chance(rng, 0.25)) lanes[0][i] = { v: 0.7 };
    if (back >= 0 && (i === 4 || i === 12)) lanes[back][i] = { v: 0.9 };
    if (i % 4 === 2) lanes[chance(rng, 0.75) ? OPEN : HAT][i] = { v: 0.8 };
    else if (hat === 'sixteenths' || (hat === 'eighths' && i % 2 === 0)) lanes[HAT][i] = { v: i % 4 === 0 ? 0.5 : 0.65 };
    if (i % 4 !== 0 && chance(rng, dens * 0.18)) lanes[RIM][i] = { v: 0.7 };
  }
  if (chance(rng, 0.25)) for (const i of pick(rng, [[3, 6, 11, 14], [2, 7, 10, 15], [6, 14], [3, 11]])) lanes[COW][i] = { v: 0.7 };
  return lanes;
}
/* a second bar: the first with a couple of things moved */
function varyBeat(rng, bar) {
  const l = clone(bar), moves = rint(rng, 2, 3);
  for (let k = 0; k < moves; k++) {
    const m = rint(rng, 0, 4);
    if (m === 0) l[0][pick(rng, [14, 11, 7])] = { v: 0.75 };
    else if (m === 1) l[1][pick(rng, [15, 7, 10])] = { v: 0.5 };
    else if (m === 2) { const i = pick(rng, [14, 6, 10]); l[OPEN][i] = { v: 0.8 }; l[HAT][i] = null; }
    else if (m === 3) { const on = l[HAT].map((s, i) => (isHit(s) ? i : -1)).filter((i) => i >= 0); if (on.length) l[HAT][pick(rng, on)] = null; }
    else l[RIM][pick(rng, [3, 6, 9, 11, 13])] = { v: 0.7 };
  }
  return l;
}
/* a fill: the bar it ends, with a roll building through its second half */
function genFill(rng, bar) {
  const l = clone(bar), from = pick(rng, [8, 8, 12]), roll = pick(rng, [1, 1, 2]), every = from === 8 && chance(rng, 0.5) ? 2 : 1;
  for (let i = from; i < 16; i++) {
    l[HAT][i] = null; l[OPEN][i] = null; l[1][i] = null; l[2][i] = null;
    if ((i - from) % every === 0) l[roll][i] = { v: 0.45 + 0.5 * (i - from) / (15 - from) };
    if (i % 4 !== 0 || chance(rng, 0.5)) l[0][i] = null;
  }
  l[OPEN][15] = chance(rng, 0.4) ? { v: 0.9 } : null;
  if (l[OPEN][15]) l[roll][15] = l[roll][15] || { v: 0.95 };
  return l;
}
/* a register for a line: a note outside it moves by octaves to a place
   inside, or to the nearest edge when the register is under an octave */
const RANGE_MIN = 2; // a register is three scale steps at the least
function cleanRange(r) {
  let lo = r && Number.isFinite(r[0]) ? clamp(Math.round(r[0]), 0, BASS_DEGREES - 1 - RANGE_MIN) : 0;
  let hi = r && Number.isFinite(r[1]) ? clamp(Math.round(r[1]), RANGE_MIN, BASS_DEGREES - 1) : BASS_DEGREES - 1;
  if (hi - lo < RANGE_MIN) hi = lo + RANGE_MIN;
  return [lo, hi];
}
function foldDegree(s, lo, hi) {
  while (s > hi && s - 7 >= lo) s -= 7;
  while (s < lo && s + 7 <= hi) s += 7;
  return clamp(s, lo, hi);
}
function fitRange(cells, range) {
  const [lo, hi] = cleanRange(range);
  return cells.map((c) => (c && c.n ? Object.assign({}, c, { n: { s: foldDegree(c.n.s | 0, lo, hi) } }) : c));
}
/* sixteen cells around the root with octave jumps */
function genAcidLine(rng, dens = rng()) {
  const home = 7, near = [0, 0, 0, 2, 4, 6, -1, 3, 7, 7, -7], cells = [];
  let cur = home;
  for (let i = 0; i < 16; i++) {
    if (i > 0 && !chance(rng, 0.45 + dens * 0.5)) { cells.push({ r: 1 }); continue; }
    cur = chance(rng, 0.55) ? home + pick(rng, near) : clamp(cur + rint(rng, -2, 2), 0, BASS_DEGREES - 1);
    cells.push({ v: PLAIN_V, n: { s: clamp(cur, 0, BASS_DEGREES - 1) } });
  }
  return cells;
}
function mutateLine(rng, cells) {
  const c = clone(cells), moves = rint(rng, 3, 5);
  for (let k = 0; k < moves; k++) {
    const i = rint(rng, 1, 15);
    if (isHit(c[i]) && chance(rng, 0.3)) c[i] = { r: 1, n: c[i].n };
    else c[i] = { v: isHit(c[i]) ? c[i].v : PLAIN_V, n: { s: clamp(7 + pick(rng, [0, 2, 3, 4, 6, 7, -1, -3, -7]), 0, BASS_DEGREES - 1) } };
  }
  return cleanCells(c);
}
function genFeel(rng, cells) {
  return cells.map((c, i) => {
    if (!isHit(c)) return clone(c);
    const o = { v: chance(rng, 0.3) ? ACCENT_V : PLAIN_V, n: clone(c.n) };
    if (i > 0 && isHit(cells[i - 1]) && chance(rng, 0.3)) o.tie = true;
    return o;
  });
}
const VOICE_PHRASES = ['acid', 'move your body', 'feel the bass', 'work it', 'machine music', 'jack the house', 'in the night', 'deeper', 'everybody', 'this is acid', 'lose control', 'the future', 'higher', 'can you feel it'];
const genWords = (rng) => pick(rng, VOICE_PHRASES);
const VOICE_RHYTHMS = [[0, 3, 6, 10], [0, 2, 4, 6], [2, 6, 10, 14], [0, 4, 8, 12], [0, 3, 6, 8, 11, 14], [4, 6, 12, 14], [0, 6, 8, 14], [0, 2, 3, 6, 10, 11], [0, 3, 8, 11], [2, 4, 5, 10, 12, 13]];
function genVoiceSteps(rng) { const on = pick(rng, VOICE_RHYTHMS); return Array.from({ length: 16 }, (x, i) => on.includes(i)); }
function genKey(rng) { return { key: rint(rng, 0, 11), scale: pick(rng, DARK_SCALES) }; }
function genKeys(rng, n = 4) {
  // never the same kind of scale twice, nor the same root
  const out = [];
  while (out.length < n) { const k = genKey(rng); if (!out.some((o) => o.scale === k.scale || o.key === k.key)) out.push(k); }
  return out;
}
const NAME_A = ['Night', 'Glass', 'Copper', 'Velvet', 'Paper', 'Static', 'Hollow', 'Neon', 'Salt', 'Amber', 'Low', 'Slow', 'Silver', 'Quiet', 'Wild', 'Iron', 'Soft', 'Lunar', 'Dust', 'Echo'];
const NAME_B = ['Signal', 'Garden', 'Engine', 'Tide', 'Room', 'Weather', 'Motel', 'Orbit', 'Machine', 'Season', 'Harbor', 'Window', 'Fever', 'Circuit', 'Field', 'Drift', 'River', 'Static', 'Mirror', 'Arcade'];
const genName = (rng) => (chance(rng, 0.2) ? pick(rng, NAME_B) : pick(rng, NAME_A) + ' ' + pick(rng, NAME_B));

/* ==========================================================================
   The deck
   Every song has a fixed plan of points (song.plan), each dealt once, in a
   random but sensible order. A point is {task, target, state: todo | done |
   skipped}. A task has: id, name, cat, optional track, ready(song, target),
   optional resolve (fill in the target at deal time), gen(song, card, rng)
   -> card.given (+ card.idea) or card.options, and commit(song, card,
   result). commit is the only place a card writes the song.
   ========================================================================== */
const CATS = ['sound', 'rhythm', 'pitch', 'structure', 'movement', 'mix', 'song'];
const TASKS = {};
function task(def) { TASKS[def.id] = def; }
function buildPlan() {
  const pts = [], add = (task, target = {}) => pts.push({ task, target, state: 'todo' });
  add('tempo'); add('key');
  add('kit'); add('bass'); add('bassAlt'); add('drive'); add('delay');
  add('beat', { beat: 'a' }); add('beatB', { beat: 'b' });
  add('fill'); add('roll');
  add('line', { line: 'main' }); add('line2', { line: 'b' });
  add('words'); add('voice');
  add('master'); add('name');
  return pts;
}
const taskSettled = (song, id) => song.plan.every((p) => p.task !== id || p.state !== 'todo');
const keySettled = (song) => taskSettled(song, 'key');
/* the settings that are not cards: the header sets tempo and swing at any
   time, the track boxes set the two levels */
function setTempo(song, v) { song.tempo = clamp(Math.round(v), TEMPO_MIN, TEMPO_MAX); }
function setMeter(song, v) { song.meter = METERS.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a)); }
const SWING_MAX = 69;
function setSwing(song, v) { song.swing = clamp(Math.round(v), 50, SWING_MAX); }
function setLevel(song, track, v) { song.levels[track].level = clamp(v, 0, 1); }
const madeBeats = (song) => BEATS.filter((b) => hasBeat(song, b));
const madeLines = (song) => LINES.filter((l) => hasLine(song, l));

/* ---------- song ---------- */
/* tempo and swing, dragged, on one card (and always in the header) */
task({
  id: 'tempo', name: 'Tempo and swing', cat: 'song', ready: () => true,
  gen(song, card, rng) { card.given = { tempo: song.tempo, swing: song.swing }; card.idea = { tempo: rint(rng, 112, 140), swing: chance(rng, 0.3) ? 50 : 52 + Math.floor(rng() * 12) }; },
  commit(song, card, res) { const d = res.draft || card.given; setTempo(song, d.tempo); setSwing(song, d.swing); },
});
task({
  id: 'key', name: 'Key', cat: 'pitch', ready: () => true,
  gen(song, card, rng) { card.options = genKeys(rng, 4); },
  commit(song, card, res) { if (res.pick == null) return; const o = card.options[res.pick]; song.key = o.key; song.scale = o.scale; },
});
task({
  id: 'name', name: 'Name', cat: 'song', ready: (song) => hasMaterial(song, 'drums') && hasMaterial(song, 'bass'),
  gen(song, card, rng) { card.given = song.name || ''; card.idea = genName(rng); },
  commit(song, card, res) { song.name = String(res.draft ?? card.given).trim().slice(0, 40); },
});
/* the master, near the end: how hard the bus is glued, and a smile curve
   (lows and highs up, mids down a little) with one depth */
task({
  id: 'master', name: 'Master', cat: 'mix', ready: (song) => hasMaterial(song, 'drums') && hasMaterial(song, 'bass'),
  gen(song, card, rng) { card.given = { glue: song.glue, smile: song.smile || 0 }; card.idea = { glue: Math.round((0.3 + rng() * 0.5) * 100) / 100, smile: Math.round((0.2 + rng() * 0.5) * 100) / 100 }; },
  commit(song, card, res) { const d = res.draft || card.given; song.glue = clamp(d.glue, 0, 1); song.smile = clamp(d.smile, 0, 1); },
});

/* ---------- sounds ---------- */
/* every drum on one card (the hats, closed and open, share one set of
   settings), and a second set on another. The same for the bass. Which
   sound plays where, and whether it holds or morphs, is the arranger's. */
const sharedHats = (voices) => { const v = clone(voices); v[OPEN] = clone(v[HAT]); return v; };
task({
  id: 'kit', name: 'Drum sounds', cat: 'sound', track: 'drums', ready: (song) => hasMaterial(song, 'drums') || taskSettled(song, 'beat'), // no shaping drums before a beat
  gen(song, card, rng) { card.given = clone(song.kit.voices); card.idea = DRUM_LANES.map(() => genVoice(rng)); card.idea[HAT].move = rint(rng, 0, HAT_PRESETS - 1); card.idea = sharedHats(card.idea); },
  commit(song, card, res) { song.kit.voices = sharedHats(res.draft || card.given); song.hats = hatPreset(song.kit.voices[HAT].move); },
});
task({
  id: 'bass', name: 'Bass', cat: 'sound', track: 'bass', ready: () => true,
  gen(song, card, rng) { card.given = clone(song.acid); card.idea = genAcid(rng, card.eng || card.given.engine); },
  commit(song, card, res) { song.acid = clone(res.draft || card.given); },
});
task({
  id: 'bassAlt', name: 'Second bass', cat: 'sound', track: 'bass', ready: (song) => hasLine(song, 'main') && taskSettled(song, 'bass'),
  gen(song, card, rng) { card.given = clone(song.acidAlt || song.acid); card.idea = genAcid(rng, card.eng || card.given.engine); },
  commit(song, card, res) { song.acidAlt = clone(res.draft || card.given); },
});
/* drive and the echo sit on the bass and open off (mix 0). What the card
   sets is each at its most: the arranger brings the echo in and out (the
   track is mostly dry) and leans on the drive more in some sections. */
task({
  id: 'drive', name: 'Drive', cat: 'sound', track: 'bass', ready: (song) => hasLine(song, 'main'),
  gen(song, card, rng) { card.given = clone(song.fx.drive); card.idea = { a: 0.15 + rng() * 0.8, mix: 0.4 + rng() * 0.6 }; },
  commit(song, card, res) { song.fx.drive = clone(res.draft || card.given); },
});
task({
  id: 'delay', name: 'Echo', cat: 'sound', track: 'bass', ready: (song) => hasLine(song, 'main'),
  gen(song, card, rng) { card.given = clone(song.fx.delay); card.idea = { time: pick(rng, [1, 1, 2, 3]), fb: 0.3 + rng() * 0.4, tone: 0.25 + rng() * 0.6, mix: 0.4 + rng() * 0.5 }; },
  commit(song, card, res) { song.fx.delay = clone(res.draft || card.given); },
});

/* ---------- drum loops ---------- */
/* two beats, each one bar with a card for its second bar (which opens as a copy of the first) */
for (const [id, beat, bar] of [['beat', 'a', 0], ['beatB', 'b', 0]]) task({
  id, name: (beat === 'a' ? 'Beat' : 'Second beat') + (bar ? ', bar 2' : ''), cat: 'rhythm', track: 'drums',
  ready: (song) => id === 'beat' || hasBeat(song, 'a'),
  gen(song, card, rng) {
    const m = song.beats[beat];
    card.given = !m ? blankLanes(16) : barOf(m, bar && m[0].length > 16 ? 1 : 0);
    card.idea = bar ? varyBeat(rng, barOf(m, 0)) : genAcidBeat(rng);
  },
  commit(song, card, res) { setBar(song, beat, bar, exclusiveHats(res.draft || card.given)); },
});
/* a fill is made on one of the beats; which is picked at the deal */
function resolveBeat(song, target, rng, used) {
  if (target.beat && song.beats[target.beat]) return target;
  const ok = madeBeats(song), fresh = ok.filter((b) => !used(b)), pool = fresh.length ? fresh : ok;
  target.beat = pool.includes(song.last.beat) ? song.last.beat : pick(rng, pool);
  return target;
}
task({
  id: 'fill', name: 'Fill', cat: 'structure', track: 'drums', ready: (song) => madeBeats(song).length > 0,
  resolve(song, target, rng) { if (target.index == null) target.index = song.fills.length; return resolveBeat(song, target, rng, (b) => song.fills.some((f) => f && f.of === b)); },
  gen(song, card, rng) { const f = song.fills[card.target.index], src = f ? f.lanes : lastBar(song.beats[card.target.beat]); card.given = clone(src); card.idea = genFill(rng, src); },
  commit(song, card, res) { const i = Math.min(card.target.index, song.fills.length); song.fills[i] = { of: card.target.beat, lanes: exclusiveHats(clone(res.draft || card.given)) }; },
});
/* a roll: a fill of nothing but the kick and the snare, with one or the
   other on every step. It opens as all snares; the player says which steps
   are the kick's. */
const rollLanes = (kicks) => { const l = blankLanes(16); for (let i = 0; i < 16; i++) l[kicks && kicks[i] ? 0 : 1][i] = { v: 0.9 }; return l; };
const rollKicks = (lanes) => Array.from({ length: 16 }, (x, i) => !!(lanes && lanes[0] && isHit(lanes[0][i])));
/* kicks thinning out through the bar, so it ends on the snare */
function genRoll(rng) {
  const every = pick(rng, [2, 3, 4, 4]), from = rint(rng, 8, 13);
  return rollLanes(Array.from({ length: 16 }, (x, i) => i === 0 || (i < from ? i % every === 0 || chance(rng, 0.15) : chance(rng, 0.12))));
}
task({
  id: 'roll', name: 'Roll', cat: 'structure', track: 'drums', ready: (song) => madeBeats(song).length > 0,
  resolve(song, target, rng) { if (target.index == null) target.index = song.fills.length; return resolveBeat(song, target, rng, (b) => song.fills.some((f) => f && f.of === b)); },
  gen(song, card, rng) { card.given = rollLanes(); card.idea = genRoll(rng); },
  commit(song, card, res) { const i = Math.min(card.target.index, song.fills.length); song.fills[i] = { of: card.target.beat, lanes: rollLanes(rollKicks(res.draft || card.given)) }; },
});

/* ---------- basslines ---------- */
task({
  id: 'line', name: 'Bassline', cat: 'pitch', track: 'bass', ready: (song) => keySettled(song),
  gen(song, card, rng) { card.given = clone(song.lines.main) || blankCells(); card.idea = genFeel(rng, genAcidLine(rng)); },
  commit(song, card, res) { song.lines.main = cleanCells(res.draft || card.given); },
});
/* the second and third lines open as copies of the first */
for (const [id, line, after] of [['line2', 'b', 'line']]) task({
  id, name: id === 'line2' ? 'Second line' : 'Third line', cat: 'pitch', track: 'bass',
  ready: (song) => hasLine(song, 'main') && taskSettled(song, after),
  gen(song, card, rng) { card.given = clone(song.lines[line] || song.lines.main); card.idea = mutateLine(rng, song.lines.main); },
  commit(song, card, res) { song.lines[line] = cleanCells(res.draft || card.given); },
});

/* ---------- odd ways to do a card ---------- */
/* Now and then a card is dealt with another way in: an arpeggiator or a
   picture for the bassline, a number for a fill. `card.alt` names it and
   `card.altState` is what the player has entered; `altDraft` turns that into
   the card's ordinary draft, which the player can then edit as usual. */
const ALTS = { line: ['draw', 'slosh', 'spell', 'pong', 'date'], fill: ['binary', 'morse'] };
const ALT_RARE = { date: 0.25 };
const ALT_CHANCE = 0.22;
const PIC_ROWS = 12;
const altStart = (alt) => ({
  slosh: { h: null }, draw: { px: Array.from({ length: 16 }, () => []) }, binary: { num: '' }, date: { d: '', m: '', y: '' }, spell: { word: '' }, morse: { word: '' },
  pong: { rows: Array(16).fill(null), acc: Array(16).fill(false) },
}[alt]);
/* a word: each letter a scale step, a to k up from the root, then round again; the word repeats along the bar */
function spellLine(word) {
  const w = String(word || '').toLowerCase().replace(/[^a-z ]/g, '');
  if (!/[a-z]/.test(w)) return null;
  return Array.from({ length: 16 }, (x, i) => { const ch = w[i % w.length]; return ch === ' ' ? { r: 1 } : { v: i % w.length === 0 ? ACCENT_V : PLAIN_V, n: { s: 7 + (ch.charCodeAt(0) - 97) % 11 } }; });
}
/* a date, or any digits: each one a scale step up from the root, 0 a rest */
function dateLine(num) {
  const d = String(num == null ? '' : num).replace(/[^0-9]/g, '');
  if (!d) return null;
  return Array.from({ length: 16 }, (x, i) => { const n = +d[i % d.length]; return n ? { v: PLAIN_V, n: { s: 6 + n } } : { r: 1 }; });
}
/* Pong: the ball writes the step it is over, out and back, for as long as the
   rally lasts: `rows` is the row it last had at each step, `acc` where it came
   off the top or the bottom */
function pongLine(rows, acc) {
  if (!rows || !rows.some((r) => r != null)) return null;
  return Array.from({ length: 16 }, (x, i) => (rows[i] == null ? { r: 1 } : { v: acc && acc[i] ? ACCENT_V : PLAIN_V, n: { s: clamp(Math.round(rows[i]), 0, BASS_DEGREES - 1) } }));
}
/* Morse: a word in dots and dashes along the bar, a dot a hat and a dash a snare, a gap between letters */
const MORSE = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..' };
/* as many of the word's last letters as fit the bar, whole */
function morseCode(word, n = 16) {
  const all = String(word || '').toLowerCase().replace(/[^a-z]/g, '').split('').map((ch) => MORSE[ch]), keep = [];
  let len = 0;
  for (let k = all.length - 1; k >= 0; k--) { const add = all[k].length + (keep.length ? 1 : 0); if (len + add > n) break; keep.unshift(all[k]); len += add; }
  return keep.join(' ');
}
function morseFill(lanes, word, n = 16) {
  const code = morseCode(word, n);
  if (!code) return null;
  const out = clone(lanes);
  for (const l of [1, HAT, OPEN]) out[l] = Array(16).fill(null);
  for (let i = 0; i < code.length; i++) { if (code[i] === '.') out[HAT][i] = { v: 0.9 }; if (code[i] === '-') out[1][i] = { v: 0.9 }; }
  return out;
}
/* a slosh of acid, frozen: its surface, sixteen heights from 0 to 1, is the line; the crests are accents */
function sloshLine(h) {
  if (!h || !h.length) return null;
  return Array.from({ length: 16 }, (x, i) => {
    const y = clamp(+h[i % h.length] || 0, 0, 1), a = clamp(+h[(i + h.length - 1) % h.length] || 0, 0, 1), b = clamp(+h[(i + 1) % h.length] || 0, 0, 1);
    return { v: y > a && y >= b ? ACCENT_V : PLAIN_V, n: { s: clamp(Math.round(y * (BASS_DEGREES - 1)), 0, BASS_DEGREES - 1) } };
  });
}
/* a picture: sixteen columns of painted rows (0 at the bottom). Each column's
   ink becomes a note at its middle height; a lot of ink is an accent; none, a rest. */
function pictureLine(px) {
  if (!px || !px.some((c) => c && c.length)) return null;
  return Array.from({ length: 16 }, (x, i) => {
    const c = px[i] || [];
    if (!c.length) return { r: 1 };
    const mid = c.reduce((a, b) => a + b, 0) / c.length;
    return { v: c.length >= 3 ? ACCENT_V : PLAIN_V, n: { s: clamp(Math.round(mid / (PIC_ROWS - 1) * (BASS_DEGREES - 1)), 0, BASS_DEGREES - 1) } };
  });
}
/* a number, written in binary and repeated along the bar: the ones are snare hits */
function binaryBits(num) {
  const d = String(num == null ? '' : num).replace(/[^0-9]/g, '').slice(0, 15);
  return d ? BigInt(d).toString(2).repeat(16).slice(0, 16) : '';
}
function binaryFill(lanes, num) {
  const bits = binaryBits(num);
  if (!bits) return null;
  const out = clone(lanes);
  out[1] = Array.from({ length: 16 }, (x, i) => (bits[i] === '1' ? { v: 0.9 } : null));
  return out;
}
function altDraft(card) {
  const st = card.altState, g = card.given;
  const made = { slosh: () => sloshLine(st.h), draw: () => pictureLine(st.px), binary: () => binaryFill(g, st.num), spell: () => spellLine(st.word), date: () => dateLine(String(st.d || '') + String(st.m || '') + String(st.y || '')), pong: () => pongLine(st.rows, st.acc), morse: () => morseFill(g, st.word, st.n || 16) }[card.alt]();
  return made || clone(g);
}
/* testing: a song that goes through every odd way in once, before its cards */
const TEST_ALTS = [['binary', 'fill', { index: 0, beat: 'a' }], ['morse', 'fill', { index: 0, beat: 'a' }],
  ['slosh', 'line', { line: 'main' }], ['draw', 'line', { line: 'main' }], ['spell', 'line', { line: 'main' }], ['pong', 'line', { line: 'main' }], ['date', 'line', { line: 'main' }]];
function startTest(song) {
  song.test = TEST_ALTS.map((x) => x[0]); song.testing = true;
  song.beats.a = genAcidBeat(rngFrom(nextSeed(song))); // something to play along and to make fills of
  for (const p of song.plan) if (p.task === 'key') p.state = 'skipped';
  return song;
}
function nextTest(song) {
  while (song.test && song.test.length) {
    const [alt, id, target] = TEST_ALTS.find((x) => x[0] === song.test[0]);
    song.test.shift();
    const card = openTask(song, id, target);
    if (card) { card.alt = alt; card.altState = altStart(alt); return card; }
  }
  delete song.test;
  return null;
}

/* ---------- the voice ---------- */
task({
  id: 'words', name: 'Words', cat: 'song', track: 'voice', ready: (song) => hasMaterial(song, 'drums'),
  gen(song, card, rng) { card.given = song.voice.text; card.idea = genWords(rng); },
  commit(song, card, res) { song.voice.text = cleanWords(res.draft ?? card.given); },
});
task({
  id: 'voice', name: 'Voice', cat: 'rhythm', track: 'voice', ready: (song) => hasVoice(song),
  gen(song, card, rng) {
    const vo = Object.assign(defaultWords(), song.voice), r = (a, b) => Math.round((a + rng() * (b - a)) * 100) / 100;
    card.given = { steps: voiceSteps(vo).slice(), bars: voiceTurns(vo), free: !!vo.free }; for (const k of VOICE_KNOBS) card.given[k] = vo[k];
    card.idea = { steps: genVoiceSteps(rng), bars: pick(rng, [[1, 1, 1, 1], [1, 1, 1, 1], [1, 0, 1, 0], [0, 1, 0, 1], [0, 0, 0, 1], [1, 0, 0, 0], [1, 1, 0, 0], [0, 0, 1, 1], [1, 0, 1, 1]]).map(Boolean), free: chance(rng, 0.3), pitch: rint(rng, 5, BASS_DEGREES - 1), speak: r(0, 1), human: chance(rng, 0.25) ? 0 : r(0.2, 1), decay: r(0.4, 1), size: r(0.25, 0.8), breath: chance(rng, 0.25) ? r(0.3, 1) : 0, crush: chance(rng, 0.3) ? r(0.2, 0.8) : 0, ring: chance(rng, 0.25) ? r(0.2, 0.9) : 0 };
    if (card.idea.free) card.idea.steps = card.idea.steps.map((x, i) => i === 0 || (i === 8 && chance(rng, 0.5)));
  },
  commit(song, card, res) {
    const d = res.draft || card.given, vo = song.voice;
    vo.steps = Array.from({ length: 16 }, (x, i) => !!d.steps[i]); vo.bars = voiceTurns(d); vo.free = !!d.free; vo.pitch = clamp(Math.round(d.pitch), 0, BASS_DEGREES - 1);
    for (const k of VOICE_KNOBS) if (k !== 'pitch') vo[k] = clamp(d[k] == null ? defaultWords()[k] : +d[k] || 0, 0, 1);
  },
});

/* ---------- after the cards: one screen per loop ---------- */
/* a bar of drums with the drums' own sound; a bassline with its accents,
   slides, sound and effects. Not in the plan: opened from the map. */
task({
  id: 'editBeat', name: 'Drums', cat: 'rhythm', track: 'drums', ready: (song, t) => (t.fill != null ? !!song.fills[t.fill] : !!song.beats[t.beat]),
  gen(song, card, rng) {
    const t = card.target, lanes = t.fill != null ? song.fills[t.fill].lanes : barOf(song.beats[t.beat], t.bar || 0);
    card.given = { lanes: clone(lanes), voices: clone(song.kit.voices) };
    card.idea = { lanes: t.fill != null ? genFill(rng, lanes) : genAcidBeat(rng), voices: clone(song.kit.voices) };
  },
  commit(song, card, res) {
    const d = res.draft || card.given, t = card.target;
    if (t.fill != null) song.fills[t.fill].lanes = exclusiveHats(clone(d.lanes)); else setBar(song, t.beat, t.bar || 0, exclusiveHats(clone(d.lanes)));
    song.kit.voices = sharedHats(d.voices);
  },
});
task({
  id: 'editLine', name: 'Bass', cat: 'pitch', track: 'bass', ready: (song, t) => !!song.lines[t.line],
  gen(song, card, rng) {
    const base = { acid: clone(song.acid), drive: clone(song.fx.drive), delay: clone(song.fx.delay) };
    card.given = Object.assign({ cells: clone(song.lines[card.target.line]) }, base);
    card.idea = Object.assign({ cells: genFeel(rng, genAcidLine(rng)) }, clone(base));
  },
  commit(song, card, res) {
    const d = res.draft || card.given;
    song.lines[card.target.line] = cleanCells(d.cells);
    song.acid = clone(d.acid); song.fx.drive = clone(d.drive); song.fx.delay = clone(d.delay);
  },
});

/* ---------- drawing ---------- */
const settled = (song) => song.plan.filter((p) => p.state !== 'todo').length;
const progress = (song) => settled(song) / song.plan.length;
/* what can be dealt now. Two things are kept for the end, as long as anything else is ready:
   the master is one of the last three cards, the words and the voice among the last six. */
const LAST = { master: 3, words: 6, voice: 6 };
function readyPoints(song) {
  const left = song.plan.filter((p) => p.state === 'todo').length;
  const all = song.plan.map((p, i) => ({ p, i })).filter(({ p }) => p.state === 'todo' && TASKS[p.task].ready(song, p.target));
  const now = all.filter(({ p }) => !(LAST[p.task] && left > LAST[p.task]));
  return now.length ? now : all;
}
/* sensible order without a fixed one: the key before any notes, the first
   beat and line early, their edits next, polish and the mix late, and a
   pull toward the track the last card worked on */
const WEIGHT = { beat: 3, line: 3, beatB: 2.5, line2: 2.5, kit: 2, bass: 2, fill: 1.5, roll: 1.5, voice: 2.5 };
const LATE = { master: 3, name: 5 };
function pointWeight(song, p) {
  const f = progress(song), t = p.task;
  let w;
  if (t === 'key') w = 4 + 6 * (1 - f) ** 2;
  else if (t === 'tempo') w = song.seqAt != null ? 4 : 0; // once there is a sequence to hear it on (deal brings it within three cards)
  else if (WEIGHT[t]) w = WEIGHT[t];
  else if (LATE[t]) w = 0.02 + 3 * f ** LATE[t];
  else w = 0.08 + 2.5 * f * f; // drive, echo, sweep, the second sounds
  const last = song.history[song.history.length - 1], track = TASKS[t].track;
  if (last && track && track === last.track) w *= 4;
  return w;
}
/* everything is settled or can't run: the app writes the arrangement */
function finishCards(song) {
  song.current = null; song.done = song.ended = true;
  if (!song.arr) song.arr = arrange(song);
}
/* deal the next card: seeded from the song, so a path replays exactly.
   Never the task that was just dealt, unless nothing else is left. */
function deal(song) {
  const rng = rngFrom(nextSeed(song));
  const all = readyPoints(song);
  if (!all.length) { finishCards(song); return null; }
  let pool = all.filter((x) => x.p.task !== song.lastTask);
  if (!pool.length) pool = all;
  // the tempo card comes within three cards of the first sequence
  const tempo = all.find((x) => x.p.task === 'tempo'), due = tempo && song.seqAt != null && song.history.length - song.seqAt >= 2;
  const { p, i } = due ? tempo : weighted(rng, pool, pool.map((x) => pointWeight(song, x.p)));
  const t = TASKS[p.task];
  const target = t.resolve ? t.resolve(song, clone(p.target), rng) : clone(p.target);
  const card = { n: song.history.length, point: i, task: p.task, target, seed: nextSeed(song), secs: 0 };
  generate(song, card);
  const alts = ALTS[card.task]; // seeded from the card, so the song's own stream is left alone
  if (alts) { const r = rngFrom((card.seed ^ 0x51ed270b) >>> 0); if (chance(r, ALT_CHANCE)) { card.alt = weighted(r, alts, alts.map((a) => ALT_RARE[a] || 1)); card.altState = altStart(card.alt); } }
  song.current = card;
  song.lastTask = card.task;
  return card;
}
function generate(song, card) {
  for (const k of ['given', 'idea', 'options']) delete card[k];
  TASKS[card.task].gen(song, card, rngFrom(card.seed));
}
/* a card opens on the song as it is. Its idea is generated material the
   player can ask for with a Reroll; defaultResult takes it (or the first
   option), for runs and tests that play a song through. */
const defaultResult = (card) => (card.idea !== undefined ? { draft: clone(card.idea) } : { pick: 0 });
/* has the player changed anything? Done on an untouched card is a skip. */
const touched = (card, res) => !!res && (res.pick != null || res.tap != null || (res.draft != null && JSON.stringify(res.draft) !== JSON.stringify(card.given)));
function settle(song, state, entry) {
  const card = song.current;
  if (card.target.beat && song.beats[card.target.beat]) song.last.beat = card.target.beat;
  if (card.target.line && song.lines[card.target.line]) song.last.line = card.target.line;
  song.current = null;
  if (card.revisit) return card;
  if (song.plan[card.point]) song.plan[card.point].state = state;
  song.history.push(Object.assign({ task: card.task, cat: TASKS[card.task].cat, track: TASKS[card.task].track || null, secs: Math.round(card.secs || 0) }, entry));
  if (song.seqAt == null && (hasMaterial(song, 'drums') || hasMaterial(song, 'bass'))) song.seqAt = song.history.length;
  if (!readyPoints(song).length) finishCards(song);
  return card;
}
/* finish the current card: write its one part of the song */
function complete(song, res) {
  const card = song.current;
  if (!card) return null;
  res = res || card.result || {};
  if (!touched(card, res)) return skip(song); // nothing changed: the player is happy with it as it is
  TASKS[card.task].commit(song, card, res);
  if (!card.revisit) song.cardsDone++;
  return settle(song, 'done');
}
const skip = (song) => (song.current ? settle(song, 'skipped', { skipped: true }) : null);
/* the helper, kept in the song: Reroll spends one to have the card generate
   something (new options to choose from, or new material in the draft) */
function reroll(song) {
  const card = song.current;
  if (!card) return null;
  if (card.say == null) card.say = card.seed; // the card's line stays the one it was dealt with
  card.seed = nextSeed(song);
  if (card.draft && typeof card.draft.engine === 'string') card.eng = card.draft.engine; // a new bass sound stays on the engine the player chose
  delete card.result; delete card.draft;
  generate(song, card);
  if (card.idea !== undefined) { card.draft = clone(card.idea); card.result = { draft: card.draft }; }
  return card;
}
/* after the cards: open any task again on a given target, to edit that one
   thing. Finishing it writes it and changes nothing else. */
const canOpen = (song, id, target = {}) => !!TASKS[id] && !!TASKS[id].ready(song, target);
function openTask(song, id, target = {}) {
  if (song.current || !canOpen(song, id, target)) return null;
  const t = TASKS[id], rng = rngFrom(nextSeed(song));
  target = t.resolve ? t.resolve(song, clone(target), rng) : clone(target);
  const card = { n: song.history.length, point: -1, task: id, target, seed: nextSeed(song), secs: 0, revisit: true };
  generate(song, card);
  song.current = card;
  return card;
}
/* ---------- saving ---------- */
const serialize = (song) => JSON.stringify(song);
function deserialize(text) {
  const s = JSON.parse(text);
  if (!s || s.v !== 14) throw new Error('not a Mono song');
  // Heat used to end where its clip was hardest: that is now the middle of the knob
  if (s.heat !== 2) {
    const c = s.current, half = (d) => { if (d && typeof d.a === 'number' && typeof d.mix === 'number') d.a = d.a / 2; };
    half(s.fx && s.fx.drive);
    if (c) for (const d of [c.given, c.idea, c.draft, c.result && c.result.draft]) { half(d); half(d && d.drive); }
    s.heat = 2;
  }
  return s;
}

/* ==========================================================================
   The arranger. Once the cards are done the app lays the loops out as a
   track, as a starting point. Per section it decides:
     beat, line   which loops play together
     fills        [{bar, fill}]: fills, only ever on the fourth bar of a
                  four-bar cycle. `fill` is one of the player's (an index)
                  or one the arranger makes of the beat: 'kick' (only the
                  kick plays) or 'hats' (only the hats); `last`: only
                  the fill's last 4 to 10 steps play, after the beat
     mute         drum voices that sit the section out ({lanes, back}: back
                  = they return for the fills)
     hold         {lanes, bars}: drum voices that wait out the section's
                  first half and then come in: the kick and the backbeat
                  (or the backbeat alone), or some or all of the rest
     hats         {vel, len}: which of the hats' drawn movement the section
                  uses (absent: both)
     flat         the bassline plays without its accents
     voice        the typed words are spoken in this section
     swap         {from, to}: another drum (clap, rim or cowbell) takes the
                  snare's rhythm and the snare sits out
     borrow       [lanes]: drums that play the other beat's rhythm here
                  (never putting a kick and a snare on the same step)
     splice       {line, at}: from step `at` the bar is another bassline
     sparse       [steps]: the line as a two-bar loop, these notes left out
                  of the first bar of each pair
     climb        the line moves up this many scale steps each quarter of
                  the section (only in a build-up)
     lastDrop     [steps]: notes left out of the bar before the change
     cuts         drop-outs at the end of a phrase: part of a bar, never all
                  of it ({bar, from, len, lanes | 'all'}); they can land on
                  a fill, and then mostly take out drums that hit there in
                  both the beat and the fill. Every section's end has a
                  fill, a drop-out or both. Nothing drops a lot of drums on
                  the way into a section that itself starts with a lot out.
     sweep, res   the filter: held low, or moving; the resonance can rise
                  with it (res is added to the sound's own)
     bass, kit    which of the two sounds, held (a number) or morphing. The
                  filter's movement wins over the morphing sound's cutoff.
     drive        how much of the drive (0 to 1 of what the player set)
     echo         how much of the echo: the track is mostly dry; it is
                  brought up over a section, then held and brought down in
                  the next, or snapped off
   Anything that moves is a ramp {from, to, start, shape}: it holds `from`
   until `start` (a fraction of the section: all of it, its second half or,
   least often, its last bar) and then moves to `to` in a line or a curve.
   ========================================================================== */
function rampAt(r, frac) {
  if (r == null) return null;
  if (typeof r === 'number') return r;
  let u = clamp((frac - r.start) / Math.max(1e-6, 1 - r.start), 0, 1);
  if (r.shape === 'exp') u = u * u * u;
  return lerp(r.from, r.to, u);
}
const isRamp = (r) => r != null && typeof r === 'object';
/* a section's bassline as sixteen cells, before the per-bar variations */
function sectionCells(song, sc) {
  const cells = sc.line ? song.lines[sc.line] || song.lines.main : null, other = sc.splice ? song.lines[sc.splice.line] : null;
  return cells && other ? cells.map((c, j) => (j >= sc.splice.at ? other[j] : c)) : cells;
}
const TAIL_CHANCE = 0.15; // how often a fill is only its last 4 to 10 steps
function arrange(song, seed) {
  const rng = rngFrom(seed != null ? seed : nextSeed(song)), BS = barSteps(song);
  const beat = (...pref) => pref.find((b) => hasBeat(song, b)) || 'a';
  const line = (...pref) => pref.find((l) => hasLine(song, l)) || (hasLine(song, 'main') ? 'main' : null);
  const starts = (bars) => weighted(rng, [0, 0.5, (bars - 1) / bars], [5, 3, 1]); // the gradual ones are favoured
  const ramp = (bars, a, b, shape) => ({ from: a, to: b, start: starts(bars), shape: shape || pick(rng, ['lin', 'exp']) });
  const some = (list, n) => { const pool = list.slice(), out = []; while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]); return out.sort((a, b) => a - b); };
  const fillFor = (b) => { const all = song.fills.map((f, i) => i).filter((i) => song.fills[i]), own = all.filter((i) => song.fills[i].of === b), pool = own.length ? own : all; return pool.length ? pick(rng, pool) : null; };
  const onOf = (sc) => soundingLanes(song.beats[sc.beat]);
  const breakLine = line(pick(rng, ['b', 'main']), 'main');
  const S = [
    { role: 'intro', bars: pick(rng, [4, 8]), beat: beat('a'), line: chance(rng, 0.85) ? line('main') : null, quiet: true },
    { role: 'groove', bars: 8, beat: beat('a'), line: line('main') },
    { role: 'lift', bars: 8, beat: beat('b', 'a'), line: line('b', 'main') },
    { role: 'break', bars: pick(rng, [4, 8]), beat: beat(pick(rng, ['a', 'b']), 'a'), line: breakLine, quiet: true },
    { role: 'peak', bars: pick(rng, [8, 16]), beat: beat('b', 'a'), line: breakLine === 'b' ? line('main') : line('b', 'main') },
    { role: 'groove', bars: 8, beat: beat('a'), line: line('main') },
    { role: 'outro', bars: pick(rng, [4, 8]), beat: beat('a'), line: line('main'), quiet: true },
  ];
  // drum voices that sit a whole section out. The intro keeps at least half of them.
  S.forEach((sc) => {
    const on = onOf(sc), intro = sc.role === 'intro';
    if (on.length < 2 || !chance(rng, intro ? 0.7 : sc.quiet ? 0.9 : 0.15)) return;
    const pool = sc.quiet ? on : on.filter((l) => l !== 0);
    const most = intro ? (sc.line ? Math.floor(on.length / 2) : 1) : pool.length - 1;
    const n = sc.role === 'break' && chance(rng, 0.25) ? pool.length : rint(rng, 1, Math.max(1, most));
    if (pool.length) sc.mute = { lanes: some(pool, n), back: chance(rng, 0.5) };
  });
  // how much drumming a section has: the hits of its beat that are not sitting out
  const hitsOf = (b, out) => { const lanes = song.beats[b]; let n = 0; if (lanes) lanes.forEach((l, li) => { if (!(out || []).includes(li)) n += l.filter(isHit).length / (l.length / 16); }); return n; };
  const most = Math.max(1, ...S.map((sc) => hitsOf(sc.beat)));
  const sparse = (sc) => hitsOf(sc.beat, sc.mute && sc.mute.lanes) <= most * 0.72;
  // which of the two sounds: held for a section, or morphing into it from the one before.
  // Where the two bass sounds' filters differ, sparse drums mostly get the darker one.
  const dark = song.acidAlt && Math.abs(song.acidAlt.cutoff - song.acid.cutoff) > 0.05 ? (song.acidAlt.cutoff < song.acid.cutoff ? 1 : 0) : null;
  const sounds = (key, have) => {
    if (!have) return;
    let cur = 0, used = false;
    S.forEach((sc) => {
      let to = sc.role === 'groove' ? (chance(rng, 0.8) ? 0 : 1) : sc.role === 'intro' || sc.role === 'outro' ? (chance(rng, 0.3) ? 1 : 0) : chance(rng, 0.65) ? 1 : 0;
      if (key === 'bass' && dark != null && chance(rng, 0.7)) to = sparse(sc) ? dark : 1 - dark;
      if (to !== cur && chance(rng, 0.5)) sc[key] = ramp(sc.bars, cur, to); else if (to) sc[key] = 1;
      cur = to; used = used || (!!to && (key !== 'bass' || !!sc.line));
    });
    if (!used) S[4][key] = chance(rng, 0.5) ? ramp(S[4].bars, 0, 1) : 1;
  };
  sounds('bass', !!song.acidAlt);
  /* the drums' sound as the player set it is the most there is: a quieter
     section can have less of it, any mix of less drive, shorter decays and a
     duller tone (`low`), held (`kit` 1) or coming back up over the section (a ramp to 0) */
  {
    const want = { intro: 0.6, groove: 0.2, lift: 0.2, break: 0.65, peak: 0, outro: 0.5 }, r1 = (a, b) => Math.round((a + rng() * (b - a)) * 100) / 100;
    const parts = some(['drive', 'decay', 'tone'].filter((k) => k !== 'drive' || song.kit.voices.some((v) => v.drive > 0.05)), rint(rng, 1, 3)), low = {};
    for (const k of parts) low[k] = r1(0.35, 1);
    let cur = 0;
    S.forEach((sc, k) => {
      const to = chance(rng, want[sc.role]) ? 1 : 0;
      if (to) { sc.kit = 1; sc.low = low; } else if (cur && sc.role !== 'peak' && chance(rng, 0.4)) { sc.kit = ramp(sc.bars, 1, 0); sc.low = low; }
      cur = to;
    });
  }
  /* the filter. Its basis is the cutoff the player set on the section's bass
     sound, and mostly that is simply held. Sparse drums usually get a lower
     one, held low or opening from low over the section; a full section now
     and then holds it above. How far it moves is chosen for each section. */
  const r2 = (x) => Math.round(x * 100) / 100;
  const baseOf = (sc) => r2(lerp(song.acid.cutoff, (song.acidAlt || song.acid).cutoff, sc.bass == null ? 0 : isRamp(sc.bass) ? sc.bass.to : sc.bass));
  S.forEach((sc, k) => {
    if (!sc.line || !chance(rng, sparse(sc) ? 0.8 : sc.role === 'intro' ? 0.6 : 0.08)) return; // the intro may start low whatever its drums: quieter before the main part
    const base = baseOf(sc), lo = r2(clamp(base - (0.12 + rng() * 0.3), 0.03, 1));
    if (base - lo < 0.04) return; // the player's own setting is already as low as it goes: it is held
    const top = chance(rng, 0.3) ? r2(clamp(base + rng() * 0.2, 0, 1)) : base;
    sc.sweep = k === S.length - 1 ? { from: base, to: lo, start: 0, shape: 'lin' } : chance(rng, 0.35) ? lo : ramp(sc.bars, lo, top);
  });
  // and now and then a full section holds the filter open above the player's setting
  for (const sc of S) if (sc.sweep == null && sc.line && !sc.quiet && !sparse(sc) && chance(rng, sc.role === 'peak' ? 0.4 : 0.18)) { const base = baseOf(sc), hi = r2(clamp(base + 0.1 + rng() * 0.25, 0, 1)); if (hi - base > 0.04) sc.sweep = hi; }
  if (!S.some((sc) => isRamp(sc.sweep))) {
    const sc = S.find((x) => x.role === 'break' && x.line) || S.find((x) => x.line);
    if (sc) { const base = baseOf(sc), lo = r2(clamp(base - 0.3, 0.03, 1)); sc.sweep = base - lo > 0.04 ? ramp(sc.bars, lo, base) : ramp(sc.bars, base, r2(clamp(base + 0.3, 0, 1))); }
  }
  // the resonance can rise alongside a moving cutoff
  for (const sc of S) if (isRamp(sc.sweep) && chance(rng, 0.45)) sc.res = { from: 0, to: 0.15 + Math.round(rng() * 15) / 100, start: sc.sweep.start, shape: sc.sweep.shape };
  // the drive: all of it at the peak, less elsewhere, held or moving there
  if (song.fx.drive.mix > 0.02) {
    const want = { intro: 0.4, groove: 0.7, lift: 0.8, break: 0.4, peak: 1, outro: 0.5 };
    let cur = null;
    S.forEach((sc) => {
      const to = clamp(want[sc.role] + (sc.role === 'peak' ? 0 : (rng() - 0.5) * 0.3), 0, 1);
      if (sc.line) sc.drive = cur != null && Math.abs(to - cur) > 0.1 && chance(rng, 0.6) ? ramp(sc.bars, cur, to) : to;
      cur = to;
    });
  }
  // a full section: the peak, or the filter or the drive holding high. A build-up: something rising.
  const full = (sc) => sc.role === 'peak' || (typeof sc.drive === 'number' && sc.drive >= 0.85) || (typeof sc.sweep === 'number' && sc.sweep > baseOf(sc) + 0.04);
  const buildup = (sc) => sc.role === 'lift' || (isRamp(sc.sweep) && sc.sweep.to > sc.sweep.from) || (isRamp(sc.drive) && sc.drive.to > sc.drive.from);
  // keeping a section interesting: some drums wait out its first half (never in a full section)
  const BACK = [1, 2];
  S.forEach((sc) => {
    if (sc.quiet || sc.mute || sc.bars < 8 || full(sc) || !chance(rng, 0.45)) return;
    const on = onOf(sc), back = on.filter((l) => BACK.includes(l)), tops = on.filter((l) => l !== 0 && !BACK.includes(l));
    let lanes;
    if (chance(rng, 0.5)) lanes = chance(rng, 0.35) || !on.includes(0) ? back : [0].concat(back);
    else lanes = chance(rng, 0.5) ? tops : some(tops, rint(rng, 1, Math.max(1, tops.length - 1)));
    if (lanes.length && lanes.length < on.length) sc.hold = { lanes: lanes.slice().sort((a, b) => a - b), bars: sc.bars / 2 };
  });
  const outAtStart = (sc) => (sc ? (sc.mute ? sc.mute.lanes.length : 0) + (sc.hold ? sc.hold.lanes.length : 0) : 0);
  const thin = (sc) => !!sc && outAtStart(sc) > 0 && outAtStart(sc) * 2 >= onOf(sc).length;
  S.forEach((sc, k) => {
    const on = onOf(sc), last = k === S.length - 1;
    // the ends of the four-bar phrases: a fill, a drop-out for part of the bar, or both
    const cut = (bar, small, f) => {
      const len = pick(rng, (small ? [2, 3, 4] : [2, 3, 4, 4, 6, 8, 8, 12]).filter((x) => x <= BS - 2)), where = pick(rng, ['start', 'mid', 'end', 'end']);
      const from = where === 'start' ? 0 : where === 'end' ? BS - len : rint(rng, 1, BS - 1 - len);
      // over a fill: mostly the drums that hit in this stretch in both the beat and the fill
      if (f != null && song.fills[f]) {
        const lanes = song.beats[sc.beat], fl = song.fills[f].lanes;
        const both = on.filter((l) => { for (let j = from; j < from + len; j++) if (isHit(fl[l][j]) && isHit(lanes[l][(bar * 16 + j) % lanes[l].length])) return true; return false; });
        if (both.length && chance(rng, 0.75)) return { bar, from, len, lanes: some(both, rint(rng, 1, both.length)) };
      }
      return { bar, from, len, lanes: small ? [pick(rng, on)] : chance(rng, 0.4) || on.length < 2 ? 'all' : some(on, rint(rng, 1, on.length - 1)) };
    };
    const bare = []; // fills the arranger can make of the beat itself
    if (on.includes(0) && on.length > 1) bare.push('kick');
    if ((on.includes(HAT) || on.includes(OPEN)) && on.some((l) => l !== HAT && l !== OPEN)) bare.push('hats');
    if (!last && on.length) for (let bar = 3; bar < sc.bars; bar += 4) {
      const end = bar === sc.bars - 1, gentle = end && thin(S[k + 1]); // no big drop into a section that drops a lot
      let f = null;
      if (chance(rng, end ? 0.75 : 0.3)) {
        f = bare.length && !gentle && chance(rng, 0.2) ? pick(rng, bare) : fillFor(sc.beat);
        if (f == null && bare.length && !gentle && chance(rng, 0.5)) f = pick(rng, bare);
      }
      if (f != null) {
        const fe = { bar, fill: f };
        // now and then only the fill's last few steps: the beat carries on until then
        if (chance(rng, TAIL_CHANCE)) fe.last = rint(rng, 4, Math.min(10, BS - 2));
        (sc.fills = sc.fills || []).push(fe);
      }
      if (typeof f === 'string' || (gentle && f != null)) continue;
      // a section never just runs into the next: with no fill, its end always has a drop-out
      if (chance(rng, f != null ? 0.35 : end ? 1 : sc.bars === 16 && bar === 7 ? 0.6 : 0.2)) (sc.cuts = sc.cuts || []).push(cut(bar, gentle, f));
    }
  });
  // the hats' movement: a section uses the levels, the lengths, both or neither
  const hv = hatsMove(song.hats, 'vel'), hl = hatsMove(song.hats, 'len');
  if (hv || hl) for (const sc of S) {
    const use = weighted(rng, [[1, 1], [1, 0], [0, 1], [0, 0]], [hv && hl ? 4 : 0, hv ? 3 : 0, hl ? 2 : 0, 2]);
    if (!(use[0] && use[1])) sc.hats = { vel: !!use[0], len: !!use[1] };
  }
  // now and then a line plays without its accents
  for (const sc of S) if (sc.line && song.lines[sc.line].some(isAccent) && chance(rng, sc.quiet ? 0.3 : 0.1)) sc.flat = true;
  // the voice comes and goes: mostly in the lift, the break and the peak
  if (hasVoice(song)) {
    const want = { intro: 0.15, groove: 0.35, lift: 0.5, break: 0.6, peak: 0.6, outro: 0.2 };
    for (const sc of S) if (chance(rng, want[sc.role])) sc.voice = true;
    if (!S.some((sc) => sc.voice)) S[4].voice = true;
    // which turns of the phrase are spoken is the player's (voice.bars): a section it would leave silent does not get the voice
    const P = voiceBars(song), turns = voiceTurns(song.voice), speaks = (sc) => turns.some((on, k) => on && k * P < sc.bars);
    for (const sc of S) if (sc.voice && !speaks(sc)) delete sc.voice;
    if (!S.some((sc) => sc.voice)) (S.find((sc) => sc.role === 'peak' && speaks(sc)) || S.slice().sort((a, b) => b.bars - a.bars)[0]).voice = true;
  }
  // ---- variations on the loops themselves, section by section
  const twoBeats = hasBeat(song, 'a') && hasBeat(song, 'b');
  S.forEach((sc, k) => {
    const lanes = song.beats[sc.beat], on = onOf(sc);
    // another drum takes over the snare's rhythm
    if (on.includes(1) && !(sc.mute && sc.mute.lanes.includes(1)) && chance(rng, 0.12)) sc.swap = { from: 1, to: pick(rng, [2, RIM, COW]) };
    // one or two drums play the other beat's rhythm, as long as no kick lands on a snare
    if (twoBeats && lanes && chance(rng, 0.45)) {
      const other = song.beats[sc.beat === 'a' ? 'b' : 'a'], same = (l) => { for (let i = 0; i < 32; i++) if (isHit(lanes[l][i % lanes[l].length]) !== isHit(other[l][i % other[l].length])) return false; return true; };
      const group = (l) => (l === HAT ? [HAT, OPEN] : [l]); // the hats move together: they share their steps
      const clash = (ls) => { const src = (l) => (ls.includes(l) ? other : lanes)[l]; for (let i = 0; i < 32; i++) if (isHit(src(0)[i % src(0).length]) && isHit(src(1)[i % src(1).length])) return true; return false; };
      const cand = [0, 1, 2, RIM, COW, TOM, HAT].filter((l) => group(l).some((x) => !same(x)) && !clash(group(l)));
      let picks = some(cand, rint(rng, 1, 2)).flatMap(group);
      if (picks.length && clash(picks)) picks = group(picks[0]);
      if (picks.length) sc.borrow = picks;
    }
    if (!sc.line) return;
    // a bar made of two lines: the start of this one, the rest of another
    const others = madeLines(song).filter((l) => l !== sc.line);
    if (others.length && BS >= 8 && chance(rng, 0.3)) sc.splice = { line: pick(rng, others), at: chance(rng, 0.4) ? Math.min(8, BS - 4) : rint(rng, 4, BS - 4) }; // any cut that leaves each line four steps or more
    // a few steps of the line, from anywhere in it that has two notes, looped against the bar
    if (chance(rng, 0.35)) {
      const cells = sectionCells(song, sc), len = pick(rng, [3, 4, 5, 6, 7, 8]), from = [];
      for (let a = 0; a + len <= BS; a++) if (cells.slice(a, a + len).filter(isHit).length >= 2) from.push(a);
      if (from.length) sc.chunk = { from: pick(rng, from), len };
    }
    const inPlay = (i) => (sc.chunk ? i >= sc.chunk.from && i < sc.chunk.from + sc.chunk.len : i < BS);
    const notes = sectionCells(song, sc).map((c, i) => (isHit(c) && inPlay(i) ? i : -1)).filter((i) => i >= 0);
    // a two-bar loop of the line: the first bar of each pair loses a few notes (never its first; the off-beats mostly stay)
    if (notes.length > 3 && chance(rng, 0.33)) {
      const pool = notes.slice(1), out = [], n = rint(rng, 2, Math.min(4, pool.length - 1));
      while (out.length < n && pool.length) { const i = weighted(rng, pool, pool.map((j) => (j % 4 === 0 ? 3 : j % 4 === 2 ? 0.4 : 1.2))); out.push(i); pool.splice(pool.indexOf(i), 1); }
      sc.sparse = out.sort((a, b) => a - b);
    }
    // in a build-up, the line can step upward as it goes
    if (buildup(sc) && sc.bars >= 4 && chance(rng, 0.25)) {
      const start = pick(rng, [0, 0, 0.5, (sc.bars - 1) / sc.bars]), span = Math.round(sc.bars * (1 - start)), chromatic = chance(rng, 0.2);
      sc.climb = { by: chromatic ? rint(rng, 2, 12) : rint(rng, 2, 7), stages: pick(rng, [2, 4, 4, 8].filter((x) => span === 1 || x <= span)), start };
      if (chromatic) sc.climb.chromatic = true; // in semitones, off the scale
    }
    // the bar before a change can lose notes: up to 60% of them
    if (k < S.length - 1 && notes.length > 1 && chance(rng, 0.07)) sc.lastDrop = some(notes, rint(rng, 1, Math.max(1, Math.floor(notes.length * 0.6))));
  });
  // the echo: up over a section, then held and brought down, or snapped off
  if (song.fx.delay.mix > 0.02) {
    const bring = (k) => {
      if (!S[k].line) return;
      S[k].echo = { from: 0, to: 1, start: starts(S[k].bars), shape: 'lin' };
      if (S[k + 1] && S[k + 1].line && chance(rng, 0.5)) S[k + 1].echo = { from: 1, to: 0, start: starts(S[k + 1].bars), shape: 'lin' };
    };
    const k = pick(rng, [2, 3, 4]);
    bring(k);
    if (k === 2 && chance(rng, 0.5)) bring(4);
  }
  for (const sc of S) delete sc.quiet;
  return S;
}
const arrBars = (arr) => (arr || []).reduce((a, s) => a + s.bars, 0);
/* a drum's sound with less of it: less drive, a shorter decay, a duller tone, each by its own amount (0 to 1) */
function lowVoice(P, low) {
  const o = Object.assign({}, P);
  if (low.drive) o.drive = P.drive * (1 - low.drive);
  if (low.decay) o.decay = P.decay * (1 - 0.55 * low.decay);
  if (low.tone) o.tone = P.tone * (1 - 0.6 * low.tone);
  return o;
}
/* between the two sounds: every setting moves, the waveform included */
function morph(a, b, m) {
  if (!b || !(m > 0)) return a;
  if (m >= 1) return b;
  const o = {};
  // numbers move; what can't (the engine) changes over at the half
  for (const k of new Set(Object.keys(a).concat(Object.keys(b)))) { const x = a[k] === undefined ? b[k] : a[k], y = b[k] === undefined ? a[k] : b[k]; o[k] = typeof x === 'number' && typeof y === 'number' ? lerp(x, y, m) : m < 0.5 ? x : y; }
  return o;
}
/* what a card loops while it is on the table: its own loop with the other
   track's most recent one. A fill card loops just the fill's bar, a
   second-bar card just that bar. */
/* the upper note is accented, so the Accent knob can be heard against the plain one */
const DEMO_CELLS = Array.from({ length: 16 }, (x, i) => (i % 4 === 0 ? { v: PLAIN_V, n: { s: 7 } } : i % 4 === 2 ? { v: ACCENT_V, n: { s: 14 } } : { r: 1 }));
function sceneFor(song, card, listen) {
  const t = card ? card.target : {}, id = card ? card.task : null;
  let beat = (listen && listen.beat) || t.beat || song.last.beat, line = (listen && listen.line) || t.line || song.last.line;
  if (!song.beats[beat]) beat = 'a';
  if (!song.lines[line]) line = 'main';
  const sc = { bars: song.beats[beat] ? song.beats[beat][0].length / 16 : 1, beat, line };
  if (!card || listen) return sc;
  if (id === 'fill' || id === 'roll') { sc.bars = 1; sc.fills = [{ bar: 0, fill: t.index }]; }
  if (id === 'editBeat' && t.fill != null) { sc.bars = 1; sc.fills = [{ bar: 0, fill: t.fill }]; sc.beat = song.fills[t.fill] && song.beats[song.fills[t.fill].of] ? song.fills[t.fill].of : beat; }
  if (id === 'words' || id === 'voice') { sc.voice = true; sc.bars = 4 * voiceBars(song); } // four turns of the phrase, to hear which are spoken
  // a card for one bar of a beat loops that bar alone
  if (id === 'editBeat' && t.fill == null) { sc.bars = 1; sc.shift = 16 * (t.bar || 0); }
  // the bass sound with no bassline yet: two notes, an octave apart, in time with the loop
  if ((id === 'bass' || id === 'bassAlt') && !hasLine(song, sc.line)) sc.demo = true;
  if (id === 'bassAlt') sc.bass = 1;
  if (id === 'delay' || id === 'editLine') sc.echo = 1; // the echo at its most, to set it by
  return sc;
}

/* ==========================================================================
   Playback plan: sections as a list of timed events. Live playback and the
   offline render read the same plan, so the export is the song as heard.
   Each event carries its sound as it is at the strike.
   ========================================================================== */
const stepDur = (tempo) => 60 / tempo / 4;
const swingOffset = (i, swing, dur) => (i % 2 === 1 ? (swing - 50) / 50 * dur : 0);
/* opts.sections: what to play (default: the arrangement) */
function planSong(song, opts = {}) {
  const secs = opts.sections || song.arr || [];
  const dur = stepDur(song.tempo), events = [], marks = [], BS = barSteps(song);
  let t0 = 0;
  for (const sc of secs) {
    const n = sc.bars * BS, at = (i) => t0 + i * dur + swingOffset(i % BS, song.swing, dur);
    const lanes = song.beats[sc.beat] || song.beats.a;
    const fillAt = {}; // bar -> the player's fill ({lanes}) or one made of the beat ({only: the lanes that play})
    for (const f of sc.fills || []) {
      if (f.fill === 'kick') fillAt[f.bar] = { only: [0] };
      else if (f.fill === 'hats') fillAt[f.bar] = { only: [HAT, OPEN] };
      else if (song.fills[f.fill]) fillAt[f.bar] = { lanes: song.fills[f.fill].lanes };
      if (fillAt[f.bar] && f.last) fillAt[f.bar].from = Math.max(0, BS - f.last); // only its last steps: the beat plays up to there
    }
    const mute = sc.mute, hold = sc.hold, cuts = sc.cuts || [], shift = sc.shift || 0;
    if (lanes) {
      const hats = [], other = sc.borrow ? song.beats[sc.beat === 'a' ? 'b' : 'a'] : null, swap = sc.swap;
      lanes.forEach((own, li) => {
        const lane = other && sc.borrow.includes(li) ? other[li] : own;
        const A = song.kit.voices[li], B = sc.low ? lowVoice(A, sc.low) : null;
        for (let i = 0; i < n; i++) {
          const bar = Math.floor(i / BS), j = i % BS, fl = fillAt[bar] && j >= (fillAt[bar].from || 0) ? fillAt[bar] : null;
          if (fl && fl.only) { if (!fl.only.includes(li)) continue; }
          else if ((mute && mute.lanes.includes(li) && !(fl && mute.back)) || (hold && bar < hold.bars && hold.lanes.includes(li))) continue;
          if (cuts.some((c) => c.bar === bar && j >= c.from && j < c.from + c.len && (c.lanes === 'all' || c.lanes.includes(li)))) continue;
          const st = fl && fl.lanes ? fl.lanes[li][j] : lane[((bar + shift / 16) % (lane.length / 16)) * 16 + j];
          if (!isHit(st)) continue;
          if (swap && !fl && li === swap.to) continue; // its own rhythm makes way for the snare's
          const ev = { t: at(i), track: 'drums', lane: li, v: st.v, P: morph(A, B, B ? rampAt(sc.kit, i / n) || 0 : 0) };
          if (swap && !fl && li === swap.from) { const TA = song.kit.voices[swap.to], TB = sc.low ? lowVoice(TA, sc.low) : null; ev.lane = swap.to; ev.P = morph(TA, TB, TB ? rampAt(sc.kit, i / n) || 0 : 0); }
          if (li === HAT || li === OPEN) { const h = hatFeel(song.hats, j, sc.hats); ev.v = Math.max(0.05, st.v * h.v); ev.len = h.len; }
          events.push(ev);
          if (li === HAT || li === OPEN) hats.push(ev);
        }
      });
      hats.sort((a, b) => a.t - b.t); // the next closed hat cuts an open one short (nothing else does)
      hats.forEach((e, k) => { if (e.lane !== OPEN) return; const shut = hats.slice(k + 1).find((x) => x.lane === HAT); if (shut) e.choke = shut.t - e.t; });
    }
    let cells = sectionCells(song, sc);
    if (sc.demo && !cellsNotes(cells)) cells = DEMO_CELLS;
    const ch = sc.chunk && cells !== DEMO_CELLS ? sc.chunk : { from: 0, len: BS }; // a few steps of the line, looped: it phases against the bar
    if (cells) {
      let open = null;
      for (let i = 0; i < n; i++) {
        const bar = Math.floor(i / BS), j = ch.from + i % ch.len, t = at(i);
        let st = cells[j];
        if (isHit(st) && ((sc.sparse && bar % 2 === 0 && sc.sparse.includes(j)) || (sc.lastDrop && bar === sc.bars - 1 && sc.lastDrop.includes(j)))) st = null;
        const vel = isHit(st) ? (sc.flat ? Math.min(st.v, PLAIN_V) : st.v) : 0;
        if (!isHit(st)) { if (open) { open.dur = t - open.t; open = null; } continue; }
        let deg = st.n.s;
        let up = 0;
        if (sc.climb) { const cl = sc.climb, st = cl.start || 0, pos = (i / n - st) / (1 - st); if (pos >= 0) up = Math.round(cl.by * Math.min(cl.stages - 1, Math.floor(pos * cl.stages + 1e-9)) / (cl.stages - 1)); }
        if (up && !sc.climb.chromatic) { deg += up; while (deg > BASS_DEGREES - 1) deg -= 7; }
        const midi = degreeMidi(song.key, song.scale, deg, BASS_BASE) + (up && sc.climb.chromatic ? up : 0);
        if (open && st.tie) { (open.bends = open.bends || []).push({ dt: t - open.t, midi, v: vel }); continue; } // a slide: no new strike
        if (open) open.dur = t - open.t;
        // the sound at this strike: between the two sounds, then the filter's own movement on top
        let P = morph(song.acid, song.acidAlt, song.acidAlt ? rampAt(sc.bass, i / n) || 0 : 0);
        const cut = rampAt(sc.sweep, i / n), res = rampAt(sc.res, i / n), drive = rampAt(sc.drive, i / n);
        if (cut != null || res) { P = Object.assign({}, P); if (cut != null) P.cutoff = cut; if (res) P.res = clamp(P.res + res, 0, 1); }
        open = { t, track: 'bass', v: vel, midi, dur, tempo: song.tempo, echo: rampAt(sc.echo, i / n) || 0, drive: drive == null ? 1 : drive, P };
        events.push(open);
      }
      if (open) open.dur = t0 + n * dur - open.t;
    }
    // the voice: each chosen step starts the next syllable
    if (sc.voice && hasVoice(song)) {
      const vo = Object.assign(defaultWords(), song.voice), syls = voiceSyls(vo.text), steps = voiceSteps(vo), midi = degreeMidi(song.key, song.scale, vo.pitch, BASS_BASE);
      const fx = { size: vo.size, breath: vo.breath, crush: vo.crush, ring: vo.ring, human: clamp(vo.human == null ? 0.5 : vo.human, 0, 1) }, short = 0.15 + 0.85 * clamp(vo.decay, 0, 1), asks = voiceAsks(vo);
      // a stressed syllable: the start of a word that is not one of the little ones
      const say = (k) => { const y = syls[k], one = y.wordStart && (k + 1 >= syls.length || syls[k + 1].wordStart); return { syl: y, stress: !!y.wordStart && !(one && VOX_WEAK.includes(y.text.toLowerCase())), pos: syls.length > 1 ? k / (syls.length - 1) : 1, ask: asks && k === syls.length - 1 }; };
      // the phrase keeps to the bars: it starts again every `P` bars, says itself as often as it
      // wholly fits, and is then quiet. `every`: it speaks only one of every so many of those turns.
      const P = voiceBars(song), turns = voiceTurns(vo);
      const ons = []; for (let i = 0; i < n; i++) if (steps[i % BS] && turns[Math.floor(i / (P * BS)) % 4]) ons.push(i);
      const perBar = steps.slice(0, BS).filter(Boolean).length, slots = P * perBar, fits = Math.max(1, Math.floor(slots / syls.length)) * syls.length;
      ons.forEach((i, q) => {
        const until = q + 1 < ons.length ? at(ons[q + 1]) : t0 + n * dur;
        if (!vo.free) {
          const slot = Math.floor((i % (P * BS)) / BS) * perBar + steps.slice(0, i % BS).filter(Boolean).length;
          if (slot >= fits) return;
          const len = Math.min((q + 1 < ons.length ? ons[q + 1] : n) - i, 4);
          events.push(Object.assign({ t: at(i), track: 'voice', v: 0.8, midi, dur: len * dur * 0.94 * short, tempo: song.tempo, speak: vo.speak, fx }, say(slot % syls.length)));
          return;
        }
        // spoken: the whole phrase from this step, each syllable as long as it takes to say
        let cur = at(i);
        for (let k = 0; k < syls.length; k++) {
          const w = say(k), tm = voxTimes(w.syl, song.tempo), hold = (tm.vowel * (w.stress ? 1.15 + 0.7 * fx.human : 1.15) + tm.coda);
          if (cur + tm.pre + 0.05 > until) break;
          events.push(Object.assign({ t: cur + tm.pre, track: 'voice', v: 0.8, midi, dur: Math.min(hold * short, until - cur - tm.pre), tempo: song.tempo, speak: vo.speak, fx }, w));
          cur += tm.pre + hold + (k + 1 < syls.length && syls[k + 1].wordStart ? 0.035 : 0);
        }
      });
    }
    marks.push({ t: t0, bars: sc.bars });
    t0 += n * dur;
  }
  events.sort((a, b) => a.t - b.t);
  return { events, length: t0, marks };
}

/* ==========================================================================
   Engines. A fixed graph (drums; bass through drive and a delay), built
   once and only ever adjusted, and voices that take themselves out of the
   graph when they end, so a long session never piles up nodes.
   ========================================================================== */
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const expMap = (v, lo, hi) => lo * Math.pow(hi / lo, clamp(v, 0, 1));
function noiseBuffer(ctx) {
  const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
  let x = 12345; for (let i = 0; i < d.length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; d[i] = x / 0x3fffffff - 1; }
  return b;
}
const CURVES = new Map();
/* how hard the curve bends: gentle at first, then a great deal */
const driveK = (a) => 1 + 30 * a + 110 * a * a;
function driveCurve(amt) {
  const key = Math.round(clamp(amt, 0, 1) * 40);
  if (CURVES.has(key)) return CURVES.get(key);
  const n = 1024, c = new Float32Array(n), k = driveK(key / 40);
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  CURVES.set(key, c);
  return c;
}
/* how much louder the curve makes a signal that peaks around `x`: drive is
   turned down by this, so more drive is more dirt and not more level */
function driveGain(amt, x) {
  const k = driveK(Math.round(clamp(amt, 0, 1) * 40) / 40);
  return Math.tanh(k * x) / Math.tanh(k) / x;
}
/* the bass's Heat. Its lower half is the clip above, from next to none to all
   of it; its upper half folds the wave back on itself as well, more times the
   further it goes, which is a different kind of dirt: hollow and metallic,
   and moving with every change in level. */
const HEAT_FOLD = 0.5, HEAT_STEPS = 80, HEATS = new Map(), HEAT_GAIN = new Map();
const heatKey = (h) => Math.round(clamp(h, 0, 1) * HEAT_STEPS);
const heatClip = (h) => Math.min(1, clamp(h, 0, 1) / HEAT_FOLD);
function heatShape(h, x) {
  const q = heatKey(h) / HEAT_STEPS, k = driveK(Math.round(heatClip(q) * 40) / 40), y = Math.tanh(k * x) / Math.tanh(k);
  const f = Math.max(0, (q - HEAT_FOLD) / (1 - HEAT_FOLD));
  if (!f) return y;
  const w = Math.min(1, f * 1.5);
  return (1 - w) * y + w * Math.sin(Math.PI / 2 * (1 + 4 * f) * Math.tanh(8 * x));
}
function heatCurve(h) {
  const key = heatKey(h);
  if (!HEATS.has(key)) { const n = 2048, c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = heatShape(h, i / (n - 1) * 2 - 1); HEATS.set(key, c); }
  return HEATS.get(key);
}
/* what the heated bass is turned down by: the clip's own trim, and where it
   folds, what brings a folded wave to the loudness (RMS) of a clipped one */
function heatTrim(h, x = BASS_PEAK, k = BASS_TRIM) {
  const key = heatKey(h) + ':' + x + ':' + k;
  if (!HEAT_GAIN.has(key)) {
    const full = heatKey(HEAT_FOLD) / HEAT_STEPS; let a = 0, b = 0;
    if (heatKey(h) / HEAT_STEPS > full) for (let i = 0; i < 128; i++) { const v = x * Math.sin((i + 0.5) / 128 * Math.PI * 2); a += heatShape(full, v) ** 2; b += heatShape(h, v) ** 2; }
    HEAT_GAIN.set(key, driveTrim(heatClip(h), x, k) * (b > 0 ? Math.min(2, Math.sqrt(a / b)) : 1));
  }
  return HEAT_GAIN.get(key);
}
/* what the driven signal is turned down by: most of that gain, not all of
   it, so that drive still comes forward a little */
const driveTrim = (amt, x, k = 0.88) => Math.pow(driveGain(amt, x), -k);
/* the glue is not a volume knob: the compressor's own make-up gain lifts the
   mix by up to 4 dB as it is turned up, so this takes that back (measured on
   renders at each quarter of the knob), leaving about a decibel and a half at the most */
const GLUE_DB = [0, -1.0, -2.8, -2.6, -0.9];
const glueMakeup = (g) => { const x = clamp(g, 0, 1) * 4, i = Math.min(3, Math.floor(x)); return Math.pow(10, lerp(GLUE_DB[i], GLUE_DB[i + 1], x - i) / 20); };
const BASS_TRIM = 0.78; // the bass is let a little louder as it is driven
/* when the voice's last source ends, cut it out of the graph */
const release = (src, node) => { src.onended = () => { try { node.disconnect(); } catch (e) { /* gone */ } }; };
/* the level each voice sits at going into its drive, for driveGain: set by
   measuring renders, so that drive leaves the loudness (RMS) where it was */
const BASS_PEAK = 0.125, DRUM_PEAK = [0.73, 0.5, 0.2, 0.72, 0.6, 0.6, 0.8, 0.7];
class Engine {
  /* opts.only: one track sounds (a stem); opts.dry: no bus compressor */
  constructor(ctx, song, opts = {}) {
    this.ctx = ctx; this.opts = opts; this.noise = noiseBuffer(ctx);
    this.master = ctx.createGain(); this.master.gain.value = 0.8;
    if (opts.dry) this.master.connect(ctx.destination);
    else {
      // the bus: the smile curve (low shelf up, mids down, high shelf up), then the glue
      const lo = ctx.createBiquadFilter(), mid = ctx.createBiquadFilter(), hi = ctx.createBiquadFilter(), comp = ctx.createDynamicsCompressor(), makeup = ctx.createGain();
      lo.type = 'lowshelf'; lo.frequency.value = 110; mid.type = 'peaking'; mid.frequency.value = 700; mid.Q.value = 0.6; hi.type = 'highshelf'; hi.frequency.value = 7500;
      comp.knee.value = 12; comp.attack.value = 0.012; comp.release.value = 0.18;
      this.master.connect(lo); lo.connect(mid); mid.connect(hi); hi.connect(comp); comp.connect(makeup); makeup.connect(ctx.destination);
      this.glue = { comp, makeup, lo, mid, hi };
    }
    // a tail: an echo on the whole mix, shut until the cards are done and the loop rings out
    const ts = ctx.createGain(), td = ctx.createDelay(2), tl = ctx.createBiquadFilter(), tf = ctx.createGain();
    ts.gain.value = 0; td.delayTime.value = 0.35; tl.type = 'lowpass'; tl.frequency.value = 3200; tl.Q.value = 0.5; tf.gain.value = 0.64;
    this.master.connect(ts); ts.connect(td); td.connect(tl); tl.connect(tf); tf.connect(td); tl.connect(ctx.destination);
    this.tail = { send: ts, delay: td };
    const chan = () => { const input = ctx.createGain(), pan = ctx.createStereoPanner(), out = ctx.createGain(); pan.connect(out); out.connect(this.master); return { input, pan, out }; };
    const d = chan(), b = chan(), vo = chan();
    d.input.connect(d.pan); vo.input.connect(vo.pan);
    // bass: drive (dry and driven, mixed), then an echo whose repeats pass a tone filter
    const dry = ctx.createGain(), shaper = ctx.createWaveShaper(), wet = ctx.createGain(), sum = ctx.createGain();
    shaper.oversample = '2x';
    b.input.connect(dry); dry.connect(sum); b.input.connect(shaper); shaper.connect(wet); wet.connect(sum); sum.connect(b.pan);
    const send = ctx.createGain(), delay = ctx.createDelay(2), hp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter(), fb = ctx.createGain();
    hp.type = 'highpass'; lp.type = 'lowpass'; lp.Q.value = 0.5; hp.Q.value = 0.5;
    sum.connect(send); send.connect(delay); delay.connect(hp); hp.connect(lp); lp.connect(fb); fb.connect(delay); lp.connect(b.pan);
    this.chans = { drums: d, bass: b, voice: vo };
    this.fx = { dry, shaper, wet, send, delay, hp, lp, fb };
    this.update(song);
  }
  /* bring every setting in line with the song; nothing is rebuilt */
  update(song) {
    const f = this.fx, dr = song.fx.drive, dl = song.fx.delay, now = this.ctx.currentTime;
    f.shaper.curve = heatCurve(dr.a); this.driveMost = dr.mix; this.driveTrim = heatTrim(dr.a); if (this.drive == null) this.drive = 1;
    f.dry.gain.value = 1 - this.drive * dr.mix; f.wet.gain.value = this.drive * dr.mix * this.driveTrim;
    this.echoMost = dl.mix * 0.8; if (this.echo == null) this.echo = 0; f.send.gain.value = this.echo * this.echoMost; f.fb.gain.value = 0.15 + clamp(dl.fb, 0, 1) * 0.7;
    f.delay.delayTime.setTargetAtTime(DELAY_STEPS[clamp(dl.time | 0, 0, DELAY_STEPS.length - 1)] * stepDur(song.tempo), now, 0.02);
    f.lp.frequency.value = expMap(dl.tone, 350, 14000); f.hp.frequency.value = expMap(dl.tone, 60, 900);
    if (this.glue) { const g = clamp(song.glue == null ? 0.25 : song.glue, 0, 1); this.glue.comp.threshold.value = -2 - g * 30; this.glue.comp.ratio.value = 1 + g * 7; this.glue.makeup.gain.value = glueMakeup(g); const sm = clamp(song.smile || 0, 0, 1); this.glue.lo.gain.value = sm * 7; this.glue.mid.gain.value = -sm * 3.5; this.glue.hi.gain.value = sm * 7; }
    for (const id of TRACKS) this.set(id, this.opts.only && this.opts.only !== id ? 0 : song.levels[id].level, song.levels[id].pan);
  }
  /* let what sounds from `t` for a couple of steps into the tail, to echo away */
  ringOut(t, step) { const s = this.tail; s.delay.delayTime.setValueAtTime(step, t); s.send.gain.setValueAtTime(1, t); s.send.gain.setTargetAtTime(0, t + step * 2, 0.01); }
  set(id, level, pan) { const c = this.chans[id]; c.out.gain.value = level; c.pan.pan.value = pan; }
  play(ev, t) {
    const dest = this.chans[ev.track].input;
    if (ev.track === 'voice') playVoice(this.ctx, dest, this.noise, ev, t);
    else if (ev.track === 'drums') playDrum(this.ctx, dest, this.noise, ev.lane, ev.P, ev.v, t, ev.choke, ev.len);
    else {
      // how much of the echo this note feeds: the arranger's amount of the player's most
      if (ev.echo != null) { this.echo = ev.echo; this.fx.send.gain.setTargetAtTime(ev.echo * this.echoMost, t, 0.01); }
      // and how much of the drive
      if (ev.drive != null && ev.drive !== this.drive) { this.drive = ev.drive; const m = ev.drive * this.driveMost; this.fx.dry.gain.setTargetAtTime(1 - m, t, 0.01); this.fx.wet.gain.setTargetAtTime(m * this.driveTrim, t, 0.01); }
      playAcid(this.ctx, dest, ev.P, ev.midi, ev.v, t, ev.dur, { tempo: ev.tempo, bends: ev.bends });
    }
  }
}
/* waves made of harmonics, kept for each audio context */
const SPECTRA = new WeakMap();
function specWave(ctx, key, harmonics) {
  if (!SPECTRA.has(ctx)) SPECTRA.set(ctx, new Map());
  const waves = SPECTRA.get(ctx);
  // every wave is given the power of a full-scale saw, so a wave with a lot up high is not turned down to nothing below the filter
  if (!waves.has(key)) { const h = harmonics(), re = new Float32Array(h.length + 1), im = new Float32Array(h.length + 1), k = SAW_POWER / (Math.sqrt(h.reduce((a, v) => a + v * v, 0)) || 1); h.forEach((v, n) => { im[n + 1] = v * k; }); waves.set(key, ctx.createPeriodicWave(re, im, { disableNormalization: true })); }
  return waves.get(key);
}
const HARMS = 40, SAW_POWER = 0.816;
const harm = (fn) => Array.from({ length: HARMS }, (x, i) => fn(i + 1));
/* additive: how fast the harmonics fall away (Bright), and a bump that can be moved up through them (Formant) */
const addSpectrum = (bright, formant) => harm((n) => {
  const c = 1 + formant * formant * 15, wd = 1 + c * 0.18;
  return Math.pow(n, -(2.4 - 1.7 * bright)) * (1 + 3 * formant * Math.exp(-(((n - c) / wd) ** 2)));
});
/* the table: a row of waves to move along, from a sine by way of the usual shapes to hollow, vocal and glassy ones */
const bump = (n, c, w) => Math.exp(-(((n - c) / w) ** 2));
const PRIMES = [1, 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];
const TABLE = [
  (n) => (n === 1 ? 1 : 0),
  (n) => (n % 2 ? 1 / (n * n) : 0),
  (n) => 1 / n,
  (n) => (n % 2 ? 1 / n : 0),
  (n) => Math.sin(n * Math.PI * 0.2) / n,
  (n) => (0.25 + 2.2 * bump(n, 6, 1.6) + 1.4 * bump(n, 10, 2)) / n,
  (n) => (0.25 + 2.5 * bump(n, 3, 1.2) + 2 * bump(n, 21, 3)) / Math.sqrt(n),
  (n) => ([1, 2, 3, 4, 6, 8, 10, 12, 16].includes(n) ? 0.8 : 0),
  (n) => (PRIMES.includes(n) ? Math.pow(n, -0.3) : 0),
  (n) => (((n * 7919) % 13) / 6 - 1) / Math.sqrt(n),
].map(harm);
const TABLE_STEPS = 8; // places between one wave of the table and the next
function tableSpectrum(pos) {
  const p = clamp(pos, 0, 1) * (TABLE.length - 1), i = Math.min(TABLE.length - 2, Math.floor(p)), f = p - i;
  return TABLE[i].map((v, n) => lerp(v, TABLE[i + 1][n], f));
}
const tablePos = (pos) => Math.round(clamp(pos, 0, 1) * (TABLE.length - 1) * TABLE_STEPS) / ((TABLE.length - 1) * TABLE_STEPS);
/* the bass. Its tone is one of four engines (`P.engine`): the 303's saw,
   square or a blend of the two (with a sub an octave down on `color`); two
   sines in FM (`wave` is how hard the one bends the other, falling back as
   the note decays; `color` their ratio); additive (a set of harmonics);
   or a table of waves (`wave` is the place in it, and `color` how far along
   the note starts before it falls back there). Whatever the engine, it goes
   through the 303's 24 dB resonant low-pass, whose envelope snaps open and
   decays, and a short gate. An accent hits harder, opens the filter further
   and closes it faster; a slide glides the pitch with the gate held, so the
   envelope doesn't strike again (an accent on a note slid to still pushes
   the level and the filter). One voice. */
function playAcid(ctx, out, P, midi, vel, t, dur, ev) {
  const step = stepDur((ev && ev.tempo) || 120), acc = vel >= 0.95 ? P.accent : 0;
  const w = clamp(typeof P.wave === 'number' ? P.wave : P.wave === 'square' ? 1 : 0, 0, 1), col = clamp(P.color || 0, 0, 1), eng = engineOf(P);
  const f1 = ctx.createBiquadFilter(), f2 = ctx.createBiquadFilter(), amp = ctx.createGain(), oscs = [];
  const dec = acc > 0 ? 0.05 + (1 - acc) * 0.1 : 0.06 + P.dec * 0.9;
  const bends = (ev && ev.bends) || [];
  // a pitch, or a multiple of it, that follows the slides
  const tune = (param, mul) => { param.setValueAtTime(midiHz(midi) * mul, t); for (const b of bends) param.setTargetAtTime(midiHz(b.midi) * mul, t + b.dt, 0.018); };
  const osc = (wave, mul = 1) => { const o = ctx.createOscillator(); if (typeof wave === 'string') o.type = wave; else o.setPeriodicWave(wave); tune(o.frequency, mul); oscs.push(o); return o; };
  const into = (node, g) => { const og = ctx.createGain(); og.gain.value = g; node.connect(og); og.connect(f1); return og; };
  if (eng === 'fm') {
    const ratio = fmRatio(col), car = osc('sine'), mod = osc('sine', ratio), hz = ctx.createGain(), idx = ctx.createGain();
    const most = w * w * 9 * (1 + acc * 0.6), rest = most * (0.25 + 0.5 * (1 - P.env));
    tune(hz.gain, ratio); // the bend is in Hz: it follows the pitch
    idx.gain.setValueAtTime(most, t); idx.gain.setTargetAtTime(rest, t + 0.004, dec / 2);
    mod.connect(hz); hz.connect(idx); idx.connect(car.frequency);
    into(car, 0.26);
  } else if (eng === 'add') {
    const b = Math.round(w * 24) / 24, fo = Math.round(col * 24) / 24;
    into(osc(specWave(ctx, 'add:' + b + ':' + fo, () => addSpectrum(b, fo))), 0.3);
  } else if (eng === 'table') {
    const at = tablePos(w), far = tablePos(w + col * (1 - w)), wave = (p) => specWave(ctx, 'tab:' + p, () => tableSpectrum(p));
    const home = into(osc(wave(at)), 0.3);
    if (far !== at) { // the note starts further along the table and falls back
      const away = into(osc(wave(far)), 0.3);
      away.gain.setValueAtTime(0.3, t); away.gain.setTargetAtTime(0, t + 0.004, dec / 1.5);
      home.gain.setValueAtTime(0, t); home.gain.setTargetAtTime(0.3, t + 0.004, dec / 1.5);
    }
  } else {
    for (const [type, g, mul] of [['sawtooth', (1 - w) * 0.3, 1], ['square', w * 0.22, 1], ['square', col * 0.2, 0.5]]) if (g >= 0.003) into(osc(type, mul), g);
  }
  const base = expMap(P.cutoff, 70, 4500), peak = Math.min(16000, base * (1 + (P.env * 7 + acc * 6)));
  for (const f of [f1, f2]) { f.type = 'lowpass'; f.frequency.setValueAtTime(peak, t); f.frequency.setTargetAtTime(base, t + 0.004, dec / 2.5); }
  f1.Q.value = 0.6; f2.Q.value = 1 + P.res * 19 + acc * 4;
  const lvl = (0.75 + acc * 0.6) / (1 + P.res * 0.6);
  const end = t + Math.max(step * 0.5, dur - step * 0.45);
  amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(lvl, t + 0.003);
  amp.gain.setTargetAtTime(lvl * 0.7, t + 0.003, 0.25);
  // an accent in the middle of a slide: no new strike, but a push
  if (ev && ev.bends) for (const b of ev.bends) {
    if (!(b.v >= 0.95) || !(P.accent > 0)) continue;
    const tb = t + b.dt, a = P.accent, up = (0.75 + a * 0.6) / (1 + P.res * 0.6);
    amp.gain.setTargetAtTime(up, tb, 0.004); amp.gain.setTargetAtTime(lvl * 0.7, tb + 0.03, 0.12);
    for (const f of [f1, f2]) { f.frequency.setTargetAtTime(Math.min(16000, base * (1 + a * 6)), tb, 0.004); f.frequency.setTargetAtTime(base, tb + 0.02, (0.05 + (1 - a) * 0.1) / 2.5); }
  }
  amp.gain.setTargetAtTime(0, end, 0.006);
  f1.connect(f2); f2.connect(amp); amp.connect(out);
  for (const o of oscs) { o.start(t); o.stop(end + 0.08); }
  release(oscs[0], amp);
}
/* the voice: a formant synth. A source (a buzz, or the 303's oscillator)
   goes through three band-passes that move from phoneme to phoneme; noise
   through one more makes the s, t, k and the like. The syllable's vowel
   lands on the step: consonants before it are sounded early, and the vowel
   is as long as the step leaves room for. */
let nzPhase = 1;
const VOX_AMP = { vowel: 1, diph: 1, liquid: 0.75, glide: 0.75, nasal: 0.5, fric: 0.3, stop: 0.1, affric: 0.1, h: 0 };
/* how long a syllable takes to say: the consonants before its vowel, the vowel, what follows */
const voxSqueeze = (tempo) => clamp(stepDur(tempo || 120) / 0.125, 0.5, 1);
const voxLen = (x, squeeze) => x.ms / 1000 * squeeze * (x.kind === 'vowel' || x.kind === 'diph' ? 1 : 0.75);
function voxTimes(syl, tempo) {
  const q = voxSqueeze(tempo), o = { pre: 0, vowel: 0, coda: 0 };
  syl.phones.forEach((id, i) => { const d = voxLen(VOX_PHONES[id], q); if (syl.vowel < 0 || i < syl.vowel) o.pre += d; else if (i === syl.vowel) o.vowel = d; else o.coda += d; });
  return o;
}
/* the buzz: a softer pulse than a saw, its harmonics falling off faster */
const GLOTTAL = new WeakMap();
function glottal(ctx, human = 0.5) {
  if (!GLOTTAL.has(ctx)) GLOTTAL.set(ctx, new Map());
  const waves = GLOTTAL.get(ctx), q = Math.round(clamp(human, 0, 1) * 10);
  // from a plain saw (the robot) to a pulse whose harmonics fall away fast
  if (!waves.has(q)) { const N = 48, re = new Float32Array(N), im = new Float32Array(N), e = 1 + 0.9 * q / 10; for (let k = 1; k < N; k++) im[k] = Math.pow(k, -e); waves.set(q, ctx.createPeriodicWave(re, im)); }
  return waves.get(q);
}
/* fewer bits: a staircase */
const CRUSH = new Map();
function crushCurve(levels) {
  if (!CRUSH.has(levels)) { const n = 2048, c = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.round(x * levels) / levels; } CRUSH.set(levels, c); }
  return CRUSH.get(levels);
}
function playVoice(ctx, out, noise, ev, t) {
  const ph = ev.syl.phones.map((x) => VOX_PHONES[x]), vi = ev.syl.vowel, squeeze = voxSqueeze(ev.tempo);
  const cd = (x) => voxLen(x, squeeze), fx = ev.fx || {};
  let pre = 0, coda = 0;
  ph.forEach((x, i) => { if (vi >= 0 && i < vi) pre += cd(x); else if (vi >= 0 && i > vi) coda += cd(x); });
  coda = Math.min(coda, ev.dur * 0.6);
  const t0 = Math.max(ctx.currentTime + 0.003, t - pre), f0 = midiHz(ev.midi);
  const breath = clamp(fx.breath || 0, 0, 1), size = Math.pow(2, clamp(fx.size == null ? 0.5 : fx.size, 0, 1) - 0.5), crush = clamp(fx.crush || 0, 0, 1), ring = clamp(fx.ring || 0, 0, 1), human = clamp(fx.human == null ? 0.5 : fx.human, 0, 1), hu = human * 2;
  const bus = ctx.createGain(), vg = ctx.createGain(), tilt = ctx.createBiquadFilter(), src = ctx.createGain(), body = ctx.createGain(), ng = ctx.createGain(), nf = ctx.createBiquadFilter(), ns = ctx.createBufferSource(), air = ctx.createGain();
  bus.gain.value = 1.1 * ev.v * (ev.stress ? 1 + 0.12 * hu : 1) * Math.pow(size, 0.9) * (1 + 0.55 * (1 - Math.min(1, hu))) * (1 + breath * 0.6); vg.gain.value = 0; vg.connect(bus); ng.gain.value = 0; ng.connect(bus);
  // after the mouth: fewer bits, then a ring modulator
  let last = bus; const extra = [];
  if (crush > 0.01) { const pre = ctx.createGain(), sh = ctx.createWaveShaper(), post = ctx.createGain(); pre.gain.value = 4; sh.curve = crushCurve(Math.max(2, Math.round(40 * Math.pow(1 - crush, 2.2) + 2))); post.gain.value = 1 / 3; last.connect(pre); pre.connect(sh); sh.connect(post); last = post; }
  if (ring > 0.01) { const rg = ctx.createGain(), ro = ctx.createOscillator(), rd = ctx.createGain(); rg.gain.value = 1 - ring; ro.frequency.value = 30 + 170 * ring * ring; rd.gain.value = ring * 1.5; ro.connect(rd); rd.connect(rg.gain); last.connect(rg); last = rg; extra.push(ro); }
  last.connect(out);
  tilt.type = 'lowpass'; tilt.frequency.value = human < 0.5 ? lerp(9000, 3200, hu) : 3200; tilt.Q.value = 0.5; src.gain.value = 1 - breath * 0.97; tilt.connect(src);
  // spoken: a stressed syllable starts high, every syllable falls, and the phrase sinks to its end, or rises to ask
  const sp = clamp(ev.speak || 0, 0, 1), pos = ev.pos == null ? 0 : ev.pos, semi = (x) => f0 * Math.pow(2, x / 12), stress = ev.stress == null ? !!ev.syl.wordStart : ev.stress;
  const fa = semi(sp * (3 - 5 * pos + (stress ? 2 * hu : 0))), fb = ev.ask ? semi(2 + sp * 6) : semi(sp * (0.5 - 5 * pos - (pos >= 1 ? 4 : 2)));
  const o = ctx.createOscillator(), og = ctx.createGain(); o.setPeriodicWave(glottal(ctx, human)); o.frequency.setValueAtTime(fa, t0); if (sp > 0 || ev.ask) o.frequency.exponentialRampToValueAtTime(fb, Math.max(t0 + 0.03, t + ev.dur)); og.gain.value = 0.9; o.connect(og); og.connect(tilt);
  // a throat is never quite steady: the pitch drifts a little, more the more it talks
  if (sp > 0 && human > 0) { const lf = ctx.createOscillator(), lg = ctx.createGain(); lf.frequency.value = 5.3; lg.gain.value = f0 * 0.012 * sp * hu; lf.connect(lg); lg.connect(o.frequency); extra.push(lf); }
  const F = [[5, 1], [9, 0.7], [10, 0.35]].map(([q, g]) => { const f = ctx.createBiquadFilter(), fg = ctx.createGain(); f.type = 'bandpass'; f.Q.value = q; fg.gain.value = g * 2.2; src.connect(f); air.connect(f); f.connect(fg); fg.connect(vg); return f; });
  body.gain.value = 0.12; src.connect(body); body.connect(vg); // a little of the source itself, for weight
  ns.buffer = noise; ns.loop = true; nf.type = 'bandpass'; ns.connect(nf); nf.connect(ng);
  air.gain.value = 0.02 * hu + breath * 1.6; ns.connect(air); // breath through the mouth: a trace of it always, all of it for a whisper
  let at = t0, first = true;
  ph.forEach((x, i) => {
    let d = cd(x);
    if (i === vi) d = Math.max(0.04, t + ev.dur - coda - at);
    else if (vi >= 0 && i > vi) d = Math.min(d, Math.max(0.01, (t + ev.dur - at) / (ph.length - i)));
    F.forEach((f, k) => { if (first) f.frequency.setValueAtTime(x.f[k] * size, at); else f.frequency.setTargetAtTime(x.f[k] * size, at, 0.014); if (x.f2) f.frequency.setTargetAtTime(x.f2[k] * size, at + d * 0.35, Math.max(0.01, d * 0.22)); });
    vg.gain.setTargetAtTime(x.voiced ? VOX_AMP[x.kind] : 0, at, 0.008);
    const nz = x.noise || (x.kind === 'h' ? { hz: 1300, q: 0.6, gain: 0.25 } : null);
    if (nz) {
      nf.frequency.setValueAtTime(nz.hz, at); nf.Q.setValueAtTime(nz.q || 1, at);
      const lvl = nz.gain * 0.5;
      if (x.kind === 'stop' || x.kind === 'affric') { const b = at + d * (x.kind === 'stop' ? 0.6 : 0.3); ng.gain.setValueAtTime(lvl * 1.4, b); ng.gain.setTargetAtTime(x.kind === 'stop' ? 0 : lvl, b + 0.004, 0.012); }
      else ng.gain.setTargetAtTime(lvl, at, 0.008);
      ng.gain.setTargetAtTime(0, at + d, 0.006);
    }
    at += d; first = false;
  });
  vg.gain.setTargetAtTime(0, at, 0.012);
  const end = at + 0.09;
  o.start(t0); o.stop(end); for (const x of extra) { x.start(t0); x.stop(end); }
  nzPhase = (nzPhase * 16807) % 2147483647;
  ns.start(t0, nzPhase / 2147483647 * 0.5); ns.stop(end);
  release(ns, last);
}
/* seven drum voices: kick, snare, clap, rim shot, closed and open hat,
   cowbell. `choke`: seconds until the next closed hat cuts an open one; `len` scales a hat's length. */
function playDrum(ctx, out, noise, lane, P, vel, t, choke, len) {
  const g = ctx.createGain(); g.connect(out);
  const dec = 0.04 + P.decay * (lane === 0 ? 0.9 : lane === OPEN ? 0.8 : 0.4), tone = P.tone, tune = Math.pow(2, (P.tune - 0.5) * 1.5);
  let life = 0, first = null;
  const keep = (src, d) => { src.start(t); src.stop(t + d + 0.03); if (d > life) { life = d; first = src; } };
  const env = (node, lvl, d, shape) => {
    const a = ctx.createGain();
    if (shape) shape(a.gain, lvl * vel); else { a.gain.setValueAtTime(lvl * vel, t); a.gain.exponentialRampToValueAtTime(0.0005, t + d); }
    if (P.drive > 0.01) { const ws = ctx.createWaveShaper(), trim = ctx.createGain(); ws.curve = driveCurve(P.drive * 0.3); trim.gain.value = driveTrim(P.drive * 0.3, DRUM_PEAK[lane]); node.connect(ws); ws.connect(trim); trim.connect(a); } else node.connect(a);
    a.connect(g);
  };
  const nz = (freq, type, q, d) => {
    const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7; s.connect(f);
    nzPhase = (nzPhase * 16807) % 2147483647;
    s.start(t, nzPhase / 2147483647 * 0.5); s.stop(t + d + 0.03); if (d > life) { life = d; first = s; }
    return f;
  };
  if (lane === 0) {
    const o = ctx.createOscillator(); o.type = 'sine';
    const f = 52 * Math.pow(2, (P.tune - 0.5) * 2.4); o.frequency.setValueAtTime(f * (2.5 + tone * 6), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.02 + (1 - tone) * 0.09);
    env(o, 1, dec + 0.1); keep(o, dec + 0.1);
    env(nz(2000 + tone * 5000, 'highpass', 0.7, 0.012), 0.5 * tone, 0.012);
  } else if (lane === 1) {
    const st = Math.pow(2, (P.tune - 0.5) * 3.4); // the snare tunes across more than three octaves
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(190 * st, t); o.frequency.exponentialRampToValueAtTime(150 * st, t + 0.05);
    env(o, 0.6, 0.08 + dec * 0.3); keep(o, 0.08 + dec * 0.3);
    env(nz(clamp((1200 + tone * 5000) * Math.sqrt(st), 300, 12000), tone > 0.5 ? 'highpass' : 'bandpass', 0.8, dec), 0.7, dec);
  } else if (lane === 2) {
    // a clap: three quick bursts, then the tail
    const d = 0.05 + dec * 0.5;
    env(nz(clamp((900 + tone * 1400) * tune, 300, 6000), "bandpass", 1.4, d + 0.06), 0.9, d, (gain, lvl) => {
      for (let k = 0; k < 3; k++) { gain.setValueAtTime(lvl, t + k * 0.011); gain.exponentialRampToValueAtTime(lvl * 0.15, t + k * 0.011 + 0.009); }
      gain.setValueAtTime(lvl * 0.8, t + 0.033); gain.exponentialRampToValueAtTime(0.0005, t + 0.033 + d);
    });
  } else if (lane === TOM) {
    // a tom: a sine that falls onto its note, with a little skin at the start
    const f = 115 * Math.pow(2, (P.tune - 0.5) * 2), d = 0.1 + P.decay * 0.55, o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f * (1.5 + tone * 0.9), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.05 + (1 - tone) * 0.05);
    env(o, 0.85, d); keep(o, d);
    env(nz(900 + tone * 2500, 'bandpass', 0.8, 0.02), 0.2 + tone * 0.25, 0.02);
  } else if (lane === COW) {
    // a cowbell after the 808's: two square waves a fifth or so apart through a band-pass, a hard start and a short ring
    const d = 0.05 + P.decay * 0.5, mix = ctx.createGain(), bp = ctx.createBiquadFilter();
    for (const f of [540, 800]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f * tune; o.connect(mix); keep(o, d); }
    mix.gain.value = 1.3; bp.type = 'bandpass'; bp.frequency.value = clamp((800 + tone * 1800) * tune, 300, 9000); bp.Q.value = 1.2; mix.connect(bp);
    env(bp, 0.55, d, (gain, lvl) => { gain.setValueAtTime(lvl, t); gain.exponentialRampToValueAtTime(lvl * 0.35, t + 0.016); gain.exponentialRampToValueAtTime(0.0005, t + d); });
  } else if (lane === HAT || lane === OPEN) {
    let d = lane === HAT ? 0.02 + dec * 0.12 : 0.12 + dec * 0.8;
    if (len != null) d = Math.max(0.012, d * len);
    if (choke != null && choke > 0) d = Math.min(d, Math.max(0.012, choke));
    env(nz(clamp((6000 + tone * 4000) * tune, 2000, 14000), 'highpass', 0.9, d), lane === HAT ? 0.45 : 0.4, d);
  } else {
    // a rim shot after the 909's: three short ringing tones, struck together
    // and pushed into a clipper, which is where its body comes from
    const rt = Math.pow(2, (P.tune - 0.5) * 1.6), d = 0.012 + P.decay * 0.06, sum = ctx.createGain(), clip = ctx.createWaveShaper(), hp = ctx.createBiquadFilter();
    [[220, 1, 1.25], [500, 0.8, 1], [1000, 0.45 + tone * 0.5, 0.7]].forEach(([f, lvl, dk], k) => {
      const o = ctx.createOscillator(), a = ctx.createGain(); o.type = k === 0 ? 'triangle' : 'sine';
      o.frequency.setValueAtTime(f * rt * 1.25, t); o.frequency.exponentialRampToValueAtTime(f * rt, t + 0.006);
      a.gain.setValueAtTime(lvl, t); a.gain.exponentialRampToValueAtTime(0.0005, t + d * dk);
      o.connect(a); a.connect(sum); keep(o, d * dk);
    });
    sum.gain.value = 1.6 + tone * 1.4; clip.curve = driveCurve(0.12); hp.type = 'highpass'; hp.frequency.value = 140 * rt; hp.Q.value = 0.7;
    sum.connect(clip); clip.connect(hp);
    env(hp, 0.4, d * 1.25, (gain, lvl) => { gain.setValueAtTime(lvl, t); gain.setValueAtTime(lvl, t + d * 1.25); gain.linearRampToValueAtTime(0, t + d * 1.25 + 0.004); });
    env(nz(3500 + tone * 4000, 'highpass', 0.7, 0.003), 0.15 + tone * 0.2, 0.003);
  }
  if (first) release(first, g);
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

/* ==========================================================================
   Text to phonemes and syllables: a small dictionary and letter-to-sound
   rules. English only, and approximate: it is a machine reading.
   ========================================================================== */
/* the sounds of speech: for each, its kind, whether the voice sounds, the
   three formants its mouth shape makes (and where a diphthong ends up), how
   long it lasts, and the noise of a consonant */
const VOX_PHONES = (() => {
  const P = {};
  const add = (id, kind, voiced, f, ms, extra) => { P[id] = Object.assign({ kind, voiced, f, ms }, extra || {}); };
  const V = { AA: [730, 1090, 2440], AE: [660, 1720, 2410], AH: [640, 1190, 2390], AO: [570, 840, 2410], EH: [530, 1840, 2480], ER: [490, 1350, 1690], IH: [390, 1990, 2550], IY: [270, 2290, 3010], UH: [440, 1020, 2240], UW: [300, 870, 2240], AX: [500, 1500, 2500] };
  for (const k in V) add(k, 'vowel', true, V[k], k === 'AX' || k === 'IH' || k === 'UH' ? 90 : 120);
  for (const [k, a, b] of [['AY', 'AA', 'IH'], ['AW', 'AA', 'UH'], ['EY', 'EH', 'IY'], ['OW', 'AO', 'UW'], ['OY', 'AO', 'IY']]) add(k, 'diph', true, V[a], 160, { f2: V[b] });
  add('L', 'liquid', true, [360, 1300, 2700], 60); add('R', 'liquid', true, [310, 1060, 1380], 60);
  add('W', 'glide', true, [290, 610, 2150], 55); add('Y', 'glide', true, [260, 2070, 3020], 55);
  add('M', 'nasal', true, [280, 900, 2200], 65); add('N', 'nasal', true, [280, 1700, 2600], 60); add('NG', 'nasal', true, [280, 2300, 2750], 70);
  const fr = (u, v, f, hz, q, gain) => { add(u, 'fric', false, f, 85, { noise: { hz, q, gain } }); add(v, 'fric', true, f, 65, { noise: { hz, q, gain: gain * 0.5 } }); };
  fr('S', 'Z', [320, 1700, 2600], 5800, 2.5, 0.9); fr('SH', 'ZH', [300, 1900, 2500], 2900, 2, 0.9); fr('F', 'V', [300, 1100, 2300], 4500, 0.4, 0.3); fr('TH', 'DH', [300, 1500, 2500], 5200, 0.5, 0.25);
  add('HH', 'h', false, [500, 1500, 2500], 55);
  const st = (u, v, f, hz, q) => { add(u, 'stop', false, f, 60, { noise: { hz, q, gain: 0.8 } }); add(v, 'stop', true, f, 50, { noise: { hz, q, gain: 0.35 } }); };
  st('P', 'B', [300, 800, 2200], 900, 0.7); st('T', 'D', [300, 1700, 2700], 4200, 1.2); st('K', 'G', [300, 2000, 2400], 1900, 2);
  add('CH', 'affric', false, [300, 1900, 2500], 85, { noise: { hz: 3000, q: 2, gain: 0.9 } }); add('JH', 'affric', true, [300, 1900, 2500], 70, { noise: { hz: 3000, q: 2, gain: 0.45 } });
  return P;
})();
const voxIsVowel = (ph) => !!VOX_PHONES[ph] && (VOX_PHONES[ph].kind === 'vowel' || VOX_PHONES[ph].kind === 'diph');

/* words the rules get wrong */
const VOX_WORDS = (() => {
  const src = 'yes:Y EH S|yeah:Y AE|a:AX|the:DH AX|i:AY|you:Y UW|your:Y AO R|to:T UW|do:D UW|of:AH V|is:IH Z|was:W AH Z|are:AA R|we:W IY|me:M IY|he:HH IY|she:SH IY|be:B IY|my:M AY|by:B AY|no:N OW|go:G OW|so:S OW|one:W AH N|two:T UW|three:TH R IY|four:F AO R|five:F AY V|six:S IH K S|seven:S EH V AX N|eight:EY T|nine:N AY N|ten:T EH N|zero:Z IY R OW|' +
    'acid:AE S IH D|body:B AA D IY|music:M Y UW Z IH K|house:HH AW S|move:M UW V|love:L AH V|come:K AH M|some:S AH M|what:W AH T|who:HH UW|where:W EH R|there:DH EH R|their:DH EH R|they:DH EY|have:HH AE V|give:G IH V|get:G EH T|live:L IH V|said:S EH D|says:S EH Z|does:D AH Z|done:D AH N|gone:G AO N|been:B IH N|people:P IY P AX L|everybody:EH V R IY B AA D IY|every:EH V R IY|control:K AX N T R OW L|future:F Y UW CH ER|machine:M AX SH IY N|' +
    'into:IH N T UW|only:OW N L IY|over:OW V ER|other:AH DH ER|another:AX N AH DH ER|mother:M AH DH ER|brother:B R AH DH ER|world:W ER L D|work:W ER K|word:W ER D|want:W AA N T|water:W AO T ER|listen:L IH S AX N|again:AX G EH N|against:AX G EH N S T|any:EH N IY|many:M EH N IY|friend:F R EH N D|heart:HH AA R T|eye:AY|eyes:AY Z|blood:B L AH D|door:D AO R|floor:F L AO R|sure:SH UH R|sugar:SH UH G ER|woman:W UH M AX N|women:W IH M IH N|could:K UH D|would:W UH D|should:SH UH D|put:P UH T|push:P UH SH|pull:P UH L|full:F UH L|good:G UH D|look:L UH K|book:B UH K|' +
    'through:TH R UW|though:DH OW|thought:TH AO T|enough:IH N AH F|rough:R AH F|laugh:L AE F|dance:D AE N S|tonight:T AX N AY T|together:T AX G EH DH ER|forever:F ER EH V ER|never:N EH V ER|ever:EH V ER|even:IY V AX N|open:OW P AX N|system:S IH S T AX M|rhythm:R IH DH AX M|techno:T EH K N OW|radio:R EY D IY OW|video:V IH D IY OW|energy:EH N ER JH IY|electric:IH L EH K T R IH K|robot:R OW B AA T|human:HH Y UW M AX N|computer:K AX M P Y UW T ER|ecstasy:EH K S T AX S IY|dj:D IY JH EY|ok:OW K EY|tb:T IY B IY|bpm:B IY P IY EH M|' +
    'this:DH IH S|that:DH AE T|them:DH EH M|then:DH EH N|than:DH AE N|these:DH IY Z|those:DH OW Z|with:W IH DH|us:AH S|bass:B EY S|feel:F IY L|real:R IY L|lose:L UW Z|whose:HH UW Z|mind:M AY N D|find:F AY N D|kind:K AY N D|wild:W AY L D|child:CH AY L D|light:L AY T|night:N AY T|right:R AY T|high:HH AY|higher:HH AY ER|fire:F AY ER|desire:D IH Z AY ER|power:P AW ER|hour:AW ER|our:AW ER|yeah:Y AE|oh:OW|hey:HH EY|baby:B EY B IY|crazy:K R EY Z IY|lady:L EY D IY|party:P AA R T IY|city:S IH T IY|money:M AH N IY|control:K AX N T R OW L|jack:JH AE K|deep:D IY P|deeper:D IY P ER|time:T AY M|head:HH EH D|ready:R EH D IY|dead:D EH D|table:T EY B AX L|volume:V AA L Y UW M|noise:N OY Z|chicago:SH IH K AA G OW|detroit:D IH T R OY T|sound:S AW N D|down:D AW N|now:N AW|how:HH AW|know:N OW|show:SH OW|slow:S L OW|low:L OW|flow:F L OW|';
  const W = {};
  for (const e of src.split('|')) { if (!e) continue; const [w, p] = e.split(':'); W[w] = p.split(' '); }
  return W;
})();
const VOX_DIGITS = ['oh', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/* letters to sounds: the longest spelling that matches wins */
const VOX_RULES = [
  ['tion', 'SH AX N'], ['ange', 'EY N JH'], ['sion', 'ZH AX N'], ['ture', 'CH ER'], ['ight', 'AY T'], ['ough', 'OW'], ['augh', 'AO'], ['eigh', 'EY'], ['tch', 'CH'], ['dge', 'JH'], ['igh', 'AY'], ['air', 'EH R'], ['ear', 'IY R'], ['eer', 'IY R'], ['oor', 'AO R'], ['our', 'AW ER'], ['ore', 'AO R'], ['are', 'EH R'], ['ire', 'AY ER'], ['all', 'AO L'], ['alk', 'AO K'], ['old', 'OW L D'], ['ind', 'AY N D'],
  ['ch', 'CH'], ['sh', 'SH'], ['th', 'TH'], ['ph', 'F'], ['wh', 'W'], ['ck', 'K'], ['ng', 'NG'], ['nk', 'NG K'], ['qu', 'K W'], ['kn', 'N'], ['wr', 'R'], ['gh', ''], ['mb', 'M'],
  ['ee', 'IY'], ['ea', 'IY'], ['oo', 'UW'], ['ou', 'AW'], ['ow', 'OW'], ['ai', 'EY'], ['ay', 'EY'], ['oi', 'OY'], ['oy', 'OY'], ['au', 'AO'], ['aw', 'AO'], ['oa', 'OW'], ['ie', 'IY'], ['ei', 'EY'], ['ey', 'IY'], ['ue', 'UW'], ['ew', 'UW'], ['ui', 'UW'],
  ['ar', 'AA R'], ['or', 'AO R'], ['er', 'ER'], ['ir', 'ER'], ['ur', 'ER'],
  ['a', 'AE'], ['e', 'EH'], ['i', 'IH'], ['o', 'AA'], ['u', 'AH'], ['b', 'B'], ['d', 'D'], ['f', 'F'], ['h', 'HH'], ['j', 'JH'], ['k', 'K'], ['l', 'L'], ['m', 'M'], ['n', 'N'], ['p', 'P'], ['g', 'G'], ['q', 'K'], ['r', 'R'], ['s', 'S'], ['t', 'T'], ['v', 'V'], ['w', 'W'], ['x', 'K S'], ['z', 'Z'],
];
const VOX_LONG = { a: 'EY', e: 'IY', i: 'AY', o: 'OW', u: 'UW' };
const voxV = (c) => 'aeiou'.includes(c), voxC = (c) => !!c && /[a-z]/.test(c) && !'aeiou'.includes(c);
function voxSpell(w) {
  const out = [], n = w.length, vowels = (w.match(/[aeiouy]/g) || []).length;
  let i = 0;
  while (i < n) {
    const c = w[i], nx = w[i + 1], last = i === n - 1;
    // a silent e at the end makes the vowel before one consonant long
    if (voxV(c) && voxC(nx) && nx !== 'x' && nx !== 'r' && w[i + 2] === 'e' && i + 3 === n && (i === 0 || !voxV(w[i - 1]))) { out.push(VOX_LONG[c]); i++; continue; }
    if (c === 'e' && last && vowels > 1) { i++; continue; }
    if (c === 'y') { out.push(i === 0 && n > 1 ? 'Y' : last ? (vowels === 1 ? 'AY' : 'IY') : 'IH'); i++; continue; }
    if (c === 'c' && nx !== 'h' && nx !== 'k') { out.push('eiy'.includes(nx || ' ') ? 'S' : 'K'); i += nx === 'c' && !'eiy'.includes(w[i + 2] || ' ') ? 2 : 1; continue; }
    if (c === 'g' && nx !== 'h' && 'ey'.includes(nx || ' ') && i > 0 && w[i - 1] !== 'g') { out.push('JH'); i++; continue; }
    if (last && voxV(c) && vowels > 1 && c !== 'e') { out.push({ a: 'AX', i: 'IY', o: 'OW', u: 'UW' }[c]); i++; continue; }
    if (last && voxV(c) && vowels === 1) { out.push(VOX_LONG[c]); i++; continue; }
    if (c === 'l' && nx === 'e' && i + 2 === n && i > 0 && voxC(w[i - 1])) { out.push('AX', 'L'); i += 2; continue; }
    if (voxC(c) && nx === c && c !== 'c') { i++; continue; } // a doubled consonant is said once
    let hit = false;
    for (const [g, p] of VOX_RULES) if (w.startsWith(g, i)) { if (p) out.push(...p.split(' ')); i += g.length; hit = true; break; }
    if (!hit) i++;
  }
  return out;
}
function voxWord(w) {
  if (VOX_WORDS[w]) return VOX_WORDS[w].slice();
  if (/^[0-9]+$/.test(w)) return [].concat(...w.split('').map((d) => VOX_WORDS[VOX_DIGITS[+d]]));
  w = w.replace(/[^a-z]/g, '');
  if (!w) return [];
  if (VOX_WORDS[w]) return VOX_WORDS[w].slice();
  const voiced = (p) => { const x = VOX_PHONES[p[p.length - 1]]; return !x || x.voiced; };
  const stem = (b) => (b.endsWith('c') || b.endsWith('ng') && false ? [b + 'e'] : b.length > 2 && b[b.length - 1] === b[b.length - 2] && voxC(b[b.length - 1]) ? [b.slice(0, -1), b] : voxC(b[b.length - 1]) && voxV(b[b.length - 2] || ' ') && !voxV(b[b.length - 3] || ' ') ? [b + 'e', b] : [b]);
  const base = (b) => { for (const x of stem(b)) if (VOX_WORDS[x]) return VOX_WORDS[x].slice(); return voxSpell(stem(b)[0]); };
  if (w.length > 4 && w.endsWith('ing')) return base(w.slice(0, -3)).concat(['IH', 'NG']);
  if (w.length > 3 && w.endsWith('ed') && !w.endsWith('eed')) { const p = VOX_WORDS[w.slice(0, -1)] ? VOX_WORDS[w.slice(0, -1)].slice() : base(w.slice(0, -2)), l = p[p.length - 1]; return p.concat(l === 'T' || l === 'D' ? ['IH', 'D'] : [voiced(p) ? 'D' : 'T']); }
  if (w.length > 3 && /[cg]es$/.test(w)) return voxWord(w.slice(0, -1)).concat(['IH', 'Z']);
  if (w.length > 3 && /(s|z|sh|ch|x)es$/.test(w)) return voxWord(w.slice(0, -2)).concat(['IH', 'Z']);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) { const p = voxWord(w.slice(0, -1)); return p.concat([voiced(p) ? 'Z' : 'S']); }
  return voxSpell(w);
}
function voxPhonemes(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/[0-9]/g, (d) => ' ' + d + ' ').split(/\s+/).filter(Boolean).map((word) => ({ word, phones: voxWord(word.replace(/'/g, '')) })).filter((x) => x.phones.length);
}
/* syllables: each vowel takes the consonant before it, or two that run together */
const VOX_ONSET2 = (a, b) => { const A = VOX_PHONES[a], B = VOX_PHONES[b]; return (a === 'S' && (B.kind === 'stop' || B.kind === 'nasal' || B.kind === 'liquid' || b === 'W')) || ((A.kind === 'stop' || a === 'F' || a === 'TH' || a === 'SH') && (B.kind === 'liquid' || B.kind === 'glide')) || b === 'Y'; };
function voxSplit(phones) {
  const nuc = []; phones.forEach((p, i) => { if (voxIsVowel(p)) nuc.push(i); });
  if (nuc.length < 2) return [phones.slice()];
  const cuts = [0];
  for (let k = 1; k < nuc.length; k++) {
    const a = nuc[k - 1], b = nuc[k], between = b - a - 1;
    cuts.push(between === 0 ? b : between >= 2 && VOX_ONSET2(phones[b - 2], phones[b - 1]) ? b - 2 : b - 1);
  }
  return cuts.map((c, k) => phones.slice(c, k + 1 < cuts.length ? cuts[k + 1] : phones.length));
}
/* the word's letters, cut into as many pieces, to show on the steps */
function voxLetters(word, n) {
  if (n < 2) return [word];
  const groups = []; const re = /[aeiouy]+/g; let m;
  while ((m = re.exec(word))) groups.push(m.index);
  if (groups.length > n && /[^aeiou]e$/.test(word)) groups.pop();
  if (groups.length !== n) { const out = [], step = word.length / n; for (let k = 0; k < n; k++) out.push(word.slice(Math.round(k * step), Math.round((k + 1) * step))); return out; }
  const cuts = [0];
  for (let k = 1; k < n; k++) { const prevEnd = groups[k - 1] + word.slice(groups[k - 1]).match(/^[aeiouy]+/)[0].length; cuts.push(Math.max(prevEnd, groups[k] - 1)); }
  return cuts.map((c, k) => word.slice(c, k + 1 < n ? cuts[k + 1] : word.length));
}
function voxSyllables(text) {
  const out = [];
  for (const { word, phones } of voxPhonemes(text)) {
    const parts = voxSplit(phones), letters = voxLetters(word, parts.length);
    parts.forEach((p, k) => out.push({ text: letters[k] || word, phones: p, vowel: p.findIndex(voxIsVowel), wordStart: k === 0 }));
  }
  return out;
}

// --- Node export (stripped by build.py) ---
if (typeof module !== "undefined") module.exports = {
  clamp, lerp, clone, mod, mulberry, nextSeed, rngFrom, weighted,
  NOTE_NAMES, SCALES, DARK_SCALES, SCALE_NAMES, degreeMidi,
  TRACKS, TRACK_NAMES, BASS_BASE, BASS_DEGREES, DRUM_LANES, RIM, HAT, OPEN, COW, TOM, BEATS, LINES, TEMPO_MIN, TEMPO_MAX, DELAY_STEPS,
  isHit, isAccent, ACCENT_V, PLAIN_V, blankLanes, blankCells, lanesHits, cellsNotes, hasBeat, hasLine, soundingLanes, barOf, lastBar, exclusiveHats, setBar, cleanCells, shiftCells,
  defaultVoice, defaultAcid, ACID_KNOBS, ENGINES, ENGINE_NAMES, ENGINE_KNOBS, FM_RATIOS, engineOf, fmRatio, genAcid, addSpectrum, tableSpectrum, TABLE, cleanRange, foldDegree, fitRange, RANGE_MIN, rollLanes, rollKicks, genRoll, heatShape, heatCurve, heatTrim, HEAT_FOLD, HAT_PATS, HAT_PRESETS, hatPreset, HAT_MIN, VOICE_KNOBS, voiceAsks, voxTimes, defaultWords, cleanWords, voiceSyls, voiceSteps, hasVoice, genWords, genVoiceSteps, playVoice, VOX_PHONES, voxPhonemes, voxSyllables, defaultHats, hatRow, hatsMove, hatHits, hatFeel, newSong, hasMaterial,
  genVoice, genAcid, genAcidBeat, varyBeat, genFill, genAcidLine, mutateLine, genFeel, genKey, genKeys, genName,
  CATS, TASKS, buildPlan, taskSettled, keySettled, setTempo, setSwing, setLevel, madeBeats, madeLines, sharedHats,
  progress, readyPoints, pointWeight, deal, generate, defaultResult, touched, complete, skip, reroll, canOpen, openTask, serialize, deserialize,
  METERS, METER_NAMES, barSteps, setMeter, ALTS, ALT_CHANCE, PIC_ROWS, altStart, sloshLine, pictureLine, binaryBits, binaryFill, spellLine, dateLine, glueMakeup, driveTrim, BASS_TRIM, lowVoice, pongLine, morseCode, voiceBars, voiceTurns, SWING_MAX, morseFill, altDraft, TEST_ALTS, startTest, nextTest,
  arrange, TAIL_CHANCE, sectionCells, arrBars, rampAt, isRamp, morph, sceneFor, stepDur, swingOffset, planSong, midiHz, driveCurve, driveGain, driveTrim, Engine, playAcid, playDrum, encodeWav, crc32, zipStore,
};

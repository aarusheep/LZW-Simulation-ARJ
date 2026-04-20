/**
 * lzw.js — LZW Encoding & Decoding Backend
 * Lempel–Ziv–Welch lossless compression algorithm
 */

const LZW_CLEAR_CODE = 256;
const LZW_INITIAL_DICT_SIZE = 257; // 0–255 ASCII + 256 clear code

// ─────────────────────────────────────────
// ENCODER
// ─────────────────────────────────────────

/**
 * Encodes a string using LZW compression.
 * @param {string} input
 * @param {object} options
 * @param {boolean} options.includeSingular - Include single-char encodings in table
 * @param {function} options.onStep - Callback on each step
 * @returns {{ encoded: number[], table: Map<string,number>, steps: object[] }}
 */
function lzwEncode(input, options = {}) {
  const { includeSingular = false, onStep = null } = options;

  if (typeof input !== 'string' || input.length === 0) {
    throw new Error('Input must be a non-empty string.');
  }

  const table = new Map();
  for (let i = 0; i < 256; i++) table.set(String.fromCharCode(i), i);
  table.set('__CLEAR__', LZW_CLEAR_CODE);

  let nextCode = LZW_INITIAL_DICT_SIZE;
  const encoded = [];
  const steps = [];

  let buffer = input[0];

  for (let i = 1; i < input.length; i++) {
    const char = input[i];
    const combined = buffer + char;

    if (table.has(combined)) {
      buffer = combined;
      const step = { type: 'extend', char, buffer, combined, outputCode: null, tableSize: table.size, nextCode };
      steps.push(step);
      if (onStep) onStep(step);
    } else {
      const code = table.get(buffer);
      encoded.push(code);

      const step = { type: 'emit', char, buffer, combined, outputCode: code, newEntry: combined, newCode: nextCode, tableSize: table.size };
      steps.push(step);
      if (onStep) onStep(step);

      table.set(combined, nextCode++);
      buffer = char;
    }
  }

  // Emit final buffer
  const finalCode = table.get(buffer);
  encoded.push(finalCode);
  const finalStep = { type: 'emit_final', buffer, outputCode: finalCode, tableSize: table.size };
  steps.push(finalStep);
  if (onStep) onStep(finalStep);

  return { encoded, table, steps };
}

// ─────────────────────────────────────────
// DECODER
// ─────────────────────────────────────────

/**
 * Decodes an array of LZW codes back into the original string.
 * @param {number[]} codes
 * @param {object} options
 * @returns {{ decoded: string, table: Map<number,string>, steps: object[] }}
 */
function lzwDecode(codes, options = {}) {
  const { onStep = null } = options;

  if (!Array.isArray(codes) || codes.length === 0) {
    throw new Error('Input must be a non-empty array of codes.');
  }

  const table = new Map();
  for (let i = 0; i < 256; i++) table.set(i, String.fromCharCode(i));
  table.set(LZW_CLEAR_CODE, '__CLEAR__');

  let nextCode = LZW_INITIAL_DICT_SIZE;
  const steps = [];

  let prevEntry = table.get(codes[0]);
  let decoded = prevEntry;
  steps.push({ type: 'init', code: codes[0], entry: prevEntry });

  for (let i = 1; i < codes.length; i++) {
    const code = codes[i];
    let entry;

    if (table.has(code)) {
      entry = table.get(code);
    } else if (code === nextCode) {
      entry = prevEntry + prevEntry[0]; // special case
    } else {
      throw new Error(`Unknown code during decoding: ${code}`);
    }

    decoded += entry;

    const newEntry = prevEntry + entry[0];
    table.set(nextCode, newEntry);

    const step = { type: 'decode', code, entry, newEntry, newCode: nextCode, tableSize: table.size };
    steps.push(step);
    if (onStep) onStep(step);

    nextCode++;
    prevEntry = entry;
  }

  return { decoded, table, steps };
}

// ─────────────────────────────────────────
// UTILITIES
// ─────────────────────────────────────────

/**
 * Returns encoding table rows for rendering in the UI.
 * @param {Map<string,number>} table
 * @param {boolean} includeSingular
 * @returns {Array<{ symbol: string, code: number|string }>}
 */
function getEncodingTableRows(table, includeSingular = false) {
  const rows = [];
  rows.push({ symbol: '*reserved*', code: LZW_CLEAR_CODE });

  if (!includeSingular) {
    rows.push({ symbol: '*not shown*', code: '0–255' });
  } else {
    for (let i = 0; i < 256; i++) {
      const ch = String.fromCharCode(i);
      const label = i < 32 ? `[ctrl-${i}]` : ch;
      rows.push({ symbol: label, code: i });
    }
  }

  for (const [symbol, code] of table.entries()) {
    if (code >= LZW_INITIAL_DICT_SIZE) {
      rows.push({ symbol, code });
    }
  }
  return rows;
}

/**
 * Formats encoded codes as a readable string.
 * @param {number[]} encoded
 * @returns {string}
 */
function formatEncoded(encoded) {
  return encoded.join('  ');
}

/**
 * Computes compression statistics.
 * @param {string} input
 * @param {number[]} encoded
 * @returns {object}
 */
function compressionStats(input, encoded) {
  const originalBits = input.length * 8;
  const bitsPerCode = Math.ceil(Math.log2(LZW_INITIAL_DICT_SIZE + encoded.length));
  const compressedBits = encoded.length * bitsPerCode;
  const ratio = ((1 - compressedBits / originalBits) * 100).toFixed(2);
  return {
    originalBits,
    compressedBits,
    bitsPerCode,
    ratio: `${ratio}%`,
    summary: `${input.length} chars → ${encoded.length} codes (${ratio}% reduction)`,
  };
}

// ─────────────────────────────────────────
// PLAYBACK CONTROLLER
// ─────────────────────────────────────────

/**
 * Creates a step-by-step playback controller.
 * @param {object[]} steps
 * @param {function} onTick - Called with (step, index) on each advance
 * @returns {{ play, pause, step, reset, setSpeed }}
 */
function createPlaybackController(steps, onTick) {
  const SPEEDS = { slow: 1000, medium: 500, fast: 200, prestissimo: 50 };
  let currentIndex = 0;
  let intervalId = null;
  let speed = SPEEDS.medium;

  function tick() {
    if (currentIndex >= steps.length) { pause(); return; }
    onTick(steps[currentIndex], currentIndex);
    currentIndex++;
  }

  function play() {
    if (intervalId !== null) return;
    intervalId = setInterval(tick, speed);
  }

  function pause() {
    if (intervalId !== null) { clearInterval(intervalId); intervalId = null; }
  }

  function step() { pause(); tick(); }

  function reset() { pause(); currentIndex = 0; }

  function setSpeed(name) {
    const ms = SPEEDS[name];
    if (!ms) throw new Error(`Unknown speed: ${name}`);
    speed = ms;
    if (intervalId !== null) { pause(); play(); }
  }

  function isDone() { return currentIndex >= steps.length; }

  return { play, pause, step, reset, setSpeed, isDone };
}

// ─────────────────────────────────────────
// NODE / BROWSER EXPORT
// ─────────────────────────────────────────
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    lzwEncode, lzwDecode,
    getEncodingTableRows, formatEncoded, compressionStats,
    createPlaybackController,
    LZW_CLEAR_CODE, LZW_INITIAL_DICT_SIZE,
  };
}
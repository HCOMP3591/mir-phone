'use strict';
// Speech in half a byte a sample (IMA ADPCM), for the thin line to the phone. Every piece stands on its own: it begins with its first
// sample and the step it starts from, so nothing has to be remembered between two of them.

const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const MOVE = [-1, -1, -1, -1, 2, 4, 6, 8];

/** One half byte forward: how it was and is, for both directions. */
function step(at, code) {
  const s = STEP[at.i];
  let d = s >> 3;
  if (code & 1) d += s >> 2;
  if (code & 2) d += s >> 1;
  if (code & 4) d += s;
  at.v = Math.max(-32768, Math.min(32767, at.v + (code & 8 ? -d : d)));
  at.i = Math.max(0, Math.min(88, at.i + MOVE[code & 7]));
  return at.v;
}
/** Float32Array (-1..1) -> Uint8Array */
function packSound(pcm) {
  const n = pcm.length, out = new Uint8Array(4 + Math.ceil(n / 2)), as = (k) => Math.max(-32768, Math.min(32767, Math.round(pcm[k] * 32767)));
  if (!n) return new Uint8Array(0);
  let far = 0;
  for (let k = 1; k < Math.min(n, 24); k++) far = Math.max(far, Math.abs(as(k) - as(k - 1)));
  const at = { v: as(0), i: Math.max(0, STEP.findIndex((s) => s >= far)) };
  out[0] = at.v & 255; out[1] = (at.v >> 8) & 255; out[2] = at.i; out[3] = n & 1;
  for (let k = 0; k < n; k++) {
    let d = as(k) - at.v, code = 0, s = STEP[at.i];
    if (d < 0) { code = 8; d = -d; }
    if (d >= s) { code |= 4; d -= s; }
    s >>= 1;
    if (d >= s) { code |= 2; d -= s; }
    if (d >= s >> 1) code |= 1;
    step(at, code);
    out[4 + (k >> 1)] |= k & 1 ? code << 4 : code;
  }
  return out;
}
function unpackSound(b) {
  if (b.length < 5) return new Float32Array(0);
  const at = { v: (b[0] | (b[1] << 8)) << 16 >> 16, i: Math.min(88, b[2]) }, out = new Float32Array((b.length - 4) * 2 - (b[3] & 1));
  for (let k = 0; k < out.length; k++) out[k] = step(at, (b[4 + (k >> 1)] >> (k & 1 ? 4 : 0)) & 15) / 32768;
  return out;
}

if (typeof module === 'object') module.exports = { packSound, unpackSound };

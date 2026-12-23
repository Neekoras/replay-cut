import FFT from 'fft.js';

export const SAMPLE_RATE = 8000;
const FRAME_RATE = 100;
const MIN_CORRELATION = 0.30;
const HOP = SAMPLE_RATE / FRAME_RATE;
const WINDOW_SIZE = 512;
const BAND_EDGES = [90, 180, 360, 720, 1440, 2880, 4001]
  .map(hz => Math.ceil(hz * WINDOW_SIZE / SAMPLE_RATE));

// Compare volume patterns in several bands rather than signed waveforms, which
// are sensitive to phase changes between camera microphones.
function envelopes(samples) {
  // Zero padding makes unrelated steady tones look alike at the clip edges.
  const frames = Math.max(0, Math.floor((samples.length - WINDOW_SIZE) / HOP) + 1);
  const bands = BAND_EDGES.slice(1).map(() => new Float32Array(frames));
  const fft = new FFT(WINDOW_SIZE);
  const window = Float32Array.from({ length: WINDOW_SIZE }, (_, i) =>
    0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW_SIZE));
  const frameSamples = new Float32Array(WINDOW_SIZE);
  const spectrum = fft.createComplexArray();

  for (let frame = 0; frame < frames; frame++) {
    const start = frame * HOP;
    for (let i = 0; i < WINDOW_SIZE; i++) {
      frameSamples[i] = samples[start + i] * window[i];
    }
    fft.realTransform(spectrum, frameSamples);
    for (let band = 0; band < bands.length; band++) {
      const low = BAND_EDGES[band];
      const high = BAND_EDGES[band + 1];
      let magnitude = 0;
      for (let bin = low; bin < high; bin++) {
        magnitude += Math.sqrt(spectrum[2 * bin] ** 2 + spectrum[2 * bin + 1] ** 2);
      }
      bands[band][frame] = Math.log1p(magnitude / (high - low) / 0.256);
    }
  }
  return bands;
}

// Frame i matches B at i - lag. Normalize each region independently so a
// quiet recording can still corroborate a loud one.
function correlate(a, b, lag, start, end) {
  const overlap = end - start;
  let correlation = 0;
  let usableBands = 0;
  for (let band = 0; band < a.length; band++) {
    const x = a[band];
    const y = b[band];
    let xy = 0, xx = 0, yy = 0, sumX = 0, sumY = 0;
    for (let i = start; i < end; i++) {
      const av = x[i];
      const bv = y[i - lag];
      xy += av * bv;
      xx += av * av;
      yy += bv * bv;
      sumX += av;
      sumY += bv;
    }
    const varianceX = xx - sumX ** 2 / overlap;
    const varianceY = yy - sumY ** 2 / overlap;
    if (varianceX > 1e-6 && varianceY > 1e-6) {
      correlation += (xy - sumX * sumY / overlap) / Math.sqrt(varianceX * varianceY);
      usableBands++;
    }
  }
  return usableBands ? correlation / usableBands : -Infinity;
}

// A single loud transient (including a transition out of silence) can dominate
// the whole match. Check for support outside the loudest shared event, even
// when the event straddles the midpoint or the rest of one half is silent.
function corroborated(a, b, lag) {
  const margin = 15; // 150 ms at the envelope rate, also bounds nearby lag trials.
  const first = Math.max(0, lag);
  const last = Math.min(a[0].length, b[0].length + lag);
  const energy = new Float64Array(last - first);
  let peak = first;
  for (let i = first; i < last; i++) {
    energy[i - first] = a.reduce((sum, band, k) => sum + band[i] * b[k][i - lag], 0);
    if (energy[i - first] > energy[peak - first]) peak = i;
  }
  // Leave room for a 150 ms impact plus the analysis window on either side.
  const radius = margin + Math.ceil(WINDOW_SIZE / HOP);
  const start = first + margin;
  const end = last - margin;
  // A broad swell can still correlate perfectly beyond that radius. Walk
  // away from its peak until the energy rises again after a distinct dip.
  function supported(direction) {
    const left = direction < 0 ? start : peak + radius;
    const right = direction < 0 ? peak - radius : end;
    if (right - left < FRAME_RATE / 2 || correlate(a, b, lag, left, right) < MIN_CORRELATION) return false;
    let valley = energy[peak - first];
    for (let i = peak; i >= first && i < last; i += direction) {
      const level = energy[i - first];
      valley = Math.min(valley, level);
      if (i >= left && i < right && level > valley * 1.5 && level > energy[peak - first] * 0.03) return true;
    }
    return false;
  }
  if (!supported(-1) && !supported(1)) return false;

  const middle = Math.floor((start + end) / 2);
  for (const [left, right] of [[start, middle], [middle, end]]) {
    const support = correlate(a, b, lag, left, right);
    if (!Number.isFinite(support)) continue;
    // Even a strong overall fit is unsafe if one half clearly needs a
    // different offset by more than one replay frame (e.g. clock drift).
    for (let shift = -margin; shift <= margin; shift++) {
      if (Math.abs(shift) <= 3) continue;
      const local = correlate(a, b, lag + shift, left, right);
      if (local > 0.6 && local > support + 0.1) return false;
    }
  }
  return true;
}

export function findOffset(first, second) {
  const a = envelopes(first);
  const b = envelopes(second);
  const lengthA = a[0].length;
  const lengthB = b[0].length;
  const minOverlap = Math.max(150, Math.ceil(Math.min(lengthA, lengthB) * 0.25));
  const candidates = [];
  for (let lag = minOverlap - lengthB; lag <= lengthA - minOverlap; lag++) {
    const start = Math.max(0, lag);
    const end = Math.min(lengthA, lengthB + lag);
    const correlation = correlate(a, b, lag, start, end);
    if (!Number.isFinite(correlation)) continue;
    candidates.push({ lag, correlation, score: correlation * Math.sqrt(end - start) });
  }

  const peaks = candidates.filter(({ score }, i) =>
    score >= (candidates[i - 1]?.score ?? -Infinity) && score > (candidates[i + 1]?.score ?? -Infinity));
  peaks.sort((a, b) => b.score - a.score);
  const best = peaks[0];
  if (!best) return { offset: 0, matched: false };

  const alternative = peaks.find(candidate => Math.abs(candidate.lag - best.lag) > 15);
  const matched = best.correlation >= MIN_CORRELATION && (!alternative || best.score > alternative.score * 1.10) &&
    corroborated(a, b, best.lag);
  return { offset: best.lag / FRAME_RATE, matched };
}

export function sharedRange(durationA, durationB, offset) {
  return { start: Math.max(0, offset), end: Math.min(durationA, durationB + offset) };
}

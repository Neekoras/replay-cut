import FFT from 'fft.js';

export const SAMPLE_RATE = 8000;
const FRAME_RATE = 100;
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

export function findOffset(first, second) {
  const a = envelopes(first);
  const b = envelopes(second);
  const lengthA = a[0].length;
  const lengthB = b[0].length;
  const minOverlap = Math.max(150, Math.ceil(Math.min(lengthA, lengthB) * 0.25));
  const candidates = [];

  // A frame at index i matches B at i - lag. Normalize over just the
  // overlapping region so a quiet recording can match a loud one.
  for (let lag = minOverlap - lengthB; lag <= lengthA - minOverlap; lag++) {
    const start = Math.max(0, lag);
    const end = Math.min(lengthA, lengthB + lag);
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
    if (!usableBands) continue;
    correlation /= usableBands;
    candidates.push({ lag, correlation, score: correlation * Math.sqrt(overlap) });
  }

  const peaks = candidates.filter(({ score }, i) =>
    score >= (candidates[i - 1]?.score ?? -Infinity) && score > (candidates[i + 1]?.score ?? -Infinity));
  peaks.sort((a, b) => b.score - a.score);
  const best = peaks[0];
  if (!best) return { offset: 0, matched: false };

  const alternative = peaks.find(candidate => Math.abs(candidate.lag - best.lag) > 15);
  const matched = best.correlation >= 0.30 && (!alternative || best.score > alternative.score * 1.10);
  return { offset: best.lag / FRAME_RATE, matched };
}

export function sharedRange(durationA, durationB, offset) {
  return { start: Math.max(0, offset), end: Math.min(durationA, durationB + offset) };
}

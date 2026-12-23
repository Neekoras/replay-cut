import { SAMPLE_RATE } from './sync.js';

// Reduce to 5 ms peaks before the sync worker takes ownership of the PCM.
const binsPerSecond = 200;
const stride = SAMPLE_RATE / binsPerSecond;

export function peaks(samples) {
  const values = new Float32Array(Math.ceil(samples.length / stride));
  let loudest = 0;
  for (let i = 0; i < values.length; i++) {
    const end = Math.min(samples.length, (i + 1) * stride);
    for (let j = i * stride; j < end; j++) values[i] = Math.max(values[i], Math.abs(samples[j]));
    loudest = Math.max(loudest, values[i]);
  }
  if (loudest) for (let i = 0; i < values.length; i++) values[i] /= loudest;
  return values;
}

export function bindWaveform(element, timeline) {
  const canvas = element.querySelector('canvas');
  let tracks = [];
  let starts;
  let duration;
  function draw() {
    if (element.hidden || !element.clientWidth) return;
    const width = element.clientWidth;
    const scale = window.devicePixelRatio || 1;
    canvas.width = width * scale;
    canvas.height = element.clientHeight * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const step = duration * binsPerSecond / width;
    tracks.forEach((track, i) => {
      const center = (i + 0.5) * element.clientHeight / 2;
      const origin = starts[i] * binsPerSecond;
      ctx.fillStyle = getComputedStyle(element.children[i + 1]).color;
      ctx.fillRect(0, center, width, 1);
      for (let x = 0; x < width; x += 2) {
        let peak = 0, sum = 0, count = 0;
        const end = Math.min(track.length, origin + (x + 2) * step);
        for (let j = Math.floor(origin + x * step); j < end; j++) {
          peak = Math.max(peak, track[j]);
          sum += track[j];
          count++;
        }
        // Preserve isolated transients without flattening loud passages on narrow screens.
        const height = count ? 10 * (0.45 * peak + 0.55 * sum / count) : 0;
        ctx.fillRect(x, center - height, 1.5, 2 * height);
      }
    });
  }
  new ResizeObserver(draw).observe(element);
  return (sources, range, offset) => {
    tracks = sources.map(source => source?.ready && source.peaks);
    duration = range.end - range.start;
    starts = [range.start, range.start - offset];
    element.hidden = duration <= 0 || !tracks.every(Boolean);
    if (element.hidden) timeline.removeAttribute('aria-description');
    else timeline.setAttribute('aria-description', 'Audio peaks: Angle 1 above Angle 2. Use arrows to step by frame.');
    draw();
  };
}

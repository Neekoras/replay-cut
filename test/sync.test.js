import assert from 'node:assert/strict';
import test from 'node:test';
import { findOffset, SAMPLE_RATE, sharedRange } from '../src/sync.js';

function makeTrack(seed) {
  // A repeatable series of noises with different intensity and duration.
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const samples = new Float32Array(10 * SAMPLE_RATE);
  for (let i = 0; i < samples.length;) {
    const level = random();
    const end = Math.min(samples.length, i + 50 + Math.floor(random() * 1000));
    for (; i < end; i++) samples[i] = level * (random() - 0.5);
  }
  return samples;
}

test('recovers either sign of a known trim at different gains', () => {
  const source = makeTrack(21);
  const a = source.slice(0, 7 * SAMPLE_RATE);
  const b = source.slice(1.37 * SAMPLE_RATE).map(sample => sample / 3);
  for (const [first, second, expected] of [[a, b, 1.37], [b, a, -1.37]]) {
    const result = findOffset(first, second);
    assert.equal(result.matched, true);
    assert.ok(Math.abs(result.offset - expected) <= 0.01);
  }
});

test('does not accept silence or unrelated sound', () => {
  const sound = makeTrack(21);
  assert.equal(findOffset(sound, new Float32Array(sound.length)).matched, false);
  assert.equal(findOffset(sound, makeTrack(156)).matched, false);
});

test('does not mistake the edges of unrelated steady tones for a match', () => {
  const tone = frequency => Float32Array.from({ length: 5 * SAMPLE_RATE }, (_, i) =>
    Math.sin(2 * Math.PI * frequency * i / SAMPLE_RATE));
  assert.equal(findOffset(tone(440), tone(1000)).matched, false);
});

test('a similar burst on unrelated tracks cannot establish an offset', () => {
  function burst(seed, at) {
    return makeTrack(seed).slice(0, 4 * SAMPLE_RATE).map((x, i) => {
      const t = i / SAMPLE_RATE - at;
      return t < 0 ? 0 : t < 0.05 ? x : x * 0.01;
    });
  }
  for (const [a, b] of [[burst(7, 0.1), burst(21, 0.9)], [burst(7, 1), burst(21, 1.5)]]) {
    assert.equal(findOffset(a, b).matched, false);
    assert.equal(findOffset(b, a).matched, false);
  }
});

test('a single decaying impact near the midpoint is not independent evidence', () => {
  function noise(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32 - 0.5;
    };
  }
  function clip(seconds, onset, background, impact) {
    return Float32Array.from({ length: seconds * SAMPLE_RATE }, (_, i) => {
      const t = (i - onset * SAMPLE_RATE) / SAMPLE_RATE;
      return background() * 0.02 + (t >= 0 && t < 0.15 ? impact() * Math.exp(-t / 0.03) : 0);
    });
  }
  for (const [seconds, first, second] of [[1.56, .73, .73], [2, .85, 1.05], [4, 1.69, 2.19]]) {
    const a = clip(seconds, first, noise(7), noise(299));
    const b = clip(seconds, second, noise(21), noise(711));
    assert.equal(findOffset(a, b).matched, false);
    assert.equal(findOffset(b, a).matched, false);
  }
});

test('the two tails of one isolated swell do not confirm a false 630 ms shift', () => {
  const swell = (hz, center, width) => Float32Array.from({ length: 6 * SAMPLE_RATE }, (_, i) => {
    const time = i / SAMPLE_RATE;
    return 0.15 * Math.sin(2 * Math.PI * hz * time) * Math.exp(-(((time - center) / width) ** 2));
  });
  for (const width of [0.1, 0.2, 0.5]) {
    const a = swell(431, 2.7, width);
    const b = swell(530, 2.07, width);
    assert.equal(findOffset(a, b).matched, false);
    assert.equal(findOffset(b, a).matched, false);
  }
});

test('multiple shared sounds can corroborate a trim even if the last half is silent', () => {
  const source = new Float32Array(4 * SAMPLE_RATE);
  const samples = makeTrack(42);
  for (const [time, length, gain] of [[.45, .1, 1], [.89, .14, .7], [1.21, .04, .4]]) {
    for (let i = 0; i < length * SAMPLE_RATE; i++) {
      const index = time * SAMPLE_RATE + i;
      source[index] = samples[index] * gain * (1 - i / (length * SAMPLE_RATE));
    }
  }
  const a = source.slice(0, 3.5 * SAMPLE_RATE);
  const b = source.slice(.5 * SAMPLE_RATE).map(x => x / 3);
  assert.deepEqual(findOffset(a, b), { matched: true, offset: .5 });
  assert.deepEqual(findOffset(b, a), { matched: true, offset: -.5 });
});

test('rejects a fixed shift when the two halves require different offsets', () => {
  const source = makeTrack(21);
  const shifted = source.map((x, i) => i < source.length / 2 ? x : source[i - 800]);
  const faster = Float32Array.from({ length: Math.floor(source.length / 1.01) }, (_, i) => source[Math.floor(i * 1.01)]);
  for (const other of [shifted, faster]) {
    assert.equal(findOffset(source, other).matched, false);
    assert.equal(findOffset(other, source).matched, false);
  }
});

test('rejects regularly repeating beats that have multiple plausible shifts', () => {
  const clicks = start => {
    const samples = new Float32Array(2 * SAMPLE_RATE);
    for (let i = start; i < samples.length; i += 2480) samples.fill(1, i, i + 32);
    return samples;
  };
  assert.equal(findOffset(clicks(800), clicks(1280)).matched, false);
});

test('finds the common timeline for earlier, later, and disjoint clips', () => {
  assert.deepEqual(sharedRange(20, 12, 3), { start: 3, end: 15 });
  assert.deepEqual(sharedRange(20, 12, -3), { start: 0, end: 9 });
  const disjoint = sharedRange(20, 12, 24);
  assert.ok(disjoint.end < disjoint.start);
});

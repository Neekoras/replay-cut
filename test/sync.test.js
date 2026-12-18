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

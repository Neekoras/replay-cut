import assert from 'node:assert/strict';
import test from 'node:test';
import { angleAt, insertCut } from '../src/cuts.js';

test('cuts apply at their timestamp and playback starts on Angle 1', () => {
  const cuts = [{ time: 1, angle: 1 }, { time: 2, angle: 0 }];
  assert.equal(angleAt(cuts, 0.999), 0);
  assert.equal(angleAt(cuts, 1), 1);
  assert.equal(angleAt(cuts, 2), 0);
});

test('editing earlier in the replay keeps later changes and removes redundant switches', () => {
  const original = [{ time: 1, angle: 1 }, { time: 2, angle: 0 }];
  assert.equal(insertCut(original, 1.5, 1), original);
  assert.deepEqual(insertCut(original, 0.5, 1), [{ time: 0.5, angle: 1 }, { time: 2, angle: 0 }]);
  assert.deepEqual(insertCut(original, 1, 0), []);
  assert.equal(original.length, 2);
});

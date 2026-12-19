export const REPLAY_FRAME_RATE = 30;

export function angleAt(cuts, position) {
  return cuts.findLast(cut => cut.time <= position)?.angle ?? 0;
}

export function insertCut(cuts, time, angle) {
  if (angleAt(cuts, time) === angle) return cuts;
  const updated = cuts.filter(cut => cut.time !== time);
  updated.push({ time, angle });
  updated.sort((first, second) => first.time - second.time);
  return removeRedundantCuts(updated);
}

export function removeRedundantCuts(cuts) {
  return cuts.filter((cut, index) => cut.angle !== (cuts[index - 1]?.angle ?? 0));
}

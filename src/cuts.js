export function angleAt(cuts, position) {
  return cuts.findLast(cut => cut.time <= position)?.angle ?? 0;
}

export function insertCut(cuts, time, angle) {
  if (angleAt(cuts, time) === angle) return cuts;
  const updated = cuts.filter(cut => cut.time !== time);
  updated.push({ time, angle });
  updated.sort((first, second) => first.time - second.time);
  return updated.filter((cut, index) => cut.angle !== (updated[index - 1]?.angle ?? 0));
}

// All edits use overlap-relative source time; only the rendered clock stretches.
export function replaySections(start, end, slow) {
  const sections = [];
  let outputEnd = 0;
  const add = (start, end, rate) => {
    if (start >= end) return;
    const outputStart = outputEnd;
    outputEnd += (end - start) / rate;
    sections.push({ start, end, rate, outputStart, outputEnd });
  };
  if (slow && slow.start < end && slow.end > start) {
    const slowStart = Math.max(start, slow.start);
    const slowEnd = Math.min(end, slow.end);
    add(start, slowStart, 1);
    add(slowStart, slowEnd, slow.rate);
    add(slowEnd, end, 1);
  } else {
    add(start, end, 1);
  }
  return sections;
}

export function sourceTimeAt(sections, outputTime) {
  const section = sections.find(section => outputTime < section.outputEnd) ?? sections.at(-1);
  return section.start + (outputTime - section.outputStart) * section.rate;
}

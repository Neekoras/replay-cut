// The demuxer applies edit-list offsets but does not enforce the end of an edit.
// Inspect the small movie header before accepting a packet-copy remux.
function readBox(view, offset, end) {
  const type = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset + 4, 4));
  let size = view.getUint32(offset);
  let header = 8;
  if (size === 1) {
    size = Number(view.getBigUint64(offset + 8));
    header = 16;
  } else if (size === 0) {
    size = end - offset;
  }
  if (!Number.isSafeInteger(size) || size < header || size > end - offset) {
    throw new Error('Invalid MP4 box size.');
  }
  return { type, start: offset + header, end: offset + size };
}

function* boxes(view, start, end) {
  while (start < end) {
    const box = readBox(view, start, end);
    yield box;
    start = box.end;
  }
}

function readEdits(view, { start, end }, timescale) {
  const version = view.getUint8(start);
  const count = view.getUint32(start + 4);
  const wide = version === 1;
  const field = wide ? 8 : 4;
  const entry = field * 2 + 4;
  if (version > 1 || count < 1 || count > 2 || start + 8 + count * entry > end) {
    throw new Error('Unsupported MP4 edit list.');
  }
  const duration = offset => wide ? Number(view.getBigUint64(offset)) : view.getUint32(offset);
  const mediaTime = offset => wide ? Number(view.getBigInt64(offset + field)) : view.getInt32(offset + field);
  const first = start + 8;
  const last = first + (count - 1) * entry;
  const leading = count === 2 ? duration(first) : 0;
  const length = duration(last);
  if ((count === 2 && mediaTime(first) !== -1) || mediaTime(last) < 0 ||
      view.getInt32(last + field * 2) !== 65536 || !length || !Number.isSafeInteger(leading + length)) {
    throw new Error('Unsupported MP4 edit list.');
  }
  return { start: leading / timescale, end: (leading + length) / timescale };
}

export async function readMp4EditBounds(file, signal) {
  let offset = 0;
  while (offset < file.size) {
    const header = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
    signal.throwIfAborted();
    const box = readBox(header, 0, file.size - offset);
    if (box.type !== 'moov') {
      offset += box.end;
      continue;
    }

    const movie = new DataView(await file.slice(offset + box.start, offset + box.end).arrayBuffer());
    signal.throwIfAborted();
    const children = [...boxes(movie, 0, movie.byteLength)];
    const movieHeader = children.find(child => child.type === 'mvhd');
    const timescale = movie.getUint32(movieHeader.start + (movie.getUint8(movieHeader.start) === 1 ? 20 : 12));
    if (!timescale) throw new Error('Invalid MP4 movie timescale.');
    const bounds = new Map();
    for (const track of children.filter(child => child.type === 'trak')) {
      const parts = [...boxes(movie, track.start, track.end)];
      const edits = parts.find(part => part.type === 'edts');
      if (!edits) continue;
      const list = [...boxes(movie, edits.start, edits.end)].find(part => part.type === 'elst');
      if (!list) continue;
      const header = parts.find(part => part.type === 'tkhd');
      const id = movie.getUint32(header.start + (movie.getUint8(header.start) === 1 ? 20 : 12));
      bounds.set(id, readEdits(movie, list, timescale));
    }
    return bounds;
  }
  throw new Error('MP4 movie header is missing.');
}

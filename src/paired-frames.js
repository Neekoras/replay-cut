import { ALL_FORMATS, BlobSource, CanvasSink, Input, UrlSource } from 'mediabunny';

// Pull both angles on one timeline, like MP4 export. The native players stay
// parked on the user's marks, including on cancellation.
export async function* pairedFrames(sources, frames, steps, signal) {
  signal.throwIfAborted();
  const inputs = sources.map(({ file, url }) => new Input({
    formats: ALL_FORMATS, source: file ? new BlobSource(file) : new UrlSource(url),
  }));
  const dispose = () => inputs.forEach(input => input.dispose());
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const readers = await Promise.all(inputs.map(async (input, i) => {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !await track.canDecode()) throw new Error('Use native playback');
      const first = await track.getFirstTimestamp();
      const { canvas, time } = frames[i];
      const sink = new CanvasSink(track, { width: canvas.width, height: canvas.height, fit: 'contain', poolSize: 2 });
      return sink.canvasesAtTimestamps(steps.map(step => Math.max(first, time + step)));
    }));
    for (const step of steps) {
      signal.throwIfAborted();
      const pair = await Promise.all(readers.map(reader => reader.next()));
      signal.throwIfAborted();
      if (pair.some(result => !result.value)) throw new Error('Missing frame');
      yield { step, canvases: pair.map(result => result.value.canvas) };
    }
  } finally {
    signal.removeEventListener('abort', dispose);
    if (!signal.aborted) dispose();
  }
}

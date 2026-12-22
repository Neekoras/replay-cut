import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget,
  CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output, QUALITY_HIGH,
  UrlSource, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import { angleAt, REPLAY_FRAME_RATE as frameRate } from './cuts.js';
import { sourceTimeAt } from './timing.js';
import { loadModule } from './load-module.js';

async function audioStep(signal, message, run) {
  try {
    return await run();
  } catch (cause) {
    signal.throwIfAborted();
    throw new Error(`${message} For a silent MP4, select “Export without audio” and export again.`, { cause });
  }
}

async function readAudio(track, start, duration, signal) {
  const sink = new AudioBufferSink(track);
  const first = await sink.getBuffer(start);
  const sampleRate = await track.getSampleRate();
  const numberOfChannels = await track.getNumberOfChannels();
  const result = new AudioBuffer({ length: Math.round(duration * sampleRate), sampleRate, numberOfChannels });

  // Place each packet by its timestamp so clipping and any gaps in the original
  // audio stay aligned to Angle 1's picture.
  for await (const { buffer, timestamp } of sink.buffers(first?.timestamp ?? start, start + duration)) {
    signal.throwIfAborted();
    const position = Math.round((timestamp - start) * sampleRate);
    const from = Math.max(0, -position);
    const to = Math.max(0, position);
    const count = Math.min(buffer.length - from, result.length - to);
    if (count <= 0) continue;
    for (let channel = 0; channel < result.numberOfChannels; channel++) {
      result.copyToChannel(buffer.getChannelData(channel).subarray(from, from + count), channel, to);
    }
  }
  signal.throwIfAborted();
  return result;
}

async function renderAudio(track, output, overlapStart, sections, signal) {
  const first = sections[0];
  const last = sections.at(-1);
  const audio = await readAudio(track, overlapStart + first.start, last.end - first.start, signal);
  let result = audio;
  if (sections.some(section => section.rate !== 1)) {
    const render = new OfflineAudioContext(audio.numberOfChannels,
      Math.round(last.outputEnd * audio.sampleRate), audio.sampleRate);
    for (const section of sections) {
      const input = render.createBufferSource();
      input.buffer = audio;
      input.playbackRate.value = section.rate;
      input.connect(render.destination);
      input.start(section.outputStart, section.start - first.start);
      input.stop(section.outputEnd);
    }
    result = await render.startRendering();
  }
  signal.throwIfAborted();
  await output.add(result);
  output.close();
}

export async function exportReplay({ sources, offset, overlapStart, sections, cuts, signal, onProgress, silent = false, width, height }) {
  signal.throwIfAborted();
  const duration = sections.at(-1).outputEnd;
  const inputs = sources.map(({ file, url }) => new Input({
    formats: ALL_FORMATS,
    source: file ? new BlobSource(file) : new UrlSource(url),
  }));
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  // Dispose reads immediately on cancellation, including a stalled URL fetch.
  // Output cleanup still runs to completion before another render can start.
  const disposeInputs = () => inputs.forEach(input => input.dispose());
  signal.addEventListener('abort', disposeInputs, { once: true });
  try {
    if (!await canEncodeVideo('avc', { width, height, frameRate, quality: QUALITY_HIGH })) {
      throw new Error('This browser cannot encode H.264 MP4. Try Chrome on a device with video encoding support.');
    }
    const tracks = await Promise.all(inputs.map(input => input.getPrimaryVideoTrack()));
    const audio = silent ? null : await audioStep(signal, 'Could not read Angle 1 audio.',
      () => inputs[0].getPrimaryAudioTrack());
    const frames = Math.ceil(duration * frameRate - 1e-9);
    const timestamps = [[], []];
    const schedule = Array.from({ length: frames }, (_, index) => {
      const time = sourceTimeAt(sections, index / frameRate);
      const angle = angleAt(cuts, time + 1e-9);
      timestamps[angle].push(Math.max(0, overlapStart + time - (angle === 1 ? offset : 0)));
      return angle;
    });

    const readers = await Promise.all(tracks.map(async (track, angle) => {
      if (!timestamps[angle].length) return null;
      if (!track || !await track.canDecode()) {
        throw new Error(`Angle ${angle + 1} cannot be decoded for export. Try an H.264 MP4.`);
      }
      const first = await track.getFirstTimestamp();
      const sink = new CanvasSink(track, { width, height, fit: 'contain', poolSize: 2 });
      return sink.canvasesAtTimestamps(timestamps[angle].map(time => Math.max(time, first)));
    }));

    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: false });
    const videoSource = new CanvasSource(canvas, { codec: 'avc', quality: QUALITY_HIGH });
    output.addVideoTrack(videoSource, { frameRate });

    let audioSource;
    if (audio) {
      const audioConfig = await audioStep(signal, 'Could not decode Angle 1 audio.', async () => {
        if (!await audio.canDecode()) throw new Error('Unsupported audio codec');
        return { numberOfChannels: await audio.getNumberOfChannels(), sampleRate: await audio.getSampleRate() };
      });
      // A native AAC encoder can report support and still mux repeated packet
      // timestamps. Use the same sample-clock encoder for supported exports.
      audioSource = await audioStep(signal, 'The AAC encoder for Angle 1 audio is unavailable.', async () => {
        const { registerAacEncoder } = await loadModule(() => import('@mediabunny/aac-encoder'), signal);
        signal.throwIfAborted();
        registerAacEncoder();
        if (!await canEncodeAudio('aac', audioConfig)) throw new Error('Unsupported AAC settings');
        return new AudioBufferSource({ codec: 'aac', bitrate: 128_000 });
      });
      output.addAudioTrack(audioSource);
    }

    signal.throwIfAborted();
    await output.start();
    // Run both tracks together so the muxer can interleave their packets.
    await Promise.all([
      (async () => {
        for (let index = 0; index < schedule.length; index++) {
          signal.throwIfAborted();
          const { value } = await readers[schedule[index]].next();
          if (!value) throw new Error('A source video ended unexpectedly during export.');
          const time = index / frameRate;
          // Transparent padding must not reveal pixels from the previous camera.
          context.fillRect(0, 0, width, height);
          context.drawImage(value.canvas, 0, 0);
          await videoSource.add(time, Math.min(1 / frameRate, duration - time));
          if (index % 15 === 0) onProgress(index / frames);
        }
        videoSource.close();
      })(),
      audioSource && audioStep(signal, 'Could not process Angle 1 audio.',
        () => renderAudio(audio, audioSource, overlapStart, sections, signal)),
    ]);
    signal.throwIfAborted();
    // Finalization waits for both encoder flushes and the shared muxer. Its
    // public error does not reliably identify which one failed.
    try {
      await output.finalize();
    } catch (cause) {
      signal.throwIfAborted();
      const hint = audioSource ? ' If a silent MP4 works for you, try “Export without audio”.' : '';
      throw new Error(`Could not finish the MP4.${hint}`, { cause });
    }
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  } finally {
    signal.removeEventListener('abort', disposeInputs);
    disposeInputs();
    if (output.state !== 'finalized') await output.cancel();
  }
}

import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget,
  CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output, QUALITY_HIGH,
  UrlSource, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import { angleAt, REPLAY_FRAME_RATE as frameRate } from './cuts.js';
import { sourceTimeAt } from './timing.js';

const width = 1280;
const height = 720;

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

export async function exportReplay({ sources, offset, overlapStart, sections, cuts, signal, onProgress }) {
  signal.throwIfAborted();
  const duration = sections.at(-1).outputEnd;
  const inputs = sources.map(({ file, url }) => new Input({
    formats: ALL_FORMATS,
    source: file ? new BlobSource(file) : new UrlSource(url),
  }));
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  try {
    if (!await canEncodeVideo('avc', { width, height, frameRate, quality: QUALITY_HIGH })) {
      throw new Error('This browser cannot encode H.264 MP4. Try Chrome on a device with video encoding support.');
    }
    const tracks = await Promise.all(inputs.map(input => input.getPrimaryVideoTrack()));
    const audio = await inputs[0].getPrimaryAudioTrack();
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
      const numberOfChannels = await audio.getNumberOfChannels();
      const sampleRate = await audio.getSampleRate();
      if (!await audio.canDecode()) {
        throw new Error('This browser cannot decode the audio from Angle 1.');
      }
      // A native AAC encoder can report support and still mux repeated packet
      // timestamps. Use the same sample-clock encoder for supported exports.
      const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
      signal.throwIfAborted();
      registerAacEncoder();
      const audioConfig = { numberOfChannels, sampleRate };
      if (!await canEncodeAudio('aac', audioConfig)) {
        throw new Error('This browser cannot encode the audio from Angle 1 as AAC.');
      }
      audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 });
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
          context.drawImage(value.canvas, 0, 0);
          await videoSource.add(time, Math.min(1 / frameRate, duration - time));
          if (index % 15 === 0) onProgress(index / frames);
        }
        videoSource.close();
      })(),
      audioSource && renderAudio(audio, audioSource, overlapStart, sections, signal),
    ]);
    signal.throwIfAborted();
    await output.finalize();
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  } finally {
    inputs.forEach(input => input.dispose());
    if (output.state !== 'finalized') await output.cancel();
  }
}

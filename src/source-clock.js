import {
  AudioBufferSink, BlobSource, Conversion, EncodedPacketSink, Input, MP4, Mp4OutputFormat, Output, QTFF, StreamTarget,
} from 'mediabunny';
import { readMp4EditBounds } from './mp4-edit-bounds.js';

const maxRemuxBytes = 64 * 1024 ** 2;
// MP4 edit lists represent track delays in movie timescale ticks (typically 1 ms).
const timestampTolerance = 0.001;

async function sourceStarts(input, tracks, starts) {
  const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
  return {
    videoStart: starts[tracks.indexOf(video)] ?? 0,
    audioStart: starts[tracks.indexOf(audio)] ?? 0,
    hasAudio: audio !== null,
  };
}

export async function normalizeSourceClock(file, signal) {
  signal.throwIfAborted();
  const input = new Input({ formats: [MP4, QTFF], source: new BlobSource(file) });
  const disposeInput = () => input.dispose();
  signal.addEventListener('abort', disposeInput, { once: true });
  try {
    if (!await input.canRead()) return { file };
    const tracks = await input.getTracks();
    if (!tracks.some(track => track.isVideoTrack())) return { file };
    const starts = await Promise.all(tracks.map(track => track.getFirstTimestampOrNull()));
    const origin = Math.min(...starts.filter(start => start !== null));
    // A zero start or negative AAC priming belongs to the existing timeline.
    if (!Number.isFinite(origin) || origin <= 0) {
      return { file, ...await sourceStarts(input, tracks, starts) };
    }
    if (file.size > maxRemuxBytes) throw new Error('Clip exceeds the remux size limit.');
    const edits = await readMp4EditBounds(file, signal);
    for (const [index, track] of tracks.entries()) {
      const edit = edits.get(track.id);
      if (!edit) continue;
      const last = await new EncodedPacketSink(track).getPacket(Infinity, { metadataOnly: true });
      // The end is exclusive: rounding can cover a sliver of a visible packet,
      // but must never admit a whole packet that begins outside the edit.
      if (last && (starts[index] < edit.start - timestampTolerance || last.timestamp >= edit.end ||
          last.timestamp + last.duration > edit.end + timestampTolerance)) {
        throw new Error('Copying this clip would expose media outside its original edit.');
      }
    }

    let bytes = new Uint8Array(Math.min(file.size, 64 * 1024));
    let length = 0;
    // The muxer patches the mdat header after writing the samples. Honor write offsets and cap allocation first.
    const target = new StreamTarget(new WritableStream({
      write({ data, position }) {
        signal.throwIfAborted();
        const end = position + data.byteLength;
        if (end > maxRemuxBytes) throw new Error('Clip exceeds the remux size limit.');
        if (end > bytes.length) {
          const grown = new Uint8Array(Math.min(maxRemuxBytes, Math.max(end, bytes.length * 2)));
          grown.set(bytes);
          bytes = grown;
        }
        bytes.set(data, position);
        length = Math.max(length, end);
      },
    }));
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
    const copy = { copy: { mode: 'forced' } };
    try {
      const conversion = await Conversion.init({
        input, output, tracks: 'all', video: copy, audio: copy, showWarnings: false,
      });
      signal.throwIfAborted();
      if (!conversion.isValid || conversion.discardedTracks.length) {
        throw new Error('The clip tracks could not be copied.');
      }

      const cancelConversion = () => { void conversion.cancel().catch(() => {}); };
      signal.addEventListener('abort', cancelConversion, { once: true });
      try {
        await conversion.execute();
      } finally {
        signal.removeEventListener('abort', cancelConversion);
      }
      signal.throwIfAborted();

      const normalized = new File([bytes.subarray(0, length)], file.name, {
        type: 'video/mp4', lastModified: file.lastModified,
      });
      const check = new Input({ formats: [MP4], source: new BlobSource(normalized) });
      const disposeCheck = () => check.dispose();
      signal.addEventListener('abort', disposeCheck, { once: true });
      try {
        const outputTracks = await check.getTracks();
        const shifted = await Promise.all(outputTracks.map(track => track.getFirstTimestampOrNull()));
        signal.throwIfAborted();
        if (shifted.length !== starts.length || shifted.some((start, index) =>
          start === null || starts[index] === null || Math.abs(start - (starts[index] - origin)) > timestampTolerance)) {
          throw new Error('The clip track starts changed during remuxing.');
        }
        return { file: normalized, ...await sourceStarts(check, outputTracks, shifted) };
      } finally {
        signal.removeEventListener('abort', disposeCheck);
        check.dispose();
      }
    } finally {
      if (output.state !== 'finalized') await output.cancel();
    }
  } finally {
    signal.removeEventListener('abort', disposeInput);
    input.dispose();
  }
}

export async function decodeDelayedAudio(file, sampleRate, maxDuration, signal) {
  signal.throwIfAborted();
  const input = new Input({ formats: [MP4, QTFF], source: new BlobSource(file) });
  const disposeInput = () => input.dispose();
  signal.addEventListener('abort', disposeInput, { once: true });
  try {
    const track = await input.getPrimaryAudioTrack();
    const rate = await track.getSampleRate();
    const duration = Math.min(await track.computeDuration(), maxDuration);
    const mono = new AudioBuffer({ numberOfChannels: 1, sampleRate: rate, length: Math.ceil(duration * rate) });
    const samples = mono.getChannelData(0);
    // Web Audio's file decoder can start at the first audio packet, dropping the
    // leading silence. Place timestamped samples on the same clock as the video.
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(0, duration)) {
      signal.throwIfAborted();
      const start = Math.round(timestamp * rate);
      const first = Math.max(0, -start);
      const end = Math.min(buffer.length, samples.length - start);
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = first; i < end; i++) samples[start + i] += data[i] / buffer.numberOfChannels;
      }
    }
    signal.throwIfAborted();
    if (rate === sampleRate) return samples;
    const context = new OfflineAudioContext(1, Math.ceil(duration * sampleRate), sampleRate);
    const source = context.createBufferSource();
    source.buffer = mono;
    source.connect(context.destination);
    source.start();
    const rendered = await context.startRendering();
    signal.throwIfAborted();
    return rendered.getChannelData(0);
  } finally {
    signal.removeEventListener('abort', disposeInput);
    input.dispose();
  }
}

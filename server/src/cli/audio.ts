/**
 * Audio facts for an agent that listens: computed locally from a PCM WAV so that
 * every render the CLI writes comes with measurable evidence of what it contains.
 */
export interface AudioStats {
  sampleRate: number;
  channels: number;
  bitDepth: number;
  durationSeconds: number;
  peakDbfs: number;
  rmsDbfs: number;
  clippedSamples: number;
  /** True when the whole file stays below the silence threshold (-60 dBFS). */
  silent: boolean;
  leadingSilenceSeconds: number;
  trailingSilenceSeconds: number;
  /** RMS dBFS for consecutive windows (default 1 s) to show the shape over time. */
  windowSeconds: number;
  windowRmsDbfs: number[];
}

const SILENCE_DB = -60;
const toDb = (linear: number) => (linear > 0 ? Math.round(20 * Math.log10(linear) * 10) / 10 : -Infinity);
const finite = (db: number) => (Number.isFinite(db) ? db : -144);

export function analyzeWav(wav: Buffer, windowSeconds = 1): AudioStats {
  if (wav.length < 12 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a RIFF/WAVE file');
  }
  let offset = 12;
  let format = 0, channels = 0, sampleRate = 0, bitDepth = 0;
  let dataStart = -1, dataLength = 0;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      format = wav.readUInt16LE(body);
      channels = wav.readUInt16LE(body + 2);
      sampleRate = wav.readUInt32LE(body + 4);
      bitDepth = wav.readUInt16LE(body + 14);
      if (format === 0xfffe && size >= 40) format = wav.readUInt16LE(body + 24);
    } else if (id === 'data') {
      dataStart = body;
      dataLength = Math.min(size, wav.length - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (dataStart < 0 || !channels || !sampleRate) throw new Error('WAV has no fmt or data chunk');
  const bytes = bitDepth / 8;
  const read: (at: number) => number =
    format === 3 && bitDepth === 32 ? at => wav.readFloatLE(at)
    : format === 1 && bitDepth === 16 ? at => wav.readInt16LE(at) / 32768
    : format === 1 && bitDepth === 24 ? at => wav.readIntLE(at, 3) / 8388608
    : format === 1 && bitDepth === 32 ? at => wav.readInt32LE(at) / 2147483648
    : (() => { throw new Error(`Unsupported WAV encoding (format ${format}, ${bitDepth}-bit)`); })();

  const frames = Math.floor(dataLength / (bytes * channels));
  const windowFrames = Math.max(1, Math.round(sampleRate * windowSeconds));
  const silence = 10 ** (SILENCE_DB / 20);
  let peak = 0, sumSquares = 0, clipped = 0, firstLoud = -1, lastLoud = -1;
  let windowSum = 0, windowCount = 0;
  const windows: number[] = [];
  for (let frame = 0; frame < frames; frame++) {
    let framePeak = 0;
    for (let channel = 0; channel < channels; channel++) {
      const value = read(dataStart + (frame * channels + channel) * bytes);
      const magnitude = Math.abs(value);
      if (magnitude > framePeak) framePeak = magnitude;
      if (magnitude >= 0.999) clipped++;
      sumSquares += value * value;
      windowSum += value * value;
    }
    windowCount += channels;
    if (framePeak > peak) peak = framePeak;
    if (framePeak >= silence) {
      if (firstLoud < 0) firstLoud = frame;
      lastLoud = frame;
    }
    if (windowCount === windowFrames * channels || frame === frames - 1) {
      windows.push(finite(toDb(Math.sqrt(windowSum / windowCount))));
      windowSum = 0;
      windowCount = 0;
    }
  }
  const round = (seconds: number) => Math.round(seconds * 1000) / 1000;
  const silent = firstLoud < 0;
  return {
    sampleRate,
    channels,
    bitDepth,
    durationSeconds: round(frames / sampleRate),
    peakDbfs: finite(toDb(peak)),
    rmsDbfs: finite(toDb(frames ? Math.sqrt(sumSquares / (frames * channels)) : 0)),
    clippedSamples: clipped,
    silent,
    leadingSilenceSeconds: round(silent ? frames / sampleRate : firstLoud / sampleRate),
    trailingSilenceSeconds: round(silent ? frames / sampleRate : (frames - 1 - lastLoud) / sampleRate),
    windowSeconds,
    windowRmsDbfs: windows,
  };
}

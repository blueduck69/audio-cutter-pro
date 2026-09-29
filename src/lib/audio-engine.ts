import { Mp3Encoder } from "@breezystack/lamejs";

/* -------------------------------------------------------------------------- */
/*  Types & defaults                                                          */
/* -------------------------------------------------------------------------- */

export type EnhanceSettings = {
  /** Low shelf gain in dB, -12..12 */
  bass: number;
  /** High shelf gain in dB, -12..12 */
  treble: number;
  /** Presence/peaking boost, 0..10 (mapped to 0..12 dB) */
  clarity: number;
  /** Output volume in percent, 0..200 */
  volume: number;
  /** Playback + export speed, 0.5..2 */
  speed: number;
  /** Fade in length in seconds, 0..10 */
  fadeIn: number;
  /** Fade out length in seconds, 0..10 */
  fadeOut: number;
  /** Peak-normalize the exported selection */
  normalize: boolean;
};

export const DEFAULT_SETTINGS: EnhanceSettings = {
  bass: 0,
  treble: 0,
  clarity: 0,
  volume: 100,
  speed: 1,
  fadeIn: 0,
  fadeOut: 0,
  normalize: false,
};

export const BITRATES = [128, 192, 256, 320] as const;

export const SAMPLE_RATES = [
  { label: "44.1 kHz (default)", value: 44100 },
  { label: "48 kHz", value: 48000 },
  { label: "22.05 kHz", value: 22050 },
] as const;

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/* -------------------------------------------------------------------------- */
/*  Formatting helpers                                                        */
/* -------------------------------------------------------------------------- */

function pad(n: number, size = 2) {
  return Math.floor(Math.abs(n)).toString().padStart(size, "0");
}

/** mm:ss */
export function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${pad(m)}:${pad(s)}`;
}

/** mm:ss.cc — used for the Start / End / Duration fields */
export function formatTimecode(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const cs = Math.floor((seconds * 100) % 100);
  return `${pad(m)}:${pad(s)}.${pad(cs)}`;
}

export function formatBytes(bytes: number) {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = Math.round((bytes / (1024 * 1024)) * 10) / 10;
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

export function formatSignedDb(value: number) {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded} dB`;
}

/** Strip the extension so we can build "song-cut.mp3". */
export function baseName(fileName: string) {
  const dot = fileName.lastIndexOf(".");
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  return base.replace(/[^\w\-. ]+/g, "").trim() || "audio";
}

/* -------------------------------------------------------------------------- */
/*  Decoding                                                                  */
/* -------------------------------------------------------------------------- */

export async function decodeAudioFile(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const ctx = new AudioContext();
  try {
    return await ctx.decodeAudioData(arrayBuffer);
  } finally {
    void ctx.close();
  }
}

/** Peak amplitude inside [start, end] across all channels (0..~1). */
export function computePeak(
  buffer: AudioBuffer,
  start: number,
  end: number,
): number {
  const from = Math.max(0, Math.floor(start * buffer.sampleRate));
  const to = Math.min(buffer.length, Math.ceil(end * buffer.sampleRate));
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = from; i < to; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

/** Gain multiplier that lifts the selection's peak to just below full scale. */
export function normalizeGain(peak: number) {
  if (peak <= 0.0001) return 1;
  return Math.min(8, 0.98 / peak);
}

/* -------------------------------------------------------------------------- */
/*  Filter chain (shared by live preview and offline export)                  */
/* -------------------------------------------------------------------------- */

export type EnhanceChain = {
  input: AudioNode;
  output: AudioNode;
  bass: BiquadFilterNode;
  treble: BiquadFilterNode;
  clarity: BiquadFilterNode;
};

export function buildEnhanceChain(
  ctx: BaseAudioContext,
  settings: EnhanceSettings,
): EnhanceChain {
  const bass = ctx.createBiquadFilter();
  bass.type = "lowshelf";
  bass.frequency.value = 120;

  const treble = ctx.createBiquadFilter();
  treble.type = "highshelf";
  treble.frequency.value = 3200;

  const clarity = ctx.createBiquadFilter();
  clarity.type = "peaking";
  clarity.frequency.value = 2800;
  clarity.Q.value = 1.2;

  bass.connect(treble);
  treble.connect(clarity);

  const chain: EnhanceChain = {
    input: bass,
    output: clarity,
    bass,
    treble,
    clarity,
  };
  applyEnhanceSettings(chain, settings);
  return chain;
}

export function applyEnhanceSettings(
  chain: EnhanceChain,
  settings: EnhanceSettings,
) {
  chain.bass.gain.value = settings.bass;
  chain.treble.gain.value = settings.treble;
  chain.clarity.gain.value = settings.clarity * 1.2;
}

export function volumeMultiplier(settings: EnhanceSettings) {
  return Math.min(4, Math.max(0, settings.volume / 100));
}

/* -------------------------------------------------------------------------- */
/*  Offline render                                                            */
/* -------------------------------------------------------------------------- */

export type Selection = { start: number; end: number };

/**
 * Renders the selected region of `buffer` through the enhancement chain at the
 * requested sample rate, producing a fresh AudioBuffer ready for MP3 encoding.
 */
export async function renderSelection(
  buffer: AudioBuffer,
  selection: Selection,
  settings: EnhanceSettings,
  sampleRate: number,
  peak: number,
): Promise<AudioBuffer> {
  const channels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const start = Math.max(0, Math.min(selection.start, buffer.duration));
  const end = Math.min(buffer.duration, Math.max(selection.end, start + 0.05));
  const sourceLength = end - start;
  const rate = Math.min(4, Math.max(0.25, settings.speed));
  const outDuration = sourceLength / rate;
  const tail = 0.1;
  const frames = Math.max(
    1,
    Math.ceil((outDuration + tail) * sampleRate),
  );

  const ctx = new OfflineAudioContext(channels, frames, sampleRate);

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;

  const chain = buildEnhanceChain(ctx, settings);

  const fadeGain = ctx.createGain();
  const volumeGain = ctx.createGain();
  const target = volumeMultiplier(settings) * (settings.normalize ? normalizeGain(peak) : 1);
  volumeGain.gain.value = Math.min(8, target);

  const fadeIn = Math.min(Math.max(0, settings.fadeIn), outDuration / 2);
  const fadeOut = Math.min(Math.max(0, settings.fadeOut), outDuration / 2);
  const now = 0;
  fadeGain.gain.setValueAtTime(fadeIn > 0 ? 0 : 1, now);
  if (fadeIn > 0) fadeGain.gain.linearRampToValueAtTime(1, now + fadeIn);
  if (fadeOut > 0) {
    const fadeOutStart = Math.max(fadeIn, outDuration - fadeOut);
    fadeGain.gain.setValueAtTime(1, now + fadeOutStart);
    fadeGain.gain.linearRampToValueAtTime(0, now + outDuration);
  }

  source.connect(chain.input);
  chain.output.connect(fadeGain);
  fadeGain.connect(volumeGain);
  volumeGain.connect(ctx.destination);

  source.start(0, start, sourceLength);

  return ctx.startRendering();
}

/* -------------------------------------------------------------------------- */
/*  MP3 encoding (lamejs, main thread with cooperative yielding)              */
/* -------------------------------------------------------------------------- */

function floatToInt16(input: Float32Array, output: Int16Array, length: number) {
  for (let i = 0; i < length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    output[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
}

export async function encodeMp3(
  buffer: AudioBuffer,
  kbps: number,
  onProgress?: (ratio: number) => void,
): Promise<Blob> {
  const channels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const sampleRate = buffer.sampleRate;
  const encoder = new Mp3Encoder(channels, sampleRate, kbps);

  const leftData = buffer.getChannelData(0);
  const rightData = channels > 1 ? buffer.getChannelData(1) : null;

  const blockSize = 1152;
  const left = new Int16Array(blockSize);
  const right = new Int16Array(blockSize);
  const chunks: Uint8Array[] = [];
  const total = leftData.length;

  for (let offset = 0; offset < total; offset += blockSize) {
    const count = Math.min(blockSize, total - offset);
    floatToInt16(leftData.subarray(offset, offset + count), left, count);
    if (rightData) {
      floatToInt16(rightData.subarray(offset, offset + count), right, count);
      const chunk = encoder.encodeBuffer(
        left.subarray(0, count),
        right.subarray(0, count),
      );
      if (chunk.length > 0) chunks.push(new Uint8Array(chunk));
    } else {
      const chunk = encoder.encodeBuffer(left.subarray(0, count));
      if (chunk.length > 0) chunks.push(new Uint8Array(chunk));
    }

    // Yield periodically so the progress UI keeps painting on long files.
    if ((offset / blockSize) % 240 === 0) {
      onProgress?.(offset / total);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(new Uint8Array(tail));
  onProgress?.(1);

  return new Blob(chunks as BlobPart[], { type: "audio/mpeg" });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

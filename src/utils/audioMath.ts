import type { MixerTrack } from '../types/audio';

export const MIN_TEMPO = 0.5;
export const MAX_TEMPO = 1.25;
export const MIN_SEMITONES = -6;
export const MAX_SEMITONES = 6;
export const MIN_LOOP_SPAN_SECONDS = 0.25;

/**
 * Formats seconds as MM:SS.d (tabular-friendly timecode for rehearsal transport).
 */
export function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const totalTenths = Math.floor(seconds * 10 + 1e-6);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

/**
 * Converts a linear fader gain (0..1.25) to decibel readout string.
 */
export function formatGainDb(linearGain: number): string {
  if (linearGain <= 0.001) return '-∞ dB';
  const db = 20 * Math.log10(linearGain);
  if (Math.abs(db) < 0.05) return '0.0 dB';
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

export function clampTempo(tempo: number): number {
  if (!Number.isFinite(tempo)) return 1.0;
  return Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, Math.round(tempo * 100) / 100));
}

export function clampSemitones(semitones: number): number {
  if (!Number.isFinite(semitones)) return 0;
  return Math.min(MAX_SEMITONES, Math.max(MIN_SEMITONES, Math.round(semitones)));
}

/**
 * Clamps A-B loop boundaries so A stays strictly before B by at least MIN_LOOP_SPAN_SECONDS.
 */
export function clampLoopBounds(
  loopA: number,
  loopB: number,
  duration: number
): { loopA: number; loopB: number } {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { loopA: 0, loopB: 0 };
  }
  const minSpan = Math.min(MIN_LOOP_SPAN_SECONDS, duration);
  let a = Math.max(0, Math.min(duration - minSpan, Number.isFinite(loopA) ? loopA : 0));
  let b = Math.max(a + minSpan, Math.min(duration, Number.isFinite(loopB) ? loopB : duration));
  if (b - a < minSpan) {
    a = Math.max(0, b - minSpan);
  }
  return { loopA: a, loopB: b };
}

/**
 * Resolves effective audible linear gains per track respecting Solo & Mute semantics.
 * If any track is soloed, non-soloed tracks are silenced; Mute always silences a track.
 */
export function computeEffectiveTrackGains(
  tracks: Pick<MixerTrack, 'id' | 'volume' | 'muted' | 'solo'>[]
): Record<string, number> {
  const anySolo = tracks.some((t) => t.solo);
  const result: Record<string, number> = {};
  for (const track of tracks) {
    if (track.muted || (anySolo && !track.solo)) {
      result[track.id] = 0;
    } else {
      result[track.id] = Math.max(0, Math.min(1.5, track.volume));
    }
  }
  return result;
}

/**
 * Computes normalized downsampled peak amplitudes (0..1) from an AudioBuffer for canvas waveform rendering.
 */
export function computeWaveformPeaks(buffer: AudioBuffer, buckets = 220): number[] {
  const totalSamples = buffer.length;
  if (totalSamples === 0 || buckets <= 0) return new Array(Math.max(buckets, 1)).fill(0);

  const channelCount = buffer.numberOfChannels;
  const channels: Float32Array[] = [];
  for (let c = 0; c < channelCount; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const peaks = new Array<number>(buckets).fill(0);
  const samplesPerBucket = totalSamples / buckets;
  let globalMax = 0;

  for (let i = 0; i < buckets; i++) {
    const start = Math.floor(i * samplesPerBucket);
    const end = Math.min(totalSamples, Math.floor((i + 1) * samplesPerBucket));
    const step = Math.max(1, Math.floor((end - start) / 64));
    let bucketPeak = 0;

    for (let s = start; s < end; s += step) {
      let sampleSum = 0;
      for (let c = 0; c < channelCount; c++) {
        sampleSum += Math.abs(channels[c][s]);
      }
      const avg = sampleSum / channelCount;
      if (avg > bucketPeak) bucketPeak = avg;
    }

    peaks[i] = bucketPeak;
    if (bucketPeak > globalMax) globalMax = bucketPeak;
  }

  if (globalMax > 0.0001) {
    for (let i = 0; i < buckets; i++) {
      peaks[i] = Math.min(1, peaks[i] / globalMax);
    }
  }

  return peaks;
}

/**
 * Merges multiple per-track peak arrays into a single combined envelope for the master timeline.
 */
export function mergeTrackPeaks(tracks: Pick<MixerTrack, 'id' | 'peaks' | 'volume' | 'muted' | 'solo'>[]): number[] {
  if (tracks.length === 0) return [];
  const gains = computeEffectiveTrackGains(tracks);
  const length = tracks[0].peaks.length;
  const merged = new Array<number>(length).fill(0);
  let activeCount = 0;

  for (const track of tracks) {
    const gain = gains[track.id] ?? 0;
    if (gain <= 0) continue;
    activeCount++;
    for (let i = 0; i < length; i++) {
      const val = (track.peaks[i] ?? 0) * Math.min(1, gain);
      if (val > merged[i]) merged[i] = val;
    }
  }

  if (activeCount === 0) {
    for (let i = 0; i < length; i++) {
      merged[i] = (tracks[0].peaks[i] ?? 0) * 0.25;
    }
  }
  return merged;
}

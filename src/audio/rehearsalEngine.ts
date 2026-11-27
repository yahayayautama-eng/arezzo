import SignalsmithStretch, { type StretchNode } from 'signalsmith-stretch';
import { computeEffectiveTrackGains, computeWaveformPeaks } from '../utils/audioMath';
import type { MixerTrack } from '../types/audio';

interface InternalTrackNodes {
  id: string;
  buffer: AudioBuffer;
  stretch: StretchNode;
  gain: GainNode;
  analyser: AnalyserNode;
  meterData: Float32Array<ArrayBuffer>;
}

export interface EngineSnapshot {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  tempo: number;
  semitones: number;
  loopEnabled: boolean;
  loopA: number;
  loopB: number;
}

class RehearsalAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private tracks = new Map<string, InternalTrackNodes>();
  private state: EngineSnapshot = {
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    tempo: 1.0,
    semitones: 0,
    loopEnabled: false,
    loopA: 0,
    loopB: 0,
  };
  private primaryTrackId: string | null = null;
  private timeListeners = new Set<(time: number) => void>();

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  public getContext(): AudioContext {
    return this.ensureContext();
  }

  public onTimeUpdate(cb: (time: number) => void): () => void {
    this.timeListeners.add(cb);
    return () => this.timeListeners.delete(cb);
  }

  public async decodeAudioBytes(bytes: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = this.ensureContext();
    return ctx.decodeAudioData(bytes.slice(0));
  }

  public async addTrackFromBuffer(
    id: string,
    name: string,
    sourceLabel: string,
    buffer: AudioBuffer,
    accentColor: string,
    defaultVolume = 1.0,
    isSynthetic = false
  ): Promise<MixerTrack> {
    const ctx = this.ensureContext();
    const stretch = await SignalsmithStretch(ctx, {
      // One unconnected input, not 0: signalsmith-stretch 1.3.2 reads inputList[0].length while
      // inactive and throws in the worklet when there are no inputs. An empty input list keeps
      // it on the buffer-playback path.
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    await stretch.configure({ blockMs: 110, intervalMs: 28, splitComputation: true });

    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    await stretch.addBuffers([left, right]);

    const gain = ctx.createGain();
    gain.gain.value = defaultVolume;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;

    stretch.connect(gain);
    gain.connect(analyser);
    analyser.connect(this.masterGain!);

    const internal: InternalTrackNodes = {
      id,
      buffer,
      stretch,
      gain,
      analyser,
      meterData: new Float32Array(new ArrayBuffer(analyser.fftSize * 4)),
    };

    if (!this.primaryTrackId) {
      this.primaryTrackId = id;
      await stretch.setUpdateInterval(0.03, (inputTime) => {
        this.state.currentTime = inputTime;
        for (const listener of this.timeListeners) {
          listener(inputTime);
        }
      });
    }

    this.tracks.set(id, internal);
    this.recomputeDuration();

    // Sync new track immediately to current transport parameters
    await this.scheduleTrack(internal, this.state.isPlaying, this.state.currentTime);

    return {
      id,
      name,
      sourceLabel,
      duration: buffer.duration,
      sampleRate: buffer.sampleRate,
      channels: buffer.numberOfChannels,
      volume: defaultVolume,
      muted: false,
      solo: false,
      accentColor,
      peaks: computeWaveformPeaks(buffer, 220),
      isSynthetic,
    };
  }

  public removeTrack(id: string): void {
    const node = this.tracks.get(id);
    if (!node) return;
    try {
      node.stretch.stop();
      node.stretch.disconnect();
      node.gain.disconnect();
      node.analyser.disconnect();
    } catch {
      // Ignore disconnection errors on cleanup
    }
    this.tracks.delete(id);

    if (this.primaryTrackId === id) {
      const next = this.tracks.values().next().value as InternalTrackNodes | undefined;
      this.primaryTrackId = next?.id ?? null;
      if (next) {
        void next.stretch.setUpdateInterval(0.03, (inputTime) => {
          this.state.currentTime = inputTime;
          for (const listener of this.timeListeners) {
            listener(inputTime);
          }
        });
      }
    }
    this.recomputeDuration();
  }

  public clearAllTracks(): void {
    const ids = Array.from(this.tracks.keys());
    for (const id of ids) {
      this.removeTrack(id);
    }
    this.state.isPlaying = false;
    this.state.currentTime = 0;
    this.state.duration = 0;
  }

  private recomputeDuration(): void {
    let maxDur = 0;
    for (const t of this.tracks.values()) {
      if (t.buffer.duration > maxDur) maxDur = t.buffer.duration;
    }
    this.state.duration = maxDur;
  }

  private async scheduleTrack(
    node: InternalTrackNodes,
    active: boolean,
    inputPos: number,
    outputTime?: number
  ): Promise<void> {
    const ctx = this.ensureContext();
    const when = outputTime ?? ctx.currentTime + 0.035;
    const clampedInput = Math.max(0, Math.min(node.buffer.duration, inputPos));
    const useLoop = this.state.loopEnabled && this.state.loopB > this.state.loopA + 0.05;

    await node.stretch.schedule({
      output: when,
      active,
      input: clampedInput,
      rate: this.state.tempo,
      semitones: this.state.semitones,
      formantCompensation: true,
      loopStart: useLoop ? this.state.loopA : 0,
      loopEnd: useLoop ? this.state.loopB : 0,
    });
  }

  private async scheduleAll(active: boolean, inputPos: number): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const when = ctx.currentTime + 0.04;
    this.state.isPlaying = active;
    this.state.currentTime = inputPos;

    await Promise.all(
      Array.from(this.tracks.values()).map((node) => this.scheduleTrack(node, active, inputPos, when))
    );
  }

  public async play(fromTime?: number): Promise<void> {
    if (this.tracks.size === 0) return;
    let startPos = fromTime ?? this.state.currentTime;
    if (startPos >= Math.max(0, this.state.duration - 0.05)) {
      startPos = this.state.loopEnabled ? this.state.loopA : 0;
    }
    await this.scheduleAll(true, startPos);
  }

  public async pause(): Promise<void> {
    if (!this.state.isPlaying) return;
    await this.scheduleAll(false, this.state.currentTime);
  }

  public async seek(seconds: number): Promise<void> {
    const clamped = Math.max(0, Math.min(this.state.duration, seconds));
    this.state.currentTime = clamped;
    await this.scheduleAll(this.state.isPlaying, clamped);
  }

  public async setTempoAndSemitones(tempo: number, semitones: number): Promise<void> {
    this.state.tempo = tempo;
    this.state.semitones = semitones;
    if (this.tracks.size === 0) return;
    const ctx = this.ensureContext();
    const when = ctx.currentTime + 0.03;
    const useLoop = this.state.loopEnabled && this.state.loopB > this.state.loopA + 0.05;

    await Promise.all(
      Array.from(this.tracks.values()).map((node) =>
        node.stretch.schedule({
          output: when,
          active: this.state.isPlaying,
          rate: tempo,
          semitones,
          formantCompensation: true,
          loopStart: useLoop ? this.state.loopA : 0,
          loopEnd: useLoop ? this.state.loopB : 0,
        })
      )
    );
  }

  public async setLoop(enabled: boolean, loopA: number, loopB: number): Promise<void> {
    this.state.loopEnabled = enabled;
    this.state.loopA = loopA;
    this.state.loopB = loopB;
    if (this.tracks.size === 0) return;

    const ctx = this.ensureContext();
    const when = ctx.currentTime + 0.03;
    const useLoop = enabled && loopB > loopA + 0.05;

    await Promise.all(
      Array.from(this.tracks.values()).map((node) =>
        node.stretch.schedule({
          output: when,
          active: this.state.isPlaying,
          loopStart: useLoop ? loopA : 0,
          loopEnd: useLoop ? loopB : 0,
        })
      )
    );
  }

  public applyMixerGains(tracks: MixerTrack[]): void {
    if (!this.ctx) return;
    const effective = computeEffectiveTrackGains(tracks);
    const now = this.ctx.currentTime;
    for (const [id, node] of this.tracks.entries()) {
      const target = effective[id] ?? 0;
      node.gain.gain.setTargetAtTime(target, now, 0.015);
    }
  }

  public getTrackLevels(): Record<string, number> {
    const levels: Record<string, number> = {};
    for (const [id, node] of this.tracks.entries()) {
      if (!this.state.isPlaying) {
        levels[id] = 0;
        continue;
      }
      node.analyser.getFloatTimeDomainData(node.meterData);
      let sum = 0;
      for (let i = 0; i < node.meterData.length; i++) {
        const s = node.meterData[i];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / node.meterData.length);
      levels[id] = Math.min(1, rms * 2.6);
    }
    return levels;
  }
}

export const rehearsalEngine = new RehearsalAudioEngine();

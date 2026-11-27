import { YIN_WORKLET_CODE } from './worklets/yin-pitch.worklet';

export interface LivePitchFrame {
  hz: number | null;
  midiFloat: number | null;
  nearestMidi: number | null;
  centsOff: number;
  rms: number;
  confidence: number;
}

export interface PitchRibbonSample {
  time: number;
  detectedMidi: number | null;
  targetMidi: number | null;
  centsOff: number;
  inTune: boolean;
}

export function hzToMidiFloat(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/**
 * Computes signed cents deviation from a target MIDI note (or nearest MIDI note if omitted).
 */
export function computeCentsDeviation(detectedMidiFloat: number, targetMidi?: number | null): {
  referenceMidi: number;
  centsOff: number;
} {
  const nearest = Math.round(detectedMidiFloat);
  if (targetMidi === null || targetMidi === undefined) {
    return {
      referenceMidi: nearest,
      centsOff: Math.round((detectedMidiFloat - nearest) * 100),
    };
  }
  // Compare modulo octave? Keep direct pitch distance unless user is singing exact octave
  const rawCents = (detectedMidiFloat - targetMidi) * 100;
  return {
    referenceMidi: targetMidi,
    centsOff: Math.round(rawCents),
  };
}

/**
 * Computes end-of-take pitch accuracy percentage (0..100) for voiced frames overlapping target notes.
 */
export function computeTakeAccuracy(samples: PitchRibbonSample[], toleranceCents = 35): number | null {
  const scored = samples.filter((s) => s.targetMidi !== null && s.detectedMidi !== null);
  if (scored.length === 0) return null;
  let scoreSum = 0;
  for (const s of scored) {
    const absErr = Math.abs(s.centsOff);
    if (absErr <= toleranceCents) {
      scoreSum += 1;
    } else if (absErr <= toleranceCents * 2) {
      scoreSum += 1 - (absErr - toleranceCents) / toleranceCents;
    }
  }
  return Math.round((scoreSum / scored.length) * 100);
}

export class MicPitchTracker {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private silentGain: GainNode | null = null;

  public async start(
    options: { noiseGateRms: number; echoCancellation: boolean },
    onFrame: (frame: LivePitchFrame) => void
  ): Promise<void> {
    await this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this environment.');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: options.echoCancellation,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: 'interactive' });

    const blobUrl = URL.createObjectURL(
      new Blob([YIN_WORKLET_CODE], { type: 'text/javascript' })
    );
    try {
      await this.ctx.audioWorklet.addModule(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }

    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.worklet = new AudioWorkletNode(this.ctx, 'arezzo-yin-pitch', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
    });
    this.worklet.port.postMessage({ noiseGateRms: options.noiseGateRms });
    this.worklet.port.onmessage = (event) => {
      const { hz, rms, confidence } = event.data as {
        hz: number | null;
        rms: number;
        confidence: number;
      };
      if (!hz || hz < 55 || hz > 1400) {
        onFrame({
          hz: null,
          midiFloat: null,
          nearestMidi: null,
          centsOff: 0,
          rms,
          confidence: 0,
        });
        return;
      }
      const midiFloat = hzToMidiFloat(hz);
      const nearestMidi = Math.round(midiFloat);
      const centsOff = Math.round((midiFloat - nearestMidi) * 100);
      onFrame({ hz, midiFloat, nearestMidi, centsOff, rms, confidence });
    };

    // Route through zero-gain node so worklet pulls audio frames without mic feedback
    this.silentGain = this.ctx.createGain();
    this.silentGain.gain.value = 0;
    this.source.connect(this.worklet);
    this.worklet.connect(this.silentGain);
    this.silentGain.connect(this.ctx.destination);
  }

  public setNoiseGate(noiseGateRms: number): void {
    this.worklet?.port.postMessage({ noiseGateRms });
  }

  public async stop(): Promise<void> {
    try {
      this.source?.disconnect();
      this.worklet?.disconnect();
      this.silentGain?.disconnect();
    } catch {
      // Ignore disconnection errors
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.ctx && this.ctx.state !== 'closed') {
      await this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.worklet = null;
    this.silentGain = null;
  }
}

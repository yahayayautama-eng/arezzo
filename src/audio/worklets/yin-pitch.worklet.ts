/**
 * Real-time YIN pitch detection AudioWorklet source.
 * Kept self-contained so it can run both as a module worklet and via Blob URL in WebView/Tauri.
 */
export const YIN_WORKLET_CODE = `
class YinPitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 1024;
    this.hopSize = 256; // ~5.3ms at 48 kHz (<20ms latency)
    this.ring = new Float32Array(this.bufferSize);
    this.writeIndex = 0;
    this.hopCounter = 0;
    this.noiseGateRms = 0.012;
    this.yinThreshold = 0.16;

    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.noiseGateRms === 'number') {
        this.noiseGateRms = e.data.noiseGateRms;
      }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;
    const channel = input[0];

    for (let i = 0; i < channel.length; i++) {
      this.ring[this.writeIndex] = channel[i];
      this.writeIndex = (this.writeIndex + 1) % this.bufferSize;
      this.hopCounter++;

      if (this.hopCounter >= this.hopSize) {
        this.hopCounter = 0;
        this.analyzeFrame();
      }
    }
    return true;
  }

  analyzeFrame() {
    const N = this.bufferSize;
    const half = N >> 1;
    const frame = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      frame[i] = this.ring[(this.writeIndex + i) % N];
    }

    let sumSq = 0;
    for (let i = 0; i < N; i++) sumSq += frame[i] * frame[i];
    const rms = Math.sqrt(sumSq / N);

    if (rms < this.noiseGateRms) {
      this.port.postMessage({ hz: null, rms, confidence: 0 });
      return;
    }

    const minTau = Math.max(2, Math.floor(sampleRate / 1200));
    const maxTau = Math.min(half - 1, Math.floor(sampleRate / 65));
    if (maxTau <= minTau) {
      this.port.postMessage({ hz: null, rms, confidence: 0 });
      return;
    }

    const cmnd = new Float32Array(maxTau + 1);
    cmnd[0] = 1;
    let runningSum = 0;

    for (let tau = 1; tau <= maxTau; tau++) {
      let diff = 0;
      for (let i = 0; i < half; i++) {
        const d = frame[i] - frame[i + tau];
        diff += d * d;
      }
      runningSum += diff;
      cmnd[tau] = runningSum > 1e-9 ? (diff * tau) / runningSum : 1;
    }

    let tauEstimate = -1;
    for (let tau = minTau; tau < maxTau; tau++) {
      if (cmnd[tau] < this.yinThreshold) {
        while (tau + 1 < maxTau && cmnd[tau + 1] < cmnd[tau]) {
          tau++;
        }
        tauEstimate = tau;
        break;
      }
    }

    if (tauEstimate === -1) {
      this.port.postMessage({ hz: null, rms, confidence: 0 });
      return;
    }

    // Parabolic interpolation for sub-sample accuracy
    let betterTau = tauEstimate;
    if (tauEstimate > minTau && tauEstimate + 1 <= maxTau) {
      const s0 = cmnd[tauEstimate - 1];
      const s1 = cmnd[tauEstimate];
      const s2 = cmnd[tauEstimate + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-9) {
        betterTau = tauEstimate + (s2 - s0) / denom;
      }
    }

    const hz = sampleRate / betterTau;
    const confidence = Math.max(0, Math.min(1, 1 - cmnd[tauEstimate]));
    this.port.postMessage({ hz, rms, confidence });
  }
}

registerProcessor('arezzo-yin-pitch', YinPitchProcessor);
`;

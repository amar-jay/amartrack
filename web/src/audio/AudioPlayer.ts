/**
 * Web Audio API playback & metering engine fed by real Tracktion Engine rendered WAVs.
 * Supports:
 * - Zero-glitch mix caching by audioRevision
 * - Instant A/B Auditioning (Before vs. After an Agent Transaction)
 * - Synced playhead loop playback + stereo L/R VU level metering
 * - Instant Tracktion synth/drum note preview for Piano Roll interaction
 */

export interface MeterLevels {
  left: number;
  right: number;
}

class StudioAudioPlayer {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private timeDataL = new Float32Array(256);
  private timeDataR = new Float32Array(256);

  private bufferCache = new Map<string, AudioBuffer>();
  private previewCache = new Map<string, AudioBuffer>();

  private currentBuffer: AudioBuffer | null = null;
  private isPlayingState = false;
  private startedAtCtxTime = 0;
  private startedAtOffsetSec = 0;
  private loopEnabled = true;
  private loopStartSec = 0;
  private loopEndSec = 8;
  private bpm = 90;
  private rafId: number | null = null;
  private onBeatCallback: ((beat: number) => void) | null = null;
  private onStopCallback: (() => void) | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.splitter = this.ctx.createChannelSplitter(2);
      this.analyserL = this.ctx.createAnalyser();
      this.analyserR = this.ctx.createAnalyser();
      this.analyserL.fftSize = 256;
      this.analyserR.fftSize = 256;

      this.gainNode.connect(this.splitter);
      this.splitter.connect(this.analyserL, 0);
      this.splitter.connect(this.analyserR, 1);
      this.gainNode.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  async loadUrl(url: string, cacheKey: string): Promise<AudioBuffer> {
    const ctx = this.ensureContext();
    const cached = this.bufferCache.get(cacheKey);
    if (cached) {
      this.currentBuffer = cached;
      return cached;
    }

    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch audio (${res.status})`);
    const arrayBuf = await res.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf);
    this.bufferCache.set(cacheKey, audioBuf);
    // Keep cache bounded to last 16 renders
    if (this.bufferCache.size > 16) {
      const oldestKey = this.bufferCache.keys().next().value;
      if (oldestKey) this.bufferCache.delete(oldestKey);
    }
    this.currentBuffer = audioBuf;
    return audioBuf;
  }

  async play(options: {
    url: string;
    cacheKey: string;
    startBeat: number;
    bpm: number;
    loopEnabled: boolean;
    loopStartBeat: number;
    loopEndBeat: number;
    onBeat: (beat: number) => void;
    onStop: () => void;
  }): Promise<void> {
    const ctx = this.ensureContext();
    const buffer = await this.loadUrl(options.url, options.cacheKey);

    this.stopInternal(false);

    this.bpm = Math.max(40, options.bpm);
    const secPerBeat = 60 / this.bpm;
    this.loopEnabled = options.loopEnabled;
    this.loopStartSec = Math.max(0, options.loopStartBeat * secPerBeat);
    this.loopEndSec = Math.min(buffer.duration, Math.max(this.loopStartSec + 0.5, options.loopEndBeat * secPerBeat));
    this.onBeatCallback = options.onBeat;
    this.onStopCallback = options.onStop;

    let offsetSec = Math.max(0, options.startBeat * secPerBeat);
    if (this.loopEnabled && offsetSec >= this.loopEndSec) {
      offsetSec = this.loopStartSec;
    } else if (offsetSec >= buffer.duration) {
      offsetSec = 0;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (this.loopEnabled && this.loopEndSec > this.loopStartSec + 0.2) {
      src.loop = true;
      src.loopStart = this.loopStartSec;
      src.loopEnd = this.loopEndSec;
    }
    src.connect(this.gainNode!);

    this.source = src;
    this.startedAtCtxTime = ctx.currentTime;
    this.startedAtOffsetSec = offsetSec;
    this.isPlayingState = true;

    src.onended = () => {
      if (this.source === src && !src.loop) {
        this.isPlayingState = false;
        this.stopRaf();
        this.onStopCallback?.();
      }
    };

    src.start(0, offsetSec);
    this.startRaf();
  }

  stop(): void {
    this.stopInternal(true);
  }

  private stopInternal(notify: boolean): void {
    this.stopRaf();
    if (this.source) {
      try {
        this.source.onended = null;
        this.source.stop();
        this.source.disconnect();
      } catch {
        // already stopped
      }
      this.source = null;
    }
    const wasPlaying = this.isPlayingState;
    this.isPlayingState = false;
    if (notify && wasPlaying) {
      this.onStopCallback?.();
    }
  }

  getCurrentBeat(): number {
    if (!this.isPlayingState || !this.ctx || !this.currentBuffer) {
      return (this.startedAtOffsetSec * this.bpm) / 60;
    }
    const elapsed = Math.max(0, this.ctx.currentTime - this.startedAtCtxTime);
    let posSec = this.startedAtOffsetSec + elapsed;
    if (this.loopEnabled && this.loopEndSec > this.loopStartSec + 0.2) {
      if (posSec >= this.loopEndSec) {
        const span = this.loopEndSec - this.loopStartSec;
        posSec = this.loopStartSec + ((posSec - this.loopStartSec) % span);
      }
    } else {
      posSec = Math.min(this.currentBuffer.duration, posSec);
    }
    return (posSec * this.bpm) / 60;
  }

  isPlaying(): boolean {
    return this.isPlayingState;
  }

  getMeterLevels(): MeterLevels {
    if (!this.isPlayingState || !this.analyserL || !this.analyserR) {
      return { left: 0, right: 0 };
    }
    this.analyserL.getFloatTimeDomainData(this.timeDataL);
    this.analyserR.getFloatTimeDomainData(this.timeDataR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < this.timeDataL.length; i++) {
      peakL = Math.max(peakL, Math.abs(this.timeDataL[i]));
      peakR = Math.max(peakR, Math.abs(this.timeDataR[i]));
    }
    return {
      left: Math.min(1, Math.pow(peakL, 0.72)),
      right: Math.min(1, Math.pow(peakR, 0.72)),
    };
  }

  async previewNote(trackId: string, pitch: number, velocity = 100): Promise<void> {
    try {
      const ctx = this.ensureContext();
      const key = `${trackId}:${pitch}`;
      let buf = this.previewCache.get(key);
      if (!buf) {
        const url = `/api/engine/audio/preview-note?trackId=${encodeURIComponent(trackId)}&pitch=${pitch}&velocity=${velocity}`;
        const res = await fetch(url);
        if (!res.ok) return;
        buf = await ctx.decodeAudioData(await res.arrayBuffer());
        this.previewCache.set(key, buf);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gainNode!);
      src.start(0);
    } catch {
      // Non-fatal preview error
    }
  }

  private startRaf(): void {
    this.stopRaf();
    const tick = () => {
      if (!this.isPlayingState) return;
      this.onBeatCallback?.(this.getCurrentBeat());
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopRaf(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

export const audioPlayer = new StudioAudioPlayer();

/**
 * Web Audio API playback & metering engine fed by real Tracktion Engine rendered WAVs.
 * Supports:
 * - Zero-glitch mix caching & request deduplication by audioRevision
 * - Silent background prefetching for instant (0ms) A/B Audition switching
 * - Seamless live buffer hot-swap when session edits or A/B toggles occur during playback
 * - Live loop region updates without interrupting playback
 * - Synced playhead loop playback + stereo L/R VU level metering with peak hold
 * - Instant Tracktion synth/drum note preview for Piano Roll interaction
 */

export interface MeterLevels {
  left: number;
  right: number;
  peakLeft: number;
  peakRight: number;
}

export interface PlayOptions {
  url: string;
  cacheKey: string;
  startBeat: number;
  bpm: number;
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  /**
   * Song time (seconds) at which this file begins. 0 for full-song renders; for a
   * transaction's passage render it is audition.before/after.startSeconds. All
   * positions (startBeat, loop, playhead) stay in song time.
   */
  fileStartSec?: number;
  onBeat: (beat: number) => void;
  onStop: () => void;
}

class StudioAudioPlayer {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private sourceGain: GainNode | null = null;
  private gainNode: GainNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private timeDataL = new Float32Array(256);
  private timeDataR = new Float32Array(256);

  private bufferCache = new Map<string, AudioBuffer>();
  private inFlightLoads = new Map<string, Promise<AudioBuffer>>();
  private previewCache = new Map<string, AudioBuffer>();

  private currentBuffer: AudioBuffer | null = null;
  private isPlayingState = false;
  private startedAtCtxTime = 0;
  private startedAtOffsetSec = 0;
  private loopEnabled = true;
  private loopStartSec = 0;
  private loopEndSec = 8;
  private bpm = 90;
  private fileStartSec = 0;
  private rafId: number | null = null;
  private onBeatCallback: ((beat: number) => void) | null = null;
  private onStopCallback: (() => void) | null = null;
  private playGeneration = 0;

  // Peak hold state for studio VU metering
  private peakHoldL = 0;
  private peakHoldR = 0;
  private lastMeterTs = 0;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
      return cached;
    }

    const existing = this.inFlightLoads.get(cacheKey);
    if (existing) {
      return existing;
    }

    const promise = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to fetch audio (${res.status})`);
      const arrayBuf = await res.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(arrayBuf);
      this.bufferCache.set(cacheKey, audioBuf);
      // Keep cache bounded to last 24 renders
      if (this.bufferCache.size > 24) {
        const oldestKey = this.bufferCache.keys().next().value;
        if (oldestKey) this.bufferCache.delete(oldestKey);
      }
      return audioBuf;
    })().finally(() => {
      this.inFlightLoads.delete(cacheKey);
    });

    this.inFlightLoads.set(cacheKey, promise);
    return promise;
  }

  /**
   * Silently prefetch a rendered WAV into the Web Audio decode cache
   * so A/B auditioning switches with zero latency.
   */
  prefetch(url: string, cacheKey: string): void {
    if (this.bufferCache.has(cacheKey) || this.inFlightLoads.has(cacheKey)) return;
    // Only prefetch if AudioContext already exists or can be initialized cleanly
    try {
      this.loadUrl(url, cacheKey).catch(() => {});
    } catch {
      // Ignore autoplay restrictions before user gesture
    }
  }

  isCached(cacheKey: string): boolean {
    return this.bufferCache.has(cacheKey);
  }

  async play(options: PlayOptions): Promise<void> {
    const gen = ++this.playGeneration;
    const ctx = this.ensureContext();
    const buffer = await this.loadUrl(options.url, options.cacheKey);
    if (gen !== this.playGeneration) return; // superseded by a newer play/stop call

    this.startFromBuffer(ctx, buffer, options);
  }

  /**
   * Seamlessly hot-swap the active audio buffer while preserving beat continuity
   * and using a brief 12ms gain crossfade to eliminate clicks.
   */
  async hotSwap(options: PlayOptions): Promise<void> {
    if (!this.isPlayingState) return;
    const gen = ++this.playGeneration;
    const ctx = this.ensureContext();
    const buffer = await this.loadUrl(options.url, options.cacheKey);
    if (gen !== this.playGeneration || !this.isPlayingState) return;

    const currentBeat = this.getCurrentBeat();
    this.startFromBuffer(ctx, buffer, { ...options, startBeat: currentBeat });
  }

  private startFromBuffer(ctx: AudioContext, buffer: AudioBuffer, options: PlayOptions): void {
    const now = ctx.currentTime;
    const prevSource = this.source;
    const prevGain = this.sourceGain;

    // Gentle 12ms fade-out on previous source to avoid clicks during A/B swap
    if (prevSource && prevGain) {
      try {
        prevSource.onended = null;
        prevGain.gain.cancelScheduledValues(now);
        prevGain.gain.setValueAtTime(prevGain.gain.value, now);
        prevGain.gain.linearRampToValueAtTime(0, now + 0.012);
        prevSource.stop(now + 0.015);
      } catch {
        try {
          prevSource.stop();
        } catch {
          // already stopped
        }
      }
    }

    this.currentBuffer = buffer;
    this.fileStartSec = Math.max(0, options.fileStartSec ?? 0);
    this.bpm = Math.max(40, options.bpm);
    const secPerBeat = 60 / this.bpm;
    const fileEndSec = this.fileStartSec + buffer.duration;
    this.loopEnabled = options.loopEnabled;
    this.loopStartSec = Math.max(this.fileStartSec, options.loopStartBeat * secPerBeat);
    this.loopEndSec = Math.min(fileEndSec, Math.max(this.loopStartSec + 0.25, options.loopEndBeat * secPerBeat));
    this.onBeatCallback = options.onBeat;
    this.onStopCallback = options.onStop;

    // offsetSec is song time; the buffer is read at offsetSec - fileStartSec.
    let offsetSec = Math.max(0, options.startBeat * secPerBeat);
    if (this.loopEnabled && this.loopEndSec > this.loopStartSec + 0.2) {
      if (offsetSec >= this.loopEndSec || offsetSec < this.loopStartSec) {
        offsetSec =
          offsetSec >= this.loopEndSec
            ? this.loopStartSec + ((offsetSec - this.loopStartSec) % (this.loopEndSec - this.loopStartSec))
            : this.loopStartSec;
      }
    } else if (offsetSec >= fileEndSec || offsetSec < this.fileStartSec) {
      offsetSec = this.fileStartSec;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (this.loopEnabled && this.loopEndSec > this.loopStartSec + 0.2) {
      src.loop = true;
      src.loopStart = this.loopStartSec - this.fileStartSec;
      src.loopEnd = this.loopEndSec - this.fileStartSec;
    }

    const fadeGain = ctx.createGain();
    fadeGain.gain.setValueAtTime(0.001, now);
    fadeGain.gain.linearRampToValueAtTime(1.0, now + 0.012);

    src.connect(fadeGain);
    fadeGain.connect(this.gainNode!);

    this.source = src;
    this.sourceGain = fadeGain;
    this.startedAtCtxTime = now;
    this.startedAtOffsetSec = offsetSec;
    this.isPlayingState = true;

    src.onended = () => {
      if (this.source === src && !src.loop) {
        this.isPlayingState = false;
        this.stopRaf();
        this.onStopCallback?.();
      }
    };

    src.start(now, offsetSec - this.fileStartSec);
    this.startRaf();
  }

  /**
   * Update loop bounds live without restarting audio playback.
   */
  updateLoop(enabled: boolean, startBeat: number, endBeat: number, bpm?: number): void {
    if (bpm && bpm >= 40) this.bpm = bpm;
    const secPerBeat = 60 / this.bpm;
    const fileEndSec = this.fileStartSec + (this.currentBuffer ? this.currentBuffer.duration : 600);
    this.loopEnabled = enabled;
    this.loopStartSec = Math.max(this.fileStartSec, startBeat * secPerBeat);
    this.loopEndSec = Math.min(fileEndSec, Math.max(this.loopStartSec + 0.25, endBeat * secPerBeat));

    if (this.source && this.isPlayingState) {
      const canLoop = this.loopEnabled && this.loopEndSec > this.loopStartSec + 0.2;
      this.source.loop = canLoop;
      if (canLoop) {
        this.source.loopStart = this.loopStartSec - this.fileStartSec;
        this.source.loopEnd = this.loopEndSec - this.fileStartSec;
      }
    }
  }

  stop(): void {
    this.playGeneration++;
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
    if (this.sourceGain) {
      try {
        this.sourceGain.disconnect();
      } catch {
        // ignore
      }
      this.sourceGain = null;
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
      posSec = Math.min(this.fileStartSec + this.currentBuffer.duration, posSec);
    }
    return (posSec * this.bpm) / 60;
  }

  isPlaying(): boolean {
    return this.isPlayingState;
  }

  getMeterLevels(): MeterLevels {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0.001, (now - this.lastMeterTs) / 1000));
    this.lastMeterTs = now;

    if (!this.isPlayingState || !this.analyserL || !this.analyserR) {
      this.peakHoldL = Math.max(0, this.peakHoldL - dt * 1.4);
      this.peakHoldR = Math.max(0, this.peakHoldR - dt * 1.4);
      return { left: 0, right: 0, peakLeft: this.peakHoldL, peakRight: this.peakHoldR };
    }
    this.analyserL.getFloatTimeDomainData(this.timeDataL);
    this.analyserR.getFloatTimeDomainData(this.timeDataR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < this.timeDataL.length; i++) {
      peakL = Math.max(peakL, Math.abs(this.timeDataL[i]));
      peakR = Math.max(peakR, Math.abs(this.timeDataR[i]));
    }
    const left = Math.min(1, Math.pow(peakL, 0.72));
    const right = Math.min(1, Math.pow(peakR, 0.72));

    this.peakHoldL = left >= this.peakHoldL ? left : Math.max(left, this.peakHoldL - dt * 0.45);
    this.peakHoldR = right >= this.peakHoldR ? right : Math.max(right, this.peakHoldR - dt * 0.45);

    return { left, right, peakLeft: this.peakHoldL, peakRight: this.peakHoldR };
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
        if (this.previewCache.size > 96) {
          const oldest = this.previewCache.keys().next().value;
          if (oldest) this.previewCache.delete(oldest);
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gainNode!);
      src.start(0);
    } catch {
      // Non-fatal preview error
    }
  }

  invalidatePreviewCache(trackId?: string): void {
    if (!trackId) {
      this.previewCache.clear();
      return;
    }
    for (const key of Array.from(this.previewCache.keys())) {
      if (key.startsWith(`${trackId}:`)) {
        this.previewCache.delete(key);
      }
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

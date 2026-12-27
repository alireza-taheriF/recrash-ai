import {
  hasRequestVideoFrameCallback,
  VideoElementWithRvfc,
} from "./decoder";
import { MediaResourceRegistry } from "./resources";
import {
  ClockState,
  formatTimingLabel,
  LoopRange,
  PlaybackDirection,
  PlaybackRate,
  SUPPORTED_PLAYBACK_RATES,
  TimingSource,
  VideoTrackInfo,
} from "./types";
import { resolveNearestIndexedFrame } from "./workload";

export interface VideoSyncClockOptions {
  video?: HTMLVideoElement | null;
  trackInfo?: VideoTrackInfo | null;
  durationSec?: number;
  fallbackStepHz?: number;
  registry?: MediaResourceRegistry;
  onChange?: (state: ClockState) => void;
}

export function isSupportedPlaybackRate(rate: number): rate is PlaybackRate {
  return (SUPPORTED_PLAYBACK_RATES as readonly number[]).includes(rate);
}

export function clampPlaybackRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 1;
  const min = SUPPORTED_PLAYBACK_RATES[0];
  const max = SUPPORTED_PLAYBACK_RATES[SUPPORTED_PLAYBACK_RATES.length - 1];
  return Math.max(min, Math.min(max, rate));
}

/**
 * Canonical media synchronization clock supporting:
 * - Separate requested vs decoded presentation timestamps with explicit provenance
 * - Forward playback at all requested rates (0.1x, 0.25x, 0.5x, 1x, 2x, 4x)
 * - Reverse playback via bounded rAF/indexed frame stepping
 * - Exact indexed frame stepping (or deterministic fallback step when seek-only)
 * - A-B interval looping in both forward and reverse directions
 * - Deterministic resource cleanup across repeated source switches
 */
export class VideoSyncClock {
  private video: HTMLVideoElement | null = null;
  private trackInfo: VideoTrackInfo | null = null;
  private readonly registry: MediaResourceRegistry;
  private readonly onChange?: (state: ClockState) => void;
  private readonly fallbackStepHz: number;
  private currentObjectUrl: string | null = null;
  private rafId: number | null = null;
  private rvfcId: number | null = null;
  private lastTickMs: number | null = null;
  private sourceListenersCleanup: (() => void)[] = [];
  private state: ClockState;

  constructor(options: VideoSyncClockOptions = {}) {
    this.registry = options.registry ?? new MediaResourceRegistry();
    this.onChange = options.onChange;
    this.fallbackStepHz = Math.max(1, options.fallbackStepHz ?? 10);
    const durationSec = Math.max(
      0,
      options.trackInfo?.durationSec ?? options.durationSec ?? 0,
    );
    const timingSource = this.inferInitialTimingSource(
      options.video ?? null,
      options.trackInfo ?? null,
    );
    this.state = {
      canonicalTimeSec: 0,
      requestedTimeSec: 0,
      presentationTimeSec: 0,
      timingSource,
      isApproximate: timingSource === "seek-approximate",
      timingLabel: formatTimingLabel(timingSource),
      durationSec,
      playing: false,
      direction: 1,
      rate: 1,
      loop: { enabled: false, startSec: 0, endSec: durationSec },
      frameIndex: options.trackInfo?.frames.length ? 0 : null,
      frameCount: options.trackInfo?.frameCount ?? null,
      driftSec: 0,
    };
    if (options.video) {
      this.attachVideoElement(options.video, options.trackInfo ?? null);
    } else if (options.trackInfo) {
      this.setTrackInfo(options.trackInfo);
    }
  }

  private inferInitialTimingSource(
    video: HTMLVideoElement | null,
    trackInfo: VideoTrackInfo | null,
  ): TimingSource {
    if (trackInfo?.frames.length) return trackInfo.timingSource;
    if (hasRequestVideoFrameCallback(video)) return "rvfc";
    return "seek-approximate";
  }

  getState(): ClockState {
    return { ...this.state, loop: { ...this.state.loop } };
  }

  getRegistry(): MediaResourceRegistry {
    return this.registry;
  }

  private emit(): void {
    this.onChange?.(this.getState());
  }

  private stopLoops(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
    if (
      this.rvfcId !== null &&
      this.video &&
      hasRequestVideoFrameCallback(this.video) &&
      typeof (this.video as VideoElementWithRvfc).cancelVideoFrameCallback === "function"
    ) {
      (this.video as VideoElementWithRvfc).cancelVideoFrameCallback(this.rvfcId);
    }
    this.rvfcId = null;
    this.lastTickMs = null;
  }

  private detachListeners(): void {
    for (const release of this.sourceListenersCleanup) {
      release();
    }
    this.sourceListenersCleanup = [];
  }

  attachVideoElement(
    video: HTMLVideoElement,
    trackInfo: VideoTrackInfo | null = null,
  ): void {
    this.pause();
    this.detachListeners();
    this.video = video;
    this.trackInfo = trackInfo;

    const onLoadedMetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        this.setDuration(video.duration);
      }
    };
    const onEnded = () => {
      if (this.state.loop.enabled && this.state.direction === 1) {
        this.seek(this.state.loop.startSec);
        void this.play(1);
        return;
      }
      this.pause();
      this.updateTiming(
        this.state.durationSec,
        Number.isFinite(video.currentTime)
          ? video.currentTime
          : this.state.durationSec,
        this.state.timingSource,
      );
    };

    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("ended", onEnded);

    this.sourceListenersCleanup.push(
      this.registry.trackListener(() =>
        video.removeEventListener("loadedmetadata", onLoadedMetadata),
      ),
      this.registry.trackListener(() =>
        video.removeEventListener("ended", onEnded),
      ),
    );

    const timingSource = this.inferInitialTimingSource(video, trackInfo);
    const dur =
      trackInfo?.durationSec ??
      (Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : this.state.durationSec);
    this.state = {
      ...this.state,
      durationSec: dur,
      timingSource,
      isApproximate: timingSource === "seek-approximate",
      timingLabel: formatTimingLabel(timingSource),
      frameCount: trackInfo?.frameCount ?? null,
      loop: {
        ...this.state.loop,
        startSec: Math.min(this.state.loop.startSec, dur),
        endSec: this.state.loop.endSec > 0 ? Math.min(this.state.loop.endSec, dur) : dur,
      },
    };
    this.emit();
  }

  /**
   * Switches the active media Blob/File source, automatically revoking any prior
   * object URL so repeated source changes retain zero leaked URLs.
   */
  attachBlobSource(
    blob: Blob,
    trackInfo: VideoTrackInfo | null = null,
  ): string {
    this.pause();
    if (this.currentObjectUrl) {
      this.registry.revokeObjectUrl(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }
    const url = this.registry.createObjectUrl(blob);
    this.currentObjectUrl = url;
    if (trackInfo) {
      this.setTrackInfo(trackInfo);
    } else {
      this.trackInfo = null;
      const timingSource = this.inferInitialTimingSource(this.video, null);
      this.state = {
        ...this.state,
        canonicalTimeSec: 0,
        requestedTimeSec: 0,
        presentationTimeSec: 0,
        timingSource,
        isApproximate: timingSource === "seek-approximate",
        timingLabel: formatTimingLabel(timingSource),
        frameIndex: null,
        frameCount: null,
        driftSec: 0,
      };
      this.emit();
    }
    if (this.video) {
      this.video.src = url;
    }
    return url;
  }

  setTrackInfo(trackInfo: VideoTrackInfo | null): void {
    this.trackInfo = trackInfo;
    const timingSource = this.inferInitialTimingSource(this.video, trackInfo);
    const durationSec = trackInfo?.durationSec ?? this.state.durationSec;
    const match = trackInfo?.frames.length
      ? resolveNearestIndexedFrame(
          trackInfo.frames,
          this.state.requestedTimeSec,
        )
      : null;
    this.state = {
      ...this.state,
      durationSec,
      timingSource,
      isApproximate: timingSource === "seek-approximate",
      timingLabel: formatTimingLabel(timingSource),
      frameIndex: match?.frame.index ?? null,
      frameCount: trackInfo?.frameCount ?? null,
      presentationTimeSec: match
        ? match.frame.presentationTimeSec
        : this.state.presentationTimeSec,
      canonicalTimeSec: match
        ? match.frame.presentationTimeSec
        : this.state.canonicalTimeSec,
      driftSec: match ? match.driftSec : 0,
      loop: {
        ...this.state.loop,
        startSec: Math.min(this.state.loop.startSec, durationSec),
        endSec:
          this.state.loop.endSec > 0 && this.state.loop.endSec <= durationSec
            ? this.state.loop.endSec
            : durationSec,
      },
    };
    this.emit();
  }

  setDuration(durationSec: number): void {
    if (!Number.isFinite(durationSec) || durationSec < 0) return;
    this.state = {
      ...this.state,
      durationSec,
      loop: {
        ...this.state.loop,
        startSec: Math.min(this.state.loop.startSec, durationSec),
        endSec:
          this.state.loop.endSec <= 0 || this.state.loop.endSec > durationSec
            ? durationSec
            : this.state.loop.endSec,
      },
    };
    this.emit();
  }

  setRate(rate: number): number {
    const clamped = clampPlaybackRate(rate);
    this.state = { ...this.state, rate: clamped };
    if (this.video && this.state.direction === 1) {
      this.video.playbackRate = clamped;
    }
    this.emit();
    return clamped;
  }

  setLoop(loop: Partial<LoopRange>): LoopRange {
    const duration = this.state.durationSec;
    const startSec = Math.max(
      0,
      Math.min(loop.startSec ?? this.state.loop.startSec, duration),
    );
    const rawEnd = loop.endSec ?? this.state.loop.endSec;
    const endSec = Math.max(
      startSec,
      Math.min(rawEnd > 0 ? rawEnd : duration, duration),
    );
    const next: LoopRange = {
      enabled: loop.enabled ?? this.state.loop.enabled,
      startSec,
      endSec,
    };
    this.state = { ...this.state, loop: next };
    this.emit();
    return { ...next };
  }

  private clampTime(t: number): number {
    const dur = this.state.durationSec;
    if (dur <= 0) return Math.max(0, t);
    return Math.max(0, Math.min(t, dur));
  }

  private updateTiming(
    requestedTimeSec: number,
    presentationTimeSec: number,
    timingSource: TimingSource,
    explicitFrameIndex?: number | null,
  ): ClockState {
    const match =
      explicitFrameIndex === undefined && this.trackInfo?.frames.length
        ? resolveNearestIndexedFrame(this.trackInfo.frames, presentationTimeSec)
        : null;
    const resolvedPts = match
      ? match.frame.presentationTimeSec
      : presentationTimeSec;
    const resolvedIndex =
      explicitFrameIndex !== undefined
        ? explicitFrameIndex
        : (match?.frame.index ?? null);
    this.state = {
      ...this.state,
      canonicalTimeSec: resolvedPts,
      requestedTimeSec,
      presentationTimeSec: resolvedPts,
      timingSource,
      isApproximate: timingSource === "seek-approximate",
      timingLabel: formatTimingLabel(timingSource),
      frameIndex: resolvedIndex,
      driftSec: resolvedPts - requestedTimeSec,
    };
    this.emit();
    return this.getState();
  }

  /**
   * Seeks to requestedTimeSec. Preserves requestedTimeSec separately from the
   * indexed or decoded presentationTimeSec.
   */
  seek(requestedTimeSec: number): ClockState {
    const clamped = this.clampTime(requestedTimeSec);
    if (this.trackInfo?.frames.length) {
      const match = resolveNearestIndexedFrame(this.trackInfo.frames, clamped);
      const pts = match ? match.frame.presentationTimeSec : clamped;
      if (this.video) {
        this.video.currentTime = pts;
      }
      return this.updateTiming(
        clamped,
        pts,
        this.trackInfo.timingSource,
        match?.frame.index ?? null,
      );
    }

    if (this.video) {
      this.video.currentTime = clamped;
      const actual = Number.isFinite(this.video.currentTime)
        ? this.video.currentTime
        : clamped;
      return this.updateTiming(clamped, actual, "seek-approximate", null);
    }

    return this.updateTiming(clamped, clamped, "seek-approximate", null);
  }

  /**
   * Steps forward (+1) or backward (-1) by one indexed frame when available,
   * or by 1 / fallbackStepHz when seek-only.
   */
  stepFrame(delta: 1 | -1): ClockState {
    this.pause();
    if (this.trackInfo?.frames.length) {
      const frames = this.trackInfo.frames;
      const currentIdx =
        this.state.frameIndex ??
        resolveNearestIndexedFrame(frames, this.state.canonicalTimeSec)?.frame
          .index ??
        0;
      let nextIdx = currentIdx + delta;
      if (this.state.loop.enabled) {
        const startFrame =
          resolveNearestIndexedFrame(frames, this.state.loop.startSec)?.frame
            .index ?? 0;
        const endFrame =
          resolveNearestIndexedFrame(frames, this.state.loop.endSec)?.frame
            .index ?? frames.length - 1;
        if (nextIdx > endFrame) nextIdx = startFrame;
        if (nextIdx < startFrame) nextIdx = endFrame;
      } else {
        nextIdx = Math.max(0, Math.min(frames.length - 1, nextIdx));
      }
      const target = frames[nextIdx];
      if (this.video) {
        this.video.currentTime = target.presentationTimeSec;
      }
      return this.updateTiming(
        target.presentationTimeSec,
        target.presentationTimeSec,
        this.trackInfo.timingSource,
        target.index,
      );
    }

    const stepSec = 1 / this.fallbackStepHz;
    let nextTime = this.state.canonicalTimeSec + delta * stepSec;
    if (this.state.loop.enabled) {
      if (nextTime > this.state.loop.endSec) nextTime = this.state.loop.startSec;
      if (nextTime < this.state.loop.startSec) nextTime = this.state.loop.endSec;
    }
    return this.seek(nextTime);
  }

  /**
   * Advances the clock by elapsed wall-clock deltaSec (used by rAF reverse/virtual
   * playback and deterministic unit tests).
   */
  advanceByWallDelta(deltaSec: number): ClockState {
    if (!this.state.playing || !Number.isFinite(deltaSec) || deltaSec <= 0) {
      return this.getState();
    }
    const mediaDelta = deltaSec * this.state.rate * this.state.direction;
    let target = this.state.requestedTimeSec + mediaDelta;

    if (this.state.loop.enabled && this.state.loop.endSec > this.state.loop.startSec) {
      const span = this.state.loop.endSec - this.state.loop.startSec;
      if (this.state.direction === 1 && target >= this.state.loop.endSec) {
        target =
          this.state.loop.startSec +
          ((target - this.state.loop.startSec) % span);
      } else if (
        this.state.direction === -1 &&
        target <= this.state.loop.startSec
      ) {
        const under = this.state.loop.startSec - target;
        target = this.state.loop.endSec - (under % span);
      }
    } else {
      if (this.state.direction === 1 && target >= this.state.durationSec) {
        this.pause();
        return this.seek(this.state.durationSec);
      }
      if (this.state.direction === -1 && target <= 0) {
        this.pause();
        return this.seek(0);
      }
    }
    return this.seek(target);
  }

  async play(direction: PlaybackDirection = 1): Promise<boolean> {
    this.stopLoops();
    this.state = { ...this.state, playing: true, direction };

    if (direction === 1 && this.video) {
      this.video.playbackRate = this.state.rate;
      if (
        this.state.loop.enabled &&
        (this.state.canonicalTimeSec < this.state.loop.startSec ||
          this.state.canonicalTimeSec >= this.state.loop.endSec)
      ) {
        this.seek(this.state.loop.startSec);
      }
      try {
        await this.video.play();
      } catch {
        this.state = { ...this.state, playing: false };
        this.emit();
        return false;
      }
      this.startForwardMonitor();
      this.emit();
      return true;
    }

    // Reverse playback or headless clock playback
    if (this.video) {
      this.video.pause();
    }
    if (
      direction === -1 &&
      this.state.loop.enabled &&
      (this.state.canonicalTimeSec <= this.state.loop.startSec ||
        this.state.canonicalTimeSec > this.state.loop.endSec)
    ) {
      this.seek(this.state.loop.endSec);
    }
    this.startSteppedClockLoop();
    this.emit();
    return true;
  }

  pause(): void {
    this.stopLoops();
    if (this.video) {
      try {
        this.video.pause();
      } catch {
        // Ignore pause errors on detached elements.
      }
    }
    if (this.state.playing) {
      this.state = { ...this.state, playing: false };
      this.emit();
    }
  }

  private startForwardMonitor(): void {
    const v = this.video;
    if (!v) return;

    if (hasRequestVideoFrameCallback(v)) {
      const onRvfc = (_now: number, meta: { mediaTime: number }) => {
        if (!this.state.playing || this.state.direction !== 1) return;
        const pts = Number.isFinite(meta.mediaTime)
          ? meta.mediaTime
          : v.currentTime;
        if (this.state.loop.enabled && pts >= this.state.loop.endSec) {
          this.seek(this.state.loop.startSec);
        } else {
          this.updateTiming(pts, pts, "rvfc");
        }
        this.rvfcId = (v as VideoElementWithRvfc).requestVideoFrameCallback!(
          onRvfc,
        );
      };
      this.rvfcId = (v as VideoElementWithRvfc).requestVideoFrameCallback!(
        onRvfc,
      );
      return;
    }

    if (typeof requestAnimationFrame === "function") {
      const tick = () => {
        if (!this.state.playing || this.state.direction !== 1) return;
        const t = v.currentTime;
        if (this.state.loop.enabled && t >= this.state.loop.endSec) {
          this.seek(this.state.loop.startSec);
        } else {
          this.updateTiming(t, t, "seek-approximate");
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }
  }

  private startSteppedClockLoop(): void {
    if (typeof requestAnimationFrame !== "function") return;
    const tick = (nowMs: number) => {
      if (!this.state.playing) return;
      if (this.lastTickMs !== null) {
        const dt = Math.min(0.25, Math.max(0, (nowMs - this.lastTickMs) / 1000));
        if (dt > 0) this.advanceByWallDelta(dt);
      }
      this.lastTickMs = nowMs;
      if (this.state.playing) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.pause();
    this.detachListeners();
    if (this.currentObjectUrl) {
      this.registry.revokeObjectUrl(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }
    this.video = null;
    this.trackInfo = null;
  }
}

export const TOUCH_FRAME_LIMIT = 30;
export const TOUCH_PIXEL_RATIO = 1;

export function hasCoarsePointer(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}

export function renderPixelRatio(width: number, height: number, maxRatio: number, scale = 1): number {
  const pixelBudget = 1920 * 1080;
  return Math.min(window.devicePixelRatio || 1, maxRatio, Math.sqrt(pixelBudget / Math.max(1, width * height))) * scale;
}

export function createRenderBudget(scales: readonly number[] = [1, 0.88, 0.75]) {
  let level = 0;
  let elapsed = 0;
  let samples = 0;
  let lateFrames = 0;
  let smoothElapsed = 0;
  let smoothSamples = 0;
  let smoothGoodFrames = 0;

  function resetTiming() {
    elapsed = samples = lateFrames = 0;
    smoothElapsed = smoothSamples = smoothGoodFrames = 0;
  }

  return {
    get scale() { return scales[level]; },
    resetTiming,
    sample(frameMs: number, targetFps: number): boolean {
      // Ignore suspended tabs and one-off stalls.
      if (frameMs >= 250) {
        resetTiming();
        return false;
      }
      const frameBudget = 1000 / Math.min(60, targetFps);

      // Step down only on sustained GPU overload (avoids oscillation & buffer realloc stalls).
      if (level < scales.length - 1) {
        elapsed += frameMs;
        samples++;
        if (frameMs > Math.max(frameBudget + 8, frameBudget * 1.4)) lateFrames++;
        if (elapsed >= 1200) {
          const overloaded = lateFrames / samples >= 0.3;
          elapsed = samples = lateFrames = 0;
          if (overloaded) {
            level++;
            smoothElapsed = smoothSamples = smoothGoodFrames = 0;
            return true;
          }
        }
      }

      // Step back up slowly once frame times stay consistently smooth for 5 seconds.
      if (level > 0) {
        smoothElapsed += frameMs;
        smoothSamples++;
        if (frameMs <= frameBudget * 1.05) smoothGoodFrames++;
        if (smoothElapsed >= 5000) {
          const recovered = smoothGoodFrames / smoothSamples >= 0.96;
          smoothElapsed = smoothSamples = smoothGoodFrames = 0;
          if (recovered) {
            level--;
            elapsed = samples = lateFrames = 0;
            return true;
          }
        }
      }

      return false;
    },
  };
}

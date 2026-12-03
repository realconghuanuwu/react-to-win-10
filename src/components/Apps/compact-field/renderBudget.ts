export const TOUCH_FRAME_LIMIT = 30;
export const TOUCH_PIXEL_RATIO = 1;

export function hasCoarsePointer(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}

export function renderPixelRatio(width: number, height: number, maxRatio: number, scale = 1): number {
  const pixelBudget = 1920 * 1080;
  return Math.min(window.devicePixelRatio || 1, maxRatio, Math.sqrt(pixelBudget / Math.max(1, width * height))) * scale;
}

export function createRenderBudget(scales: readonly number[] = [1, 0.85, 0.7]) {
  let level = 0;
  let elapsed = 0;
  let samples = 0;
  let lateFrames = 0;

  function resetTiming() {
    elapsed = samples = lateFrames = 0;
  }

  return {
    get scale() { return scales[level]; },
    resetTiming,
    sample(frameMs: number, targetFps: number): boolean {
      if (level === scales.length - 1) return false;
      // Ignore suspended tabs and one-off stalls. Step down only for sustained misses.
      if (frameMs >= 250) {
        resetTiming();
        return false;
      }
      const frameBudget = 1000 / Math.min(60, targetFps);
      elapsed += frameMs;
      samples++;
      if (frameMs > Math.max(frameBudget + 8, frameBudget * 1.4)) lateFrames++;
      if (elapsed < 1200) return false;
      const overloaded = lateFrames / samples >= 0.3;
      resetTiming();
      if (overloaded) level++;
      return overloaded;
    },
  };
}

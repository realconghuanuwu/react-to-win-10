import { useEffect } from 'react';
import { useApp } from '@playcanvas/react/hooks';
import {
  createRenderBudget, hasCoarsePointer, renderPixelRatio, TOUCH_FRAME_LIMIT, TOUCH_PIXEL_RATIO,
} from './renderBudget';

export function usePlayCanvasRenderBudget(desktopPixelRatio: number) {
  const app = useApp();

  useEffect(() => {
    const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
    const touch = hasCoarsePointer();
    const frameInterval = 1000 / TOUCH_FRAME_LIMIT;
    const budget = createRenderBudget();
    let nextRenderAt = 0;
    let lastRenderedAt: number | undefined;

    function resize() {
      const { clientWidth, clientHeight } = canvas;
      if (!clientWidth || !clientHeight) return;
      app.graphicsDevice.maxPixelRatio = renderPixelRatio(
        clientWidth, clientHeight, touch ? TOUCH_PIXEL_RATIO : desktopPixelRatio, budget.scale,
      );
      app.updateCanvasSize();
    }

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const update = app.on('update', () => {
      if (document.hidden) return;
      const now = performance.now();
      if (touch) {
        if (now < nextRenderAt - 1) return;
        if (!nextRenderAt) nextRenderAt = now;
        nextRenderAt += (1 + Math.max(0, Math.floor((now - nextRenderAt) / frameInterval))) * frameInterval;
        app.renderNextFrame = true;
      }
      if (lastRenderedAt !== undefined && budget.sample(now - lastRenderedAt, touch ? TOUCH_FRAME_LIMIT : 60)) resize();
      lastRenderedAt = now;
    });
    return () => {
      update.off();
      observer.disconnect();
    };
  }, [app, desktopPixelRatio]);
}

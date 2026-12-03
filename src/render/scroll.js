// Vertical scroll for canvas screens whose content is taller than the view.
// `scroll` is a plain object the screen owns: { y, max, viewH, bar, drag }.

export function clampScroll(scroll) {
  const max = Math.max(0, scroll.max || 0);
  scroll.max = max;
  scroll.y = Math.max(0, Math.min(max, scroll.y || 0));
  return scroll.y;
}

export function nudgeScroll(scroll, dy) {
  scroll.y = (scroll.y || 0) + dy;
  return clampScroll(scroll);
}

// Fit content into viewH. Returns the clamped offset to translate by.
export function useScroll(scroll, contentH, viewH) {
  scroll.viewH = viewH;
  scroll.max = Math.max(0, contentH - viewH);
  return clampScroll(scroll);
}

// Draws a bar only when there is something to scroll. Returns the hit rect.
export function paintScrollbar(ctx, x, y, w, h, scroll) {
  if (!(scroll.max > 0)) {
    scroll.bar = null;
    return null;
  }
  const viewH = scroll.viewH || h;
  const contentH = viewH + scroll.max;
  const thumbH = Math.max(28, Math.min(h, Math.round(h * (viewH / contentH))));
  const travel = Math.max(0, h - thumbH);
  const thumbY = y + (scroll.max <= 0 || travel <= 0 ? 0 : (scroll.y / scroll.max) * travel);
  ctx.fillStyle = '#0c121c';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#1a2436';
  ctx.fillRect(x, y, w, 2);
  ctx.fillRect(x, y + h - 2, w, 2);
  ctx.fillStyle = scroll.drag ? '#e7eefb' : '#8ea0bd';
  ctx.fillRect(x + 2, Math.round(thumbY) + 2, Math.max(2, w - 4), Math.max(4, thumbH - 4));
  const bar = { x, y, w, h, thumbY, thumbH };
  scroll.bar = bar;
  return bar;
}

export function barContains(bar, x, y) {
  return !!bar && x >= bar.x && x <= bar.x + bar.w && y >= bar.y && y <= bar.y + bar.h;
}

export function dragScroll(scroll, pointerY) {
  const bar = scroll.bar;
  const drag = scroll.drag;
  if (!bar || !drag) return;
  const travel = Math.max(1, bar.h - bar.thumbH);
  const dy = pointerY - drag.y0;
  scroll.y = drag.scroll0 + (dy / travel) * (scroll.max || 0);
  clampScroll(scroll);
}

export const RESPONSIVE_WIDTHS = [200, 320, 520, 800, 1000, 1200, 1600];

export function getResponsiveWidths(naturalWidth) {
  const numericWidth = Number(naturalWidth);
  if (!Number.isFinite(numericWidth) || numericWidth <= 0) {
    return RESPONSIVE_WIDTHS;
  }
  const widths = RESPONSIVE_WIDTHS.filter((width) => width <= numericWidth);
  return widths.length > 0 ? widths : [Math.round(numericWidth)];
}

export function isOptimizableImage(src) {
  return typeof src === 'string' && src.startsWith('/images/') && src.endsWith('.png');
}

export function buildSrcSet(src, format, widths) {
  const base = src.slice(0, -4);
  return widths.map((width) => `${base}-${width}w.${format} ${width}w`).join(', ');
}

/** Display-only controls: never authorize or price a binding payment. */
export const PRICE_MIN = 0.01;
export const PRICE_MAX = 314159;
export const TRANCHE_OPTIONS = [2, 4, 6, 12, 18, 24, 36];
export function clampPreviewPrice(n: number): number { return Math.round(Math.max(PRICE_MIN, Math.min(PRICE_MAX, Number.isFinite(n) ? n : 1)) * 100) / 100; }
export function priceToSlider(price: number): number { return Math.log(clampPreviewPrice(price) / PRICE_MIN) / Math.log(PRICE_MAX / PRICE_MIN) * 1000; }
export function sliderToPrice(slider: number): number { return clampPreviewPrice(PRICE_MIN * (PRICE_MAX / PRICE_MIN) ** (Math.max(0, Math.min(1000, slider)) / 1000)); }

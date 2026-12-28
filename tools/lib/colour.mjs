// Цвет: OKLCH, контраст WCAG и построение ряда из 12 ступеней по одному цвету бренда.
// Ничего не читает и не пишет — только считает. Пользуется сборщик токенов.

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

// "#rgb" | "#rrggbb" | "#rrggbbaa" | rgba(…) → [r, g, b, a], каналы 0…1
export function parse(v) {
  const s = String(v).trim();
  const fn = /^rgba?\(([^)]+)\)$/.exec(s);
  if (fn) { const p = fn[1].split(",").map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255, p[3] ?? 1]; }
  let h = s.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) throw new Error(`не цвет: ${v}`);
  return [0, 2, 4, 6].map((i) => (i < h.length ? parseInt(h.slice(i, i + 2), 16) / 255 : 1));
}
export const isHex = (v) => /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v);
const hex = (rgb) => "#" + rgb.map((c) => Math.round(clamp(c) * 255).toString(16).padStart(2, "0")).join("");

export function toOklch(v) {
  const [r, g, b] = parse(v).map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
}
function lin([L, C, H]) {
  const a = C * Math.cos(H), b = C * Math.sin(H);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
// вне sRGB — убавляем насыщенность, тон и светлота остаются
export function fromOklch([L, C, H]) {
  let c = C, rgb = lin([L, c, H]);
  while (c > 0.0005 && rgb.some((x) => x < -0.0005 || x > 1.0005)) { c *= 0.97; rgb = lin([L, c, H]); }
  return hex(rgb.map((x) => toSrgb(clamp(x))));
}

export function over(top, base) {
  const t = parse(top), b = parse(base);
  return hex([0, 1, 2].map((i) => t[i] * t[3] + b[i] * (1 - t[3])));
}
const lum = (v) => { const [r, g, b] = parse(v).map(toLin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Акцент: ступень 9 — ровно цвет бренда, светлота остальных — как у готового ряда системы.
export function accentRamp(seed, ref, theme) {
  const [sL, sC, sH] = toOklch(seed);
  const R = ref.map(toOklch);
  const k = sC / R[8][1];
  const out = R.map(([L, C], i) => {
    if (i === 8) return seed.toLowerCase();
    if (i === 9) return fromOklch([sL + (theme === "light" ? -0.04 : 0.04), sC, sH]);
    return fromOklch([L, Math.min(C * k, sC * 1.1), sH]);
  });
  // в тёмной теме 11 — яркий текст: насыщенность бренда, а не готового ряда
  if (theme === "dark") { const [L11] = toOklch(ref[10]); out[10] = fromOklch([L11, sC * 0.9, sH]); }
  // 11 — цветной текст: доводим до 4.5 на подложке 3
  let [L] = toOklch(out[10]);
  while (contrast(out[10], out[2]) < 4.5 && L > 0.1 && L < 0.99) { L += theme === "light" ? -0.01 : 0.01; out[10] = fromOklch([L, sC, sH]); }
  return out;
}

// Серый: заданные ступени — ровно как у бренда, между ними — по ходу готового серого ряда.
export function neutralRamp(anchors, ref) {
  const R = ref.map(toOklch);
  const keys = Object.keys(anchors).map(Number).sort((a, b) => a - b);
  const lab = (v) => { const [L, C, H] = toOklch(v); return [L, C * Math.cos(H), C * Math.sin(H)]; };
  return ref.map((_, i) => {
    const n = i + 1;
    if (anchors[n]) return anchors[n].toLowerCase();
    const lo = keys.filter((k) => k < n).pop(), hi = keys.find((k) => k > n);
    const t = (R[i][0] - R[lo - 1][0]) / (R[hi - 1][0] - R[lo - 1][0]);
    const a = lab(anchors[lo]), b = lab(anchors[hi]);
    const [L, A, B] = a.map((x, j) => x + (b[j] - x) * t);
    return fromOklch([L, Math.hypot(A, B), Math.atan2(B, A)]);
  });
}

// 颜色工具：取色、分析照片、配色规则、英文色名
import { clamp, mulberry32, makeCanvas } from './util.js';

export function hexToRgb(hex) {
  hex = String(hex || '#000').replace('#', '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const n = parseInt(hex.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(rgb) {
  return '#' + rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}

export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

export function hslToRgb([h, s, l]) {
  h = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

export const hsl = (h, s, l) => rgbToHex(hslToRgb([h, clamp(s, 0, 1), clamp(l, 0, 1)]));
export const hexToHsl = (hex) => rgbToHsl(hexToRgb(hex));

export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
}

export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export const contrastText = (hex) => (luminance(hex) > 0.62 ? '#151515' : '#ffffff');

const dist2 = (a, b) => {
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return 2 * dr * dr + 4 * dg * dg + 3 * db * db;
};

// k-means 从照片里取出主要颜色
export function extractPalette(src, k = 8) {
  const N = 72;
  const c = makeCanvas(N, N);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const s = Math.min(src.width, src.height);
  ctx.drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, N, N);
  const d = ctx.getImageData(0, 0, N, N).data;
  const pts = [];
  for (let i = 0; i < d.length; i += 4) pts.push([d[i], d[i + 1], d[i + 2]]);
  const rand = mulberry32(7);
  const cents = [pts[Math.floor(rand() * pts.length)].slice()];
  while (cents.length < k) {
    let sum = 0;
    const ds = pts.map((p) => {
      let m = Infinity;
      for (const ce of cents) m = Math.min(m, dist2(p, ce));
      sum += m;
      return m;
    });
    let r = rand() * sum, idx = 0;
    for (; idx < ds.length - 1; idx++) { r -= ds[idx]; if (r <= 0) break; }
    cents.push(pts[idx].slice());
  }
  const assign = new Int32Array(pts.length);
  for (let it = 0; it < 10; it++) {
    const sums = cents.map(() => [0, 0, 0, 0]);
    pts.forEach((p, i) => {
      let best = 0, bd = Infinity;
      cents.forEach((ce, j) => { const dd = dist2(p, ce); if (dd < bd) { bd = dd; best = j; } });
      assign[i] = best;
      const su = sums[best];
      su[0] += p[0]; su[1] += p[1]; su[2] += p[2]; su[3]++;
    });
    sums.forEach((su, j) => { if (su[3]) cents[j] = [su[0] / su[3], su[1] / su[3], su[2] / su[3]]; });
  }
  const counts = new Array(k).fill(0);
  assign.forEach((a) => counts[a]++);
  const out = cents
    .map((ce, j) => {
      const [h, s2, l] = rgbToHsl(ce);
      return { hex: rgbToHex(ce), rgb: ce, h, s: s2, l, share: counts[j] / pts.length };
    })
    .filter((x) => x.share > 0.008)
    .sort((a, b) => b.share - a.share);
  const merged = [];
  for (const x of out) {
    const m = merged.find((y) => Math.sqrt(dist2(y.rgb, x.rgb)) < 40);
    if (m) m.share += x.share;
    else merged.push({ ...x });
  }
  return merged;
}

const hueIn = (h, a, b) => (a <= b ? h >= a && h < b : h >= a || h < b);
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// 分析照片的颜色特征，给风格推荐和配色用
export function analyze(pal) {
  const tot = pal.reduce((s, c) => s + c.share, 0) || 1;
  let avgS = 0, avgL = 0;
  for (const c of pal) { avgS += (c.s * c.share) / tot; avgL += (c.l * c.share) / tot; }
  const usable = pal.filter((c) => c.l > 0.1 && c.l < 0.93);
  const pool = usable.length ? usable : pal;
  const vivScore = (c) => c.s * Math.sqrt(c.share) * (1 - Math.abs(c.l - 0.5));
  const vivid = { ...[...pool].sort((a, b) => vivScore(b) - vivScore(a))[0] };
  // 黑白（或接近黑白）的照片：没有可取的颜色，唱片也应该是黑白灰
  // 带一点冷调或暖调的黑白照片也算：中间调的饱和度都很低，而且只有一种色调
  // （太暗、太亮的颜色饱和度不准，不参与判断；粉彩色的照片饱和度高，不会被误判）
  const mids = pal.filter((c) => c.l > 0.15 && c.l < 0.85);
  const midTot = mids.reduce((s, c) => s + c.share, 0);
  let tintedBW = false;
  if (midTot > 0.2) {
    const midS = mids.reduce((s, c) => s + c.s * c.share, 0) / midTot;
    const maxS = Math.max(...mids.filter((c) => c.share > 0.03).map((c) => c.s), 0);
    const ref = [...mids].sort((a, b) => b.s * b.share - a.s * a.share)[0];
    const oneHue = mids.every((c) => c.s < 0.07 || hueDist(c.h, ref.h) < 28);
    tintedBW = midS < 0.1 || (midS < 0.19 && maxS < 0.25 && oneHue);
  }
  const mono = (avgS < 0.1 && vivid.s < 0.16) || tintedBW;
  if (vivid.s < 0.1) vivid.h = 215;
  const sec = usable.filter((c) => c.s > 0.18 && hueDist(c.h, vivid.h) > 35).sort((a, b) => b.s * b.share - a.s * a.share)[0];
  const second = sec ? { ...sec } : { h: (vivid.h + 40) % 360, s: vivid.s, l: vivid.l };
  let dh = second.h - vivid.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  const mixHue = (vivid.h + dh / 2 + 360) % 360;
  const share = (fn) => pal.filter(fn).reduce((s, c) => s + c.share, 0) / tot;
  const pickHue = (fn) => { const c = pal.filter(fn).sort((a, b) => b.share * b.s - a.share * a.s)[0]; return c ? c.h : null; };
  const satOK = (c) => c.s > 0.3 && c.l > 0.15 && c.l < 0.85;
  const isRed = (c) => satOK(c) && hueIn(c.h, 340, 15);
  const isWarm = (c) => satOK(c) && hueIn(c.h, 15, 55);
  const isPink = (c) => c.s > 0.22 && c.l > 0.45 && (hueIn(c.h, 290, 350) || (hueIn(c.h, 340, 25) && c.l > 0.68));
  const isBlue = (c) => c.s > 0.2 && c.l > 0.12 && hueIn(c.h, 180, 255);
  const isGreen = (c) => c.s > 0.16 && c.l > 0.12 && hueIn(c.h, 70, 170);
  const buckets = new Set(pal.filter((c) => c.s > 0.38 && c.share > 0.05 && c.l > 0.15 && c.l < 0.88).map((c) => Math.round(c.h / 40) % 9));
  const byL = [...pal].sort((a, b) => a.l - b.l);
  return {
    pal, avgS, avgL, vivid, second, mixHue, mono,
    dominant: pal[0], darkest: byL[0], lightest: byL[byL.length - 1],
    red: share(isRed), warm: share(isWarm), pink: share(isPink), blue: share(isBlue), green: share(isGreen),
    dark: share((c) => c.l < 0.2), colorful: buckets.size,
    redHue: pickHue(isRed), pinkHue: pickHue(isPink), blueHue: pickHue(isBlue), warmHue: pickHue(isWarm),
  };
}

// 四种配色思路：取主色、混色、情绪色、单色
export function rulePalette(rule, A) {
  const v = A.vivid, s2 = A.second, d = A.dominant;
  if (A.mono) {
    // 黑白照片：直接用照片里的灰阶，不编颜色
    const g = (l) => hsl(d.h, 0.03, l);
    switch (rule) {
      case 'main': return { base: g(clamp(d.l, 0.3, 0.82)), a1: g(Math.min(A.darkest.l, 0.2)), a2: g(Math.max(A.lightest.l, 0.88)) };
      case 'mix': return { base: g(0.55), a1: g(0.12), a2: g(0.94) };
      case 'mood': return { base: g(0.82), a1: g(0.48), a2: '#2a292e' };
      case 'mono': return { base: g(0.9), a1: '#f5f2ec', a2: '#1d1b1a' };
      default: return null;
    }
  }
  switch (rule) {
    case 'main':
      return { base: hsl(v.h, Math.max(v.s, 0.62), clamp(v.l, 0.42, 0.56)), a1: hsl(v.h, Math.max(v.s, 0.55), 0.26), a2: hsl(v.h, clamp(v.s, 0.3, 0.5), 0.86) };
    case 'mix':
      return { base: hsl(A.mixHue, 0.8, 0.52), a1: hsl(v.h, 0.75, 0.32), a2: hsl(s2.h, 0.75, 0.72) };
    case 'mood':
      return { base: hsl(d.h, 0.1, 0.8), a1: hsl(A.blueHue ?? v.h, 0.45, 0.56), a2: '#2a292e' };
    case 'mono':
      return { base: hsl(v.h, 0.04, 0.9), a1: '#f5f2ec', a2: '#1d1b1a' };
    default:
      return null;
  }
}

// 把一组颜色变成黑白灰：保留明暗，原本是彩色点缀的往更深或更浅推一点，免得糊成一片灰
export function monoize(hex) {
  const [h, s, l] = hexToHsl(hex);
  const l2 = s > 0.25 ? (l < 0.5 ? l * 0.6 : l + (1 - l) * 0.4) : l;
  return hsl(h, Math.min(s, 0.03), l2);
}

// 版本名里用的英文色名
export function colorName(hex) {
  const [h, s, l] = hexToHsl(hex);
  if (l < 0.13) return 'Black';
  if (s < 0.12) {
    if (l > 0.86) return 'Milky White';
    if (l > 0.62) return 'Silver';
    if (l > 0.35) return 'Smoke';
    return 'Charcoal';
  }
  if (l > 0.92) return 'Cream';
  if (h < 12 || h >= 345) return l < 0.3 ? 'Oxblood' : l > 0.72 ? 'Rose' : 'Crimson';
  if (h < 35) return l < 0.32 ? 'Rust' : l > 0.72 ? 'Peach' : 'Orange';
  if (h < 50) return l < 0.35 ? 'Bronze' : l > 0.72 ? 'Butter' : 'Amber';
  if (h < 68) return l > 0.75 ? 'Lemon' : 'Yellow';
  if (h < 160) return l > 0.72 ? 'Mint' : s < 0.4 && l < 0.45 ? 'Olive' : 'Green';
  if (h < 195) return l > 0.7 ? 'Aqua' : 'Teal';
  if (h < 225) return l > 0.6 ? 'Sky Blue' : l < 0.3 ? 'Navy' : 'Blue';
  if (h < 255) return l < 0.3 ? 'Midnight' : l > 0.7 ? 'Periwinkle' : 'Cobalt';
  if (h < 290) return l > 0.7 ? 'Lavender' : 'Violet';
  if (h < 325) return l > 0.72 ? 'Orchid' : 'Magenta';
  return l > 0.72 ? 'Bubblegum' : 'Pink';
}

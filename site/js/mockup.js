// 成品图：唱片从封套滑出、双碟、唱片特写，配背景和版本名
import { drawDisc, drawDiscShadow, filmGrain } from './disc.js';
import { makeNoise } from './noise.js';
import { font, fitFont } from './fonts.js';
import { makeCanvas, smoothstep, lerp } from './util.js';
import { vinylName } from './cover.js';

export const LAYOUTS = [
  { v: 'slide', label: '滑出封套' },
  { v: 'double', label: '双碟' },
  { v: 'disc', label: '唱片特写' },
];
export const BGS = [
  { v: 'white', label: '白底' },
  { v: 'black', label: '黑底' },
  { v: 'sky', label: '天空' },
  { v: 'blur', label: '照片虚化' },
];

// 成品图版式：封套和唱片尽量撑满画面，四周只留很窄的边，只给版本名留出位置
// u 是画面短边，文字大小、留白都按它算
// 横版：唱片从封套右边滑出来；竖版（高大于宽）：唱片从封套下面滑出来
export const ORIENTS = [
  { v: 'landscape', label: '横版 4:3' },
  { v: 'portrait', label: '竖版 3:4' },
];
export const mockupSize = (orient) => (orient === 'portrait' ? [1800, 2400] : [2400, 1800]);

export function layoutGeom(W, H, layout, showName) {
  const u = Math.min(W, H);
  const portrait = H > W;
  // 唱片露出直径的三分之二（再少，中间的标贴就会被封套挡住）
  const K = (2 / 3) * 0.964;
  if (portrait && layout !== 'disc') {
    // 竖版：唱片从封套下面滑出来，整张唱片都在画面里，上下几乎顶满
    // 版本名竖着写在两侧的空白里，不占上下的位置，这样封套和唱片能放到最大
    const padV = H * 0.015;
    const double = layout === 'double';
    const drop = double ? 0.14 : 0; // 双碟：后面那张再往下错开一点
    const s = Math.min(W * 0.96, (H - 2 * padV) / (1 + K + drop));
    const R = s * 0.482;
    const top = (H - s * (1 + K + drop)) / 2;
    const cx = W / 2, front = top + s + K * s - R;
    const discs = double
      ? [{ cx: cx + s * 0.045, cy: front + drop * s, R }, { cx: cx - s * 0.045, cy: front, R }]
      : [{ cx, cy: front, R }];
    const m = (W - s) / 2;
    return { sleeve: { x: m, y: top, s }, discs, u, side: showName ? { xL: m / 2, xR: W - m / 2, cy: H / 2, w: m, len: H * 0.82 } : null };
  }
  const nameH = showName ? u * 0.15 : 0;
  const padX = W * 0.02, padY = H * 0.025;
  const availW = W - 2 * padX, availH = H - 2 * padY - nameH;
  const nameAt = (bottom) => bottom + nameH * 0.4;
  if (layout === 'disc') {
    const R = Math.min(availW, availH) / 2;
    const top = (H - (2 * R + nameH)) / 2;
    return { sleeve: null, discs: [{ cx: W / 2, cy: top + R, R }], nameY: nameAt(top + 2 * R), u };
  }
  // 横版：唱片从封套右边滑出来；双碟时后面那张再往外错开一截
  const extra = layout === 'double' ? 0.32 : 0;
  const long = 1 + K + extra;
  const s = Math.min(availW / long, availH);
  const R = s * 0.482;
  const sx = (W - s * long) / 2;
  const top = (H - (s + nameH)) / 2, cy = top + s / 2;
  const front = sx + s + K * s - R;
  const discs = extra ? [{ cx: front + extra * s, cy, R }, { cx: front, cy, R }] : [{ cx: front, cy, R }];
  return { sleeve: { x: sx, y: top, s }, discs, nameY: nameAt(top + s), u };
}

let skyCache = null;
function skyCanvas(W, H) {
  const key = `${W}x${H}`;
  if (skyCache && skyCache.key === key) return skyCache.c;
  const w = 220, h = Math.round((220 * H) / W);
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const { fbm2 } = makeNoise(9);
  const top = [31, 92, 208], mid = [79, 143, 230], bot = [178, 210, 246];
  for (let y = 0; y < h; y++) {
    const t = y / h;
    const base = t < 0.55 ? top.map((v, i) => lerp(v, mid[i], t / 0.55)) : mid.map((v, i) => lerp(v, bot[i], (t - 0.55) / 0.45));
    for (let x = 0; x < w; x++) {
      const n = fbm2((x / w) * 1.5, (y / h) * 1.5 * (H / W) * 0.8, 5);
      const cl = smoothstep(0.12, 0.6, n + (t - 0.6) * 0.55) * 0.92;
      const i = (y * w + x) * 4;
      img.data[i] = lerp(base[0], 250, cl);
      img.data[i + 1] = lerp(base[1], 252, cl);
      img.data[i + 2] = lerp(base[2], 255, cl);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  skyCache = { key, c };
  return c;
}

let blurCache = null;
function blurred(photo) {
  if (blurCache && blurCache.src === photo) return blurCache.c;
  let cur = photo;
  for (const s of [160, 48, 20]) {
    const n = makeCanvas(s, s);
    const x = n.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(cur, 0, 0, s, s);
    cur = n;
  }
  blurCache = { src: photo, c: cur };
  return cur;
}

export function drawBackground(ctx, W, H, bg, photo) {
  if (bg === 'black') {
    const g = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.7);
    g.addColorStop(0, '#1d1d20');
    g.addColorStop(1, '#060607');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    return;
  }
  if (bg === 'sky') {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(skyCanvas(W, H), 0, 0, W, H);
    return;
  }
  if (bg === 'blur' && photo) {
    const s = Math.max(W, H) * 1.1;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(blurred(photo), (W - s) / 2, (H - s) / 2, s, s);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(0, 0, W, H);
    return;
  }
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#f7f6f3');
  g.addColorStop(1, '#e5e3de');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function drawSleeve(ctx, sl, cover, W) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.3)';
  ctx.shadowBlur = W * 0.03;
  ctx.shadowOffsetY = W * 0.012;
  ctx.fillStyle = '#ddd';
  ctx.fillRect(sl.x, sl.y, sl.s, sl.s);
  ctx.restore();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cover, sl.x, sl.y, sl.s, sl.s);
  const g = ctx.createLinearGradient(sl.x, 0, sl.x + sl.s, 0);
  g.addColorStop(0, 'rgba(255,255,255,0.12)');
  g.addColorStop(0.03, 'rgba(255,255,255,0)');
  g.addColorStop(0.96, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.14)');
  ctx.fillStyle = g;
  ctx.fillRect(sl.x, sl.y, sl.s, sl.s);
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 1;
  ctx.strokeRect(sl.x + 0.5, sl.y + 0.5, sl.s - 1, sl.s - 1);
}

function drawName(ctx, W, y, o, u) {
  const light = o.bg === 'white';
  ctx.save();
  ctx.fillStyle = light ? '#1a1a1a' : '#ffffff';
  if (!light) {
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = u * 0.016;
    ctx.shadowOffsetY = u * 0.003;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const name = vinylName(o.versionName);
  fitFont(ctx, name, W * 0.86, u * 0.068, 'condensed', 700);
  ctx.fillText(name, W / 2, y);
  ctx.globalAlpha = 0.65;
  const sub = [o.info.artist, o.info.album].filter(Boolean).join('  —  ');
  fitFont(ctx, sub, W * 0.86, u * 0.032, 'grotesk', 500);
  ctx.fillText(sub, W / 2, y + u * 0.066);
  ctx.restore();
}

// 竖版：版本名竖着写在左边，艺人和专辑名竖着写在右边
function drawNameSide(ctx, g, o) {
  const { xL, xR, cy, w, len } = g.side;
  const light = o.bg === 'white';
  ctx.save();
  ctx.fillStyle = light ? '#1a1a1a' : '#ffffff';
  if (!light) {
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = g.u * 0.016;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const name = vinylName(o.versionName);
  ctx.save();
  ctx.translate(xL, cy);
  ctx.rotate(-Math.PI / 2);
  fitFont(ctx, name, len, Math.min(g.u * 0.072, w * 0.64), 'condensed', 700);
  ctx.fillText(name, 0, 0);
  ctx.restore();
  const sub = [o.info.artist, o.info.album].filter(Boolean).join('  —  ');
  ctx.globalAlpha = 0.65;
  ctx.translate(xR, cy);
  ctx.rotate(Math.PI / 2);
  fitFont(ctx, sub, len, Math.min(g.u * 0.034, w * 0.3), 'grotesk', 500);
  ctx.fillText(sub, 0, 0);
  ctx.restore();
}

export function renderMockup(ctx, W, H, o) {
  drawBackground(ctx, W, H, o.bg, o.photo);
  // 夜光关灯：整个场景暗下来，只有唱片在发光
  const dim = 'rgba(3,4,6,0.9)';
  if (o.dark) {
    ctx.fillStyle = dim;
    ctx.fillRect(0, 0, W, H);
  }
  const g = layoutGeom(W, H, o.layout, o.showName);
  g.discs.forEach((d, i) => {
    if (!o.dark) drawDiscShadow(ctx, d.cx, d.cy, d.R, o.disc);
    // 唱片慢慢转（角度由外面传进来）；双碟时两张错开一点角度
    drawDisc(ctx, d.cx, d.cy, d.R, o.getLayer(d.R, i), o.disc, o.flakes, { rotation: (o.rotation || 0) + i * 1.3, light: o.light, dark: o.dark });
  });
  if (g.sleeve) {
    drawSleeve(ctx, g.sleeve, o.cover, W);
    if (o.dark) {
      ctx.fillStyle = 'rgba(3,4,6,0.86)';
      ctx.fillRect(g.sleeve.x, g.sleeve.y, g.sleeve.s, g.sleeve.s);
    }
  }
  if (o.showName) {
    const oo = o.dark ? { ...o, bg: 'black' } : o;
    if (g.side) drawNameSide(ctx, g, oo);
    else drawName(ctx, W, g.nameY, oo, g.u);
  }
  filmGrain(ctx, 0, 0, W, H, 0.16);
}

// 特殊材料和工艺：珠光、金属、夜光、背面蚀刻、动画唱片、液体夹层
import { makeCanvas, TAU, clamp, mulberry32, smoothstep } from './util.js';
import { makeNoise } from './noise.js';
import { hexToRgb, luminance } from './color.js';
import { font, fitFont } from './fonts.js';
import { GEO } from './disc.js';
import { texReady, texPick, texItems, texData } from './tex.js';

// 真实纹理裁成正方形（铺满，不变形），缓存起来
const sqCache = new Map();
function squareTex(item, S) {
  const key = `${item.file}:${S}`;
  if (sqCache.has(key)) return sqCache.get(key);
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const { img } = item;
  const w = img.naturalWidth, h = img.naturalHeight, m = Math.min(w, h);
  x.drawImage(img, (w - m) / 2, (h - m) / 2, m, m, 0, 0, S, S);
  sqCache.set(key, c);
  if (sqCache.size > 8) sqCache.delete(sqCache.keys().next().value);
  return c;
}

let buf1 = null, buf2 = null;
function sized(c, S) {
  if (!c) return makeCanvas(S, S);
  if (c.width !== S) { c.width = S; c.height = S; }
  return c;
}
function fresh(c, S) {
  const x = c.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalCompositeOperation = 'source-over';
  x.globalAlpha = 1;
  x.shadowColor = 'transparent';
  x.clearRect(0, 0, S, S);
  x.translate(S / 2, S / 2);
  return x;
}
const ringPath = (ctx, R, inner) => {
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.996, 0, TAU);
  ctx.arc(0, 0, R * inner, 0, TAU, true);
};

// ---------------- 珠光、金属：顺着压制方向流动的细丝光泽 ----------------
const silkCache = new Map();
function silk(seed, S) {
  const key = `${seed}:${S}`;
  if (silkCache.has(key)) return silkCache.get(key);
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const im = x.createImageData(S, S);
  const d = im.data;
  const { fbm2 } = makeNoise(seed + 901);
  const rand = mulberry32(seed + 902);
  const N1 = 720, N2 = 96;
  const v1 = Float32Array.from({ length: N1 }, rand), v2 = Float32Array.from({ length: N2 }, rand);
  const ln = (v, n, u) => {
    const f = u * n, i = Math.floor(f), t = f - i, s = t * t * (3 - 2 * t);
    return v[((i % n) + n) % n] * (1 - s) + v[(((i + 1) % n) + n) % n] * s;
  };
  const M = 128;
  const cloud = new Float32Array(M * M);
  for (let j = 0; j < M; j++) {
    for (let i = 0; i < M; i++) cloud[j * M + i] = fbm2(((i + 0.5) / M) * 4.4 - 2.2 + 5, ((j + 0.5) / M) * 4.4 - 2.2 - 3, 3);
  }
  const R = S / 2, inner = GEO.label - 0.01;
  for (let y = 0; y < S; y++) {
    const dy = y + 0.5 - R;
    for (let xx = 0; xx < S; xx++) {
      const dx = xx + 0.5 - R;
      const r = Math.sqrt(dx * dx + dy * dy) / R;
      if (r > 1 || r < inner) continue;
      const u = (Math.atan2(dy, dx) - r * 1.4) / TAU;
      const f = 0.6 * ln(v1, N1, u) + 0.4 * ln(v2, N2, u + r * 0.15);
      const cl = smoothstep(-0.35, 0.45, cloud[Math.min(M - 1, ((y / S) * M) | 0) * M + Math.min(M - 1, ((xx / S) * M) | 0)]);
      const k = (y * S + xx) * 4;
      d[k] = d[k + 1] = d[k + 2] = 255;
      d[k + 3] = (0.22 + 0.78 * f * f) * (0.45 + 0.55 * cl) * 255;
    }
  }
  x.putImageData(im, 0, 0);
  silkCache.set(key, c);
  if (silkCache.size > 4) silkCache.delete(silkCache.keys().next().value);
  return c;
}

function lobes(ctx, start, wide) {
  // 对着光的方向一对宽的亮带
  const g = ctx.createConicGradient(start, 0, 0);
  const w = wide ? 1.4 : 1;
  const A = (a) => `rgba(255,255,255,${a})`;
  g.addColorStop(0, A(1)); g.addColorStop(0.06 * w, A(0.6)); g.addColorStop(0.16 * w, A(0));
  g.addColorStop(0.5 - 0.16 * w, A(0)); g.addColorStop(0.5 - 0.06 * w, A(0.6)); g.addColorStop(0.5, A(1));
  g.addColorStop(0.5 + 0.06 * w, A(0.6)); g.addColorStop(0.5 + 0.16 * w, A(0));
  g.addColorStop(1 - 0.16 * w, A(0)); g.addColorStop(1 - 0.06 * w, A(0.6)); g.addColorStop(1, A(1));
  return g;
}

const lighten = (rgb, t) => rgb.map((v) => Math.round(v + (255 - v) * t));
const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

export function drawLuster(ctx, R, rotation, light, disc) {
  if (!ctx.createConicGradient) return;
  const S = Math.max(64, Math.min(1600, Math.ceil(2 * R)));
  const metal = disc.finish === 'metal';
  // 有真实纹理就用：金属用拉丝车削纹、金箔，珠光用真的贝母（保留它本来的变色）
  const real = texReady(metal ? 'metal' : 'pearl') ? texPick(metal ? 'metal' : 'pearl', disc.seed) : null;
  const tex = real ? squareTex(real, Math.min(900, S)) : silk(disc.seed, Math.min(1024, S));
  buf1 = sized(buf1, S);
  const base = disc.material === 'black' ? [52, 52, 58] : hexToRgb(disc.colors.base);
  ctx.save();
  ringPath(ctx, R, GEO.label * 1.01);
  ctx.clip();
  if (metal) {
    // 金属：不反光的角度暗下去，对比很强，像真的电镀
    const g = ctx.createConicGradient(light, 0, 0);
    const K = (a) => `rgba(0,0,0,${a})`;
    g.addColorStop(0, K(0)); g.addColorStop(0.1, K(0.3)); g.addColorStop(0.25, K(0.5)); g.addColorStop(0.4, K(0.3));
    g.addColorStop(0.5, K(0)); g.addColorStop(0.6, K(0.3)); g.addColorStop(0.75, K(0.5)); g.addColorStop(0.9, K(0.3)); g.addColorStop(1, K(0));
    ctx.fillStyle = g;
    ctx.fillRect(-R, -R, 2 * R, 2 * R);
  } else {
    // 珠光：整体蒙一层很淡的乳白光泽
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(-R, -R, 2 * R, 2 * R);
  }
  // 浅色底上「加亮」看不出来，改成用淡彩去染流光（贝母那种粉、绿、蓝的变色）
  const lightBase = !metal && luminance(disc.material === 'black' ? '#333333' : disc.colors.base) > 0.6;
  if (real && metal) {
    // 纹理本身在不反光的地方也隐约看得到
    ctx.save();
    ctx.rotate(rotation);
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = 0.5;
    ctx.drawImage(tex, -R, -R, 2 * R, 2 * R);
    ctx.restore();
  }
  const pearlReal = real && !metal;
  const passes = metal
    ? [[0, rgba(lighten(base, 0.55), 1), 0.95, false, 'screen'], [Math.PI / 2, rgba(lighten(base, 0.25), 1), 0.3, true, 'screen']]
    : pearlReal
      ? [[0, null, lightBase ? 0.5 : 0.6, true, lightBase ? 'multiply' : 'screen'], [0.6, null, lightBase ? 0.35 : 0.4, true, lightBase ? 'multiply' : 'screen'], [0, '#ffffff', 0.45, false, 'screen']]
    : lightBase
      ? [[0, '#f7a8cf', 0.42, true, 'multiply'], [0.6, '#9ee9cf', 0.38, true, 'multiply'], [-0.55, '#aab8ff', 0.36, true, 'multiply'], [0, '#ffffff', 0.55, false, 'screen']]
      : [[0, '#ffe8f1', 0.7, true, 'screen'], [0.55, '#dcfff2', 0.5, true, 'screen'], [-0.5, '#e4e8ff', 0.45, true, 'screen']];
  for (const [off, tint, al, wide, mode] of passes) {
    const b = fresh(buf1, S);
    b.save();
    b.rotate(rotation);
    b.drawImage(tex, -S / 2, -S / 2, S, S);
    b.restore();
    b.globalCompositeOperation = 'destination-in';
    b.fillStyle = lobes(b, light + off, wide);
    b.fillRect(-S / 2, -S / 2, S, S);
    if (tint) {
      b.globalCompositeOperation = 'source-atop';
      b.fillStyle = tint;
      b.fillRect(-S / 2, -S / 2, S, S);
    } else {
      // 真贝母颜色太艳，降一点饱和度，更像珍珠胶
      b.globalCompositeOperation = 'saturation';
      b.globalAlpha = 0.45;
      b.fillStyle = '#808080';
      b.fillRect(-S / 2, -S / 2, S, S);
      b.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = al;
    ctx.drawImage(buf1, -R, -R, 2 * R, 2 * R);
  }
  ctx.restore();
}

// ---------------- 夜光 ----------------
export const GLOW_COLORS = [
  { v: '#7dffa8', label: '经典绿' },
  { v: '#7fd8ff', label: '冰蓝' },
  { v: '#c9a2ff', label: '紫' },
  { v: '#ffb870', label: '橙' },
];

// 开灯时：夜光粉让唱片看起来有一点发白发绿
export function drawGlowDay(ctx, R, disc) {
  ctx.save();
  ringPath(ctx, R, GEO.label * 1.01);
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = rgba(hexToRgb(disc.glowColor || '#7dffa8'), 0.13);
  ctx.fill();
  ctx.restore();
}

// 关灯时：唱片本身几乎看不见，只剩夜光粉发的光，标贴是纸，不发光
export function drawGlowDark(ctx, R, layer, disc, rotation) {
  const col = hexToRgb(disc.glowColor || '#7dffa8');
  const S = Math.max(64, Math.min(1600, Math.ceil(2 * R)));
  buf1 = sized(buf1, S);
  buf2 = sized(buf2, S);
  let b = fresh(buf1, S);
  b.rotate(rotation);
  b.drawImage(layer, -S / 2, -S / 2, S, S);
  b.setTransform(1, 0, 0, 1, 0, 0);
  b.globalCompositeOperation = 'source-atop';
  b.fillStyle = 'rgba(5,7,9,0.9)';
  b.fillRect(0, 0, S, S);
  ctx.drawImage(buf1, -R, -R, 2 * R, 2 * R);

  // 发光的部分：整圈都亮，纹路和流线处有一点明暗
  b = fresh(buf2, S);
  ringPath(b, S / 2, GEO.label * 1.01);
  b.fillStyle = rgba(col, 1);
  b.fill();
  b.globalCompositeOperation = 'destination-out';
  b.globalAlpha = 0.45;
  b.save();
  b.rotate(rotation);
  b.drawImage(silk(disc.seed, Math.min(1024, S)), -S / 2, -S / 2, S, S);
  b.restore();
  // 纹路圈在发光面上也隐约看得到
  if (layer.sheenMask) {
    b.globalAlpha = 0.3;
    b.drawImage(layer.sheenMask, -S / 2, -S / 2, S, S);
  }
  ctx.save();
  ctx.shadowColor = rgba(col, 0.9);
  ctx.shadowBlur = R * 0.14;
  ctx.globalAlpha = 0.74;
  ctx.drawImage(buf2, -R, -R, 2 * R, 2 * R);
  ctx.restore();
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.35;
  ctx.drawImage(buf2, -R, -R, 2 * R, 2 * R);
  ctx.restore();
}

// ---------------- 背面蚀刻：B 面没有音轨，刻着哑光图案 ----------------
export const ETCH_PATTERNS = [
  { v: 'etch_42', label: '穹顶花窗' },
  { v: 'etch_43', label: '曼陀罗' },
  { v: 'etch_41', label: '老铜版画纹' },
  { v: 'etch_44', label: '花卉纹样' },
  { v: 'etch_45', label: '藤蔓花纹' },
  { v: 'etch_46', label: '蕾丝' },
  { v: 'etch_47', label: '几何花砖' },
  { v: 'text', label: '文字环绕' },
];

// 用真实纹样做蚀刻：圆形的直接居中，方形的沿着圆环绕一圈，单个装饰纹样在圆环上重复排
function etchFromTex(item, S, r0, r1) {
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const R = S / 2;
  if (item.mode === 'tile') {
    const { data, dw: w, dh: h } = texData(item);
    const band = r1 - r0;
    const reps = Math.max(3, Math.round((TAU * (r0 + r1) * 0.5) / (band * (w / h))));
    const im = x.createImageData(S, S);
    for (let yy = 0; yy < S; yy++) {
      const dy = yy + 0.5 - R;
      for (let xx = 0; xx < S; xx++) {
        const dx = xx + 0.5 - R;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r < r0 || r > r1) continue;
        const u = ((((Math.atan2(dy, dx) + Math.PI) / TAU) * reps) % 1) * (w - 1);
        const v = ((r - r0) / band) * (h - 1);
        const k = (yy * S + xx) * 4;
        im.data[k] = im.data[k + 1] = im.data[k + 2] = 255;
        im.data[k + 3] = data[(v | 0) * w + (u | 0)] * 255;
      }
    }
    x.putImageData(im, 0, 0);
    return c;
  }
  x.translate(R, R);
  const { img } = item;
  const w = img.naturalWidth, h = img.naturalHeight;
  if (item.mode === 'round') {
    x.drawImage(img, -r1, -r1, 2 * r1, 2 * r1);
  } else {
    const K = 6, mid = (r0 + r1) / 2;
    const bh = (r1 - r0) * 0.92, bw = ((TAU * mid) / K) * 0.92;
    const k = Math.min(bw / w, bh / h);
    for (let i = 0; i < K; i++) {
      x.save();
      x.rotate((i / K) * TAU);
      x.translate(0, -mid);
      x.drawImage(img, (-w * k) / 2, (-h * k) / 2, w * k, h * k);
      x.restore();
    }
  }
  // 灰度 → 透明度：白的地方是刻痕
  x.setTransform(1, 0, 0, 1, 0, 0);
  const im = x.getImageData(0, 0, S, S);
  for (let i = 0; i < im.data.length; i += 4) {
    im.data[i + 3] = (im.data[i] * im.data[i + 3]) / 255;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = 255;
  }
  x.putImageData(im, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  x.beginPath();
  x.arc(R, R, r1, 0, TAU);
  x.arc(R, R, r0, 0, TAU, true);
  x.fill('evenodd');
  return c;
}

// 返回白色图案（不透明的地方 = 被蚀刻成哑光）
export function etchMask(disc, label, S) {
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const R = S / 2;
  const r0 = R * (GEO.label + 0.025), r1 = R * 0.955;
  x.translate(R, R);
  x.beginPath();
  x.arc(0, 0, r1, 0, TAU);
  x.arc(0, 0, r0, 0, TAU, true);
  x.clip();
  x.fillStyle = x.strokeStyle = '#fff';
  let pat = disc.etchPattern || 'etch_42';
  if (pat.startsWith('etch_')) {
    const item = texReady('etch') && texItems('etch').find((it) => it.id === pat);
    if (item) return etchFromTex(item, S, r0, r1);
    pat = 'sun';
  }
  const rand = mulberry32(disc.seed + 515);
  if (pat === 'sun') {
    const n = 48;
    for (let i = 0; i < n; i += 2) {
      const a0 = (i / n) * TAU, a1 = ((i + 1) / n) * TAU;
      x.beginPath();
      x.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
      x.arc(0, 0, r1, a0, a1);
      x.lineTo(Math.cos(a1) * r0, Math.sin(a1) * r0);
      x.closePath();
      x.fill();
    }
    // 光芒中间再刻两圈细线
    x.lineWidth = R * 0.006;
    for (const t of [0.35, 0.68]) {
      x.beginPath();
      x.arc(0, 0, r0 + (r1 - r0) * t, 0, TAU);
      x.stroke();
    }
  } else if (pat === 'geo') {
    const rows = 6;
    for (let k = 0; k < rows; k++) {
      const rr = r0 + ((k + 0.5) / rows) * (r1 - r0);
      const n = Math.round((TAU * rr) / (R * 0.11));
      const sz = (r1 - r0) / rows * 0.42;
      for (let i = 0; i < n; i++) {
        const a = ((i + (k % 2) * 0.5) / n) * TAU;
        x.save();
        x.rotate(a);
        x.translate(rr, 0);
        x.beginPath();
        if (k % 3 === 0) { x.moveTo(sz, 0); x.lineTo(0, sz * 0.8); x.lineTo(-sz, 0); x.lineTo(0, -sz * 0.8); }
        else if (k % 3 === 1) { x.arc(0, 0, sz * 0.55, 0, TAU); }
        else { x.moveTo(sz, 0); x.lineTo(-sz * 0.7, sz * 0.75); x.lineTo(-sz * 0.7, -sz * 0.75); }
        x.closePath();
        x.fill();
        x.restore();
      }
      x.lineWidth = R * 0.004;
      x.beginPath();
      x.arc(0, 0, r0 + (k / rows) * (r1 - r0), 0, TAU);
      x.stroke();
    }
  } else if (pat === 'flower') {
    for (const [rr, n, len, wid] of [[0.5, 12, 0.2, 0.07], [0.68, 18, 0.2, 0.055], [0.85, 24, 0.17, 0.045]]) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + (rr * 7) % 1;
        x.save();
        x.rotate(a);
        x.translate(R * rr, 0);
        x.beginPath();
        x.ellipse(0, 0, R * len * 0.5, R * wid, 0, 0, TAU);
        x.fill();
        x.globalCompositeOperation = 'destination-out';
        x.beginPath();
        x.ellipse(0, 0, R * len * 0.32, R * wid * 0.32, 0, 0, TAU);
        x.fill();
        x.restore();
      }
    }
  } else {
    // 文字环绕：专辑名一圈一圈地刻，方向交替
    const txt = ` ${(label.album || label.artist || 'SIDE B').toUpperCase()}  ✦ `;
    const rows = 5;
    for (let k = 0; k < rows; k++) {
      const rr = r0 + ((k + 0.5) / rows) * (r1 - r0);
      const px = ((r1 - r0) / rows) * 0.62;
      x.font = font(px, 'condensed', 700);
      const w = x.measureText(txt).width / rr;
      const reps = Math.max(1, Math.floor(TAU / w));
      const sp = TAU / reps;
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      let a = rand() * TAU;
      for (let rep = 0; rep < reps; rep++) {
        for (const ch of txt) {
          const cw = x.measureText(ch).width / rr;
          a += (k % 2 ? -1 : 1) * cw / 2 * (sp / w);
          x.save();
          x.rotate(a);
          x.translate(0, -rr);
          if (k % 2) x.rotate(Math.PI);
          x.fillText(ch, 0, 0);
          x.restore();
          a += (k % 2 ? -1 : 1) * cw / 2 * (sp / w);
        }
      }
    }
  }
  return c;
}

// ---------------- 动画唱片：一圈连续的小图，频闪时看起来在动 ----------------
export const ZOE_N = 16;
export const ZOE_ANIMS = [
  { v: 'bloom', label: '开花' },
  { v: 'heart', label: '心跳' },
  { v: 'bounce', label: '弹跳的球' },
  { v: 'star', label: '转动的星' },
];

function heartPath(x, s) {
  x.beginPath();
  x.moveTo(0, s * 0.35);
  x.bezierCurveTo(-s * 0.9, -s * 0.2, -s * 0.45, -s * 0.85, 0, -s * 0.38);
  x.bezierCurveTo(s * 0.45, -s * 0.85, s * 0.9, -s * 0.2, 0, s * 0.35);
  x.closePath();
}

function zoeFrame(x, anim, t, s) {
  // t：0~1 的进度，s：格子大小，往上是 -y（朝唱片外圈）
  const ease = (v) => 0.5 - 0.5 * Math.cos(v * TAU);
  if (anim === 'heart') {
    const k = 0.62 + 0.38 * Math.pow(ease(t * 2 % 1), 1.6);
    heartPath(x, s * 0.9 * k);
    x.fill();
  } else if (anim === 'bounce') {
    const h = Math.abs(Math.sin(t * Math.PI));
    const squash = h < 0.15 ? 1 + (0.15 - h) * 2.2 : 1;
    const ry = s * 0.16 / squash, rx = s * 0.16 * squash;
    x.fillRect(-s * 0.42, s * 0.42, s * 0.84, s * 0.04);
    x.beginPath();
    x.ellipse(0, s * 0.42 - ry - h * s * 0.62, rx, ry, 0, 0, TAU);
    x.fill();
  } else if (anim === 'star') {
    x.save();
    x.rotate(t * TAU / 5);
    const k = 0.8 + 0.2 * ease(t);
    x.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i / 10) * TAU, r = (i % 2 ? 0.2 : 0.46) * s * k;
      if (i) x.lineTo(Math.cos(a) * r, Math.sin(a) * r); else x.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    x.closePath();
    x.fill();
    x.restore();
  } else {
    // 开花：花瓣从无到有张开，再合上
    const open = ease(t);
    const n = 6;
    x.save();
    x.rotate(t * Math.PI / 3);
    for (let i = 0; i < n; i++) {
      x.save();
      x.rotate((i / n) * TAU);
      x.beginPath();
      x.ellipse(0, -s * (0.08 + 0.17 * open), s * (0.06 + 0.06 * open), s * (0.08 + 0.17 * open), 0, 0, TAU);
      x.fill();
      x.restore();
    }
    x.restore();
    x.beginPath();
    x.arc(0, 0, s * 0.07, 0, TAU);
    x.fill();
  }
}

export function drawZoetrope(ctx, R, disc) {
  const base = disc.material === 'black' ? '#141414' : disc.colors.base;
  const lb = luminance(base);
  const pickInk = (cands, wantDark) => cands.find((c) => (wantDark ? luminance(c) < lb - 0.35 : luminance(c) > lb + 0.35));
  const ink = lb > 0.5 ? pickInk([disc.colors.a2, disc.colors.a1], true) || '#1d1b1a' : pickInk([disc.colors.a1, disc.colors.a2], false) || '#f4f1ea';
  const rz = R * 0.69, s = R * 0.17;
  ctx.save();
  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.92;
  for (let i = 0; i < ZOE_N; i++) {
    const a = (i / ZOE_N) * TAU;
    ctx.save();
    ctx.rotate(a);
    ctx.translate(0, -rz);
    zoeFrame(ctx, disc.zoeAnim || 'bloom', i / ZOE_N, s);
    ctx.restore();
  }
  // 内外两圈细线，像印刷的边框
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(0.6, R * 0.003);
  for (const r of [rz - s * 0.62, rz + s * 0.62]) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

// ---------------- 液体夹层：中间是灌了液体和亮片的透明腔，会跟着重力流动 ----------------
export const LIQUID = { chamber: 0.54, label: 0.17, fill: 0.56 };
const liq = { tilt: 0, vel: 0, wave: 0, t: 0, parts: null };

function initParts() {
  const rand = mulberry32(77);
  liq.parts = Array.from({ length: 320 }, () => {
    const a = rand() * TAU, r = Math.sqrt(rand());
    // 亮片是很薄的小片：六边形或不规则的碎片，大小不一，只有少数几片会正好反光
    const sides = rand() < 0.6 ? 6 : 4 + Math.floor(rand() * 3);
    return {
      x: Math.cos(a) * r, y: Math.abs(Math.sin(a) * r), vx: 0, vy: 0,
      s: 0.35 + Math.pow(rand(), 2.2) * 1.6, ph: rand() * TAU, c: rand(), rot: rand() * TAU, sides,
      jag: Array.from({ length: sides }, () => 0.75 + rand() * 0.5), shine: rand() < 0.08,
    };
  });
  liq.bubbles = Array.from({ length: 6 }, () => ({ s: -0.8 + rand() * 1.6, d: 0.01 + rand() * 0.05, r: 0.008 + rand() * 0.016, ph: rand() * TAU }));
}

// 每一帧推进一下：tiltTarget 是重力偏转（鼠标、陀螺仪），omega 是唱片转速
export function stepLiquid(dt, tiltTarget, omega) {
  if (!liq.parts) initParts();
  // 液面像弹簧一样晃到新的角度
  const k = 18, damp = 3.2;
  const acc = (tiltTarget - liq.tilt) * k - liq.vel * damp;
  liq.vel += acc * dt;
  liq.tilt += liq.vel * dt;
  liq.wave = Math.min(1, liq.wave * Math.exp(-dt * 1.5) + Math.abs(acc) * dt * 0.08);
  liq.t += dt;
  const gx = Math.sin(liq.tilt), gy = Math.cos(liq.tilt);
  const h = 1 - 2 * LIQUID.fill;
  const lr = LIQUID.label / LIQUID.chamber;
  for (const p of liq.parts) {
    // 亮片慢慢往下沉，被转动的唱片带着打转，再加一点乱流
    p.vx += (gx * 0.12 - p.y * omega * 0.25 + Math.sin(liq.t * 1.3 + p.ph) * 0.05) * dt;
    p.vy += (gy * 0.12 + p.x * omega * 0.25 + Math.cos(liq.t * 1.1 + p.ph) * 0.05) * dt;
    p.vx *= Math.exp(-dt * 1.8);
    p.vy *= Math.exp(-dt * 1.8);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    // 关在腔里、液面以下、标贴外面
    let r = Math.hypot(p.x, p.y);
    if (r > 0.96) { p.x *= 0.96 / r; p.y *= 0.96 / r; p.vx *= -0.3; p.vy *= -0.3; }
    r = Math.hypot(p.x, p.y);
    if (r < lr + 0.04) { const f = (lr + 0.04) / Math.max(r, 1e-3); p.x *= f; p.y *= f; }
    const depth = p.x * gx + p.y * gy;
    if (depth < h + 0.03) { const dd = h + 0.03 - depth; p.x += gx * dd; p.y += gy * dd; p.vx *= 0.5; p.vy *= 0.5; }
  }
}

export function drawLiquid(ctx, R, disc, light) {
  if (!liq.parts) initParts();
  const rc = R * LIQUID.chamber, rl = R * LIQUID.label;
  const col = hexToRgb(disc.colors.a1);
  const gx = Math.sin(liq.tilt), gy = Math.cos(liq.tilt);
  const h = (1 - 2 * LIQUID.fill) * rc;
  const px = -gy, py = gx;
  const amp = rc * (0.004 + 0.025 * liq.wave);
  // 液面：中间平，碰到腔壁的地方往上爬一点（弯月面），晃的时候有小波纹
  const surf = [];
  const N = 64;
  for (let i = 0; i <= N; i++) {
    const s = -1.05 + (2.1 * i) / N;
    let x = px * s * rc + gx * h, y = py * s * rc + gy * h;
    const dw = Math.min(rc - Math.hypot(x, y), Math.hypot(x, y) - rl);
    const men = rc * 0.03 * Math.exp(-Math.max(0, dw) / (rc * 0.035));
    const wv = Math.sin(s * 7 + liq.t * 2.6) * amp - men;
    surf.push([x + gx * wv, y + gy * wv]);
  }
  const pathSurf = () => surf.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, rc * 0.99, 0, TAU);
  ctx.arc(0, 0, rl * 1.02, 0, TAU, true);
  ctx.clip('evenodd');
  // 空的那部分是透明的：只有很淡的一层，靠近腔壁的地方因为塑料厚一点稍微暗
  const air = ctx.createRadialGradient(0, 0, rl, 0, 0, rc);
  air.addColorStop(0, 'rgba(255,255,255,0.05)');
  air.addColorStop(0.85, 'rgba(255,255,255,0.03)');
  air.addColorStop(1, 'rgba(0,0,0,0.08)');
  ctx.fillStyle = air;
  ctx.fillRect(-rc, -rc, 2 * rc, 2 * rc);

  // 液体：越往下越深、越不透光，靠近液面的一层透光、颜色亮
  ctx.save();
  ctx.beginPath();
  pathSurf();
  ctx.lineTo(px * 1.1 * rc + gx * rc * 1.3, py * 1.1 * rc + gy * rc * 1.3);
  ctx.lineTo(-px * 1.1 * rc + gx * rc * 1.3, -py * 1.1 * rc + gy * rc * 1.3);
  ctx.closePath();
  ctx.clip();
  const depth = ctx.createLinearGradient(gx * h, gy * h, gx * rc, gy * rc);
  depth.addColorStop(0, rgba(lighten(col, 0.18), 0.5));
  depth.addColorStop(0.35, rgba(col, 0.72));
  depth.addColorStop(1, rgba(col.map((v) => Math.round(v * 0.55)), 0.9));
  ctx.fillStyle = depth;
  ctx.fillRect(-rc, -rc, 2 * rc, 2 * rc);
  // 光从液面透下来的那一层亮
  ctx.globalCompositeOperation = 'screen';
  const band = ctx.createLinearGradient(gx * h, gy * h, gx * (h + rc * 0.22), gy * (h + rc * 0.22));
  band.addColorStop(0, rgba(lighten(col, 0.55), 0.35));
  band.addColorStop(1, rgba(lighten(col, 0.55), 0));
  ctx.fillStyle = band;
  ctx.fillRect(-rc, -rc, 2 * rc, 2 * rc);
  ctx.globalCompositeOperation = 'source-over';

  // 亮片：薄薄的小片，大部分是液体颜色里偏亮一点，只有少数几片正好把光反过来
  const unit = Math.max(0.7, R * 0.0045);
  for (const p of liq.parts) {
    const x = p.x * rc, y = p.y * rc;
    const flick = Math.pow(Math.max(0, Math.cos(p.ph + liq.t * 1.6 + light * 3 + p.rot)), 18);
    const sz = unit * p.s;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(p.rot + liq.t * 0.3 * (p.c - 0.5));
    ctx.scale(1, 0.55 + 0.45 * Math.abs(Math.cos(p.ph + liq.t * 0.8)));
    ctx.beginPath();
    for (let k = 0; k < p.sides; k++) {
      const a = (k / p.sides) * TAU;
      const rr = sz * p.jag[k];
      if (k) ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    const base = p.c < 0.55 ? lighten(col, 0.45) : p.c < 0.8 ? [236, 222, 180] : [220, 224, 232];
    ctx.fillStyle = rgba(flick > 0.3 ? [255, 255, 255] : base, 0.35 + 0.45 * p.c + flick * 0.4);
    ctx.fill();
    ctx.restore();
    if (p.shine && flick > 0.5) {
      // 正好反光的那几片：一个很小的十字星
      const L = sz * 4 * flick;
      ctx.strokeStyle = `rgba(255,255,255,${(0.7 * flick).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.6, unit * 0.35);
      ctx.beginPath();
      ctx.moveTo(x - L, y); ctx.lineTo(x + L, y);
      ctx.moveTo(x, y - L); ctx.lineTo(x, y + L);
      ctx.stroke();
    }
  }
  // 贴着液面的几个小气泡
  for (const b of liq.bubbles) {
    const i = Math.round(((b.s + 1.05) / 2.1) * N);
    const [sx, sy] = surf[clamp(i, 0, N)];
    const x = sx + gx * rc * b.d, y = sy + gy * rc * b.d;
    if (Math.hypot(x, y) > rc * 0.95 || Math.hypot(x, y) < rl * 1.1) continue;
    const r = rc * b.r;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = Math.max(0.6, r * 0.25);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.25, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // 液面：上面一条亮线（反光），紧贴下面一条暗线（折射）
  ctx.beginPath();
  pathSurf();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = Math.max(0.8, rc * 0.006);
  ctx.stroke();
  ctx.save();
  ctx.translate(gx * rc * 0.012, gy * rc * 0.012);
  ctx.beginPath();
  pathSurf();
  ctx.strokeStyle = rgba(col.map((v) => Math.round(v * 0.4)), 0.35);
  ctx.lineWidth = Math.max(0.8, rc * 0.008);
  ctx.stroke();
  ctx.restore();
  ctx.restore();

  // 腔体的透明壁：一圈有厚度的透明塑料，朝光那侧亮、背光那侧暗，像玻璃的边
  const wall = (r0, w) => {
    const lx = Math.cos(light), ly = Math.sin(light);
    const g = ctx.createLinearGradient(lx * r0, ly * r0, -lx * r0, -ly * r0);
    g.addColorStop(0, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.25)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.strokeStyle = g;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(0, 0, r0, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = Math.max(0.5, w * 0.15);
    ctx.beginPath();
    ctx.arc(0, 0, r0 - w / 2, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.arc(0, 0, r0 + w / 2, 0, TAU);
    ctx.stroke();
  };
  ctx.save();
  wall(rc * 1.005, Math.max(1.5, R * 0.016));
  wall(rl * 1.02, Math.max(1, R * 0.01));
  ctx.restore();
}

// 封面：照片裁切、滤镜、贴纸、塑封反光和磨痕
// 贴纸统一在 1000×1000 的坐标里画
import { font, fitFont } from './fonts.js';
import { clamp, smoothstep, mulberry32, makeCanvas, TAU, roundRectPath } from './util.js';
import { hexToRgb, contrastText } from './color.js';

export const FILTERS = [
  { v: 'none', label: '原图' },
  { v: 'film', label: '胶片' },
  { v: 'fade', label: '褪色' },
  { v: 'vintage', label: '复古' },
  { v: 'punch', label: '浓郁' },
  { v: 'bw', label: '黑白' },
  { v: 'duo', label: '双色调' },
  { v: 'cool', label: '冷调' },
  { v: 'warm', label: '暖调' },
];

export const STICKERS = {
  title: { zh: '标题文字' },
  hype: { zh: '限定贴纸' },
  pa: { zh: '黑白方标' },
  rpm: { zh: '转速标' },
  badge: { zh: '限量徽章' },
  barcode: { zh: '条码' },
  obi: { zh: '日版腰封' },
  number: { zh: '限量编号' },
};

let uid = 1;
// 恢复保存的作品后，新贴纸的编号要从已有的后面接着排，不然会撞号
export function syncStickerIds(stickers) {
  for (const st of stickers || []) { const n = parseInt(String(st.id).slice(1), 10); if (n >= uid) uid = n + 1; }
}
export function newSticker(type, x = 500, y = 500, props = {}) {
  const defaults = {
    title: { font: 'condensed', color: '#ffffff', upper: true },
    hype: { theme: 'white', color: '#d81e2c' },
    pa: { top: 'PLAY IT', mid: 'LOUD', bottom: 'HANDLE WITH CARE' },
    rpm: { logo: 'VINYL', rpm: '33⅓', cat: 'LP-' + (1000 + Math.floor(Math.random() * 9000)) },
    badge: { n: '500', color: '#ffd400' },
    barcode: { seed: Math.floor(Math.random() * 1e6) },
    obi: { theme: 'white', color: '#c8102e', title: '', sub: '', price: '¥3,300（税込）', cat: 'VMJP-' + (1000 + Math.floor(Math.random() * 9000)), tag: '初回限定盤' },
    number: { n: String(1 + Math.floor(Math.random() * 999)).padStart(4, '0'), total: '1000', style: 'stamp', color: '#1c1c1c' },
  };
  return { id: `s${uid++}`, type, x, y, s: 1, rot: 0, props: { ...defaults[type], ...props } };
}

// ---- 照片 ----
export function photoRect(img, cover, res) {
  const sc = Math.max(res / img.width, res / img.height) * cover.zoom;
  const dw = img.width * sc, dh = img.height * sc;
  const x = clamp((res - dw) / 2 + cover.ox * res, res - dw, 0);
  const y = clamp((res - dh) / 2 + cover.oy * res, res - dh, 0);
  return { x, y, dw, dh };
}

export function clampOffset(img, cover) {
  const sc = Math.max(1000 / img.width, 1000 / img.height) * cover.zoom;
  const mx = (img.width * sc - 1000) / 2 / 1000;
  const my = (img.height * sc - 1000) / 2 / 1000;
  cover.ox = clamp(cover.ox, -mx, mx);
  cover.oy = clamp(cover.oy, -my, my);
}

function applyFilter(ctx, res, cover, duo) {
  const id = ctx.getImageData(0, 0, res, res);
  const d = id.data;
  const f = cover.filter;
  const gr = cover.grain * 46;
  const vg = cover.vignette;
  const rand = mulberry32(1234);
  const D0 = hexToRgb(duo ? duo[0] : '#123a8c');
  const D1 = hexToRgb(duo ? duo[1] : '#f1f4fa');
  for (let y = 0; y < res; y++) {
    const ny = y / res - 0.5;
    for (let x = 0; x < res; x++) {
      const i = (y * res + x) * 4;
      let r = d[i], g = d[i + 1], b = d[i + 2];
      const L = 0.299 * r + 0.587 * g + 0.114 * b;
      switch (f) {
        case 'fade': {
          r = r * 0.8 + 40; g = g * 0.8 + 34; b = b * 0.8 + 30;
          const l2 = 0.299 * r + 0.587 * g + 0.114 * b;
          r = l2 + (r - l2) * 0.82; g = l2 + (g - l2) * 0.82; b = l2 + (b - l2) * 0.82;
          break;
        }
        case 'film': {
          const t = L / 255;
          r = r + (t - 0.5) * 18 + 6;
          g = g + 4 - (1 - t) * 2;
          b = b - (t - 0.5) * 22 + (1 - t) * 8;
          r = 128 + (r - 128) * 1.08; g = 128 + (g - 128) * 1.08; b = 128 + (b - 128) * 1.05;
          break;
        }
        case 'bw': { const v = 128 + (L - 128) * 1.18; r = g = b = v; break; }
        case 'punch': {
          r = L + (r - L) * 1.35; g = L + (g - L) * 1.35; b = L + (b - L) * 1.35;
          r = 128 + (r - 128) * 1.18; g = 128 + (g - 128) * 1.18; b = 128 + (b - 128) * 1.18;
          break;
        }
        case 'cool': r = r * 0.92; g = g * 0.98 + 4; b = b * 1.04 + 16; break;
        case 'warm': r = r * 1.04 + 16; g = g + 6; b = b * 0.9; break;
        case 'vintage': {
          r = r * 0.5 + (L * 1.07 + 22) * 0.5; g = g * 0.5 + (L * 0.95 + 14) * 0.5; b = b * 0.5 + (L * 0.78 + 8) * 0.5;
          r = r * 0.88 + 22; g = g * 0.88 + 18; b = b * 0.88 + 14;
          break;
        }
        case 'duo': {
          let t = L / 255;
          t = t * t * (3 - 2 * t);
          r = D0[0] + (D1[0] - D0[0]) * t; g = D0[1] + (D1[1] - D0[1]) * t; b = D0[2] + (D1[2] - D0[2]) * t;
          break;
        }
        default: break;
      }
      if (vg > 0) {
        const nx = x / res - 0.5;
        const k = 1 - vg * 0.75 * smoothstep(0.45, 1.05, Math.sqrt(nx * nx + ny * ny) * 1.414);
        r *= k; g *= k; b *= k;
      }
      if (gr > 0) { const n = (rand() - 0.5) * gr; r += n; g += n; b += n; }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
  }
  ctx.putImageData(id, 0, 0);
}

export function renderPhoto(img, cover, res, duo) {
  const c = makeCanvas(res, res);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#888';
  ctx.fillRect(0, 0, res, res);
  if (img) {
    const { x, y, dw, dh } = photoRect(img, cover, res);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, x, y, dw, dh);
  }
  if (cover.filter !== 'none' || cover.grain > 0 || cover.vignette > 0) applyFilter(ctx, res, cover, duo);
  return c;
}

// ---- 贴纸 ----
function wrapLines(ctx, text, maxW) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

function ellipsis(ctx, t, maxW) {
  if (ctx.measureText(t).width <= maxW) return t;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

export const vinylName = (v) => {
  let n = (v || 'Limited Vinyl').toUpperCase();
  if (!/VINYL|LP|DISC/.test(n)) n += ' VINYL';
  return n;
};

function drawTitle(ctx, st, info) {
  const p = st.props;
  const up = (s) => (p.upper ? s.toUpperCase() : s);
  const album = up(info.album || '');
  const artist = up(info.artist || '');
  const big = 96, small = 40;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = p.color;
  ctx.font = font(big, p.font, 700);
  const aw = ctx.measureText(album).width;
  ctx.font = font(small, p.font, 500);
  const tw = ctx.measureText(artist).width;
  const w = Math.max(aw, tw, 60), h = big + small + 14;
  ctx.shadowColor = 'rgba(0,0,0,0.22)';
  ctx.shadowBlur = 12;
  ctx.fillText(artist, 0, -h / 2 + small / 2);
  ctx.font = font(big, p.font, 700);
  ctx.fillText(album, 0, h / 2 - big / 2);
  ctx.shadowColor = 'transparent';
  return { w, h };
}

function drawHype(ctx, st, info, vname) {
  const th = st.props.theme;
  const W = 300, pad = 20;
  const bg = th === 'black' ? '#141414' : th === 'color' ? st.props.color : 'rgba(255,255,255,0.95)';
  const fg = th === 'white' ? '#141414' : th === 'color' ? contrastText(st.props.color) : '#ffffff';
  const ac = th === 'white' ? st.props.color : fg;
  ctx.font = font(44, 'condensed', 700);
  const lines = wrapLines(ctx, vinylName(vname), W - pad * 2).slice(0, 3);
  const tracks = (info.tracks || '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 3);
  const H = pad + 32 + lines.length * 44 + 18 + (tracks.length ? 22 + tracks.length * 22 : 0) + pad - 4;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  roundRectPath(ctx, -W / 2, -H / 2, W, H, 16);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const x = -W / 2 + pad;
  let y = -H / 2 + pad;
  ctx.fillStyle = ac;
  ctx.font = font(22, 'grotesk', 800);
  ctx.fillText('LIMITED EDITION', x, y);
  y += 32;
  ctx.fillStyle = fg;
  ctx.font = font(44, 'condensed', 700);
  for (const l of lines) { ctx.fillText(l, x, y); y += 44; }
  y += 8;
  ctx.globalAlpha = 0.25;
  ctx.fillRect(x, y, W - pad * 2, 2);
  ctx.globalAlpha = 1;
  y += 10;
  if (tracks.length) {
    ctx.fillStyle = ac;
    ctx.font = font(15, 'grotesk', 800);
    ctx.fillText('INCLUDES', x, y);
    y += 22;
    ctx.fillStyle = fg;
    ctx.font = font(17, 'grotesk', 500);
    for (const t of tracks) { ctx.fillText(ellipsis(ctx, t.toUpperCase(), W - pad * 2), x, y); y += 22; }
  }
  return { w: W, h: H };
}

function drawPA(ctx, st) {
  const W = 220, H = 132, p = st.props;
  ctx.fillStyle = '#fff';
  ctx.fillRect(-W / 2, -H / 2, W, H);
  ctx.fillStyle = '#000';
  ctx.fillRect(-W / 2 + 6, -H / 2 + 46, W - 12, 46);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#000';
  ctx.strokeRect(-W / 2 + 3, -H / 2 + 3, W - 6, H - 6);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000';
  fitFont(ctx, p.top, W - 26, 34, 'grotesk', 800);
  ctx.fillText(p.top, 0, -H / 2 + 26);
  ctx.fillStyle = '#fff';
  fitFont(ctx, p.mid, W - 26, 42, 'condensed', 700);
  ctx.fillText(p.mid, 0, -H / 2 + 70);
  ctx.fillStyle = '#000';
  fitFont(ctx, p.bottom, W - 30, 22, 'grotesk', 800);
  ctx.fillText(p.bottom, 0, H / 2 - 21);
  return { w: W, h: H };
}

function drawRpm(ctx, st) {
  const p = st.props;
  const W = 320, H = 76, LW = 130;
  ctx.fillStyle = '#111';
  ctx.fillRect(-W / 2, -H / 2, LW, H);
  ctx.fillStyle = '#fff';
  ctx.fillRect(-W / 2 + LW, -H / 2, W - LW, H);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 3;
  ctx.strokeRect(-W / 2 + 1.5, -H / 2 + 1.5, W - 3, H - 3);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  fitFont(ctx, p.logo, LW - 20, 46, 'condensed', 700);
  ctx.fillText(p.logo, -W / 2 + LW / 2, 2);
  ctx.fillStyle = '#111';
  ctx.textAlign = 'left';
  fitFont(ctx, `${p.rpm} RPM`, W - LW - 24, 32, 'grotesk', 800);
  ctx.fillText(`${p.rpm} RPM`, -W / 2 + LW + 14, -12);
  ctx.font = font(17, 'mono', 500);
  ctx.fillText(p.cat, -W / 2 + LW + 14, 20);
  return { w: W, h: H };
}

function drawBadge(ctx, st) {
  const p = st.props;
  const r = 78, n = 28;
  ctx.beginPath();
  for (let i = 0; i <= n * 2; i++) {
    const a = (i / (n * 2)) * TAU;
    const rr = i % 2 ? r * 0.9 : r;
    const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = p.color;
  ctx.shadowColor = 'rgba(0,0,0,0.2)';
  ctx.shadowBlur = 8;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = contrastText(p.color);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(16, 'grotesk', 800);
  ctx.fillText('LIMITED TO', 0, -32);
  fitFont(ctx, p.n, 110, 50, 'condensed', 700);
  ctx.fillText(p.n, 0, 3);
  ctx.font = font(16, 'grotesk', 800);
  ctx.fillText('COPIES', 0, 37);
  return { w: r * 2, h: r * 2 };
}

function drawBarcode(ctx, st) {
  const W = 210, H = 120;
  ctx.fillStyle = '#fff';
  ctx.fillRect(-W / 2, -H / 2, W, H);
  const rand = mulberry32(st.props.seed);
  ctx.fillStyle = '#111';
  let x = -W / 2 + 16;
  while (x < W / 2 - 18) {
    const w = 1.5 + Math.floor(rand() * 3) * 1.5;
    if (rand() > 0.42) ctx.fillRect(x, -H / 2 + 14, w, H - 50);
    x += w + 1.5;
  }
  let digits = '0';
  for (let i = 0; i < 11; i++) digits += Math.floor(rand() * 10);
  ctx.font = font(16, 'mono', 600);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(digits.replace(/(\d)(\d{5})(\d{5})(\d)/, '$1 $2 $3 $4'), 0, H / 2 - 18);
  return { w: W, h: H };
}

// ---- 日版腰封：竖着包在封套左边的一条纸，中文日文竖排，英文转 90 度 ----
const isCJK = (t) => /[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/.test(t);
function vText(ctx, text, cx, top, maxH, px, fam, weight) {
  if (!text) return 0;
  if (isCJK(text)) {
    // 一个字一个字往下排，字太多就缩小
    const chars = [...text];
    const step = Math.min(px * 1.08, maxH / chars.length);
    const size = Math.min(px, step / 1.08);
    ctx.font = font(size, fam, weight);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    chars.forEach((ch, i) => {
      if ('ー－—‐-'.includes(ch)) {
        ctx.save(); ctx.translate(cx, top + step * (i + 0.5)); ctx.rotate(Math.PI / 2); ctx.fillText(ch, 0, 0); ctx.restore();
      } else ctx.fillText(ch, cx, top + step * (i + 0.5));
    });
    return step * chars.length;
  }
  ctx.save();
  ctx.translate(cx, top);
  ctx.rotate(Math.PI / 2);
  fitFont(ctx, text, maxH, px, fam, weight);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const w = Math.min(maxH, ctx.measureText(text).width);
  ctx.fillText(text, 0, 0);
  ctx.restore();
  return w;
}

function drawObi(ctx, st, info) {
  const p = st.props;
  const W = 96, H = 1000;
  const th = p.theme;
  const bg = th === 'black' ? '#151515' : th === 'color' ? p.color : '#f7f4ec';
  const fg = th === 'white' ? '#141414' : contrastText(bg);
  const accent = th === 'white' ? p.color : th === 'black' ? p.color : contrastText(bg);
  // 投在封面上的阴影 + 纸条本身
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.28)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = 4;
  ctx.fillStyle = bg;
  ctx.fillRect(-W / 2, -H / 2, W, H);
  ctx.restore();
  // 顶部色块：初回限定
  const topH = 150;
  ctx.fillStyle = accent;
  ctx.fillRect(-W / 2, -H / 2, W, topH);
  ctx.fillStyle = th === 'white' ? '#ffffff' : bg;
  vText(ctx, p.tag || '', 0, -H / 2 + 16, topH - 30, 30, 'grotesk', 800);
  // 主标题、艺人名
  ctx.fillStyle = fg;
  let y = -H / 2 + topH + 26;
  y += vText(ctx, p.title || info.album || '', 0, y, 430, 46, 'grotesk', 800) + 26;
  ctx.globalAlpha = 0.85;
  y += vText(ctx, p.sub || info.artist || '', 0, y, 240, 28, 'grotesk', 600) + 20;
  ctx.globalAlpha = 1;
  // 底部：编号和价格，两列竖排小字
  ctx.fillStyle = accent;
  ctx.fillRect(-W / 2 + 10, H / 2 - 236, W - 20, 3);
  ctx.fillStyle = fg;
  vText(ctx, p.cat || '', -16, H / 2 - 220, 200, 17, 'mono', 600);
  vText(ctx, p.price || '', 18, H / 2 - 220, 200, 17, 'grotesk', 700);
  // 折痕：靠封面外侧那条边有一道暗线
  const g = ctx.createLinearGradient(-W / 2, 0, -W / 2 + 10, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.22)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-W / 2, -H / 2, 10, H);
  return { w: W, h: H };
}

// ---- 限量编号：印章、烫金、小贴纸三种 ----
function drawNumber(ctx, st) {
  const p = st.props;
  const txt = `No. ${p.n || '0001'}`;
  const tot = p.total ? ` / ${p.total}` : '';
  const style = p.style || 'stamp';
  if (style === 'foil') {
    ctx.font = font(44, 'serif', 700);
    const w = ctx.measureText(txt + tot).width;
    const g = ctx.createLinearGradient(-w / 2, -24, w / 2, 24);
    g.addColorStop(0, '#8a6a22'); g.addColorStop(0.35, '#f6e3a1'); g.addColorStop(0.55, '#c49a3c'); g.addColorStop(0.8, '#fff1bf'); g.addColorStop(1, '#8a6a22');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillText(txt + tot, 1.5, 2);
    ctx.fillStyle = g;
    ctx.fillText(txt + tot, 0, 0);
    return { w: w + 10, h: 56 };
  }
  if (style === 'sticker') {
    ctx.font = font(30, 'grotesk', 800);
    const w = ctx.measureText(txt + tot).width + 40, h = 58;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    roundRectPath(ctx, -w / 2, -h / 2, w, h, 10);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = p.color || '#1c1c1c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt + tot, 0, 1);
    return { w, h };
  }
  // 手盖的印章：墨色不均、边框、略微歪一点
  const c = makeCanvas(420, 110);
  const x = c.getContext('2d');
  x.translate(210, 55);
  x.font = font(40, 'mono', 700);
  const w = Math.min(380, x.measureText(txt + tot).width + 44), h = 76;
  x.strokeStyle = x.fillStyle = p.color || '#1c1c1c';
  x.lineWidth = 4;
  roundRectPath(x, -w / 2, -h / 2, w, h, 8);
  x.stroke();
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(txt + tot, 0, 2);
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalCompositeOperation = 'destination-out';
  const rand = mulberry32(parseInt(p.n, 10) || 7);
  for (let i = 0; i < 900; i++) {
    x.globalAlpha = 0.25 + rand() * 0.6;
    x.fillRect(rand() * 420, rand() * 110, 1 + rand() * 2.5, 1 + rand() * 2.5);
  }
  x.globalAlpha = 0.35;
  x.fillRect(0, 0, 420 * (0.15 + rand() * 0.2), 110);
  ctx.globalAlpha = 0.9;
  ctx.drawImage(c, -210, -55);
  ctx.globalAlpha = 1;
  return { w, h };
}

const DRAW = { title: drawTitle, hype: drawHype, pa: drawPA, rpm: drawRpm, badge: drawBadge, barcode: drawBarcode, obi: drawObi, number: drawNumber };
const boxes = new Map();

function drawWear(ctx) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 26;
  ctx.setLineDash([70, 22, 140, 30, 50, 14]);
  ctx.beginPath();
  ctx.arc(560, 500, 452, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 8;
  ctx.setLineDash([120, 40, 60, 30]);
  ctx.beginPath();
  ctx.arc(560, 500, 425, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawShrink(ctx) {
  ctx.save();
  const g = ctx.createLinearGradient(0, 0, 1000, 1000);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.16, 'rgba(255,255,255,0.18)');
  g.addColorStop(0.23, 'rgba(255,255,255,0.03)');
  g.addColorStop(0.55, 'rgba(255,255,255,0)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.1)');
  g.addColorStop(0.66, 'rgba(255,255,255,0)');
  g.addColorStop(1, 'rgba(255,255,255,0.06)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1000, 1000);
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 3;
  const rand = mulberry32(42);
  for (let i = 0; i < 7; i++) {
    const x0 = rand() * 1000, y0 = rand() * 1000;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(x0 + (rand() - 0.5) * 300, y0 + (rand() - 0.5) * 300, x0 + (rand() - 0.5) * 500, y0 + (rand() - 0.5) * 500);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, 992, 992);
  ctx.restore();
}

export function drawCover(ctx, photo, cover, info, vname, selectedId) {
  ctx.drawImage(photo, 0, 0, 1000, 1000);
  if (cover.wear) drawWear(ctx);
  for (const st of cover.stickers) {
    ctx.save();
    ctx.translate(st.x, st.y);
    ctx.rotate(st.rot);
    ctx.scale(st.s, st.s);
    boxes.set(st.id, DRAW[st.type](ctx, st, info, vname));
    ctx.restore();
  }
  if (cover.shrink) drawShrink(ctx);
  const sel = cover.stickers.find((s) => s.id === selectedId);
  const b = sel && boxes.get(sel.id);
  if (b) {
    ctx.save();
    ctx.translate(sel.x, sel.y);
    ctx.rotate(sel.rot);
    const w = b.w * sel.s + 18, h = b.h * sel.s + 18;
    ctx.setLineDash([12, 8]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ff5a36';
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }
}

export function hitSticker(stickers, x, y) {
  for (let i = stickers.length - 1; i >= 0; i--) {
    const st = stickers[i];
    const b = boxes.get(st.id);
    if (!b) continue;
    const dx = x - st.x, dy = y - st.y;
    const c = Math.cos(-st.rot), s = Math.sin(-st.rot);
    const lx = (dx * c - dy * s) / st.s, ly = (dx * s + dy * c) / st.s;
    if (Math.abs(lx) <= b.w / 2 + 12 && Math.abs(ly) <= b.h / 2 + 12) return st;
  }
  return null;
}

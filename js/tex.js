// 真实纹理素材（Unsplash 上的真实照片处理成的形状图、印章、纹样）
// 按类别按需加载；没加载好之前，各处用程序算的版本顶上
import { makeCanvas, mulberry32, TAU } from './util.js';

const DIR = new URL('../assets/tex/', import.meta.url);
let manifest = null;
const cats = {};
const listeners = new Set();

export function onTexReady(fn) { listeners.add(fn); }

function getManifest() {
  if (!manifest) manifest = fetch(new URL('tex.json', DIR)).then((r) => r.json()).catch(() => ({}));
  return manifest;
}

function loadImg(it) {
  return new Promise((done) => {
    const im = new Image();
    im.onload = () => done({ ...it, img: im });
    im.onerror = () => done(null);
    im.src = new URL(it.file, DIR).href;
  });
}

export function loadTex(cat) {
  if (cats[cat]) return cats[cat].promise;
  const entry = { ready: false, items: [] };
  cats[cat] = entry;
  entry.promise = getManifest()
    .then((m) => Promise.all((m[cat] || []).map(loadImg)))
    .then((arr) => {
      entry.items = arr.filter(Boolean);
      entry.ready = true;
      if (entry.items.length) listeners.forEach((f) => f(cat));
      return entry.items;
    });
  return entry.promise;
}

export const texReady = (cat) => !!(cats[cat] && cats[cat].ready && cats[cat].items.length);
export const texItems = (cat) => (cats[cat] && cats[cat].items) || [];
export const texPick = (cat, seed) => {
  const list = texItems(cat);
  return list.length ? list[Math.abs(seed | 0) % list.length] : null;
};

// 灰度图转成数组（只取红色通道），用来逐点采样
export function texData(item) {
  if (item.data) return item;
  const { img } = item;
  const w = img.naturalWidth, h = img.naturalHeight;
  const c = makeCanvas(w, h);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, w, h).data;
  const data = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) data[i] = d[i * 4] / 255;
  item.data = data;
  item.dw = w;
  item.dh = h;
  return item;
}

// 把唱片上的点 (x, y)（-1~1）映射到纹理上：随机旋转、翻转、缩放、平移，超出边界就镜像
// zoom 越大，花纹越大
export function makeSampler(item, seed, zoom = 1) {
  const { data, dw: w, dh: h } = texData(item);
  const rand = mulberry32(seed);
  const rot = rand() * TAU, c = Math.cos(rot), s = Math.sin(rot);
  const flip = rand() < 0.5 ? -1 : 1;
  const half = (Math.min(w, h) / 2) * zoom * (0.85 + rand() * 0.35);
  const cx = w * (0.35 + rand() * 0.3), cy = h * (0.35 + rand() * 0.3);
  const mirror = (v, n) => {
    const p = 2 * (n - 1);
    v = ((v % p) + p) % p;
    return v > n - 1 ? p - v : v;
  };
  return (x, y) => {
    const u = mirror(cx + (c * x - s * y) * flip * half, w);
    const v = mirror(cy + (s * x + c * y) * half, h);
    const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0;
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const a = data[y0 * w + x0], b = data[y0 * w + x1], cc = data[y1 * w + x0], d = data[y1 * w + x1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (cc * (1 - fx) + d * fx) * fy;
  };
}

// 印章、喷雾上色：白色带透明度的图 → 指定颜色，缓存起来
const tintCache = new Map();
export function tinted(item, color) {
  const key = `${item.file}|${color}`;
  if (tintCache.has(key)) return tintCache.get(key);
  const c = makeCanvas(item.img.naturalWidth, item.img.naturalHeight);
  const x = c.getContext('2d');
  x.drawImage(item.img, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  tintCache.set(key, c);
  if (tintCache.size > 160) tintCache.delete(tintCache.keys().next().value);
  return c;
}

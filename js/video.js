// 做视频：真实唱机照片 + 你设计的唱片在上面转 + 你的歌 + 自动找歌词配字幕，导出竖屏 MP4
// 唱片慢慢转（默认每分钟 6 转，可调），快门开着的时间里转过的角度做成运动模糊
import { SCENES } from './scenes.js';
import { SceneRenderer } from './scene-gl.js';
import { drawDisc } from './disc.js';
import { makeCanvas, clamp, TAU, smoothstep } from './util.js';
import { readTags } from './audio-meta.js';
import { searchLyrics, parseLRC, hasTimes, spreadPlain, toLRC, lineAt, findChorus } from './lyrics.js';
import { toSimplified, looksTraditional } from './t2s.js';
import { Mp4Muxer } from './mp4.js';
import { MOODS, MOOD_NAME, themeColor, autoMood, gradeParams } from './grade.js';
import { hexToRgb, hsl as hslHex } from './color.js';
const hexToRgb01 = (h) => hexToRgb(h).map((v) => v / 255);

const OMEGA = ((100 / 3) / 60) * TAU; // 33⅓ 转每分钟（真实转速）
// 视频里按真实转速转看着太快（30 帧一秒、花纹又密），默认放慢到 18 转左右，可以在面板里调
const FPS = 30;
const OUT_W = 1080, OUT_H = 1920;
const SR = 48000;

export const SUB_STYLES = [
  { v: 'center', label: '一句居中' },
  { v: 'scroll', label: '三行滚动' },
  { v: 'none', label: '不要字幕' },
];
export const SUB_FONTS = [
  { v: 'auto', label: '自动' },
  { v: 'serif', label: '宋体' },
  { v: 'sans', label: '黑体' },
  { v: 'thin', label: '细黑' },
  { v: 'hand', label: '手写' },
  { v: 'script', label: '花体' },
];
const FONT_NAME = Object.fromEntries(SUB_FONTS.map((f) => [f.v, f.label]));
const FONT_STACK = {
  serif: '"Baskerville","Songti SC","STSong","Noto Serif CJK SC","Source Han Serif SC","SimSun",serif',
  sans: '"Helvetica Neue","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif',
  thin: '"Helvetica Neue","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif',
  hand: '"Bradley Hand","Kaiti SC","STKaiti","KaiTi","Segoe Print",cursive',
  script: '"Snell Roundhand","Savoye LET","Kaiti SC","STKaiti","Segoe Script",cursive',
};
// 粗细和大小：花体、手写看着小，放大一点；细黑用细的
const FONT_WEIGHT = { serif: 500, sans: 500, thin: 300, hand: 500, script: 500 };
const FONT_SCALE = { serif: 1, sans: 1, thin: 1, hand: 1.08, script: 1.2 };
// 自动：跟着氛围选字体（参考的几条视频：粉色配花体、奶油配手写、暗调和胶片配衬线、冷白配细黑）
const AUTO_FONT = { tint: 'script', noir: 'serif', cream: 'hand', film: 'serif', cold: 'thin', none: 'sans' };
const RANGES = [
  { v: 'chorus', label: '副歌 30 秒' },
  { v: 'full', label: '整首' },
];

const fmtTime = (s) => {
  s = Math.max(0, s || 0);
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s - m * 60)).padStart(2, '0')}`;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function initVideo(app) {
  const { state, ui, getDiscLayer, getFlakes, getCover, invalidate } = app;
  const V = (state.video = {
    scene: 'amber-case', mood: 'auto', pglow: 'off', bokeh: false, props: [], rpm: 6,
    title: '', artist: '', fileName: '', duration: 0,
    lyricsText: '', lines: [], lyricsMsg: '', offset: 0, simplified: true,
    sub: 'center', subFont: 'auto', subSize: 1, subY: null, showTitle: true, showCover: true,
    range: 'chorus', start: 0, len: 30,
    t: 0, playing: false, rotation: 0,
  });

  const omega = () => (V.rpm / 60) * TAU;

  // ---------- 场景 ----------
  const imgs = {};
  const sceneOf = (k) => SCENES.find((s) => s.key === k) || SCENES[0];
  const loadImg = (s) => imgs[s.key] || (imgs[s.key] = new Promise((done) => {
    const im = new Image();
    im.onload = () => done(im);
    im.onerror = () => done(null);
    im.src = new URL(`../assets/scenes/${s.file}`, import.meta.url).href;
  }));
  let R = null, glFailed = false, shownScene = null, lastCover = null;
  const flat = makeCanvas(1024, 1024);
  function renderer(W, H) {
    if (glFailed) return null;
    try {
      if (!R) R = new SceneRenderer(W, H);
      else if (R.W !== W || R.H !== H) R.resize(W, H);
    } catch (e) {
      console.error(e);
      glFailed = true;
      return null;
    }
    return R;
  }
  async function ensureScene() {
    const s = sceneOf(V.scene);
    const im = await loadImg(s);
    if (!im || !R) return false;
    if (shownScene !== s) { R.setScene(s, im); shownScene = s; lastCover = null; }
    return true;
  }

  // ---------- 一帧 ----------
  // t：歌里的时间（秒），rot：唱片转到的角度；S：平面唱片的分辨率
  function drawScene(ctx, W, H, t, rot, { S = 1024, shutter = 1 / 120, clock = null } = {}) {
    const r = renderer(W, H);
    const s = sceneOf(V.scene);
    if (!r || shownScene !== s) {
      ctx.fillStyle = '#111';
      ctx.fillRect(0, 0, W, H);
      ensureScene().then((ok) => ok && invalidate());
      return;
    }
    if (flat.width !== S) { flat.width = S; flat.height = S; }
    const f = flat.getContext('2d');
    f.setTransform(1, 0, 0, 1, 0, 0);
    f.clearRect(0, 0, S, S);
    drawDisc(f, S / 2, S / 2, (S / 2) * 0.99, getDiscLayer(S), state.disc, getFlakes(), {
      rotation: rot, light: s.discLook?.glare ?? state.light, spin: omega() * shutter, sheen: s.discLook?.sheen ?? 0.45,
    });
    if (V.showCover && s.cover) {
      const cv = getCover(1000);
      if (cv !== lastCover) { r.setCover(cv); lastCover = cv; }
    }
    r.render({ discCanvas: flat, fill: 0.99, cover: V.showCover, time: clock ?? t, spin: rot, post: grade().params, pglow: platterGlow(clock ?? t), overlay: drawProps(W, H, clock ?? t) });
    ctx.drawImage(r.canvas, 0, 0, W, H);
    if (V.bokeh) drawBokeh(ctx, W, H, clock ?? t);
    drawTexts(ctx, W, H, t);
  }

  // ---------- 氛围调色 ----------
  let gradeKey = '', gradeVal = null;
  function grade() {
    const d = state.disc;
    const key = [V.mood, V.scene, V.title, V.artist, V.lines.length, state.photoVer, d.colors.base, d.colors.a1, d.colors.a2, state.info.album, state.info.mood].join('|');
    if (key === gradeKey && gradeVal) return gradeVal;
    const theme = themeColor(state.A, d);
    const text = [V.title, V.artist, state.info.album, state.info.mood, V.lines.slice(0, 30).map((l) => l.text).join(' ')].join(' ');
    const auto = autoMood(state.A, theme, text);
    const mood = V.mood === 'auto' ? auto : V.mood;
    gradeVal = { mood, auto, theme, params: gradeParams(mood, theme, sceneOf(V.scene)) };
    gradeKey = key;
    return gradeVal;
  }

  // ---------- 道具 ----------
  // 位置是道具中心在画面里的位置（0~1），w 是宽度占画面宽的比例；离镜头近的糊得多、暗一点
  const PROPS = [
    { v: 'disco', label: '迪斯科球', file: 'disco.webp', w: 0.3, x: 0.86, y: 0.17, blur: 1.2, bright: 1.0, hang: true, specks: true },
    { v: 'silk', label: '红绸', file: 'silk.webp', w: 1.3, x: 0.62, y: 0.98, blur: 6, bright: 1.05 },
    { v: 'tapers', label: '细蜡烛', file: 'tapers.webp', w: 1.0, x: 0.5, y: 0.99, blur: 3, bright: 1.0, flicker: true },
    { v: 'candles', label: '蜡烛', file: 'candles.webp', w: 0.7, x: 0.2, y: 0.91, blur: 4, bright: 1.3, flicker: true },
    { v: 'orchid', label: '蝴蝶兰', file: 'orchid.webp', w: 0.66, x: 0.95, y: 0.9, blur: 13, bright: 0.82, sway: 1 },
    { v: 'lace', label: '蕾丝花', file: 'lace.webp', w: 1.05, x: 0.08, y: 0.97, blur: 15, bright: 0.82, sway: 1.4 },
  ];
  const propImg = {};
  const loadProp = (p) => propImg[p.v] || (propImg[p.v] = new Promise((done) => {
    const im = new Image();
    im.onload = () => { p.img = im; done(im); invalidate(); };
    im.onerror = () => done(null);
    im.src = new URL(`../assets/props/${p.file}`, import.meta.url).href;
  }));
  const propCache = new Map();
  // 先把道具按画面大小缩好、糊好、调好亮度存起来，每一帧只是贴上去
  function propSprite(p, W) {
    const key = `${p.v}|${W}`;
    if (propCache.has(key)) return propCache.get(key);
    const u = W / 1080, bw = p.w * W, bh = (bw * p.img.naturalHeight) / p.img.naturalWidth, pad = Math.ceil(p.blur * u * 3 + 2);
    const c = makeCanvas(bw + pad * 2, bh + pad * 2);
    const x = c.getContext('2d');
    x.filter = `blur(${(p.blur * u).toFixed(1)}px) brightness(${p.bright})`;
    x.drawImage(p.img, pad, pad, bw, bh);
    const sp = { c, bw, bh, pad };
    propCache.set(key, sp);
    if (propCache.size > 24) propCache.delete(propCache.keys().next().value);
    return sp;
  }
  let overlay = null;
  function drawProps(W, H, t) {
    if (!V.props.length) return null;
    if (!overlay || overlay.width !== W || overlay.height !== H) overlay = makeCanvas(W, H);
    const ctx = overlay.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const u = W / 1080;
    for (const p of PROPS) {
      if (!V.props.includes(p.v)) continue;
      if (!p.img) { loadProp(p); continue; }
      const sp = propSprite(p, W);
      const cx = p.x * W, cy = p.y * H;
      ctx.save();
      if (p.hang) {
        // 吊绳
        ctx.strokeStyle = 'rgba(40,40,40,0.55)';
        ctx.lineWidth = Math.max(1, 1.6 * u);
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, cy - sp.bh / 2 + 2 * u);
        ctx.stroke();
      }
      if (p.sway) {
        // 花被空气带着轻轻晃，以下边为支点
        ctx.translate(cx, cy + sp.bh / 2);
        ctx.rotate((Math.sin(t * 0.55 + p.x * 5) * 0.012 + Math.sin(t * 1.3) * 0.004) * p.sway);
        ctx.translate(-cx, -cy - sp.bh / 2);
      }
      if (p.flicker) ctx.globalAlpha = 0.9 + 0.1 * (Math.sin(t * 9.1 + p.x * 7) * 0.5 + Math.sin(t * 13.7) * 0.5);
      ctx.drawImage(sp.c, cx - sp.bw / 2 - sp.pad, cy - sp.bh / 2 - sp.pad);
      ctx.restore();
      if (p.specks) {
        // 迪斯科球转着，把一个个小光点洒在墙上，慢慢扫过去
        ctx.save();
        let a = 271;
        const rnd = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
        for (let i = 0; i < 42; i++) {
          const ang = rnd() * TAU, dist = 0.15 + rnd() * 0.9;
          const sx = cx + Math.cos(ang + t * 0.12) * dist * W, sy = cy + Math.sin(ang + t * 0.12) * dist * H * 0.6;
          if (sx < 0 || sx > W || sy < 0 || sy > H) continue;
          const r = (3 + rnd() * 5) * u, al = (0.18 + rnd() * 0.25) * (0.6 + 0.4 * Math.sin(t * 3 + i));
          const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
          g.addColorStop(0, `rgba(255,255,255,${al.toFixed(3)})`);
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.fillRect(sx - r, sy - r, 2 * r, 2 * r);
        }
        // 球上几块镜片正好反光
        for (let i = 0; i < 5; i++) {
          const ang = rnd() * TAU, rr = rnd() * 0.42;
          const gx = cx + Math.cos(ang) * rr * sp.bw, gy = cy + Math.sin(ang) * rr * sp.bh;
          const f = Math.pow(Math.max(0, Math.sin(t * 1.7 + i * 2.3)), 8);
          if (f < 0.05) continue;
          const L = 14 * u * f;
          ctx.strokeStyle = `rgba(255,255,255,${(0.85 * f).toFixed(3)})`;
          ctx.lineWidth = 1.5 * u;
          ctx.beginPath();
          ctx.moveTo(gx - L, gy); ctx.lineTo(gx + L, gy);
          ctx.moveTo(gx, gy - L); ctx.lineTo(gx, gy + L);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    return overlay;
  }

  // ---------- 发光唱盘、前景光斑 ----------
  function platterGlow(t) {
    if (V.pglow === 'off') return null;
    const G = grade();
    const col = V.pglow === 'theme' && !G.theme.gray ? hexToRgb01(hslHex(G.theme.h, 0.75, 0.72)) : [1, 0.95, 0.86];
    // 灯有一点点呼吸感，不是死亮
    return { k: 0.85 + 0.05 * Math.sin(t * 1.7), col };
  }
  // 画面整体有多亮（换场景、换氛围才重新量一次）
  let lumaKey = '', lumaVal = 0.4;
  function frameLuma() {
    const key = V.scene + '|' + grade().mood;
    if (key === lumaKey || !R) return lumaVal;
    const c = makeCanvas(16, 16), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(R.canvas, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    lumaVal = s / 256;
    lumaKey = key;
    return lumaVal;
  }
  // 镜头前面离得很近的小灯串：糊成一个个圆形光斑，慢慢漂
  let bokehSeed = null;
  function drawBokeh(ctx, W, H, t) {
    if (!bokehSeed) {
      let a = 977;
      const rnd = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
      bokehSeed = Array.from({ length: 12 }, (_, i) => {
        // 大部分挤在右下角（镜头前一串小灯），左上角零星几个
        const corner = i < 9;
        return {
          x: corner ? 0.55 + rnd() * 0.5 : rnd() * 0.35, y: corner ? 0.78 + rnd() * 0.25 : rnd() * 0.14,
          r: 0.035 + Math.pow(rnd(), 1.4) * 0.075, a: 0.22 + rnd() * 0.3, ph: rnd() * 6.28, sp: 0.15 + rnd() * 0.25, warm: rnd(),
        };
      });
    }
    const dim = 1 - Math.min(1, Math.max(0, (frameLuma() - 0.25) / 0.45)) * 0.75;
    const G = grade();
    const theme = G.theme.gray ? [255, 214, 160] : hexToRgb01(hslHex(G.theme.h, 0.8, 0.7)).map((v) => Math.round(v * 255));
    const warm = [255, 206, 140];
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const b of bokehSeed) {
      const x = (b.x + Math.sin(t * b.sp + b.ph) * 0.012) * W, y = (b.y + Math.cos(t * b.sp * 0.8 + b.ph) * 0.006) * H;
      const r = b.r * W, c = b.warm < 0.55 ? warm : theme;
      const tw = (0.85 + 0.15 * Math.sin(t * 2.1 + b.ph * 3)) * dim;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      // 光斑：中间平、边上略亮一圈、外沿很快消失（镜头光圈的样子）
      g.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},${(b.a * 0.75 * tw).toFixed(3)})`);
      g.addColorStop(0.82, `rgba(${c[0]},${c[1]},${c[2]},${(b.a * 0.95 * tw).toFixed(3)})`);
      g.addColorStop(0.93, `rgba(${c[0]},${c[1]},${c[2]},${(b.a * 0.5 * tw).toFixed(3)})`);
      g.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---------- 字幕 ----------
  function wrap(ctx, text, maxW) {
    const out = [];
    let line = '';
    const tokens = text.match(/[⺀-鿿豈-﫿　-〿＀-￯]|[^\s⺀-鿿豈-﫿　-〿＀-￯]+|\s+/g) || [];
    for (const tk of tokens) {
      const next = line + tk;
      if (ctx.measureText(next.trim()).width > maxW && line.trim()) {
        out.push(line.trim());
        line = tk.trimStart();
      } else line = next;
    }
    if (line.trim()) out.push(line.trim());
    return out;
  }

  function drawTexts(ctx, W, H, t) {
    const u = W / 1080;
    const s = sceneOf(V.scene);
    const fk = V.subFont === 'auto' ? AUTO_FONT[grade().mood] || 'serif' : V.subFont;
    const fam = FONT_STACK[fk] || FONT_STACK.serif, wt = FONT_WEIGHT[fk] || 500, fsc = FONT_SCALE[fk] || 1;
    // 亮的场景（白天窗边）用深色字，暗的场景用白字
    const dark = s.ink === 'dark';
    const ink = (a) => (dark ? `rgba(38,32,28,${a})` : `rgba(255,255,255,${a})`);
    const halo = dark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.6)';
    ctx.save();
    ctx.textBaseline = 'middle';
    // 歌名
    if (V.showTitle && (V.title || V.artist)) {
      // 歌名所在的地方亮就用深色字，跟歌词分开算（有的场景上亮下暗）
      const tDark = (s.titleInk ?? s.ink) === 'dark';
      const ink = (a) => (tDark ? `rgba(38,32,28,${a})` : `rgba(255,255,255,${a})`);
      const halo = tDark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.6)';
      const x0 = 70 * u, y0 = (s.titleY ?? 0.075) * H;
      ctx.textAlign = 'left';
      ctx.shadowColor = halo;
      ctx.shadowBlur = 14 * u;
      ctx.fillStyle = ink(0.94);
      ctx.font = `600 ${52 * u}px ${fam}`;
      const tw = Math.min(W - 140 * u, ctx.measureText(V.title || '').width);
      if (V.title) ctx.fillText(V.title, x0, y0, W - 140 * u);
      if (V.artist) {
        ctx.font = `400 ${28 * u}px ${fam}`;
        ctx.fillStyle = ink(0.7);
        ctx.fillText(V.artist.toUpperCase(), x0 + 2 * u, y0 + 52 * u, W - 140 * u);
      }
      ctx.fillStyle = ink(0.5);
      ctx.fillRect(x0 + 2 * u, y0 + 86 * u, Math.min(tw, 90 * u), 2 * u);
    }
    const lines = V.lines;
    if (V.sub !== 'none' && lines.length) {
      const tt = t + V.offset;
      const i = lineAt(lines, tt);
      const y = (V.subY ?? s.lyrY ?? 0.22) * H;
      ctx.textAlign = 'center';
      const scrim = s.lyrScrim ?? 0.28;
      if (scrim > 0) {
        ctx.save();
        ctx.translate(W / 2, y);
        ctx.scale(1, V.sub === 'scroll' ? 0.42 : 0.2);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, W * 0.5);
        const c = dark ? '255,250,240' : '0,0,0';
        g.addColorStop(0, `rgba(${c},${scrim})`);
        g.addColorStop(0.6, `rgba(${c},${scrim * 0.45})`);
        g.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(-W / 2, -W / 2, W, W);
        ctx.restore();
      }
      if (V.sub === 'center') {
        const cur = i >= 0 ? lines[i] : null;
        if (cur && cur.text) {
          const next = lines[i + 1];
          const end = next ? next.t : cur.t + 8;
          const a = smoothstep(cur.t, cur.t + 0.35, tt) * (1 - smoothstep(end - 0.3, end, tt)) * (tt - cur.t < 12 ? 1 : 0);
          if (a > 0.01) {
            const px = 44 * u * V.subSize;
            ctx.font = `${wt} ${px * fsc}px ${fam}`;
            const rows = wrap(ctx, cur.text, W * 0.84);
            const lh = px * 1.45;
            ctx.globalAlpha = a;
            ctx.shadowColor = halo;
            ctx.shadowBlur = 18 * u;
            ctx.fillStyle = !dark && grade().params.lyric ? grade().params.lyric : ink(1);
            rows.forEach((row, k) => ctx.fillText(row, W / 2, y + (k - (rows.length - 1) / 2) * lh + (1 - a) * 6 * u));
          }
        }
      } else if (V.sub === 'scroll') {
        const px = 34 * u * V.subSize, lh = px * 1.9;
        ctx.font = `${wt} ${px * fsc}px ${fam}`;
        const k = i >= 0 ? smoothstep(lines[i].t, lines[i].t + 0.4, tt) : 1;
        ctx.shadowColor = halo;
        ctx.shadowBlur = 12 * u;
        for (let j = i - 2; j <= i + 2; j++) {
          const l = lines[j];
          if (!l || !l.text) continue;
          const pos = j - i + (1 - k);
          const yy = y + pos * lh;
          const isCur = j === i;
          const fade = Math.max(0, 1 - Math.abs(pos) * 0.62);
          ctx.globalAlpha = (isCur ? 0.45 + 0.55 * k : 0.42) * fade;
          ctx.fillStyle = isCur ? (s.lyrColor || (dark ? '#6b3b1f' : grade().params.lyric || '#ffe7b8')) : ink(1);
          ctx.fillText(l.text, W / 2, yy, W * 0.86);
        }
      }
    }
    ctx.restore();
  }

  // ---------- 预览 ----------
  let audio = null, fileBuf = null, decoded = null;
  const rangeStart = () => (V.range === 'full' ? 0 : V.start);
  const rangeEnd = () => (V.range === 'full' ? V.duration || 30 : Math.min(V.duration || V.start + V.len, V.start + V.len));

  function tick(dt) {
    V.rotation = (V.rotation + dt * omega()) % TAU;
    if (audio && V.playing) {
      V.t = audio.currentTime;
      if (V.t >= rangeEnd() - 0.02) { audio.currentTime = rangeStart(); V.t = rangeStart(); }
      app.syncTime && app.syncTime();
    }
    return true;
  }

  function drawStage(ctx, W, H) {
    // 预览分辨率不用太高，最高 720 宽
    const k = Math.min(1, 720 / W);
    const w = Math.round(W * k), h = Math.round(H * k);
    if (k < 1) {
      prev = prev && prev.width === w && prev.height === h ? prev : makeCanvas(w, h);
      drawScene(prev.getContext('2d'), w, h, V.t, V.rotation, { clock: performance.now() / 1000 });
      ctx.drawImage(prev, 0, 0, W, H);
    } else drawScene(ctx, W, H, V.t, V.rotation, { clock: performance.now() / 1000 });
    if (glFailed) {
      ctx.fillStyle = '#ddd';
      ctx.font = `${14 * (W / 400)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('这个浏览器不支持 WebGL2，换 Chrome 或新版 Safari 试试', W / 2, H / 2);
    }
  }
  let prev = null;

  function play(on) {
    if (!audio) return;
    V.playing = on;
    if (on) {
      if (V.t < rangeStart() || V.t >= rangeEnd() - 0.1) audio.currentTime = rangeStart();
      audio.play().catch(() => { V.playing = false; app.sync(); });
    } else audio.pause();
    app.sync();
  }
  function seek(t) {
    V.t = clamp(t, 0, V.duration || 0);
    if (audio) audio.currentTime = V.t;
    invalidate();
  }

  // ---------- 音乐 ----------
  const audioInput = document.createElement('input');
  audioInput.type = 'file';
  audioInput.accept = 'audio/*,.mp3,.m4a,.aac,.flac,.wav,.ogg';
  audioInput.hidden = true;
  document.body.appendChild(audioInput);
  let audioBlob = null;
  // restore：从保存的作品里恢复，歌名、歌词、起点都用保存的，不重新找
  async function loadAudio(f, name, restore = false) {
    if (audio) { audio.pause(); URL.revokeObjectURL(audio.src); }
    audio = null;
    V.playing = false;
    audioBlob = f;
    if (!f) { fileBuf = null; decoded = null; app.sync(); return; }
    fileBuf = await f.arrayBuffer();
    decoded = null;
    V.fileName = name;
    if (!restore) {
      const tags = readTags(fileBuf, name);
      V.title = tags.title;
      V.artist = tags.artist;
      V.lines = [];
      V.lyricsText = '';
      V.lyricsMsg = '';
    }
    audio = new Audio(URL.createObjectURL(f));
    audio.preload = 'auto';
    audio.addEventListener('loadedmetadata', () => {
      V.duration = audio.duration || 0;
      if (!restore) {
        V.start = Math.max(0, V.duration * 0.35);
        V.t = 0;
      }
      app.sync();
      if (!restore) fetchLyrics();
    });
    audio.addEventListener('ended', () => { V.playing = false; app.sync(); });
    audio.addEventListener('error', () => { V.lyricsMsg = '这首歌浏览器播放不了，换成 mp3 或 m4a 试试'; app.sync(); });
    app.sync();
  }
  audioInput.addEventListener('change', async () => {
    const f = audioInput.files && audioInput.files[0];
    audioInput.value = '';
    if (!f) return;
    await loadAudio(f, f.name);
  });

  async function fetchLyrics() {
    if (!V.title) { V.lyricsMsg = '先填上歌名，再点「自动找歌词」'; app.sync(); return; }
    V.lyricsMsg = '正在找歌词…';
    app.sync();
    let res = null;
    try { res = await searchLyrics({ title: V.title, artist: V.artist, duration: V.duration }); } catch (e) { console.warn(e); }
    if (!res) {
      V.lyricsMsg = '没找到带时间轴的歌词：可以改一下歌名或歌手再找，也可以把歌词贴到下面';
      app.sync();
      return;
    }
    V.lyricsText = res.text;
    V.lines = res.lines;
    const m = res.match;
    const diff = V.duration && m.duration ? Math.abs(m.duration - V.duration) : 0;
    V.lyricsMsg = `找到了：${m.title} · ${m.artist}${res.converted ? '（已转成简体）' : ''}${diff > 4 ? `，但时长差了 ${Math.round(diff)} 秒，可能是别的版本，字幕对不上的话调一下「字幕早晚」` : ''}`;
    V.start = Math.min(findChorus(V.lines, V.duration), Math.max(0, V.duration - V.len));
    app.sync();
    invalidate();
  }

  function setLyricsText(txt) {
    V.lyricsText = txt;
    if (V.simplified && looksTraditional(txt)) txt = toSimplified(txt);
    V.lines = hasTimes(txt) ? parseLRC(txt) : spreadPlain(txt, V.duration || 180);
    invalidate();
  }

  // ---------- 导出 ----------
  let cancel = false;
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.hidden = true;
  modal.innerHTML = `<div class="modal-card video-card">
    <div class="vid-box"><video playsinline controls hidden></video></div>
    <div class="modal-msg"></div>
    <div class="progress" hidden><div class="bar"></div></div>
    <div class="btn-row">
      <a class="btn primary" download hidden>下载视频</a>
      <button class="btn" type="button">取消</button>
    </div></div>`;
  document.body.appendChild(modal);
  const mVideo = modal.querySelector('video'), mMsg = modal.querySelector('.modal-msg');
  const mProg = modal.querySelector('.progress'), mBar = modal.querySelector('.bar');
  const mDl = modal.querySelector('a'), mBtn = modal.querySelector('button');
  let mUrl = null;
  mBtn.onclick = () => {
    cancel = true;
    modal.hidden = true;
    mVideo.pause();
    if (mUrl) { URL.revokeObjectURL(mUrl); mUrl = null; }
  };
  const showProgress = (msg, p) => {
    modal.hidden = false;
    mMsg.textContent = msg;
    mProg.hidden = p == null;
    if (p != null) mBar.style.width = `${(p * 100).toFixed(1)}%`;
  };

  async function pickCodec() {
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.640032', 'avc1.42e028', 'avc1.42e032']) {
      const cfg = { codec, width: OUT_W, height: OUT_H, bitrate: 6_000_000, framerate: FPS, avc: { format: 'avc' } };
      try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch { /* 试下一个 */ }
    }
    return null;
  }
  async function aacOK() {
    if (!('AudioEncoder' in window)) return false;
    try { return (await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: SR, numberOfChannels: 2, bitrate: 192000 })).supported; } catch { return false; }
  }
  async function decodeAudio() {
    if (decoded || !fileBuf) return decoded;
    const ac = new OfflineAudioContext(2, SR, SR);
    decoded = await ac.decodeAudioData(fileBuf.slice(0));
    return decoded;
  }

  // 视频淡入淡出：开头 0.6 秒、结尾 1.5 秒
  const fadeAt = (x, dur) => Math.min(smoothstep(0, 0.6, x), 1 - smoothstep(dur - 1.5, dur, x));

  async function exportVideo() {
    cancel = false;
    play(false);
    mVideo.hidden = true;
    mDl.hidden = true;
    mBtn.textContent = '取消';
    const t0 = audio ? rangeStart() : 0;
    const dur = audio ? Math.max(1, rangeEnd() - t0) : 15;
    showProgress('准备中…', 0);
    await sleep(30);
    await Promise.all(PROPS.filter((p) => V.props.includes(p.v)).map(loadProp));
    const r = renderer(OUT_W, OUT_H);
    if (!r || !(await ensureScene())) { showProgress('这个浏览器做不了视频：不支持 WebGL2，换电脑上的 Chrome 试试'); return; }
    const cfg = 'VideoEncoder' in window ? await pickCodec() : null;
    const aac = await aacOK();
    let buf = null;
    try { buf = audio ? await decodeAudio() : null; } catch (e) { console.warn(e); }
    if (audio && !buf) { showProgress('这首歌解码失败，换成 mp3 或 m4a 再试'); return; }
    try {
      if (cfg && (aac || !buf)) await exportWebCodecs(cfg, t0, dur, buf);
      else await exportRealtime(t0, dur, buf);
    } catch (e) {
      console.error(e);
      if (!cancel) showProgress(`出错了：${e.message || e}`);
    } finally {
      renderer(...previewSize());
      lastCover = null;
      shownScene = null;
      ensureScene().then(() => invalidate());
    }
  }
  const previewSize = () => [prev?.width || 540, prev?.height || 960];

  async function exportWebCodecs(cfg, t0, dur, buf) {
    const out = makeCanvas(OUT_W, OUT_H);
    const ctx = out.getContext('2d');
    const mux = new Mp4Muxer({ width: OUT_W, height: OUT_H, fps: FPS, sampleRate: buf ? SR : 0, channels: 2 });
    let err = null;
    const venc = new VideoEncoder({ output: (c, m) => mux.addVideo(c, m), error: (e) => { err = e; } });
    venc.configure(cfg);
    const N = Math.round(dur * FPS);
    const started = performance.now();
    for (let i = 0; i < N; i++) {
      if (cancel) { venc.close(); return; }
      if (err) throw err;
      const x = i / FPS;
      drawScene(ctx, OUT_W, OUT_H, t0 + x, x * omega(), { S: 1536, shutter: 1 / (2 * FPS), clock: x });
      const a = fadeAt(x, dur);
      if (a < 1) { ctx.fillStyle = `rgba(0,0,0,${(1 - a).toFixed(3)})`; ctx.fillRect(0, 0, OUT_W, OUT_H); }
      const vf = new VideoFrame(out, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      venc.encode(vf, { keyFrame: i % (FPS * 2) === 0 });
      vf.close();
      while (venc.encodeQueueSize > 4) await sleep(2);
      if (i % 6 === 0) {
        const el = (performance.now() - started) / 1000;
        const left = i > 10 ? (el / i) * (N - i) : 0;
        showProgress(`正在生成视频 ${Math.round((i / N) * 100)}%${left > 3 ? `，还要大约 ${fmtTime(left)}` : ''}（别切到别的页面）`, i / N);
        await sleep(0);
      }
    }
    await venc.flush();
    venc.close();
    if (buf) {
      showProgress('正在处理声音…', 1);
      const aenc = new AudioEncoder({ output: (c, m) => mux.addAudio(c, m), error: (e) => { err = e; } });
      aenc.configure({ codec: 'mp4a.40.2', sampleRate: SR, numberOfChannels: 2, bitrate: 192000 });
      const from = Math.round(t0 * SR), n = Math.round(dur * SR);
      const L = buf.getChannelData(0), Rr = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
      const step = 4096;
      for (let off = 0; off < n; off += step) {
        const len = Math.min(step, n - off);
        const data = new Float32Array(len * 2);
        for (let j = 0; j < len; j++) {
          const g = fadeAt((off + j) / SR, dur);
          const k = from + off + j;
          data[j] = (L[k] || 0) * g;
          data[len + j] = (Rr[k] || 0) * g;
        }
        const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: len, numberOfChannels: 2, timestamp: Math.round((off / SR) * 1e6), data });
        aenc.encode(ad);
        ad.close();
        if (err) throw err;
      }
      await aenc.flush();
      aenc.close();
    }
    if (err) throw err;
    finish(mux.finalize(), 'mp4');
  }

  // 没有 WebCodecs 的浏览器：边播边录，跟歌一样长
  async function exportRealtime(t0, dur, buf) {
    const out = makeCanvas(OUT_W, OUT_H);
    const ctx = out.getContext('2d');
    const stream = out.captureStream(FPS);
    const ac = new AudioContext({ sampleRate: SR });
    let src = null;
    if (buf) {
      src = ac.createBufferSource();
      src.buffer = buf;
      const gain = ac.createGain();
      const dest = ac.createMediaStreamDestination();
      src.connect(gain).connect(dest);
      gain.gain.setValueAtTime(0, ac.currentTime);
      gain.gain.linearRampToValueAtTime(1, ac.currentTime + 0.6);
      gain.gain.setValueAtTime(1, ac.currentTime + Math.max(0.7, dur - 1.5));
      gain.gain.linearRampToValueAtTime(0, ac.currentTime + dur);
      dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
    }
    const types = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
    const type = types.find((x) => MediaRecorder.isTypeSupported(x)) || '';
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    const parts = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const done = new Promise((r) => { rec.onstop = r; });
    rec.start(1000);
    const start = ac.currentTime + 0.05;
    if (src) src.start(start, t0, dur);
    for (;;) {
      if (cancel) break;
      const x = ac.currentTime - start;
      if (x >= dur) break;
      drawScene(ctx, OUT_W, OUT_H, t0 + Math.max(0, x), Math.max(0, x) * omega(), { S: 1024, shutter: 1 / (2 * FPS), clock: Math.max(0, x) });
      const a = fadeAt(Math.max(0, x), dur);
      if (a < 1) { ctx.fillStyle = `rgba(0,0,0,${(1 - a).toFixed(3)})`; ctx.fillRect(0, 0, OUT_W, OUT_H); }
      showProgress(`正在录制 ${fmtTime(x)} / ${fmtTime(dur)}（这个浏览器只能边播边录，别切到别的页面）`, x / dur);
      await new Promise((r) => requestAnimationFrame(r));
    }
    rec.stop();
    await done;
    ac.close();
    if (cancel) return;
    finish(new Blob(parts, { type: type.split(';')[0] || 'video/webm' }), type.includes('mp4') ? 'mp4' : 'webm');
  }

  function finish(blob, ext) {
    if (mUrl) URL.revokeObjectURL(mUrl);
    mUrl = URL.createObjectURL(blob);
    mVideo.src = mUrl;
    mVideo.hidden = false;
    mDl.href = mUrl;
    mDl.download = `${(V.title || 'vinyl').replace(/[\\/:*?"<>|]/g, '')}.${ext}`;
    mDl.hidden = false;
    mBtn.textContent = '关闭';
    showProgress(`做好了，${(blob.size / 1048576).toFixed(1)} MB，竖屏 1080×1920${ext === 'webm' ? '（这个浏览器只能导出 webm，发小红书前可以用剪映转一下）' : ''}`);
  }

  // ---------- 面板 ----------
  function build(root) {
    const { section, hint, label, btn, chips, slider, toggle, field, onSync, el } = ui;
    const s0 = section(root, '场景', '真实拍摄的唱机照片，你设计的唱片会贴上去慢慢转，封面立在旁边');
    const grid = el('div', 'scene-grid');
    s0.appendChild(grid);
    for (const sc of SCENES) {
      const b = el('button', 'scene-card');
      b.type = 'button';
      b.innerHTML = `<img alt="" loading="lazy" src="${new URL(`../assets/scenes/${sc.file}`, import.meta.url).href}"><span>${sc.name}</span>`;
      b.onclick = () => { V.scene = sc.key; V.subY = null; app.sync(); invalidate(); };
      grid.appendChild(b);
      onSync(() => b.classList.toggle('on', V.scene === sc.key));
    }
    toggle(s0, '放上封面', () => V.showCover, (v) => { V.showCover = v; invalidate(); });
    slider(s0, '转速', 2, 33, 1, () => V.rpm, (v) => { V.rpm = v; invalidate(); }, (v) => `${Math.round(v)} 转`);
    hint(s0, '默认每分钟 6 转，大约 10 秒转一圈；想快一点往右拖，真实唱片是 33 转');
    const sm = section(root, '氛围', '整个画面按你的封面颜色和这首歌的情绪调光、调色，跟唱片配成一套');
    chips(sm, MOODS, () => V.mood, (v) => { V.mood = v; app.sync(); invalidate(); });
    const mh = hint(sm, '');
    label(sm, '发光唱盘');
    chips(sm, [{ v: 'off', label: '不发光' }, { v: 'white', label: '白光' }, { v: 'theme', label: '主题色光' }], () => V.pglow, (v) => { V.pglow = v; app.sync(); invalidate(); });
    hint(sm, '唱盘里装了灯，半透明、透明的唱片会被从下面照亮，颜料透出自己的颜色；黑胶和实色的只在边上溢出一圈光');
    toggle(sm, '镜头前的小灯光斑', () => V.bokeh, (v) => { V.bokeh = v; invalidate(); });
    label(sm, '道具（可以多选）');
    chips(sm, PROPS.map((p) => ({ v: p.v, label: p.label })), (v) => V.props.includes(v), (v) => {
      V.props = V.props.includes(v) ? V.props.filter((x) => x !== v) : [...V.props, v];
      const p = PROPS.find((x) => x.v === v);
      if (p) loadProp(p);
      app.sync(); invalidate();
    }, true);
    hint(sm, '道具摆在画面边上，离镜头近的会糊一点，跟着「氛围」一起调色；花会轻轻晃，烛火会跳，迪斯科球会往墙上洒光点');
    onSync(() => {
      const g = grade();
      mh.textContent = V.mood === 'auto' ? `自动选了「${MOOD_NAME[g.auto]}」：看的是封面颜色、歌名和歌词，换歌、换封面会重新选` : '';
    });

    const s1 = section(root, '音乐', '用你自己的歌：mp3、m4a 都行，只在你的浏览器里处理，不会上传');
    btn(s1, '选一首歌', () => audioInput.click(), 'btn primary wide');
    const info = hint(s1, '');
    onSync(() => { info.textContent = V.fileName ? `${V.fileName} · ${fmtTime(V.duration)}` : '还没选歌，先选一首'; });
    field(s1, '歌名', () => V.title, (v) => { V.title = v; invalidate(); }, { placeholder: '歌名' });
    field(s1, '歌手', () => V.artist, (v) => { V.artist = v; invalidate(); }, { placeholder: '歌手' });
    const row = el('div', 'btn-row');
    s1.appendChild(row);
    const pb = btn(row, '试听', () => play(!V.playing));
    onSync(() => { pb.textContent = V.playing ? '暂停' : '试听'; pb.disabled = !audio; });
    const ts = slider(s1, '进度', 0, 1, 0.001, () => (V.duration ? V.t / V.duration : 0), (v) => seek(v * V.duration), () => fmtTime(V.t));
    app.syncTime = () => {
      const inp = ts.querySelector('input'), out = ts.querySelector('.sl-val');
      if (document.activeElement !== inp) inp.value = V.duration ? V.t / V.duration : 0;
      out.textContent = fmtTime(V.t);
    };

    const s2 = section(root, '歌词', '按歌名和歌手去 LRCLIB 开放歌词库找带时间轴的歌词，繁体自动转简体');
    btn(s2, '自动找歌词', () => fetchLyrics(), 'btn wide');
    const msg = hint(s2, '');
    onSync(() => { msg.textContent = V.lyricsMsg || (V.lines.length ? `${V.lines.length} 句` : ''); });
    const ta = field(s2, '', () => V.lyricsText, (v) => setLyricsText(v), { multiline: true, placeholder: '也可以自己贴歌词：带 [00:12.34] 时间的最好；没有时间的话会先均匀铺开' });
    ta.rows = 6;
    slider(s2, '字幕早晚', -3, 3, 0.05, () => -V.offset, (v) => { V.offset = -v; invalidate(); }, (v) => (Math.abs(v) < 0.03 ? '对齐' : `${v > 0 ? '晚' : '早'} ${Math.abs(v).toFixed(1)}s`));

    const s3 = section(root, '字幕样式');
    chips(s3, SUB_STYLES, () => V.sub, (v) => { V.sub = v; app.sync(); invalidate(); });
    chips(s3, SUB_FONTS, () => V.subFont, (v) => { V.subFont = v; app.sync(); invalidate(); });
    const fh = hint(s3, '');
    onSync(() => { fh.textContent = V.subFont === 'auto' ? `自动选了「${FONT_NAME[AUTO_FONT[grade().mood]] || '宋体'}」：跟着上面的「氛围」走，换氛围字体也会跟着换` : ''; });
    slider(s3, '大小', 0.6, 1.6, 0.01, () => V.subSize, (v) => { V.subSize = v; invalidate(); });
    slider(s3, '位置', 0.05, 0.95, 0.005, () => V.subY ?? sceneOf(V.scene).lyrY ?? 0.22, (v) => { V.subY = v; invalidate(); }, (v) => (v < 0.35 ? '偏上' : v > 0.65 ? '偏下' : '中间'));
    toggle(s3, '左上角写歌名', () => V.showTitle, (v) => { V.showTitle = v; invalidate(); });

    const s4 = section(root, '导出', '竖屏 1080×1920，30 帧，带声音的 MP4，可以直接发小红书、抖音');
    chips(s4, RANGES, () => V.range, (v) => { V.range = v; app.sync(); });
    const st = slider(s4, '从哪开始', 0, 1, 0.001, () => (V.duration ? V.start / V.duration : 0), (v) => { V.start = v * V.duration; seek(V.start); app.sync(); }, () => fmtTime(V.start));
    onSync(() => { st.hidden = V.range !== 'chorus'; });
    btn(s4, '导出视频', () => exportVideo(), 'btn primary wide');
    const eh = hint(s4, '');
    onSync(() => {
      const d = audio ? rangeEnd() - rangeStart() : 15;
      eh.textContent = !audio
        ? '还没选歌：会导出 15 秒没有声音的视频'
        : `${fmtTime(rangeStart())} 到 ${fmtTime(rangeEnd())}，共 ${fmtTime(d)}；电脑上大约要 ${fmtTime(d * 1.2)} 生成，手机会慢一些`;
    });
  }

  // 离开视频页时把试听停掉，不然切到别的页面歌还在后台响
  const pause = () => { if (V.playing) play(false); };
  // 保存作品时要存的设置（播放进度、正在播放这些不存）
  const KEEP = ['scene', 'mood', 'pglow', 'bokeh', 'props', 'rpm', 'title', 'artist', 'fileName', 'duration', 'lyricsText', 'lines', 'offset', 'simplified', 'sub', 'subFont', 'subSize', 'subY', 'showTitle', 'showCover', 'range', 'start', 'len'];
  const DEFAULTS = Object.fromEntries(KEEP.map((k) => [k, JSON.parse(JSON.stringify(V[k]))]));
  const getSettings = () => Object.fromEntries(KEEP.map((k) => [k, V[k]]));
  async function restore(settings, blob, name) {
    Object.assign(V, JSON.parse(JSON.stringify(DEFAULTS)), settings || {});
    V.t = V.start || 0;
    V.lyricsMsg = '';
    await loadAudio(blob || null, name || '', true);
    invalidate();
  }
  const getAudio = () => audioBlob;
  return { build, drawStage, tick, V, pause, getSettings, restore, getAudio };
}

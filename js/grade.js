// 氛围调色：参考小红书上做得好的黑胶试听视频，整个画面按专辑的颜色和情绪来调
// - 主题色：整张画面染上专辑的颜色（比如 thank u next 整片粉，连白窗帘都是粉的）
// - 暗调：压暗、黑色更沉，只留主题色，四周暗角（比如 One Of The Girls 的红黑）
// - 奶油：暖白、低对比、发灰发柔（比如 the cure 的奶油色）
// - 胶片：暗部偏青、亮部偏暖、颗粒多
// - 冷白：清透、偏冷、颜色淡
// 「自动」按歌名、歌词、封面颜色挑一个
import { hexToRgb, hexToHsl, hsl } from './color.js';

export const MOODS = [
  { v: 'auto', label: '自动' },
  { v: 'tint', label: '主题色' },
  { v: 'noir', label: '暗调' },
  { v: 'cream', label: '奶油' },
  { v: 'film', label: '胶片' },
  { v: 'cold', label: '冷白' },
  { v: 'none', label: '原片' },
];
export const MOOD_NAME = Object.fromEntries(MOODS.map((m) => [m.v, m.label]));

const KW = {
  noir: ['夜', '黑', '暗', '血', '罪', '欲', '危险', '地狱', '午夜', '深夜', '红', 'night', 'dark', 'black', 'blood', 'sin', 'devil', 'idol', 'girls', 'midnight', 'danger', 'kill', 'vampire', 'red', 'fire', 'sex'],
  tint: ['粉', '甜', '恋', '爱', '梦', '少女', '糖', '紫', '蓝', '星', '海', 'pink', 'love', 'dream', 'sweet', 'candy', 'girl', 'baby', 'kiss', 'heart', 'thank', 'purple', 'star', 'sky', 'ocean'],
  cream: ['咖啡', '早', '阳光', '晴', '夏', '午后', '温柔', '牛奶', '奶', '家', 'coffee', 'espresso', 'latte', 'morning', 'sun', 'summer', 'cure', 'home', 'cream', 'milk', 'honey', 'golden'],
  film: ['复古', '旧', '回忆', '童年', '秋', '老', '时光', '从前', 'vintage', 'old', 'memory', 'yesterday', 'autumn', 'retro', 'nostalgia'],
  cold: ['雨', '冬', '雪', '孤独', '冷', '离开', '伤', '眼泪', 'rain', 'winter', 'snow', 'cold', 'lonely', 'tears', 'sad', 'blue', 'goodbye', 'ice'],
};

const rgb01 = (hex) => hexToRgb(hex).map((v) => v / 255);
const mixRGB = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// 主题色：优先用封面照片里最鲜明的颜色，太灰就用唱片的颜色
export function themeColor(A, disc) {
  const cands = [];
  if (A && A.vivid) cands.push({ h: A.vivid.h, s: A.vivid.s, w: 1.2 });
  if (disc) {
    for (const k of ['base', 'a1', 'a2']) {
      const [h, s, l] = hexToHsl(disc.colors[k]);
      if (l > 0.12 && l < 0.9) cands.push({ h, s, w: k === 'base' ? 1 : 0.8 });
    }
  }
  cands.sort((a, b) => b.s * b.w - a.s * a.w);
  const c = cands[0];
  if (!c || c.s < 0.18) return { hex: '#c9c4bc', h: 30, s: 0.08, gray: true };
  return { hex: hsl(c.h, Math.min(0.85, Math.max(0.5, c.s)), 0.55), h: c.h, s: c.s, gray: false };
}

// 自动挑氛围：先看歌名、歌手、歌词里的词，再看封面的颜色
export function autoMood(A, theme, text) {
  const t = String(text || '').toLowerCase();
  const score = { noir: 0, tint: 0, cream: 0, film: 0, cold: 0 };
  for (const [m, words] of Object.entries(KW)) for (const w of words) if (t.includes(w)) score[m] += 1;
  if (A) {
    if (A.dark > 0.35) score.noir += 1.5;
    if (A.red > 0.15 && A.dark > 0.2) score.noir += 1;
    if (A.pink > 0.15 || (!theme.gray && theme.s > 0.45 && A.avgL > 0.4)) score.tint += 1.2;
    if (A.warm > 0.2 && A.avgL > 0.5) score.cream += 1;
    if (A.mono) score.cold += 0.8, score.film += 0.6;
    if (A.blue > 0.25) score.cold += 0.5, score.tint += 0.5;
  }
  if (theme.gray) score.tint -= 2;
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0.4 ? best[0] : 'film';
}

// 把氛围变成画面后期的参数（给 scene-gl 的 post 用）
export function gradeParams(mood, theme, scene) {
  const T = rgb01(theme.hex);
  const th = ((theme.h % 360) + 360) % 360 / 360;
  const pastel = mixRGB(T, [1, 1, 1], 0.55);
  const deep = mixRGB(T, [0, 0, 0], 0.35);
  const norm = (c) => { const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114; return c.map((v) => v / Math.max(l, 0.05)); };
  // 灯从画面亮的那一侧来；场景里有标好的灯就用它
  const glowAt = scene?.glowAt || [0.18, 0.12];
  switch (mood) {
    case 'tint':
      return {
        theme: T, themeHue: th, wash: theme.gray ? 0 : 0.62, isolate: 0.55,
        shTint: norm(deep).map((v) => 0.7 + v * 0.3), hiTint: norm(pastel).map((v) => 0.75 + v * 0.25), split: 0.7,
        exposure: 1.04, contrast: 0.94, lift: 0.9, sat: 1.15, bloom: 0.75, vig: 0.25,
        glow: [...glowAt, 0.6, 0.35], glowCol: pastel, lyric: theme.gray ? null : hsl(theme.h, 0.7, 0.86),
      };
    case 'noir':
      return {
        theme: T, themeHue: th, wash: 0.2, isolate: theme.gray ? 0.95 : 0.88,
        shTint: [0.9, 0.86, 0.92], hiTint: norm(pastel).map((v) => 0.75 + v * 0.25), split: 0.55,
        exposure: 0.68, contrast: 1.3, crush: 0.06, sat: 1.25, bloom: 0.7, vig: 0.8,
        glow: [...glowAt, 0.5, 0.45], glowCol: T, lyric: theme.gray ? null : hsl(theme.h, 0.8, 0.72),
      };
    case 'cream':
      return {
        theme: T, themeHue: th, wash: 0.08, isolate: 0,
        shTint: [1.08, 0.94, 0.8], hiTint: [1.1, 1.02, 0.86], split: 0.85,
        exposure: 1.12, contrast: 0.8, lift: 1.6, sat: 0.72, warm: 0.7, bloom: 0.65, vig: 0.12,
        glow: [...glowAt, 0.75, 0.3], glowCol: [1, 0.86, 0.66], lyric: '#fff3e0',
      };
    case 'film':
      return {
        theme: T, themeHue: th, wash: 0, isolate: 0.1,
        shTint: [0.78, 0.98, 1.0], hiTint: [1.12, 1.0, 0.82], split: 0.85,
        exposure: 0.96, contrast: 1.12, lift: 1.3, sat: 0.78, grain: 0.075, bloom: 0.45, vig: 0.4,
        lyric: '#f4ead8',
      };
    case 'cold':
      return {
        theme: T, themeHue: th, wash: 0.05, isolate: 0.2,
        shTint: [0.8, 0.92, 1.12], hiTint: [0.92, 0.98, 1.08], split: 0.85,
        exposure: 1.08, contrast: 0.9, lift: 1.0, sat: 0.6, bloom: 0.55, vig: 0.2,
        lyric: '#eef4ff',
      };
    default:
      return {};
  }
}

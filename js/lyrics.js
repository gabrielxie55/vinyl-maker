// 歌词：从 LRCLIB（免费、开放的歌词库）按歌名和歌手找带时间轴的歌词，也可以自己贴
import { toSimplified, looksTraditional } from './t2s.js';

// LRC 格式：[01:23.45]这一句；一行可以有多个时间；[offset:+200] 整体偏移（毫秒）
export function parseLRC(text) {
  const out = [];
  let offset = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const off = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) { offset = parseInt(off[1], 10) / 1000; continue; }
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const line = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) out.push({ t: parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(':', '.')), text: line });
  }
  out.sort((a, b) => a.t - b.t);
  if (offset) out.forEach((l) => { l.t = Math.max(0, l.t - offset); });
  return out;
}

export const hasTimes = (text) => /\[\d{1,3}:\d{1,2}([.:]\d{1,3})?\]/.test(text || '');

// 没有时间轴的歌词：先均匀铺开，用户自己再对
export function spreadPlain(text, duration) {
  const lines = String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return [];
  const start = Math.min(12, duration * 0.08), end = duration * 0.95;
  const step = (end - start) / lines.length;
  return lines.map((l, i) => ({ t: start + i * step, text: l }));
}

export function toLRC(lines) {
  const f = (t) => {
    const m = Math.floor(t / 60), s = t - m * 60;
    return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
  };
  return lines.map((l) => `[${f(l.t)}]${l.text}`).join('\n');
}

// 当前时间唱到哪一句（下标），还没开始唱返回 -1
export function lineAt(lines, t) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[\s'’"“”.,!?！？，。、（）()\-–—_~·]/g, '');

// 找副歌：重复次数最多的那几句第一次连着出现的地方（跳过开头），往前留一秒
export function findChorus(lines, duration) {
  const count = new Map();
  lines.forEach((l) => { const k = norm(l.text); if (k.length >= 3) count.set(k, (count.get(k) || 0) + 1); });
  let best = -1, bestScore = 0;
  lines.forEach((l, i) => {
    if (l.t < Math.max(15, duration * 0.15)) return;
    let score = 0;
    for (let j = i; j < lines.length && lines[j].t < l.t + 25; j++) score += Math.max(0, (count.get(norm(lines[j].text)) || 1) - 1);
    if (score > bestScore) { bestScore = score; best = i; }
  });
  if (best >= 0 && bestScore >= 2) return Math.max(0, lines[best].t - 1);
  return Math.max(0, duration * 0.35);
}

async function lrclib(params) {
  const q = new URLSearchParams(params).toString();
  const r = await fetch(`https://lrclib.net/api/search?${q}`);
  if (!r.ok) throw new Error(`lrclib ${r.status}`);
  return r.json();
}

// 返回 { lines, text, match: { title, artist, album, duration }, converted } 或 null
export async function searchLyrics({ title, artist, duration }) {
  title = String(title || '').trim();
  artist = String(artist || '').trim();
  if (!title) return null;
  const tries = [];
  if (artist) tries.push({ track_name: title, artist_name: artist });
  tries.push({ q: `${title} ${artist}`.trim() });
  if (artist) tries.push({ track_name: title });
  for (const p of tries) {
    let list;
    try { list = await lrclib(p); } catch (e) { console.warn(e); continue; }
    const synced = (list || []).filter((x) => x.syncedLyrics && !x.instrumental);
    if (!synced.length) continue;
    const score = (x) => {
      let s = 0;
      if (duration) s += Math.abs((x.duration || 0) - duration) * 2;
      if (artist && !norm(x.artistName).includes(norm(artist)) && !norm(artist).includes(norm(x.artistName))) s += 30;
      if (norm(x.trackName) !== norm(title)) s += 10;
      return s;
    };
    synced.sort((a, b) => score(a) - score(b));
    const x = synced[0];
    if (duration && Math.abs((x.duration || 0) - duration) > 25 && tries.indexOf(p) < tries.length - 1) continue;
    let text = x.syncedLyrics;
    const converted = looksTraditional(text);
    if (converted) text = toSimplified(text);
    return { text, lines: parseLRC(text), converted, match: { title: x.trackName, artist: x.artistName, album: x.albumName, duration: x.duration } };
  }
  return null;
}

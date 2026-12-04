// 极简 MP4 封装：H.264 视频 + AAC 音频，moov 放在前面（上传到平台时边下边播）
// 输入是 WebCodecs 编码器吐出来的块，输出一个 Blob

const enc = new TextEncoder();
const u32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0); return b; };
const u16 = (v) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v & 0xffff); return b; };
const u8 = (v) => new Uint8Array([v & 0xff]);
const str = (s) => enc.encode(s);
const zeros = (n) => new Uint8Array(n);
const cat = (parts) => {
  const flat = parts.flat(Infinity).filter(Boolean);
  const n = flat.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of flat) { out.set(p, o); o += p.length; }
  return out;
};
const box = (type, ...payload) => { const body = cat(payload); return cat([u32(body.length + 8), str(type), body]); };
const full = (type, version, flags, ...payload) => box(type, u8(version), u8(flags >> 16), u8(flags >> 8), u8(flags), ...payload);
const toU8 = (d) => (d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)));
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32);

// 连续相同的值合并成 (次数, 值)
function runs(values) {
  const out = [];
  for (const v of values) {
    const last = out[out.length - 1];
    if (last && last[1] === v) last[0]++;
    else out.push([1, v]);
  }
  return out;
}

export class Mp4Muxer {
  constructor({ width, height, fps, sampleRate, channels }) {
    this.v = { samples: [], width, height, timescale: fps * 1000, frameDur: 1000, desc: null, pts: [] };
    this.a = sampleRate ? { samples: [], timescale: sampleRate, channels, desc: null } : null;
  }

  addVideo(chunk, meta) {
    if (meta?.decoderConfig?.description && !this.v.desc) this.v.desc = toU8(meta.decoderConfig.description);
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.v.samples.push({ data, key: chunk.type === 'key' });
    this.v.pts.push(Math.round((chunk.timestamp / 1e6) * this.v.timescale));
  }

  addAudio(chunk, meta) {
    if (!this.a) return;
    if (meta?.decoderConfig?.description && !this.a.desc) this.a.desc = toU8(meta.decoderConfig.description);
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.a.samples.push({ data });
  }

  // 视频按解码顺序排，显示时间不同的话写 ctts
  videoTimes() {
    const v = this.v, n = v.samples.length;
    const offs = v.pts.map((p, i) => p - i * v.frameDur);
    const min = Math.min(0, ...offs);
    return offs.map((o) => o - min);
  }

  // 按时间交错，每段最多 1 秒
  chunks() {
    const out = [];
    const tracks = [{ t: this.v, dur: this.v.frameDur / this.v.timescale, id: 0 }];
    if (this.a && this.a.samples.length) tracks.push({ t: this.a, dur: 1024 / this.a.timescale, id: 1 });
    const pos = tracks.map(() => 0);
    for (;;) {
      let pick = -1, best = Infinity;
      tracks.forEach((tr, i) => {
        if (pos[i] < tr.t.samples.length && pos[i] * tr.dur < best) { best = pos[i] * tr.dur; pick = i; }
      });
      if (pick < 0) break;
      const tr = tracks[pick];
      const n = Math.min(tr.t.samples.length - pos[pick], Math.max(1, Math.round(1 / tr.dur)));
      out.push({ track: tr.id, first: pos[pick], n });
      pos[pick] += n;
    }
    return out;
  }

  stbl(track, isVideo, chunkList, offsets) {
    const s = track.samples;
    const mine = chunkList.map((c, i) => ({ ...c, off: offsets[i] })).filter((c) => c.track === (isVideo ? 0 : 1));
    const delta = isVideo ? track.frameDur : 1024;
    const stts = full('stts', 0, 0, u32(1), u32(s.length), u32(delta));
    const stscRuns = [];
    mine.forEach((c, i) => {
      const last = stscRuns[stscRuns.length - 1];
      if (!last || last[1] !== c.n) stscRuns.push([i + 1, c.n]);
    });
    const stsc = full('stsc', 0, 0, u32(stscRuns.length), stscRuns.map(([f, n]) => [u32(f), u32(n), u32(1)]));
    const stsz = full('stsz', 0, 0, u32(0), u32(s.length), s.map((x) => u32(x.data.length)));
    const stco = full('stco', 0, 0, u32(mine.length), mine.map((c) => u32(c.off)));
    let stsd, extra = [];
    if (isVideo) {
      const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(track.width), u16(track.height),
        u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32), u16(0x0018), u16(0xffff),
        box('avcC', track.desc || zeros(0)));
      stsd = full('stsd', 0, 0, u32(1), avc1);
      const keys = s.map((x, i) => (x.key ? i + 1 : 0)).filter(Boolean);
      extra.push(full('stss', 0, 0, u32(keys.length), keys.map(u32)));
      const ct = this.videoTimes();
      if (ct.some((o) => o !== 0)) {
        const r = runs(ct);
        extra.push(full('ctts', 0, 0, u32(r.length), r.map(([n, o]) => [u32(n), u32(o)])));
      }
    } else {
      const asc = track.desc && track.desc.length ? track.desc : ascFor(track.timescale, track.channels);
      const dsi = cat([u8(0x05), u8(asc.length), asc]);
      const dcd = cat([u8(0x04), u8(13 + dsi.length), u8(0x40), u8(0x15), zeros(3), u32(256000), u32(192000), dsi]);
      const esd = cat([u8(0x03), u8(3 + dcd.length + 3), u16(0), u8(0), dcd, u8(0x06), u8(1), u8(0x02)]);
      const mp4a = box('mp4a', zeros(6), u16(1), zeros(8), u16(track.channels), u16(16), u16(0), u16(0),
        u32(Math.min(65535, track.timescale) * 65536), full('esds', 0, 0, esd));
      stsd = full('stsd', 0, 0, u32(1), mp4a);
    }
    return box('stbl', stsd, stts, ...extra, stsc, stsz, stco);
  }

  trak(id, track, isVideo, chunkList, offsets, movieDur) {
    const dur = isVideo ? track.samples.length * track.frameDur : track.samples.length * 1024;
    const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(movieDur), zeros(8), u16(0), u16(0),
      u16(isVideo ? 0 : 0x0100), u16(0), MATRIX, u32(isVideo ? track.width * 65536 : 0), u32(isVideo ? track.height * 65536 : 0));
    const mdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(track.timescale), u32(dur), u16(0x55c4), u16(0));
    const hdlr = full('hdlr', 0, 0, u32(0), str(isVideo ? 'vide' : 'soun'), zeros(12), str(isVideo ? 'VideoHandler\0' : 'SoundHandler\0'));
    const head = isVideo ? full('vmhd', 0, 1, zeros(8)) : full('smhd', 0, 0, zeros(4));
    const dinf = box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));
    const minf = box('minf', head, dinf, this.stbl(track, isVideo, chunkList, offsets));
    return box('trak', tkhd, box('mdia', mdhd, hdlr, minf));
  }

  moov(chunkList, offsets) {
    const vDur = (this.v.samples.length * this.v.frameDur) / this.v.timescale;
    const aDur = this.a ? (this.a.samples.length * 1024) / this.a.timescale : 0;
    const movieDur = Math.round(Math.max(vDur, aDur) * 1000);
    const hasA = this.a && this.a.samples.length;
    const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(movieDur), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(hasA ? 3 : 2));
    const traks = [this.trak(1, this.v, true, chunkList, offsets, movieDur)];
    if (hasA) traks.push(this.trak(2, this.a, false, chunkList, offsets, movieDur));
    return box('moov', mvhd, ...traks);
  }

  finalize() {
    const ftyp = box('ftyp', str('isom'), u32(512), str('isom'), str('iso2'), str('avc1'), str('mp41'));
    const list = this.chunks();
    const size = (c) => {
      const t = c.track === 0 ? this.v : this.a;
      let n = 0;
      for (let i = c.first; i < c.first + c.n; i++) n += t.samples[i].data.length;
      return n;
    };
    const sizes = list.map(size);
    const rel = [];
    let acc = 0;
    for (const s of sizes) { rel.push(acc); acc += s; }
    const moovLen = this.moov(list, rel).length;
    const base = ftyp.length + moovLen + 8;
    const moov = this.moov(list, rel.map((r) => r + base));
    const parts = [ftyp, moov, u32(acc + 8), str('mdat')];
    for (const c of list) {
      const t = c.track === 0 ? this.v : this.a;
      for (let i = c.first; i < c.first + c.n; i++) parts.push(t.samples[i].data);
    }
    return new Blob(parts, { type: 'video/mp4' });
  }
}

// 编码器没给 AudioSpecificConfig 时自己拼：AAC-LC
function ascFor(rate, ch) {
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const fi = Math.max(0, rates.indexOf(rate));
  const v = (2 << 11) | (fi << 7) | (ch << 3);
  return new Uint8Array([v >> 8, v & 0xff]);
}

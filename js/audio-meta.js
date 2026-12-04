// 读音乐文件里写好的歌名、歌手：MP3（ID3）、M4A（iTunes 标签）、FLAC；都没有就从文件名猜
const dec = (bytes, enc) => {
  try { return new TextDecoder(enc).decode(bytes).replace(/\0+$/g, '').replace(/\0/g, ' ').trim(); } catch { return ''; }
};

function id3Text(b) {
  const e = b[0], body = b.subarray(1);
  if (e === 0) return dec(body, 'latin1');
  if (e === 1) {
    if (body[0] === 0xfe && body[1] === 0xff) return dec(body.subarray(2), 'utf-16be');
    if (body[0] === 0xff && body[1] === 0xfe) return dec(body.subarray(2), 'utf-16le');
    return dec(body, 'utf-16le');
  }
  if (e === 2) return dec(body, 'utf-16be');
  return dec(body, 'utf-8');
}

function readID3(u) {
  if (!(u[0] === 0x49 && u[1] === 0x44 && u[2] === 0x33)) return null;
  const ver = u[3], flags = u[5];
  const syncsafe = (i) => (u[i] << 21) | (u[i + 1] << 14) | (u[i + 2] << 7) | u[i + 3];
  const end = 10 + syncsafe(6);
  let p = 10;
  if (flags & 0x40) p += ver === 4 ? syncsafe(10) : ((u[10] << 24) | (u[11] << 16) | (u[12] << 8) | u[13]) + 4;
  const out = {};
  const want = ver === 2 ? { TT2: 'title', TP1: 'artist', TAL: 'album' } : { TIT2: 'title', TPE1: 'artist', TALB: 'album' };
  while (p < end - 10) {
    let id, size, head;
    if (ver === 2) {
      id = String.fromCharCode(u[p], u[p + 1], u[p + 2]);
      size = (u[p + 3] << 16) | (u[p + 4] << 8) | u[p + 5];
      head = 6;
    } else {
      id = String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]);
      size = ver === 4 ? syncsafe(p + 4) : ((u[p + 4] << 24) | (u[p + 5] << 16) | (u[p + 6] << 8) | u[p + 7]) >>> 0;
      head = 10;
    }
    if (!/^[A-Z0-9]{3,4}$/.test(id) || size <= 0) break;
    if (want[id]) out[want[id]] = id3Text(u.subarray(p + head, p + head + size));
    p += head + size;
  }
  return out;
}

function readMP4(u) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const type = (i) => String.fromCharCode(u[i], u[i + 1], u[i + 2], u[i + 3]);
  if (u.length < 12 || type(4) !== 'ftyp') return null;
  const out = {};
  const walk = (start, end, depth) => {
    let p = start;
    while (p + 8 <= end) {
      let size = dv.getUint32(p);
      const t = type(p + 4);
      let head = 8;
      if (size === 1) { size = Number(dv.getBigUint64(p + 8)); head = 16; }
      if (size === 0) size = end - p;
      if (size < head || p + size > end) break;
      if (['moov', 'udta', 'ilst'].includes(t)) walk(p + head, p + size, depth + 1);
      else if (t === 'meta') walk(p + head + 4, p + size, depth + 1);
      else if (t === '©nam' || t === '©ART' || t === '©alb') {
        const d = p + head;
        if (type(d + 4) === 'data') {
          const val = dec(u.subarray(d + 16, d + dv.getUint32(d)), 'utf-8');
          out[{ '©nam': 'title', '©ART': 'artist', '©alb': 'album' }[t]] = val;
        }
      }
      p += size;
    }
  };
  walk(0, u.length, 0);
  return out;
}

function readFLAC(u) {
  if (!(u[0] === 0x66 && u[1] === 0x4c && u[2] === 0x61 && u[3] === 0x43)) return null;
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let p = 4;
  const out = {};
  for (;;) {
    const last = u[p] & 0x80, t = u[p] & 0x7f, len = (u[p + 1] << 16) | (u[p + 2] << 8) | u[p + 3];
    if (t === 4) {
      let q = p + 4;
      const vlen = dv.getUint32(q, true); q += 4 + vlen;
      const n = dv.getUint32(q, true); q += 4;
      for (let i = 0; i < n; i++) {
        const l = dv.getUint32(q, true); q += 4;
        const s = dec(u.subarray(q, q + l), 'utf-8'); q += l;
        const m = s.match(/^(TITLE|ARTIST|ALBUM)=(.*)$/i);
        if (m) out[m[1].toLowerCase()] = m[2];
      }
    }
    p += 4 + len;
    if (last || p >= u.length) break;
  }
  return out;
}

export function guessFromName(name) {
  const base = String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/^\d{1,3}[\s._-]+/, '').trim();
  const m = base.split(/\s+[-–—]\s+/);
  if (m.length >= 2) return { artist: m[0].trim(), title: m.slice(1).join(' - ').trim() };
  return { title: base };
}

export function readTags(buf, name) {
  const u = new Uint8Array(buf);
  let tags = null;
  try { tags = readID3(u) || readMP4(u) || readFLAC(u); } catch (e) { console.warn(e); }
  const g = guessFromName(name);
  return { title: tags?.title || g.title || '', artist: tags?.artist || g.artist || '', album: tags?.album || '' };
}

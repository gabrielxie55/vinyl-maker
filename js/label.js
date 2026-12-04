// 唱片中心的圆形标贴
import { font, fitFont } from './fonts.js';
import { TAU } from './util.js';
import { luminance, contrastText } from './color.js';

export const LABEL_STYLES = [
  { v: 'solid', label: '纯色文字' },
  { v: 'blackbig', label: '大字标题' },
  { v: 'photo', label: '照片' },
  { v: 'tape', label: '胶带手写' },
  { v: 'minimal', label: '极简' },
];

// 沿圆形底部、从左往右排的小字
function ringTextBottom(ctx, txt, radius, px, fam, color, alpha = 1) {
  ctx.save();
  ctx.font = font(px, fam, 500);
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const total = Math.min(ctx.measureText(txt).width / radius, Math.PI * 1.15);
  let a = total / 2;
  for (const ch of txt) {
    const w = ctx.measureText(ch).width / radius;
    if (a - w < -total / 2) break;
    a -= w / 2;
    ctx.save();
    ctx.rotate(a);
    ctx.fillText(ch, 0, radius);
    ctx.restore();
    a -= w / 2;
  }
  ctx.restore();
}

export function drawLabel(ctx, Rl, L, photo) {
  const tracks = (L.showTracks === false ? '' : L.tracks || '')
    .split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 5);
  const side = `SIDE ${L.side || 'A'}`;
  const rpm = `${L.rpm || '33⅓'} RPM`;
  const artist = L.artist || '';
  const album = L.album || '';
  // 文字颜色和底色太接近就看不见了，这种情况自动换成能看清的黑或白
  let fg = L.fg || '#fff';
  if (L.bg && Math.abs(luminance(fg) - luminance(L.bg)) < 0.3) fg = contrastText(L.bg);
  const legal = `℗ & © ${new Date().getFullYear()} ${artist.toUpperCase()}  ·  ALL RIGHTS RESERVED  ·  UNAUTHORIZED COPYING PROHIBITED`;

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, Rl, 0, TAU);
  ctx.clip();
  ctx.fillStyle = L.bg || '#111';
  ctx.fillRect(-Rl, -Rl, 2 * Rl, 2 * Rl);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fg;

  switch (L.style) {
    case 'blackbig': {
      fitFont(ctx, artist, Rl * 1.0, Rl * 0.12, 'script', 400);
      ctx.fillText(artist, 0, -Rl * 0.63);
      const t = album.toUpperCase();
      fitFont(ctx, t, Rl * 1.55, Rl * 0.34, 'condensed', 700);
      ctx.fillText(t, 0, -Rl * 0.3);
      ctx.font = font(Rl * 0.062, 'grotesk', 700);
      ctx.fillText(`${side}   ·   ${rpm}`, 0, Rl * 0.2);
      ctx.globalAlpha = 0.85;
      tracks.slice(0, 4).forEach((tr, i) => {
        fitFont(ctx, `${i + 1}. ${tr}`, Rl * 1.25, Rl * 0.052, 'grotesk', 500);
        ctx.fillText(`${i + 1}. ${tr}`, 0, Rl * (0.34 + i * 0.085));
      });
      ctx.globalAlpha = 1;
      ringTextBottom(ctx, legal, Rl * 0.9, Rl * 0.034, 'grotesk', fg, 0.55);
      break;
    }
    case 'photo': {
      if (photo) {
        const z = L.zoom || 1.35;
        ctx.drawImage(photo, -Rl * z, -Rl * z, 2 * Rl * z, 2 * Rl * z);
      }
      const g = ctx.createLinearGradient(0, Rl * 0.15, 0, Rl);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.5)');
      ctx.fillStyle = g;
      ctx.fillRect(-Rl, 0, 2 * Rl, Rl);
      ctx.fillStyle = '#fff';
      fitFont(ctx, artist, Rl * 1.0, Rl * 0.07, 'grotesk', 600);
      ctx.fillText(artist, 0, Rl * 0.29);
      const t = album.toUpperCase();
      fitFont(ctx, t, Rl * 1.1, Rl * 0.11, 'condensed', 700);
      ctx.fillText(t, 0, Rl * 0.42);
      ctx.font = font(Rl * 0.058, 'grotesk', 700);
      ctx.fillText(`${side}  ·  ${rpm}`, 0, Rl * 0.58);
      ringTextBottom(ctx, legal, Rl * 0.9, Rl * 0.032, 'grotesk', '#fff', 0.7);
      break;
    }
    case 'tape': {
      // 胶带颜色和底色撞了就看不出胶带，换一个显眼的
      const bgL = luminance(L.bg || '#111');
      const tapeCol = L.accent && Math.abs(luminance(L.accent) - bgL) > 0.12 ? L.accent : bgL > 0.5 ? '#2f5fb3' : '#f3c33d';
      ctx.save();
      ctx.rotate(-0.05);
      ctx.fillStyle = tapeCol;
      ctx.globalAlpha = 0.92;
      ctx.fillRect(-Rl, -Rl * 0.17, 2 * Rl, Rl * 0.27);
      // 胶带上写 A 面和转速（正中间是中心孔，字分在两边）
      ctx.fillStyle = contrastText(tapeCol);
      ctx.globalAlpha = 1;
      ctx.font = font(Rl * 0.1, 'marker', 400);
      ctx.fillText(side, -Rl * 0.55, -Rl * 0.035);
      ctx.fillText(rpm, Rl * 0.55, -Rl * 0.035);
      ctx.restore();
      ctx.fillStyle = fg;
      fitFont(ctx, artist, Rl * 1.0, Rl * 0.1, 'marker', 400);
      ctx.fillText(artist, 0, -Rl * 0.63);
      ctx.save();
      ctx.translate(0, -Rl * 0.37);
      ctx.rotate(-0.04);
      fitFont(ctx, album, Rl * 1.35, Rl * 0.19, 'marker', 400);
      ctx.fillText(album, 0, 0);
      ctx.restore();
      tracks.slice(0, 4).forEach((tr, i) => {
        const s = `${i + 1}. ${tr}`;
        fitFont(ctx, s, Rl * 1.15, Rl * 0.075, 'marker', 400);
        ctx.fillText(s, 0, Rl * (0.3 + i * 0.105));
      });
      break;
    }
    case 'minimal': {
      ctx.globalAlpha = 0.9;
      ctx.textAlign = 'left';
      fitFont(ctx, artist.toUpperCase(), Rl * 0.9, Rl * 0.075, 'serif', 400);
      ctx.fillText(artist.toUpperCase(), -Rl * 0.62, -Rl * 0.42);
      fitFont(ctx, album.toUpperCase(), Rl * 0.8, Rl * 0.075, 'serif', 400);
      ctx.fillText(album.toUpperCase(), Rl * 0.05, -Rl * 0.25);
      ctx.font = font(Rl * 0.042, 'grotesk', 500);
      ctx.fillText(side, Rl * 0.5, -Rl * 0.03);
      ctx.fillText(rpm, Rl * 0.5, Rl * 0.04);
      tracks.slice(0, 3).forEach((tr, i) => {
        fitFont(ctx, `${i + 1}  ${tr}`, Rl * 1.0, Rl * 0.05, 'serif', 400, 'italic');
        ctx.fillText(`${i + 1}  ${tr}`, -Rl * 0.5, Rl * (0.3 + i * 0.09));
      });
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = fg;
      ctx.lineWidth = Math.max(0.5, Rl * 0.006);
      ctx.beginPath();
      ctx.arc(0, 0, Rl * 0.36, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = 1;
      break;
    }
    default: {
      // solid 纯色文字
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = fg;
      ctx.lineWidth = Math.max(0.5, Rl * 0.008);
      ctx.beginPath();
      ctx.arc(0, 0, Rl * 0.93, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = 1;
      fitFont(ctx, artist.toUpperCase(), Rl * 1.2, Rl * 0.12, 'grotesk', 800);
      ctx.fillText(artist.toUpperCase(), 0, -Rl * 0.6);
      fitFont(ctx, album, Rl * 1.45, Rl * 0.095, 'serif', 400, 'italic');
      ctx.fillText(album, 0, -Rl * 0.42);
      ctx.font = font(Rl * 0.05, 'grotesk', 700);
      ctx.fillText('STEREO', -Rl * 0.5, 0);
      ctx.fillText(side, Rl * 0.5, -Rl * 0.045);
      ctx.fillText(rpm, Rl * 0.5, Rl * 0.045);
      ctx.globalAlpha = 0.9;
      tracks.slice(0, 4).forEach((tr, i) => {
        fitFont(ctx, `${i + 1}. ${tr}`, Rl * 1.2, Rl * 0.05, 'grotesk', 500);
        ctx.fillText(`${i + 1}. ${tr}`, 0, Rl * (0.24 + i * 0.08));
      });
      ctx.globalAlpha = 1;
      ringTextBottom(ctx, legal, Rl * 0.86, Rl * 0.032, 'grotesk', fg, 0.6);
    }
  }

  // 纸张的边缘暗角
  const rg = ctx.createRadialGradient(0, 0, Rl * 0.55, 0, 0, Rl);
  rg.addColorStop(0, 'rgba(0,0,0,0)');
  rg.addColorStop(1, 'rgba(0,0,0,0.14)');
  ctx.globalAlpha = 1;
  ctx.fillStyle = rg;
  ctx.fillRect(-Rl, -Rl, 2 * Rl, 2 * Rl);
  ctx.restore();

  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = Math.max(0.5, Rl * 0.008);
  ctx.beginPath();
  ctx.arc(0, 0, Rl, 0, TAU);
  ctx.stroke();
}

// 先用系统自带字体，Mac / iPhone 上效果最好；以后再换成自带字体文件
const CJK = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif';

export const FONTS = {
  condensed: `"Impact","AvenirNextCondensed-Heavy","Avenir Next Condensed","HelveticaNeue-CondensedBlack","Arial Narrow","Oswald",${CJK}`,
  grotesk: `"Helvetica Neue","Helvetica","Arial",${CJK}`,
  serif: `"Didot","Bodoni 72","Bodoni MT","Playfair Display","Georgia","Times New Roman","Songti SC",serif`,
  futura: `"Futura","Avenir Next","Century Gothic","Trebuchet MS",${CJK}`,
  script: `"Snell Roundhand","Brush Script MT","Savoye LET","Segoe Script",cursive`,
  marker: `"Marker Felt","Chalkboard SE","Comic Sans MS","Segoe Print",cursive`,
  mono: `"Courier New","Courier",monospace`,
};

export const FONT_OPTIONS = [
  { v: 'condensed', label: '粗压缩' },
  { v: 'serif', label: '衬线' },
  { v: 'grotesk', label: '无衬线' },
  { v: 'futura', label: '几何' },
  { v: 'script', label: '花体' },
  { v: 'marker', label: '马克笔' },
  { v: 'mono', label: '打字机' },
];

export function font(px, fam = 'grotesk', weight = 400, style = 'normal') {
  return `${style} ${weight} ${Math.max(1, px).toFixed(1)}px ${FONTS[fam] || fam}`;
}

export function fitFont(ctx, text, maxW, px, fam, weight = 400, style = 'normal') {
  ctx.font = font(px, fam, weight, style);
  const w = ctx.measureText(text).width;
  if (w > maxW && w > 0) {
    px = (px * maxW) / w;
    ctx.font = font(px, fam, weight, style);
  }
  return px;
}

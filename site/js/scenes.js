// 唱片机场景：Unsplash 上的真实照片（免费授权），坐标都是原图像素（宽 1600）
// disc：照片里那张唱片外圈的椭圆（中心、半轴、旋转角度）和中心轴的位置（透视下不在椭圆正中）
// front：画在最上面的原图区域（唱臂、挡在前面的东西），多边形
// cover：封面四个角（左上、右上、右下、左下）
const ell = (cx, cy, rx, ry, rot = 0, n = 48) => Array.from({ length: n }, (_, i) => {
  const t = (i / n) * Math.PI * 2, c = Math.cos((rot * Math.PI) / 180), s = Math.sin((rot * Math.PI) / 180);
  const x = Math.cos(t) * rx, y = Math.sin(t) * ry;
  return [Math.round(cx + x * c - y * s), Math.round(cy + x * s + y * c)];
});

export const SCENES = [
  {
    key: 'amber-case', file: 'amber-case.jpg', w: 1600, h: 2400, name: '琥珀手提箱', group: 'warm',
    disc: { cx: 850, cy: 1204, rx: 605, ry: 429, rot: 0, sx: 849, sy: 1160 },
    front: [
      { p: [[1379, 1009], [1205, 1261], [1191, 1252], [1365, 1000]], f: 1.2 },
      { p: [[1179, 1234], [1233, 1290], [1233, 1321], [1169, 1380], [1111, 1418], [1072, 1422], [1053, 1389], [1082, 1321], [1130, 1254]], f: 1.5 },
      { p: [[1353, 856], [1489, 856], [1489, 1011], [1386, 1011], [1365, 990], [1350, 930]], f: 1.5 },
    ],
    light: { amb: 0.95, key: 0.12, lamp: [1200, 900, 700] }, wb: { at: [1000, 560, 30], albedo: 0.86 }, noise: 0.035,
    discLook: { illum: 0.5, illumLod: 6, illumRange: [0.7, 1.25], reflect: 0.55, hiThr: 0.07, hiLod: 4, soft: 0.6, thick: 4 },
    cover: [[490, 35], [1530, 35], [1565, 798], [455, 798]],
    coverLook: { amb: 0.95, paper: 0.04, shadow: [0.006, -0.008, 0.02], shadowA: 0.22 },
    view: { x: 0.7 }, lyrY: 0.86,
  },
  {
    key: 'amber-blue', file: 'amber-blue.jpg', w: 1600, h: 2088, name: '暗房橘光', group: 'warm',
    disc: { cx: 593, cy: 1073, rx: 595, ry: 181, rot: -5.25, sx: 580, sy: 1035 },
    front: [
      { p: [[780, 830], [900, 845], [1010, 862], [1100, 872], [1145, 890], [1150, 960], [1110, 990], [1060, 995], [1020, 975], [1000, 930], [900, 905], [780, 880]], f: 4 },
      { p: [[520, 790], [650, 775], [700, 750], [860, 750], [880, 800], [870, 870], [760, 885], [650, 880], [520, 880]], f: 4 },
      { p: [[910, 795], [960, 795], [960, 860], [910, 860]], f: 3 },
    ],
    light: { amb: 0.5, key: 0.6, lamp: [1250, 950, 650] }, wb: { at: [300, 1650, 25], albedo: 0.9 }, noise: 0.04,
    discLook: { illum: 0.5, illumLod: 5.5, illumRange: [0.5, 1.4], reflect: 0.7, hiThr: 0.05, hiLod: 4, soft: 0.8 },
    cover: [[560, 60], [1500, 85], [1495, 905], [555, 895]],
    coverLook: { amb: 0.72, key: 0.5, paper: 0.04, shadowA: 0 },
    view: { x: 0.35 }, lyrY: 0.86,
  },
  {
    key: 'window-day', file: 'window-day.jpg', w: 1600, h: 2560, name: '窗台白天', group: 'day',
    disc: { cx: 769, cy: 2091, rx: 588, ry: 118, rot: 0, sx: 770, sy: 2075 },
    front: [
      { p: [[1335, 1952], [1352, 1975], [1250, 2045], [1250, 2068], [1205, 2075], [1203, 2136], [1143, 2136], [1141, 2068], [1150, 2058], [1205, 2040], [1235, 2032]], f: 1.5 },
      { p: [[1288, 2036], [1325, 2036], [1325, 2060], [1290, 2060]], f: 1.5 },
      { p: [[238, 1902], [375, 1902], [376, 1992], [237, 1992]], f: 1 },
    ],
    light: { amb: 0.95, key: 0.1, lamp: [800, 1600, 900] }, wb: { at: [880, 2090, 8], albedo: 0.9 }, noise: 0.02,
    discLook: { spec: 0.9, black: 0.09, illum: 0.15, reflect: 0.25, soft: 0.4, thick: 4 },
    cover: [[60, 900], [1160, 895], [1170, 1993], [50, 1995]],
    coverLook: { amb: 0.8, paper: 0.04, shadowA: 0 },
    view: { x: 0.5, y: 1 }, lyrY: 0.25, ink: 'dark', titleY: 0.06,
  },
  {
    key: 'sun-shadow', file: 'sun-shadow.jpg', w: 1600, h: 2400, name: '阳光树影', group: 'day',
    disc: { cx: 804, cy: 1105, rx: 405, ry: 144, rot: -2.5, sx: 804, sy: 1072 },
    front: [
      { p: [[300, 1095], [1425, 1194], [1425, 1204], [300, 1105]], f: 1 },
      { p: [[1160, 1150], [1230, 1135], [1300, 1100], [1330, 960], [1370, 900], [1400, 910], [1350, 1100], [1300, 1150], [1300, 1240], [1230, 1245], [1165, 1200]], f: 2 },
    ],
    light: { tint: '#ffffff', amb: 1, key: 0 }, noise: 0.02,
    discLook: { lightmap: 1, lmBase: 0.62, lmLod: 2, reflect: 0.25, thick: 3, scale: 0.985, under: '#c8c6c0', soft: 0.6 },
    cover: [[380, 20], [1180, 28], [1182, 808], [378, 805]],
    coverLook: { lightmap: 0.6, lmBase: 0.5, lmLod: 3, amb: 0.95, paper: 0.04, shadow: [-0.025, 0.012, 0.03], shadowA: 0.3 },
    view: { x: 0.45, y: 0, zoom: 1.1 }, lyrY: 0.8, titleY: 0.7, ink: 'dark',
  },
  {
    // 青绿手提箱：封面放进打开的箱盖，盖住箱盖上的牌子
    key: 'teal-case', file: 'teal-case.jpg', w: 1600, h: 2400, name: '青绿手提箱', group: 'day',
    disc: { cx: 720, cy: 1673, rx: 655, ry: 309, rot: 0, sx: 721, sy: 1585 },
    front: [
      { p: [[1106, 1245], [1235, 1245], [1237, 1350], [1190, 1357], [1100, 1525], [1152, 1579], [1160, 1618], [1104, 1682], [1086, 1702], [1012, 1690], [1008, 1648], [1060, 1590], [1080, 1525], [1165, 1350], [1106, 1350]], f: 1.5 },
    ],
    light: { amb: 0.95, key: 0 }, wb: { at: [820, 1600, 12], albedo: 0.86 }, noise: 0.025,
    discLook: { spec: 0.85, black: 0.06, illum: 0.15, reflect: 0.25, soft: 0.3, thick: 4 },
    coverIn: { panel: [[50, 600], [1110, 575], [1265, 1290], [145, 1400]], u0: 0.09, u1: 0.91, v0: -0.08, v1: 1.0 },
    coverLook: { amb: 0.66, sat: 0.84, ao: 0.3, paper: 0.05, shadow: [0.006, 0.022, 0.035], shadowA: 0.5, shadowY: 0.08 },
    view: { x: 0.25, y: 0.92, zoom: 1.25 }, lyrY: 0.93, titleY: 0.8,
  },
  {
    // 白色手提箱：封面放进白色箱盖，唱臂搭在唱片右上角
    key: 'white-case', file: 'white-case.jpg', w: 1600, h: 2400, name: '白色手提箱', group: 'day',
    disc: { cx: 540, cy: 1550, rx: 490, ry: 280, rot: 0, sx: 516, sy: 1520 },
    front: [{ p: [[780, 1180], [900, 1180], [905, 1265], [1095, 1445], [1085, 1462], [895, 1290], [860, 1335], [780, 1335]], f: 1.5 }],
    light: { amb: 0.95, key: 0 }, wb: { at: [300, 700, 30], albedo: 0.86 }, noise: 0.025,
    discLook: { spec: 0.85, black: 0.06, illum: 0.15, reflect: 0.25, soft: 0.3, thick: 4 },
    coverIn: { panel: [[-60, 700], [900, 517], [900, 1150], [-60, 1428]], u0: 0.06, u1: 0.94, v0: -0.16, v1: 1.0 },
    coverLook: { amb: 0.9, sat: 0.86, ao: 0.3, paper: 0.05, shadow: [0.03, 0.018, 0.035], shadowA: 0.42, shadowY: 0.08 },
    view: { x: 0, y: 0.66, zoom: 1.16 }, lyrY: 0.93, titleY: 0.8,
  },
  {
    // 窗边手提箱：封面放进箱盖，窗外植物落在箱盖上的影子照样落在封面上；唱盘上原来是印字的垫子，不搬它的反光
    key: 'window-case', file: 'window-case.jpg', w: 1600, h: 2275, name: '窗边手提箱', group: 'day',
    disc: { cx: 641, cy: 1658, rx: 328, ry: 130, rot: 0, sx: 647, sy: 1634 },
    light: { amb: 0.85, key: 0 }, wb: { at: [560, 1640, 8], albedo: 0.85 }, noise: 0.025,
    discLook: { reflect: 0, spec: 0, illum: 0, soft: 0.3, thick: 3 },
    coverIn: { panel: [[835, 745], [1515, 790], [1520, 1650], [840, 1510]], u0: 0.08, u1: 0.92, v0: -0.08, v1: 1.0 },
    coverLook: { lightmap: 0.85, lmBase: 0.78, lmLod: 4.5, amb: 0.9, paper: 0.04, ao: 0.3, shadow: [0.035, 0.012, 0.035], shadowA: 0.45, shadowY: 0.08 },
    view: { x: 0.86, y: 0.84, zoom: 1.15 }, lyrY: 0.9, titleInk: 'dark',
  },
  {
    // 暗色手提箱：旁边原来立着一张别人的专辑，换成你的封面；左下角被箱子挡住的那一小块照样挡着
    key: 'dark-case', file: 'dark-case.jpg', w: 1600, h: 2400, name: '暗色手提箱', group: 'warm',
    disc: { cx: 510, cy: 1454, rx: 476, ry: 148, rot: -2.3, sx: 478, sy: 1415 },
    front: [
      { p: [[695, 1235], [795, 1235], [800, 1285], [870, 1360], [905, 1400], [935, 1420], [930, 1470], [885, 1470], [870, 1410], [850, 1380], [775, 1300], [700, 1290]], f: 1.5 },
      { p: [[880, 1294], [1000, 1300], [1360, 1386], [1362, 1425], [990, 1425], [985, 1410], [950, 1394], [900, 1370], [880, 1365]], f: 2 },
    ],
    light: { amb: 0.95, key: 0 }, wb: { at: [300, 800, 30], albedo: 0.86 }, noise: 0.03,
    discLook: { spec: 0.85, black: 0.06, illum: 0.15, reflect: 0.25, soft: 0.4, thick: 4 },
    cover: [[885, 637], [1595, 632], [1597, 1345], [887, 1347]],
    coverLook: { amb: 0.9, paper: 0.04, shadowA: 0 },
    view: { x: 0.98, y: 0.96, zoom: 1.15 }, lyrY: 0.93, titleY: 0.8,
  },
  {
    // 白墙封面：照片里本来就立着一张黑白封面，换成你的；唱片离镜头很近、是虚的
    key: 'bw-cover', file: 'bw-cover.jpg', w: 1600, h: 2400, name: '白墙封面', group: 'day',
    disc: { cx: 640, cy: 1818, rx: 905, ry: 322, rot: 0, sx: 636, sy: 1700 },
    front: [{ p: [[1343, 1444], [1446, 1439], [1474, 1513], [1440, 1707], [1349, 1844], [1234, 1959], [1143, 2004], [1063, 1981], [1080, 1924], [1189, 1844], [1314, 1719], [1349, 1593]], f: 8 }],
    light: { amb: 0.95, key: 0 }, wb: { at: [651, 893, 10], albedo: 0.85 }, noise: 0.04,
    discLook: { spec: 0.8, black: 0.08, illum: 0.2, reflect: 0.2, soft: 3.2, thick: 6 },
    cover: [[34, 262], [1305, 258], [1262, 1530], [52, 1535]],
    coverLook: { amb: 0.97, sat: 0.85, blur: 0.7, paper: 0.04, shadowA: 0 },
    view: { x: 0.1 }, lyrY: 0.94, titleY: 0.04,
  },
  {
    // 复古红棕：原来后面立着一张封面，你的封面立在它前面；唱机外圈压在封面底边上
    key: 'retro-cover', file: 'retro-cover.jpg', w: 1600, h: 2133, name: '复古红棕', group: 'warm',
    disc: { cx: 780, cy: 1235, rx: 605, ry: 265, rot: 0, sx: 804, sy: 1170 },
    front: [{ p: [[1600, 1125], [1450, 1175], [1320, 1225], [1215, 1325], [1150, 1350], [960, 1355], [780, 1385], [770, 1420], [860, 1448], [985, 1442], [1012, 1405], [1150, 1398], [1252, 1372], [1335, 1282], [1462, 1228], [1600, 1200]], f: 2 }],
    under: [{ p: ell(780, 1245, 740, 345), f: 3 }],
    light: { amb: 0.85, key: 0.15, lamp: [500, 300, 900] }, wb: { at: [1300, 1700, 20], albedo: 0.7 }, noise: 0.04,
    discLook: { spec: 0.8, black: 0.07, illum: 0.2, reflect: 0.3, soft: 0.6, thick: 5 },
    cover: [[60, 70], [1097, 70], [1097, 1110], [60, 1110]],
    coverLook: { amb: 1.35, sat: 0.82, paper: 0.05, shadow: [-0.02, 0.01, 0.03], shadowA: 0.4 },
    view: { x: 0.2 }, lyrY: 0.93,
  },
  {
    // 封面在前：一张封面平放在唱机前面，唱片在后面转
    key: 'front-cover', file: 'front-cover.jpg', w: 1600, h: 2400, name: '封面在前', group: 'day',
    disc: { cx: 1410, cy: 790, rx: 440, ry: 188, rot: 0, sx: 1418, sy: 765 },
    front: [{ p: [[1470, 500], [1520, 505], [1560, 600], [1600, 640], [1600, 830], [1560, 835], [1545, 770], [1530, 640], [1490, 560]], f: 4 }],
    light: { amb: 0.95, key: 0 }, wb: { at: [300, 500, 30], albedo: 0.9 }, noise: 0.03,
    discLook: { spec: 0.8, black: 0.08, illum: 0.2, reflect: 0.2, soft: 1.6, thick: 4 },
    cover: [[-174, 1632], [629, 1086], [1514, 1407], [757, 2300]],
    coverLook: { amb: 0.95, sat: 0.9, paper: 0.04, shadow: [0.01, 0.012, 0.02], shadowA: 0.3 },
    view: { x: 0.6 }, lyrY: 0.13, ink: 'dark', titleY: 0.04, titleInk: 'dark',
  },
  {
    // 俯拍夜灯：从上往下拍，封面平放在木地板上，唱机压着封面一角；橘色台灯照着
    key: 'flat-night', file: 'flat-night.jpg', w: 1600, h: 2400, name: '俯拍夜灯', group: 'warm',
    disc: { cx: 1137, cy: 1272, rx: 392, ry: 392, rot: 0, sx: 1137, sy: 1272 },
    under: [{ p: [[600, 1060], [1417, 640], [1600, 740], [1600, 1527], [980, 1858], [945, 1840], [573, 1110]], f: 1.5 }],
    light: { amb: 0.95, key: 0, lamp: [480, 420, 1500] }, wb: { at: [267, 2200, 20], albedo: 0.85 }, noise: 0.03,
    discLook: { spec: 0.7, black: 0.06, illum: 0.15, reflect: 0.3, soft: 0.3, thick: 2 },
    cover: [[42, 1729], [858, 1405], [1295, 2271], [479, 2595]],
    coverLook: { amb: 0.8, key: 0.35, sat: 0.9, paper: 0.05, shadow: [0.008, 0.01, 0.015], shadowA: 0.3 },
    view: { x: 0.5 }, lyrY: 0.33, titleY: 0.04,
  },
  {
    // 木纹黑白画：一叠封面斜靠在唱机后面，你的封面靠在最前面；唱机压着封面下半截
    key: 'wood-prints', file: 'wood-prints.jpg', w: 1600, h: 2400, name: '木纹斜靠', group: 'day',
    disc: { cx: 1005, cy: 1428, rx: 495, ry: 137, rot: 0, sx: 994, sy: 1391 },
    front: [{ p: [[954, 1486], [1314, 1442], [1600, 1383], [1600, 1623], [1486, 1625], [1474, 1497], [1326, 1522], [983, 1583], [954, 1549]], f: 3 }],
    under: [{ p: [[300, 1515], [560, 1470], [1600, 1470], [1600, 2400], [320, 2400]], f: 2 }, { p: [[0, 1702], [318, 1652], [330, 2400], [0, 2400]], f: 3 }],
    light: { amb: 0.95, key: 0 }, wb: { at: [500, 800, 30], albedo: 0.88 }, noise: 0.035,
    discLook: { spec: 0.8, black: 0.08, illum: 0.2, reflect: 0.25, soft: 0.9, thick: 4 },
    cover: [[-4, 761], [737, 947], [551, 1688], [-190, 1502]],
    coverLook: { amb: 0.92, sat: 0.86, paper: 0.04, shadowA: 0 },
    view: { x: 0, y: 0.7, zoom: 1.12 }, lyrY: 0.16, ink: 'dark', titleY: 0.84, titleInk: 'light',
  },
];

// 这几张照片里没有能立封面的地方，先不放进场景列表（素材留着）
export const SPARE_SCENES = [
  {
    key: 'plant-night', file: 'plant-night.jpg', w: 1600, h: 2416, name: '夜里绿植', group: 'night',
    disc: { cx: 765, cy: 1251, rx: 498, ry: 156, rot: 0, sx: 765, sy: 1246 },
    front: [{ p: [[730, 1262], [730, 1135], [740, 1118], [765, 1112], [790, 1118], [800, 1135], [800, 1262], [765, 1268]], f: 1.5 }],
    light: { amb: 0.97, key: 0.08, lamp: [765, 1150, 520] }, wb: { at: [420, 1320, 12], albedo: 0.9 }, noise: 0.03,
    discLook: { illum: 0.85, illumLod: 3, r0: 0.58, reflect: 0.3, hiThr: 0.06, soft: 0.4, thick: 4 },
    cover: [[170, 230], [1090, 238], [1090, 1110], [170, 1105]],
    coverLook: { tint: '#e9ece8', amb: 0.42, key: 0.5, blur: 2.6, edge: 0.012, paper: 0.05, shadowA: 0 },
    view: { x: 0.45 }, lyrY: 0.72, titleY: 0.045,
  },
  {
    key: 'neon-pink', file: 'neon-pink.jpg', w: 1600, h: 2273, name: '粉色霓虹', group: 'night',
    disc: { cx: 800, cy: 1667, rx: 512, ry: 152, rot: 0, sx: 803, sy: 1638 },
    front: [
      { p: [[1010, 1585], [1150, 1570], [1300, 1555], [1310, 1600], [1150, 1625], [1010, 1640]], f: 3 },
      { p: [[920, 1700], [1000, 1690], [1080, 1720], [1090, 1800], [1000, 1820], [920, 1790]], f: 6 },
    ],
    glow: [{ p: [[520, 1480], [600, 1480], [580, 1840], [490, 1840]], f: 10 }],
    light: { amb: 0.95, key: 0.25, lamp: [250, 1450, 700] }, wb: { at: [850, 1660, 8], albedo: 0.78 }, noise: 0.03,
    discLook: { spec: 0.85, black: 0.07, illum: 0.2, reflect: 0.2, soft: 0.5 },
    cover: [[640, 640], [1460, 650], [1462, 1490], [642, 1486]],
    coverLook: { tint: '#f4e2e8', amb: 0.9, key: 0.15, blur: 0.4, paper: 0.05, shadowA: 0 },
    view: { x: 0.45 }, lyrY: 0.87, lyrColor: '#bff7ff',
  },
  {
    key: 'lamp-rug', file: 'lamp-rug.jpg', w: 1600, h: 2098, name: '吊灯地毯', group: 'warm',
    disc: { cx: 1175, cy: 1202, rx: 190, ry: 133, rot: 0, sx: 1190, sy: 1192 },
    front: [{ p: [[1120, 990], [1260, 990], [1260, 1060], [1235, 1140], [1190, 1150], [1180, 1060], [1120, 1040]], f: 4 }],
    light: { tint: '#ffb070', amb: 0.45, key: 0.55, lamp: [1250, 1150, 300] }, noise: 0.045,
    discLook: { illum: 0.5, illumLod: 5, illumRange: [0.5, 1.4], reflect: 0.5, hiThr: 0.05, hiLod: 4, soft: 1.0, thick: 2 },
    view: { x: 1 }, lyrY: 0.83,
  },
  {
    key: 'purple-top', file: 'purple-top.jpg', w: 1600, h: 2400, name: '紫光俯拍', group: 'night',
    disc: { cx: 281, cy: 831, rx: 642, ry: 393, rot: 3, sx: 281, sy: 794 },
    front: [{ p: [[707, 490], [797, 490], [812, 580], [774, 701], [752, 749], [797, 806], [800, 851], [752, 919], [707, 941], [647, 911], [606, 821], [617, 776], [684, 738], [722, 641], [722, 550]], f: 2 }],
    light: { amb: 0.92, key: 0.1, lamp: [700, 1000, 600] }, wb: { at: [1000, 900, 25], albedo: 0.88 }, noise: 0.02,
    discLook: { spec: 0.9, black: 0.06, illum: 0.15, reflect: 0.25, hiThr: 0.04, soft: 0.3, thick: 5 },
    view: { x: 0, y: 0, zoom: 1.15 }, lyrY: 0.88,
  },
  {
    key: 'wood-silver', file: 'wood-silver.jpg', w: 1600, h: 2027, name: '木纹银唱机', group: 'day',
    disc: { cx: 723, cy: 866, rx: 412, ry: 355, rot: -10, sx: 730, sy: 795 },
    light: { tint: '#fff4e6', amb: 0.9, key: 0.12, lamp: [400, 500, 800] }, noise: 0.025,
    discLook: { reflect: 0, thick: 3, scale: 0.99, under: '#141618', soft: 0.4 },
    view: { x: 0.33 }, lyrY: 0.86,
  },
];

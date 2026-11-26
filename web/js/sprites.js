/** Procedural 16-bit pixel sprite sheets and Cozy Retro palette definitions. */

export const PALETTE = [
  "#ff5577", // Coral Red
  "#ffb347", // Amber Gold
  "#ffd166", // Retro Yellow
  "#50fa7b", // Mint Green
  "#38e8ff", // Lab Cyan
  "#6c8cff", // Periwinkle Blue
  "#bd93f9", // Lavender
  "#ff79c6", // Neon Pink
  "#f4f1de", // Cream White
  "#524a82", // Slate Indigo
];

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  return { c, ctx };
}

function renderMatrix(rows, colorMap, scale = 2) {
  const h = rows.length;
  const w = rows[0].length;
  const { c, ctx } = makeCanvas(w * scale, h * scale);
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      const col = colorMap[ch];
      if (col) {
        ctx.fillStyle = col;
        ctx.fillRect(x * scale, y * scale, scale, scale);
      }
    }
  }
  return c;
}

const CAT_COLORS = {
  K: "#121024", // dark outline
  W: "#f4f1de", // cream body
  S: "#c9c2e8", // shadow fur
  C: "#38e8ff", // cyan visor
  P: "#ff79c6", // pink ear/cheek
  A: "#ffb347", // amber collar
};

function makeCatFrame(dir, step) {
  const visorRow =
    dir === "up"
      ? "..KKKKKKKKKKKK.."
      : dir === "left"
      ? "..KKCCCCCCCCWW.."
      : dir === "right"
      ? "..WWCCCCCCCCKK.."
      : "..KKCCWWCCWWKK..";

  const cheekRow =
    dir === "up"
      ? ".KSSSSSSSSSSSSK."
      : ".KWPWWWWWWWWPWK.";

  const legRow =
    step === 0
      ? "...KKK....KKK..."
      : "....KKK..KKK....";

  const rows = [
    "...KK......KK...",
    "..KPK......KPK..",
    "..KWWKKKKKKWWK..",
    ".KWWWWWWWWWWWWK.",
    ".KWWWWWWWWWWWWK.",
    visorRow,
    cheekRow,
    "..KKKKKKKKKKKK..",
    "..KAAAAAAAAAAK..",
    "..KWWWWWWWWWWK..",
    "..KWWSSSSSSWWK..",
    "..KWWWWWWWWWWK..",
    "...KKKKKKKKKK...",
    legRow,
  ];
  return renderMatrix(rows, CAT_COLORS, 2);
}

const TCP_PKT_ROWS = [
  "..CCCCCCCCCC..",
  ".CWWWWWWWWWWC.",
  "CWCCCCCCCCCCWC",
  "CWCWWCWWCWWCWC",
  "CWCCCCCCCCCCWC",
  "CWWWWWWWWWWWWC",
  ".CBBBBBBBBBBC.",
  "..CCCCCCCCCC..",
];

const UDP_PKT_ROWS = [
  "....YYYY......",
  "..YYWWWWYY....",
  "YYYYYYYYYYYY..",
  "YYOOOOOOOOYYWW",
  "YYYYYYYYYYYY..",
  "..YYWWWWYY....",
  "....YYYY......",
];

const TOWER_ROWS = [
  "......RR......",
  ".....RYYR.....",
  "......GG......",
  "....GGGGGG....",
  "....GKKKKG....",
  "...GKCCCCKG...",
  "...GKKKKKKG...",
  "...GKYYYYKG...",
  "...GKKKKKKG...",
  "..GGKCCCCKGG..",
  "..GGKKKKKKGG..",
  ".GGGGGGGGGGGG.",
  ".KKKKKKKKKKKK.",
];

export function createSpriteSheet() {
  const mascot = {};
  for (const dir of ["down", "up", "left", "right"]) {
    mascot[dir] = [makeCatFrame(dir, 0), makeCatFrame(dir, 1)];
  }

  return {
    mascot,
    tcpPacket: renderMatrix(TCP_PKT_ROWS, { C: "#38e8ff", W: "#e8fbff", B: "#166080" }, 2),
    tcpRetry: renderMatrix(TCP_PKT_ROWS, { C: "#ffd166", W: "#fff8db", B: "#9b6a00" }, 2),
    tcpAck: renderMatrix(
      [
        ".GGGGGG.",
        "GWWWWWWG",
        "GWGGGGWG",
        "GWWWWWWG",
        ".GGGGGG.",
      ],
      { G: "#50fa7b", W: "#eaffef" },
      2
    ),
    udpPacket: renderMatrix(UDP_PKT_ROWS, { Y: "#ffb347", O: "#ff79c6", W: "#fff5e1" }, 2),
    routerTower: renderMatrix(
      TOWER_ROWS,
      { R: "#50fa7b", Y: "#ffd166", G: "#60589c", K: "#191534", C: "#38e8ff" },
      4
    ),
    routerArmed: renderMatrix(
      TOWER_ROWS,
      { R: "#ff5577", Y: "#ff5577", G: "#91436e", K: "#191534", C: "#ffb347" },
      4
    ),
  };
}

function patternFromAscii(lines, colorMap) {
  const out = [];
  for (let y = 0; y < lines.length; y++) {
    for (let x = 0; x < lines[y].length; x++) {
      const col = colorMap[lines[y][x]];
      if (col) out.push([x, y, col]);
    }
  }
  return out;
}

export const AUTO_DRAW_PATTERNS = {
  heart: patternFromAscii(
    [
      "........................",
      "........................",
      ".....RRRR......RRRR.....",
      "....RRRRRRR..RRRRRRR....",
      "...RRRRWWWRRRRRRRRRRR...",
      "...RRRRWWRRRRRRRRRRRR...",
      "...RRRRRRRRRRRRRRRRRR...",
      "....RRRRRRRRRRRRRRRR....",
      ".....RRRRRRRRRRRRRR.....",
      "......RRRRRRRRRRRR......",
      ".......RRRRRRRRRR.......",
      "........RRRRRRRR........",
      ".........RRRRRR.........",
      "..........RRRR..........",
      "...........RR...........",
      "........................",
    ],
    { R: "#ff5577", W: "#f4f1de" }
  ),
  invader: patternFromAscii(
    [
      "........................",
      ".......C........C.......",
      "........C......C........",
      ".......CCCCCCCCCC.......",
      "......CCYYCCCCYYCC......",
      ".....CCCCCCCCCCCCCC.....",
      ".....C.CCCCCCCCCC.C.....",
      ".....C.C........C.C.....",
      "........CC....CC........",
      "........................",
      "....P..P..P..P..P..P....",
      "........................",
    ],
    { C: "#38e8ff", Y: "#ffd166", P: "#ff79c6" }
  ),
  server: patternFromAscii(
    [
      "........................",
      "......CCCCCCCCCCCC......",
      ".....CWWWWWWWWWWWWC.....",
      ".....CWGGWWGGGGGGWC.....",
      ".....CWWWWWWWWWWWWC.....",
      ".....CBBBBBBBBBBBBC.....",
      ".....CWYYWWGGGGGGWC.....",
      ".....CWWWWWWWWWWWWC.....",
      ".....CBBBBBBBBBBBBC.....",
      ".....CWRRWWGGGGGGWC.....",
      ".....CWWWWWWWWWWWWC.....",
      "......CCCCCCCCCCCC......",
      ".........BB..BB.........",
      ".......BBBBBBBBBB.......",
    ],
    { C: "#38e8ff", W: "#524a82", B: "#6c8cff", G: "#50fa7b", Y: "#ffd166", R: "#ff5577" }
  ),
};

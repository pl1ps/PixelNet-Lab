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

const FILE_PKT_ROWS = [
  "CCCCCCCC...",
  "CWWWWWWCC..",
  "CWWWWWWCFC.",
  "CWWWWWWCCCC",
  "CWLLLLLLWWC",
  "CWWWWWWWWWC",
  "CWLLLLLLWWC",
  "CWWWWWWWWWC",
  "CWLLLLLLWWC",
  "CWWWWWWWWWC",
  "CWWWWWWWWWC",
  "CBBBBBBBBBC",
  "CCCCCCCCCCC",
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

const PROF_COLORS = {
  K: "#11101d", // dark outline
  H: "#1f2233", // dark hair & beard
  h: "#373d59", // hair highlight
  F: "#c87e52", // warm brown skin
  f: "#e09d70", // nose/cheek highlight
  d: "#9c5b37", // skin shadow / shoe toe
  G: "#3c455c", // glasses frame
  L: "#c7ebff", // glasses lens
  W: "#f4f1de", // eye white / shoe sole
  M: "#b56949", // smile
  V: "#1f4275", // navy vest / shoe upper
  v: "#142c52", // vest shadow
  Y: "#ffd166", // gold vest buttons
  C: "#e4e7dc", // cream kurta
  s: "#b6bbb0", // kurta shadow
  P: "#252738", // dark trousers
  p: "#171824", // trousers shadow
};

function makeProfessorPose(pose) {
  const eyeRow =
    pose === "blink"
      ? "....KDFGKKKGGKKKGFDK...."
      : pose === "think"
      ? "....KDFGLWKGGGLWKFDK...."
      : "....KDFGWKLGGLKWGFDK....";

  const mouthRow = pose === "idea" ? ".....KHHHMMMMHHHK......." : ".....KHHHHMMHHHHK.......";

  let torso;
  if (pose === "think") {
    torso = [
      ".....KFKVVVCCVVVK.......",
      "....KCCKCVVVYVVVCCK.....",
      "....KCsKVVVVVVVVVsCK....",
      "....KCCKVVVVYVVVVKCK....",
      ".....KKKVVVVVVVVVKsCK...",
      ".......KVVVVYVVVVKFFK...",
      ".......KvvvvvvvvvK.KK...",
    ];
  } else if (pose === "idea") {
    torso = [
      ".......KVVVCCVVVK.......",
      "....KCCCVVVVYVVVVCCK.KK.",
      "...KCCsKVVVVVVVVVKsCKFFK",
      "..KCCs.KVVVVYVVVVK.KCCK.",
      "..KFFK.KVVVVVVVVVK..KK..",
      "...KK..KVVVVYVVVVK......",
      ".......KvvvvvvvvvK......",
    ];
  } else {
    torso = [
      ".......KVVVCCVVVK.......",
      "....KCCCVVVVYVVVVCCCK...",
      "...KCCsKVVVVVVVVVKsCCK..",
      "..KCCs.KVVVVYVVVVK.sCCK.",
      "..KCs..KVVVVVVVVVK..sCK.",
      "..KFFK.KVVVVYVVVVK.KCsK.",
      "...KK..KvvvvvvvvvK.KFFK.",
    ];
  }

  const rows = [
    ".......KKKKKKKKKK.......",
    "......KHHHHHHHHHHK......",
    ".....KHhhHHHHHHHHHK.....",
    ".....KHHHHHHHHHHHHK.....",
    ".....KHHFFFFFFFFHHK.....",
    ".....KHFFHHFFHHFFHK.....",
    "....KDFGGGGKKGGGGFDK....",
    eyeRow,
    ".....KHFGGGffGGGFHK.....",
    ".....KHHHHHHHHHHHHK.....",
    mouthRow,
    ".......KHHHHHHHHK.......",
    "........KKKKKKKK........",
    ...torso,
    ".......KKKKKKKKKKK......",
  ];
  return renderMatrix(rows, PROF_COLORS, 8);
}

const LIGHTBULB_ROWS = [
  "..YYYYY..",
  ".YWWWWWY.",
  "YWWYYYWWY",
  "YWYYYYYWY",
  "YWWYYYWWY",
  ".YYYYYYY.",
  "..YGGGY..",
  "...GGG...",
  "...KKK...",
];

export function createSpriteSheet() {
  const mascot = {};
  for (const dir of ["down", "up", "left", "right"]) {
    mascot[dir] = [makeCatFrame(dir, 0), makeCatFrame(dir, 1)];
  }

  return {
    mascot,
    professor: {
      idle: makeProfessorPose("idle"),
      blink: makeProfessorPose("blink"),
      think: makeProfessorPose("think"),
      idea: makeProfessorPose("idea"),
    },
    lightbulb: renderMatrix(
      LIGHTBULB_ROWS,
      { Y: "#ffd166", W: "#fff8db", G: "#8e97b8", K: "#191534" },
      5
    ),
    tcpPacket: renderMatrix(
      FILE_PKT_ROWS,
      { C: "#38e8ff", W: "#e8fbff", F: "#9ff4ff", L: "#1997b8", B: "#b2efff" },
      2
    ),
    tcpRetry: renderMatrix(
      FILE_PKT_ROWS,
      { C: "#ffd166", W: "#fff8db", F: "#ffe799", L: "#c47f00", B: "#f6df94" },
      2
    ),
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
    udpPacket: renderMatrix(
      FILE_PKT_ROWS,
      { C: "#ffb347", W: "#fff5e1", F: "#ffd494", L: "#d96a1c", B: "#f8d49c" },
      2
    ),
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

export function drawClassroomBackground(canvas) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  const W = canvas.width;
  const H = canvas.height;

  // Cozy twilight classroom wall + subtle vertical panels
  ctx.fillStyle = "#221e42";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#27224b";
  for (let x = 0; x < W; x += 24) {
    ctx.fillRect(x, 0, 2, H);
  }

  // Framed pixel whiteboard (with upper headroom kept dark for lightbulb/dots)
  ctx.fillStyle = "#4e5672";
  ctx.fillRect(8, 19, W - 16, 80);
  ctx.fillStyle = "#8d98b5";
  ctx.fillRect(10, 21, W - 20, 76);
  ctx.fillStyle = "#d6e2ec";
  ctx.fillRect(13, 24, W - 26, 70);

  // Subtle whiteboard sheen
  ctx.fillStyle = "#e4eef5";
  ctx.fillRect(15, 26, 36, 4);
  ctx.fillRect(15, 30, 18, 4);

  // Faint marker diagrams on the whiteboard (TCP & UDP sketches)
  ctx.fillStyle = "rgba(25, 130, 175, 0.32)";
  ctx.fillRect(108, 34, 26, 3);
  ctx.fillRect(130, 32, 3, 7);
  ctx.fillRect(108, 42, 18, 3);
  ctx.fillRect(150, 32, 16, 12);
  ctx.fillStyle = "rgba(210, 120, 25, 0.34)";
  ctx.fillRect(176, 36, 14, 3);
  ctx.fillRect(194, 34, 14, 3);
  ctx.fillRect(184, 44, 24, 3);

  // Marker tray along bottom of whiteboard
  ctx.fillStyle = "#4e5672";
  ctx.fillRect(10, 96, W - 20, 5);
  ctx.fillStyle = "#7983a3";
  ctx.fillRect(12, 97, W - 24, 2);

  // Tiny dry-erase markers & eraser on the tray
  ctx.fillStyle = "#ff5577";
  ctx.fillRect(122, 94, 9, 3);
  ctx.fillStyle = "#38e8ff";
  ctx.fillRect(135, 94, 9, 3);
  ctx.fillStyle = "#50fa7b";
  ctx.fillRect(148, 94, 9, 3);
  ctx.fillStyle = "#2b2754";
  ctx.fillRect(166, 93, 14, 4);

  // Warm wooden classroom wainscoting / baseboard
  ctx.fillStyle = "#3d281f";
  ctx.fillRect(0, 101, W, H - 101);
  ctx.fillStyle = "#78513e";
  ctx.fillRect(0, 102, W, 3);
  ctx.fillStyle = "#5c3d2e";
  ctx.fillRect(0, 105, W, H - 105);
  ctx.fillStyle = "#4a3024";
  for (let x = 12; x < W; x += 24) {
    ctx.fillRect(x, 107, 16, H - 109);
  }
}

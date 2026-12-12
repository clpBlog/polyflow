// Repeatable finishes and printed matter for the Hung Hom entrance and its round lobby.
// The collars, turnstile badges, poster case, hoarding and signs share a single print atlas.
import { emblemOutlines, wall } from "./campusGeometry.js";

const W = 1536, H = 1024;
const prints = {
  notices: [8, 8, 996, 332], hoarding: [8, 356, 976, 492], events: [8, 866, 760, 64],
  exit: [8, 948, 248, 64], arrow: [810, 860, 152, 152], wrap: [1024, 8, 496, 602],
  race: [1004, 626, 192, 384], anita: [1212, 626, 312, 94], plaque: [1212, 740, 312, 214]
};

/** A print between two bearings on a column, or a whole flat page when a and b are omitted. */
export function stationPrint(out, key, left, right, low, high, a = 0, b = 1) {
  const [x, y, w, h] = prints[key];
  const u = t => (x + 0.5 + t * (w - 1)) / W;
  wall(out, left, right, low, high, [u(a), u(b)], [1 - (y + h - 0.5) / H, 1 - (y + 0.5) / H]);
}

function paint(w, h, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  let seed = 105;
  draw(canvas.getContext("2d"), () => (seed = seed * 16807 % 2147483647) / 2147483647);
  return canvas;
}

function printedMatter(c, rnd) {
  const mark = emblemOutlines(6);
  const page = (key, draw) => {
    const [x, y, w, h] = prints[key];
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    draw(w, h);
    c.restore();
  };
  const red = "#92203b", ink = "#2b4058";
  const box = (color, x, y, w, h) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  };
  const text = (value, x, y, width, size, color = ink, font = "Arial") => {
    c.fillStyle = color;
    c.textAlign = "center";
    c.font = `600 ${size}px ${font}, 'PingFang TC', sans-serif`;
    c.fillText(value, x, y, width);
  };
  const polygon = (color, points) => {
    c.beginPath();
    for (const [i, [x, y]] of points.entries()) i ? c.lineTo(x, y) : c.moveTo(x, y);
    c.closePath();
    c.fillStyle = color;
    c.fill();
  };
  const crest = (x, y, size) => {
    for (const shape of mark) polygon(red, shape.map(([u, v]) => [x + u * size, y + v * size]));
  };
  const waves = (w, y, height, color) => {
    c.strokeStyle = color;
    for (let i = 0; i < 14; i++) {
      c.beginPath();
      c.moveTo(-2, y + height * i / 14);
      c.bezierCurveTo(w * 0.3, y - height * 1.3, w * 0.49, y + i * height / 7, w * 0.7, y - height * 0.4);
      c.quadraticCurveTo(w * 0.82, y - height * 0.8, w + 2, y + height * (1 - i / 14));
      c.stroke();
    }
  };
  page("hoarding", (w, h) => {
    box("#eeedef", 0, 0, w, h);
    crest(488, 131, 50);
    text("THE HONG KONG", 488, 177, 168, 17, ink, "Georgia");
    text("POLYTECHNIC UNIVERSITY", 488, 196, 232, 17, ink, "Georgia");
    text("香港理工大學", 488, 214, 180, 16);
    waves(w, 286, 88, "#818693aa");
    for (let x = w / 4; x < w; x += w / 4) box("#77798255", x, 0, 1.5, h);
  });
  page("wrap", (w, h) => {
    const tone = c.createLinearGradient(0, 0, w * 0.5, h);
    tone.addColorStop(0, "#f6f7f9");
    tone.addColorStop(0.58, "#dfeaf6");
    tone.addColorStop(1, "#b2d9de");
    box(tone, 0, 0, w, h);
    crest(104, 48, 38);
    text("THE HONG KONG", 187, 37, 109, 12, ink, "Georgia");
    text("POLYTECHNIC UNIVERSITY", 208, 52, 155, 12, ink, "Georgia");
    text("香港理工大學", 169, 66, 79, 11);
    text("POLYU", 367, 44, 107, 25);
    text("REHAB", 367, 67, 107, 25, "#4d9399");
    text("The 3rd International Conference on", 248, 118, 396, 20);
    text("EDUCATION INNOVATIONS IN", 248, 160, 443, 30, "#355c8d");
    for (const [i, letter] of [..."HCH"].entries()) {
      const x = 186 + 62 * i, y = i === 1 ? 248 : 229;
      box(["#577d7a", "#ad6d58", "#467fa4"][i], x - 28, y - 46, 56, 61);
      text(letter, x, y, 45, 43, "white");
    }
    text("HEALTHCARE", 248, 302, 263, 26);
    text("CLINICAL EDUCATION", 248, 339, 339, 26);
    waves(w, 479, 103, "#ffffffcc");
    box(ink, 92, 382, 312, 2);
    text("The Hong Kong Polytechnic University", 248, 425, 355, 16);
    text("17 – 18 December", 248, 497, 270, 22);
    box("#6cafa599", 0, h - 18, w, 6);
  });
  page("race", (w, h) => {
    box("#fffeff", 0, 0, w, h);
    crest(62, 24, 24);
    text("PolyU", 108, 33, 66, 22, red, "Georgia");
    text("STANDARD CHARTERED", 96, 59, 166, 13);
    text("HONG KONG MARATHON", 96, 76, 166, 13);
    for (const [x, y, color] of [[68, 105, "#385367"], [121, 96, "#dd465c"]]) {
      polygon(color, [[-14, 0], [-31, 7], [-48, 29], [-32, 42], [-24, 32], [-24, 88],
        [24, 88], [24, 32], [32, 42], [48, 29], [31, 7], [14, 0], [0, 9]].map(([a, b]) => [x + a, y + b]));
    }
    waves(w, 202, 24, "#c6d4e4");
    text("JOIN", 96, 260, 123, 45, red);
    text("THE POLYU RUNNING TEAM", 96, 281, 178, 16, red);
    text("香港理工大學", 96, 320, 130, 14);
    waves(w, 369, 30, "#a3294d");
  });
  page("arrow", () => {
    c.fillStyle = "#008953";
    c.beginPath();
    c.arc(76, 76, 75, 0, 2 * Math.PI);
    c.fill();
    polygon("white", [[115, 28], [133, 46], [87, 92], [117, 122], [30, 122], [30, 35], [60, 65]]);
  });
  page("anita", () => {
    text("陳麗玲樓", 156, 37, 141, 34, "#fff9e8");
    text("Anita Chan Lai Ling Building", 156, 80, 300, 23, "#fff9e8");
  });
  page("plaque", (w, h) => {
    box("#3b3030", 0, 0, w, h);
    crest(82, 46, 44);
    text("陳麗玲樓", 82, 96, 125, 17, "#daa673");
    text("Anita Chan Lai Ling Building", 82, 117, 144, 11, "#daa673");
    for (let i = 0; i < 8; i++) box("#a07e5a", 22, 136 + i * 7, i === 7 ? 72 : 117, 2);
    box("#967855", 160, 10, 141, 194);
    for (let i = 0; i < 9; i++) box("#594636", 178 + i * 12, 50 - i * 3, 9, 106 + i * 4);
  });
  page("exit", (w, h) => {
    box("#087451", 0, 0, w, h);
    text("出口   EXIT", w / 2, 48, 223, 44, "white");
  });
  page("events", (w) => text("Events at PolyU     理大活動", w / 2, 50, w - 14, 52, "#fff3da"));
  page("notices", (w, h) => {
    box("#aaa9a3", 0, 0, w, h);
    const colors = ["#ab3c4b", "#5f8e98", "#e2ab65", "#4b72a0", "#385868", "#518566", "#c08a91"];
    const headings = ["PolyU", "ARTS", "設計", "MUSIC", "EXPO", "SPORT", "講座", "OPEN DAY"];
    for (let i = 0; i < 12; i++) {
      const x = 7 + i * 82, rows = i % 5 ? 3 : 2, height = 318 / rows;
      for (let j = 0; j < rows; j++) {
        const y = 8 + j * height, hue = colors[Math.floor(rnd() * colors.length)];
        box("#594e4c", x + 2, y + 2, 79, height - 3);
        box(j === 1 && i % 3 ? "#e1eced" : "#f8f5ef", x, y, 79, height - 3);
        box(hue, x + 4, y + 5, 71, 19);
        text(headings[(i + j * 5) % headings.length], x + 39, y + 20, 69, 15, "white");
        if ((i + j) % 3) {
          box(hue, x + 5, y + 30, 69, height * 0.34);
          polygon("#fff9dcbe", [[x + 5, y + 33], [x + 70, y + height * 0.48], [x + 27, y + height * 0.6]]);
        }
        for (let k = (i + j) % 3 ? height * 0.34 + 37 : 33; k < height - 8; k += 6)
          box("#6e6b69", x + 6, y + k, 43 + 23 * rnd(), 2);
      }
    }
    polygon("#ffffff30", [[0, 0], [w * 0.42, 0], [w * 0.28, h], [0, h]]);
  });
}

// Red quarry tile, the ivory nosing and the pair of terrazzo squares seen across the passage.
function tiles(count, inlay = false) {
  const size = count === 1 ? 128 : inlay ? 576 : 256;
  return paint(size, size, (c, rnd) => {
    const pitch = size / count;
    c.fillStyle = inlay ? "#bfbab0" : "#b7aba0";
    c.fillRect(0, 0, size, size);
    for (let i = 0; i < count; i++) for (let j = 0; j < count; j++) {
      const d = Math.min(i, j, count - 1 - i, count - 1 - j);
      if (inlay && (d === 0 || d > 3 && d < count / 2 - 2)) continue;
      const v = Math.round(14 * rnd());
      c.fillStyle = count === 1 ? "#f5edd7" : `rgb(${130 + v},${69 + v},${56 + v})`;
      c.fillRect(i * pitch + 0.75, j * pitch + 0.75, pitch - 1.5, pitch - 1.5);
      c.fillStyle = "#392c292e";
      c.fillRect(i * pitch + 1, j * pitch + 1, pitch - 2, 1);
    }
    for (let k = 0; k < size * size * 0.13; k++) {
      c.fillStyle = rnd() < 0.52 ? "#332e2b33" : "#fffdf637";
      c.fillRect(rnd() * size, rnd() * size, 1 + rnd(), 1 + rnd());
    }
    if (inlay) {
      c.strokeStyle = "#69645f";
      c.lineWidth = 1.25;
      c.strokeRect(0, 0, size, size);
      for (const [r, color] of [[10, "#c7654d"], [5, "#ffda73"]]) {
        c.fillStyle = color;
        c.beginPath();
        c.arc(size * 0.32, 12, r, 0, 2 * Math.PI);
        c.fill();
      }
    }
  });
}

export function stationMaterials(scene, lit) {
  const material = (canvas, options = {}) => scene.material({ map: scene.texture(canvas, true), roughness: 0.81, ...options });
  const pPrint = lit(material(paint(W, H, printedMatter), { alphaTest: 0.35 }), 0x94847b);
  const pLamp = lit(scene.material({ color: 0xfff7e7, roughness: 0.3 }), 0xffdc92);
  const pStuds = material(paint(64, 64, c => {
    const brass = c.createRadialGradient(26, 22, 2, 32, 32, 19);
    for (const [x, color] of [[0, "#fff6cf"], [0.7, "#d2ac52"], [0.86, "#987434"], [1, "#604f38"]]) brass.addColorStop(x, color);
    c.fillStyle = brass;
    c.beginPath();
    c.arc(32, 32, 19, 0, 2 * Math.PI);
    c.fill();
  }), { alphaTest: 0.28, metalness: 0.35, roughness: 0.4 });
  const grain = paint(64, 128, (c, rnd) => {
    for (let i = 0; i < 128; i++) {
      const v = Math.floor(180 + 12 * rnd());
      c.fillStyle = `rgb(${v},${v + 3},${v + 6})`;
      c.fillRect(0, i, 64, 1);
    }
    const polish = c.createLinearGradient(0, 0, 64, 0);
    for (const [stop, tone] of [[0, "#32353c40"], [0.15, "#ffffffb0"], [0.32, "#181f2666"], [0.62, "#ffffff4c"],
      [0.8, "#ffffffbf"], [0.92, "#3b47541c"], [1, "#32353c40"]]) polish.addColorStop(stop, tone);
    c.fillStyle = polish;
    c.fillRect(0, 0, 64, 128);
  });
  const pSteel = scene.physical({ map: scene.texture(grain, true), roughness: 0.29, metalness: 0.72 }, 0.95);
  const cement = paint(192, 192, (c, rnd) => {
    c.fillStyle = "#e3dfd8";
    c.fillRect(0, 0, 192, 192);
    for (let i = 0; i < 9000; i++) {
      c.fillStyle = i % 2 ? "#ffffff33" : "#5348400f";
      c.fillRect(192 * rnd(), 192 * rnd(), 1 + rnd(), 1 + rnd());
    }
  });
  const pSoffit = material(cement);
  const pColumn = scene.material({ map: pSoffit.map, color: 0xb1aca9, roughness: 0.93 });
  const shade = paint(96, 96, c => {
    const shadow = c.createRadialGradient(48, 48, 3, 48, 48, 48);
    for (const [t, color] of [[0, "white"], [0.4, "#959595"], [0.7, "#242424"], [1, "black"]]) shadow.addColorStop(t, color);
    c.fillStyle = shadow;
    c.fillRect(0, 0, 96, 96);
  });
  const pShade = scene.material({ alphaMap: scene.texture(shade, false), color: 0x120f0c, transparent: true, opacity: 0.68, depthWrite: false });
  const pGreen = scene.material({ color: 0x4eefaa, emissive: 0x24eb87, emissiveIntensity: 0.68, roughness: 0.4 });
  return {
    gate: { pPrint, pSteel, pSoffit, pColumn, pShade, pGreen, pStuds, pTile: material(tiles(8)), pNose: material(tiles(1)),
      pInlay: material(tiles(24, true)), pTactile: scene.material({ color: 0xd7b661, roughness: 0.54, metalness: 0.31 }) },
    lobby: { pPrint, pSteel, pLamp, interior: scene.landmark.granite }
  };
}

// Textures procédurales (canvas) : aucune dépendance externe
import * as THREE from 'three';

function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function noise(g, w, h, n, a, cols) {
  for (let i = 0; i < n; i++) { g.fillStyle = cols[i % cols.length]; g.globalAlpha = a * Math.random(); g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2); }
  g.globalAlpha = 1;
}

export const TEX = {};
export function initTextures() {
  TEX.asphalt = canvas(512, 512, (g, w, h) => {
    g.fillStyle = '#3b3d40'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 30000, 0.5, ['#222', '#555', '#4a4a4a', '#2c2c2e', '#666']);
    for (let i = 0; i < 6; i++) { g.strokeStyle = 'rgba(20,20,20,0.35)'; g.lineWidth = 1 + Math.random() * 2; g.beginPath(); let x = Math.random() * w, y = Math.random() * h; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (Math.random() - 0.5) * 60; y += (Math.random() - 0.5) * 60; g.lineTo(x, y); } g.stroke(); }
  });
  TEX.sidewalk = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#a9a59c'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 6000, 0.4, ['#8d8a83', '#bcb8ae', '#9a978f']);
    g.strokeStyle = '#7f7b73'; g.lineWidth = 2;
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(0, i * 64); g.lineTo(w, i * 64); g.stroke(); g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, h); g.stroke(); }
  });
  TEX.grass = canvas(512, 512, (g, w, h) => {
    g.fillStyle = '#5d7a3a'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 40000, 0.6, ['#4c6a2c', '#6f8c45', '#7c9a4e', '#435d27', '#8aa35a']);
  });
  TEX.dirt = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#7a5f43'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 12000, 0.6, ['#5e4632', '#8f7254', '#6b523b', '#a08566']);
  });
  TEX.gravel = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#8e8a82'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 16000, 0.8, ['#6d6a64', '#b0aca3', '#5a5752', '#c9c5bb']);
  });
  TEX.brick = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#b9b2a6'; g.fillRect(0, 0, w, h);
    const bh = 16, bw = 42;
    for (let r = 0; r < h / bh; r++) for (let c = -1; c < w / bw + 1; c++) {
      const x = c * bw + (r % 2 ? bw / 2 : 0);
      const l = 40 + Math.random() * 14; g.fillStyle = `hsl(${12 + Math.random() * 10},${45 + Math.random() * 15}%,${l}%)`;
      g.fillRect(x + 1.5, r * bh + 1.5, bw - 3, bh - 3);
    }
    noise(g, w, h, 4000, 0.25, ['#000', '#fff']);
  });
  TEX.block = canvas(256, 256, (g, w, h) => {   // parpaing brut
    g.fillStyle = '#8f8f8c'; g.fillRect(0, 0, w, h);
    const bh = 32, bw = 64;
    for (let r = 0; r < h / bh; r++) for (let c = -1; c < w / bw + 1; c++) {
      const x = c * bw + (r % 2 ? bw / 2 : 0);
      g.fillStyle = `hsl(40,3%,${50 + Math.random() * 8}%)`; g.fillRect(x + 1.5, r * bh + 1.5, bw - 3, bh - 3);
    }
    noise(g, w, h, 6000, 0.3, ['#555', '#bbb']);
  });
  TEX.plaster = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 12000, 0.12, ['#000', '#888', '#ddd']);
  });
  TEX.tiles = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#7a3b26'; g.fillRect(0, 0, w, h);
    for (let r = 0; r < 16; r++) for (let c = 0; c < 8; c++) {
      g.fillStyle = `hsl(${14 + Math.random() * 6},${50 + Math.random() * 15}%,${28 + Math.random() * 12}%)`;
      g.beginPath(); g.ellipse(c * 32 + (r % 2) * 16 + 16, r * 16 + 10, 16, 9, 0, 0, Math.PI); g.fill();
    }
  });
  TEX.slate = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#3e4247'; g.fillRect(0, 0, w, h);
    for (let r = 0; r < 16; r++) for (let c = 0; c < 10; c++) { g.fillStyle = `hsl(210,6%,${22 + Math.random() * 10}%)`; g.fillRect(c * 26 + (r % 2) * 13, r * 16, 24, 15); }
  });
  TEX.concrete = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#9d9b96'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 14000, 0.3, ['#7d7b77', '#b7b5b0', '#8a8884']);
  });
  TEX.metal = canvas(256, 256, (g, w, h) => {   // bardage ondulé
    for (let x = 0; x < w; x++) { const v = 150 + 40 * Math.sin(x / 4); g.fillStyle = `rgb(${v},${v + 4},${v + 8})`; g.fillRect(x, 0, 1, h); }
    noise(g, w, h, 3000, 0.15, ['#000']);
  });
  TEX.wood = canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#a0723f'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) { g.strokeStyle = `rgba(80,45,15,${Math.random() * 0.4})`; g.beginPath(); g.moveTo(0, Math.random() * h); g.bezierCurveTo(w / 3, Math.random() * h, w * 2 / 3, Math.random() * h, w, Math.random() * h); g.stroke(); }
  });
}

// façade vitrée (un étage = une bande de 8 vitrages)
export function curtainTextures(tint = '#2c4a66') {
  const pane = (g, w, h, lit) => {
    g.fillStyle = '#9aa3ab'; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 8; k++) {
      const x = k * w / 8 + 4, y = 10, pw = w / 8 - 8, ph = h - 26;
      if (lit === undefined) { const gr = g.createLinearGradient(x, y, x + pw, y + ph); gr.addColorStop(0, tint); gr.addColorStop(0.5, '#6f8fae'); gr.addColorStop(1, tint); g.fillStyle = gr; }
      else g.fillStyle = Math.random() < lit ? `hsl(${35 + Math.random() * 15},90%,${55 + Math.random() * 20}%)` : '#000';
      g.fillRect(x, y, pw, ph);
    }
    g.fillStyle = lit === undefined ? '#6d757c' : '#000'; g.fillRect(0, h - 14, w, 14);
  };
  return { map: canvas(512, 96, (g, w, h) => pane(g, w, h)), lit: canvas(512, 96, (g, w, h) => pane(g, w, h, 0.55)) };
}

export function textTexture(text, { w = 512, h = 128, bg = '#1c2a3a', fg = '#fff', font = 'bold 64px Segoe UI, Arial' } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = parseInt(font.match(/(\d+)px/)[1]);
  while (g.measureText(text).width > w * 0.92 && size > 12) { size -= 4; g.font = font.replace(/\d+px/, size + 'px'); }
  g.fillText(text, w / 2, h / 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

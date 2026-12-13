// Fabriques de modèles 3D procéduraux détaillés : bâtiments par étapes, véhicules, personnages
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TEX, textTexture, curtainTextures } from './textures.js';

const matCache = new Map();
export function M(color, o = {}) {
  const k = color + JSON.stringify(o);
  if (matCache.has(k)) return matCache.get(k);
  const m = new THREE.MeshStandardMaterial({ color, roughness: o.r ?? 0.8, metalness: o.m ?? 0, map: o.map || null, emissive: o.e ?? 0x000000, emissiveIntensity: o.ei ?? 1, transparent: !!o.t, opacity: o.op ?? 1, side: o.ds ? THREE.DoubleSide : THREE.FrontSide });
  if (o.map && o.rep) { m.map = o.map.clone(); m.map.needsUpdate = true; m.map.repeat.set(o.rep[0], o.rep[1]); }
  matCache.set(k, m); return m;
}
// matériaux partagés animés (nuit)
export const SHARED = {};
export function initSharedMaterials() {
  SHARED.winLit = new THREE.MeshStandardMaterial({ color: 0x2a3440, roughness: 0.1, metalness: 0.6, emissive: 0xffc77a, emissiveIntensity: 0 });
  SHARED.winDark = new THREE.MeshStandardMaterial({ color: 0x27313b, roughness: 0.08, metalness: 0.7 });
  SHARED.glass = new THREE.MeshStandardMaterial({ color: 0x1d2630, roughness: 0.05, metalness: 0.8 });
  SHARED.head = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff2d0, emissiveIntensity: 0.2, roughness: 0.2 });
  SHARED.tail = new THREE.MeshStandardMaterial({ color: 0x8a0a0a, emissive: 0xff1a1a, emissiveIntensity: 0.3, roughness: 0.3 });
  SHARED.lamp = new THREE.MeshStandardMaterial({ color: 0xffeecc, emissive: 0xffd28a, emissiveIntensity: 0 });
  SHARED.tire = M(0x151515, { r: 0.9 });
  SHARED.rim = M(0xb8bcc2, { r: 0.3, m: 0.9 });
  SHARED.chrome = M(0xdddddd, { r: 0.15, m: 1 });
  SHARED.black = M(0x1a1a1a, { r: 0.7 });
  SHARED.trim = M(0xf1efe9, { r: 0.6 });
  SHARED.raw = M(0xffffff, { map: TEX.block, rep: [3, 1], r: 0.95 });
  SHARED.concrete = M(0xffffff, { map: TEX.concrete, rep: [3, 3], r: 0.9 });
  SHARED.dirt = M(0xffffff, { map: TEX.dirt, rep: [4, 4], r: 1 });
  SHARED.scaffold = M(0xc9ccd0, { r: 0.4, m: 0.7 });
  SHARED.plank = M(0xffffff, { map: TEX.wood, r: 0.8 });
  SHARED.orange = M(0xff7a1a, { r: 0.6 });
  SHARED.yellow = M(0xf5c518, { r: 0.45, m: 0.2 });
  SHARED.curtains = ['#24425e', '#2f4f4f', '#3b3f52', '#1f3a4f'].map(t => { const c = curtainTextures(t); return new THREE.MeshStandardMaterial({ map: c.map, emissiveMap: c.lit, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.12, metalness: 0.75 }); });
}

function box(g, w, h, d, mat, x = 0, y = 0, z = 0, ry = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.rotation.y = ry; g.add(m); return m;
}
function cyl(g, rt, rb, h, mat, x = 0, y = 0, z = 0, seg = 12) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat); m.position.set(x, y, z); g.add(m); return m;
}
// fusionne les maillages d'un groupe par matériau (moins d'appels de rendu)
export function mergeGroup(group, shadow = true) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const byMat = new Map(); const keep = [];
  group.traverse(o => {
    if (o.isMesh && !o.userData.keep) {
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!byMat.has(o.material)) byMat.set(o.material, []);
      byMat.get(o.material).push(g);
    } else if (o.isMesh) keep.push(o);
  });
  for (const c of [...group.children]) if (!keep.includes(c)) group.remove(c);
  for (const [mat, geos] of byMat) {
    const mg = mergeGeometries(geos, false); const mesh = new THREE.Mesh(mg, mat);
    mesh.castShadow = shadow; mesh.receiveShadow = true; group.add(mesh);
    geos.forEach(g => g.dispose());
  }
  return group;
}

// ---------- Toit à deux pans ----------
function gableRoof(w, d, h, mat, overhang = 0.4) {
  const s = new THREE.Shape();
  const hw = w / 2 + overhang;
  s.moveTo(-hw, 0); s.lineTo(hw, 0); s.lineTo(0, h); s.lineTo(-hw, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: d + overhang * 2, bevelEnabled: false });
  g.translate(0, 0, -(d + overhang * 2) / 2);
  // UV simples pour la texture de tuiles
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + pos.getY(i)) / 3, pos.getZ(i) / 3);
  return new THREE.Mesh(g, mat);
}

const FACADES = [0xe9e1d0, 0xf2ead8, 0xdcd3c1, 0xe8d9bf, 0xd9cfc4, 0xefe6dc, 0xcfc6b8, 0xe3d5c0, 0xd6dad7, 0xf0dcc8];
const SHUTTERS = [0x5c7f6a, 0x5a6f8c, 0x8a3a2f, 0x7a7d80, 0x3f5f7a, 0x9a8a5a];

function seeded(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 10000) / 10000; }; }

// Définitions de types de bâtiments
export const BTYPES = {
  house: { label: 'Maison', cost: 145000, cap: 4, jobs: 0 },
  apartment: { label: 'Immeuble', cost: 980000, cap: 16, jobs: 0 },
  shop: { label: 'Commerce', cost: 260000, cap: 0, jobs: 3 },
  depot: { label: 'Entreprise BTP', cost: 400000, cap: 0, jobs: 6 },
  yard: { label: 'Négoce matériaux', cost: 380000, cap: 0, jobs: 3 },
  garage: { label: 'Garage & Taxis', cost: 300000, cap: 0, jobs: 3 },
  townhall: { label: 'Mairie', cost: 700000, cap: 0, jobs: 3 },
  office: { label: 'Bureaux', cost: 820000, cap: 0, jobs: 10 },
  factory: { label: 'Atelier industriel', cost: 900000, cap: 0, jobs: 12 },
  cafe: { label: 'Café-restaurant', cost: 220000, cap: 0, jobs: 3 },
  tower: { label: 'Tour résidentielle', cost: 4200000, cap: 60, jobs: 0 },
  hq: { label: 'Gratte-ciel de bureaux', cost: 5200000, cap: 0, jobs: 45 },
};

// Construit la vue d'un bâtiment, découpée en parties par étape de chantier
export function makeBuilding(type, seed, name = '') {
  const rnd = seeded(seed);
  const root = new THREE.Group();
  const parts = { pit: new THREE.Group(), slab: new THREE.Group(), floors: [], roof: new THREE.Group(), finish: new THREE.Group(), scaffold: new THREE.Group(), garden: new THREE.Group(), crane: null };
  const facade = M(FACADES[Math.floor(rnd() * FACADES.length)], { map: TEX.plaster, r: 0.92 });
  const brick = M(0xffffff, { map: TEX.brick, rep: [2, 1], r: 0.9 });
  let W = 10, D = 9, FH = 2.9, NF = 1, roofKind = 'gable', z0 = -2;
  if (type === 'house') { W = 9 + Math.floor(rnd() * 3); D = 8 + Math.floor(rnd() * 2); NF = rnd() < 0.55 ? 2 : 1; }
  else if (type === 'apartment') { W = 18; D = 13; NF = 4 + Math.floor(rnd() * 2); roofKind = 'flat'; z0 = -1; }
  else if (type === 'shop' || type === 'cafe') { W = 16; D = 12; NF = 1; FH = 4; roofKind = 'flat'; z0 = 0; }
  else if (type === 'townhall') { W = 18; D = 12; NF = 2; FH = 3.6; roofKind = 'mansard'; z0 = -1; }
  else if (type === 'office') { W = 17; D = 14; NF = 5; FH = 3.4; roofKind = 'flat'; z0 = -1; }
  else if (type === 'tower' || type === 'hq') { W = 17; D = 17; NF = 12 + Math.floor(rnd() * 18); FH = 3.3; roofKind = 'flat'; z0 = -1; }
  else if (['depot', 'yard', 'garage', 'factory'].includes(type)) { W = type === 'factory' ? 20 : 15; D = type === 'factory' ? 16 : 11; NF = 1; FH = type === 'garage' ? 5 : 6.5; roofKind = 'shed'; z0 = -4.5; }
  const H = NF * FH;
  const glassy = type === 'tower' || type === 'hq';
  const wallMat = glassy ? SHARED.curtains[Math.floor(rnd() * SHARED.curtains.length)] : type === 'house' && rnd() < 0.3 ? brick : (roofKind === 'shed' ? M(0xffffff, { map: TEX.metal, rep: [4, 1], r: 0.5, m: 0.5 }) : facade);

  // --- terrassement
  const pit = new THREE.Mesh(new THREE.BoxGeometry(W + 2, 0.2, D + 2), SHARED.dirt); pit.position.set(0, 0.1, z0); parts.pit.add(pit);
  const mound = new THREE.Mesh(new THREE.ConeGeometry(3.2, 2.4, 9), SHARED.dirt); mound.position.set(Math.min(W / 2 + 2.5, 8.5), 1.2, Math.max(z0 - D / 2 - 2.5, -8.5));   // au fond du terrain, loin de l'aire de livraison mound.userData.keep = true; mound.castShadow = true; parts.pit.add(mound);
  parts.mound = mound;
  // --- fondations
  box(parts.slab, W + 0.6, 0.45, D + 0.6, SHARED.concrete, 0, 0.22, z0);
  // --- étages
  for (let f = 0; f < NF; f++) {
    const fg = new THREE.Group(); fg.position.y = 0.45 + f * FH;
    const raw = box(fg, W, FH, D, SHARED.raw, 0, FH / 2, z0); raw.userData.keep = true; raw.castShadow = raw.receiveShadow = true;
    raw.userData.final = wallMat;
    fg.userData.wall = raw;
    // dalle d'étage
    if (f > 0 || type === 'apartment' || type === 'office') box(fg, W + 0.3, 0.25, D + 0.3, SHARED.concrete, 0, 0.1, z0);
    parts.floors.push(fg);
  }
  // --- toiture
  const roofY = 0.45 + H;
  if (roofKind === 'gable') {
    const tiles = rnd() < 0.7 ? M(0xffffff, { map: TEX.tiles, r: 0.85 }) : M(0xffffff, { map: TEX.slate, r: 0.7 });
    const r = gableRoof(D, W, 2.6 + rnd(), tiles); r.rotation.y = Math.PI / 2; r.position.set(0, roofY, z0); parts.roof.add(r);
    box(parts.roof, 0.7, 1.6, 0.7, brick, W / 4, roofY + 1.9, z0 - D / 5); // cheminée
  } else if (roofKind === 'mansard') {
    box(parts.roof, W + 0.4, 0.3, D + 0.4, SHARED.trim, 0, roofY + 0.15, z0);
    const sl = M(0xffffff, { map: TEX.slate, r: 0.6 });
    const m = new THREE.Mesh(new THREE.CylinderGeometry(Math.SQRT2 * 4.5, Math.SQRT2 * 6.4, 2.6, 4, 1), sl);
    m.rotation.y = Math.PI / 4; m.scale.set(W / 12.8, 1, D / 12.8); m.position.set(0, roofY + 1.6, z0); parts.roof.add(m);
    box(parts.roof, 2.2, 3, 2.2, facade, 0, roofY + 3.2, z0 + D / 2 - 1.2);  // tour de l'horloge
    const clock = box(parts.roof, 1.4, 1.4, 0.05, M(0xffffff, { map: textTexture('🕒', { w: 128, h: 128, bg: '#f4f1e8', fg: '#222', font: '96px Segoe UI Emoji' }) }), 0, roofY + 3.4, z0 + D / 2 - 0.07);
    cyl(parts.roof, 0.05, 0.05, 4, SHARED.chrome, -W / 2 + 1, roofY + 2, z0 + D / 2 - 0.5);
    box(parts.roof, 1.2, 0.8, 0.02, M(0x1f4fa0), -W / 2 + 1.6, roofY + 3.5, z0 + D / 2 - 0.5);
  } else if (roofKind === 'flat') {
    box(parts.roof, W + 0.2, 0.3, D + 0.2, SHARED.concrete, 0, roofY + 0.15, z0);
    for (const [x, z, w, d] of [[0, D / 2, W + 0.2, 0.25], [0, -D / 2, W + 0.2, 0.25], [W / 2, 0, 0.25, D], [-W / 2, 0, 0.25, D]]) box(parts.roof, w, 0.9, d, SHARED.trim, x, roofY + 0.6, z0 + z);
    if (glassy) { cyl(parts.roof, 0.15, 0.25, 14, SHARED.chrome, 3, roofY + 7, z0); cyl(parts.roof, 4, 4, 0.2, SHARED.concrete, -3, roofY + 0.5, z0 + 2); box(parts.roof, 4, 3, 4, M(0x8a9096, { m: 0.6 }), 4, roofY + 1.5, z0 - 4); }
    if (type !== 'shop' && type !== 'cafe') { box(parts.roof, 2.2, 1.6, 2.2, M(0x9aa0a6, { m: 0.6, r: 0.4 }), W / 4, roofY + 1.1, z0); box(parts.roof, 3, 2.4, 2.6, SHARED.concrete, -W / 4, roofY + 1.4, z0 - 1); }
  } else { // shed : toit bac acier
    const r = gableRoof(D, W, 1.4, M(0x8e969c, { map: TEX.metal, rep: [6, 1], r: 0.45, m: 0.6 }), 0.3); r.rotation.y = Math.PI / 2; r.position.set(0, roofY, z0); parts.roof.add(r);
  }
  // --- finitions : fenêtres, portes, volets, enseignes
  const fin = parts.finish;
  const shutter = M(SHUTTERS[Math.floor(rnd() * SHUTTERS.length)], { r: 0.6 });
  const zf = z0 + D / 2;
  for (let f = 0; f < NF; f++) {
    const y = 0.45 + f * FH + FH * 0.55;
    if (roofKind === 'shed' || glassy) break;
    if ((type === 'shop' || type === 'cafe') && f === 0) continue;
    const nw = Math.max(2, Math.floor(W / 3.2));
    for (let k = 0; k < nw; k++) {
      const x = -W / 2 + (k + 0.5) * W / nw;
      if (f === 0 && type === 'house' && Math.abs(x) < 1.6) continue;
      for (const side of [1, -1]) {
        const z = z0 + side * (D / 2 + 0.03);
        const lit = rnd() < 0.45;
        box(fin, 1.2, 1.45, 0.06, lit ? SHARED.winLit : SHARED.winDark, x, y, z);
        box(fin, 1.42, 0.12, 0.16, SHARED.trim, x, y - 0.78, z);   // appui
        box(fin, 1.38, 1.6, 0.04, SHARED.trim, x, y, z - side * 0.02);
        if (type === 'house' || type === 'townhall') { box(fin, 0.62, 1.5, 0.05, shutter, x - 0.95, y, z + side * 0.03); box(fin, 0.62, 1.5, 0.05, shutter, x + 0.95, y, z + side * 0.03); }
        if ((type === 'apartment') && f > 0 && side === 1 && k % 2 === 0) {   // balcons
          box(fin, 2.6, 0.18, 1.3, SHARED.concrete, x, y - 1.05, z + 0.65);
          box(fin, 2.6, 0.9, 0.05, M(0x30363c, { m: 0.8, r: 0.3 }), x, y - 0.55, z + 1.28);
        }
      }
    }
    // fenêtres latérales
    for (const sx of [1, -1]) box(fin, 0.06, 1.4, 1.1, rnd() < 0.5 ? SHARED.winLit : SHARED.winDark, sx * (W / 2 + 0.03), y, z0);
  }
  if (type === 'house') {
    box(fin, 1.1, 2.15, 0.08, M(0x5b3a24, { r: 0.6 }), 0, 0.45 + 1.08, zf + 0.04);
    box(fin, 1.6, 0.08, 0.9, SHARED.trim, 0, 0.45 + 2.35, zf + 0.45);
    box(fin, 1.4, 0.18, 1.2, SHARED.concrete, 0, 0.5, zf + 0.6);
  } else if (type === 'shop' || type === 'cafe') {
    box(fin, W - 1.5, 2.8, 0.08, SHARED.glass, 0, 0.45 + 1.7, zf + 0.04);
    const aw = new THREE.Mesh(new THREE.BoxGeometry(W - 1, 0.12, 2.2), M(type === 'cafe' ? 0x8b1f2b : 0x1f6b48, { r: 0.7 }));
    aw.position.set(0, 0.45 + 3.4, zf + 1.05); aw.rotation.x = 0.28; fin.add(aw);
    const sign = box(fin, W - 3, 1.0, 0.12, M(0xffffff, { map: textTexture(name || 'Commerce', { bg: type === 'cafe' ? '#2b1416' : '#10251b', fg: '#ffe9b0' }), e: 0xffffff, ei: 0.35 }), 0, 0.45 + 4.6, zf + 0.12);
    sign.userData.keep = true;
    if (type === 'cafe') for (let k = 0; k < 3; k++) { cyl(fin, 0.45, 0.45, 0.05, SHARED.chrome, -4 + k * 4, 0.95, zf + 3); cyl(fin, 0.04, 0.04, 0.8, SHARED.chrome, -4 + k * 4, 0.55, zf + 3); }
  } else if (roofKind === 'shed') {
    for (let k = 0; k < (type === 'garage' ? 3 : 2); k++) {
      const n = type === 'garage' ? 3 : 2; const x = -W / 2 + (k + 0.5) * W / n;
      box(fin, W / n - 1.2, FH * 0.7, 0.1, M(0x9fa6ad, { map: TEX.metal, r: 0.4, m: 0.7 }), x, 0.45 + FH * 0.35, zf + 0.05);
    }
    const lbl = { depot: name || 'BTP', yard: name || 'Matériaux', garage: name || 'Garage', factory: name || 'Atelier' }[type];
    const sign = box(fin, W * 0.7, 1.2, 0.12, M(0xffffff, { map: textTexture(lbl, { bg: '#0f1d2e', fg: '#ffd24a' }), e: 0xffffff, ei: 0.3 }), 0, 0.45 + FH + 0.2, zf + 0.12);
    sign.userData.keep = true;
  } else {
    box(fin, 2.4, 2.6, 0.08, SHARED.glass, 0, 0.45 + 1.3, zf + 0.05);
    box(fin, 3, 0.2, 1.6, SHARED.concrete, 0, 0.45 + 2.8, zf + 0.8);
    if (type === 'townhall') {
      const sign = box(fin, 6, 0.8, 0.1, M(0xffffff, { map: textTexture('MAIRIE', { bg: '#f1ece0', fg: '#1d2b4a', font: 'bold 70px Georgia' }) }), 0, 0.45 + FH * 2 - 0.4, zf + 0.06); sign.userData.keep = true;
      for (let k = 0; k < 4; k++) cyl(fin, 0.3, 0.32, FH - 0.3, facade, -4.5 + k * 3, 0.45 + FH / 2, zf + 1.6);
      box(fin, W, 0.4, 3.2, SHARED.concrete, 0, 0.3, zf + 1.6);
    }
  }
  // --- échafaudage
  const sc = parts.scaffold;
  if (roofKind !== 'shed') {
    for (let k = 0; k <= Math.ceil(W / 2.5); k++) { const x = -W / 2 + k * (W / Math.ceil(W / 2.5)); cyl(sc, 0.04, 0.04, H + 1.2, SHARED.scaffold, x, (H + 1.2) / 2, zf + 1.0, 5); cyl(sc, 0.04, 0.04, H + 1.2, SHARED.scaffold, x, (H + 1.2) / 2, zf + 2.0, 5); }
    for (let f = 1; f <= NF; f++) { box(sc, W, 0.06, 1.0, SHARED.plank, 0, 0.45 + f * FH - 0.3, zf + 1.5); box(sc, W, 0.05, 0.05, SHARED.orange, 0, 0.45 + f * FH + 0.6, zf + 2.0); }
  }
  // --- clôture / jardin / parking
  const gd = parts.garden;
  if (type === 'house') {
    const hedge = M(0x355e2a, { r: 1 });
    box(gd, 8, 0.9, 0.6, hedge, -6.5, 0.6, 10.8); box(gd, 8, 0.9, 0.6, hedge, 7.2, 0.6, 10.8);
    box(gd, 3, 0.04, 9, SHARED.concrete, 0, 0.17, zf + 4.4);  // allée
    const grass = M(0xffffff, { map: TEX.grass, rep: [3, 3], r: 1 });
    box(gd, 22, 0.05, 22, grass, 0, 0.16, 0);
    for (let k = 0; k < 2; k++) { cyl(gd, 0.12, 0.16, 2, M(0x5a4030), (k ? -1 : 1) * 7.5, 1.15, -8); const f = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6, 1), M(0x4a7a35, { r: 1 })); f.position.set((k ? -1 : 1) * 7.5, 3, -8); gd.add(f); }
  } else {
    box(gd, 22, 0.04, 22, M(0xffffff, { map: TEX.asphalt, rep: [3, 3], r: 0.85 }), 0, 0.16, 0);
    for (let k = -3; k <= 3; k++) box(gd, 0.12, 0.02, 4.6, M(0xeeeeee), k * 2.8, 0.19, 8.5);
  }

  for (const p of [parts.pit, parts.slab, parts.roof, parts.finish, parts.scaffold, parts.garden, ...parts.floors]) { mergeGroup(p); root.add(p); }
  // grue pour les grands bâtiments
  if (glassy) { box(parts.finish, 6, 3.2, 0.1, SHARED.glass, 0, 0.45 + 1.6, zf + 0.06); box(parts.finish, 8, 0.3, 3, SHARED.concrete, 0, 0.45 + 3.4, zf + 1.5); const sg = box(parts.finish, 7, 0.9, 0.12, M(0xffffff, { map: textTexture(name || 'Résidence', { bg: '#0b1622', fg: '#cfe8ff' }), e: 0xffffff, ei: 0.4 }), 0, 0.45 + 4.1, zf + 0.1); sg.userData.keep = true; }
  if (type === 'apartment' || type === 'office' || type === 'townhall' || glassy) { parts.crane = makeCrane(H + 12); parts.crane.position.set(-W / 2 - 3, 0, z0 - D / 2 - 2.5); root.add(parts.crane); }
  root.userData = { parts, W, D, H, NF, FH, z0, type, roofY };
  return root;
}

function makeCrane(h) {
  const g = new THREE.Group();
  const y = SHARED.yellow;
  const mast = new THREE.Group(); g.add(mast);
  for (let k = 0; k < 4; k++) cyl(mast, 0.08, 0.08, h, y, (k % 2 - 0.5) * 1.4, h / 2, (Math.floor(k / 2) - 0.5) * 1.4, 5);
  for (let s = 0; s < h; s += 2.4) { box(mast, 1.5, 0.08, 0.08, y, 0, s + 1.2, 0.7); box(mast, 1.5, 0.08, 0.08, y, 0, s + 1.2, -0.7); box(mast, 0.08, 0.08, 1.5, y, 0.7, s + 1.2, 0); box(mast, 0.08, 0.08, 1.5, y, -0.7, s + 1.2, 0); }
  box(mast, 2.6, 0.6, 2.6, SHARED.concrete, 0, 0.3, 0);
  mergeGroup(mast);
  const top = new THREE.Group(); top.position.y = h; g.add(top);
  box(top, 26, 0.9, 1.0, y, 7, 0.5, 0);
  box(top, 3.4, 1.6, 2.2, SHARED.concrete, -6, 0.2, 0);
  box(top, 1.6, 1.8, 1.6, M(0xdde2e6, { r: 0.3 }), 0, -0.9, 1.2);
  cyl(top, 0.06, 0.06, 4, y, 0, 2.5, 0, 5);
  mergeGroup(top);
  const hook = new THREE.Group(); top.add(hook);
  const cable = cyl(hook, 0.02, 0.02, 1, SHARED.black, 0, 0, 0, 4); cable.userData.keep = true;
  const load = box(hook, 2.2, 0.8, 1.2, SHARED.plank, 0, 0, 0); load.userData.keep = true;
  hook.position.set(12, 0, 0);
  g.userData = { mast, top, hook, cable, load, h };
  return g;
}

// Applique l'avancement visuel d'un chantier. stage: 0..4, p: 0..1 (de l'étape en cours)
export function applyProgress(view, stage, p, t = 0) {
  const { parts, NF } = view.userData;
  const S = stage + p; // avancement global 0..5
  parts.pit.visible = S < 2.2;
  if (parts.mound) parts.mound.scale.setScalar(stage === 0 ? 0.2 + p * 0.8 : Math.max(0.01, 1 - (S - 1)));
  parts.slab.visible = S > 1;
  parts.slab.scale.y = Math.min(1, Math.max(0.05, (S - 1) * 1.2));
  parts.slab.position.y = 0;
  const wallP = Math.min(1, Math.max(0, S - 2));
  parts.floors.forEach((fg, f) => {
    const fp = Math.min(1, Math.max(0, wallP * NF - f));
    fg.visible = fp > 0.001;
    fg.scale.y = Math.max(0.02, fp);
    const wall = fg.userData.wall;
    wall.material = S > 4.35 ? wall.userData.final : SHARED.raw;
  });
  parts.roof.visible = S > 3;
  const ry = Math.min(1, Math.max(0.05, (S - 3) * 1.1));
  parts.roof.scale.y = ry; parts.roof.position.y = view.userData.roofY * (1 - ry);
  parts.finish.visible = S > 4.25;
  parts.garden.visible = S > 4.8;
  parts.scaffold.visible = S > 2.05 && S < 4.75;
  if (parts.crane) {
    const c = parts.crane; const cs = S < 1.6 ? 0 : S < 2.1 ? (S - 1.6) * 2 : S > 4.3 ? Math.max(0, 1 - (S - 4.3) * 3) : 1;
    c.visible = cs > 0.01; c.scale.set(1, Math.max(0.01, cs), 1);
    const u = c.userData; u.top.rotation.y = Math.sin(t * 0.13) * 1.2;
    const drop = 6 + Math.sin(t * 0.4) * 5; u.hook.position.y = -drop; u.cable.scale.y = drop; u.cable.position.y = drop / 2; u.load.position.y = 0;
    u.hook.position.x = 8 + Math.sin(t * 0.21) * 5;
  }
}

// ---------- Véhicules ----------
const CAR_COLORS = [0xb8bcc0, 0x1b1d21, 0xf2f2f2, 0x2a4b8d, 0x8c1c1c, 0x3d5a40, 0x6e6e73, 0x9e7b4f, 0x24323f, 0xc9c2b1, 0x5b2a3a];
export function randomCarColor() { return CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)]; }

function extrudeProfile(points, width, mat, bevel = 0.04) {
  const s = new THREE.Shape(); s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) s.lineTo(points[i][0], points[i][1]);
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2);
  return new THREE.Mesh(g, mat);
}
function wheel(r, w) {
  const g = new THREE.Group(); g.rotation.order = 'YXZ';   // braquage (Y) puis rotation de la roue (X)
  const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 18), SHARED.tire); t.rotation.z = Math.PI / 2; g.add(t);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.62, w + 0.02, 10), SHARED.rim); rim.rotation.z = Math.PI / 2; g.add(rim);
  const hub = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, r * 0.9, 0.12), SHARED.rim); g.add(hub);   // rayon visible -> rotation lisible
  t.castShadow = true;
  return g;
}

export function makeVehicle(type, color = randomCarColor()) {
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.55 });
  const ud = { wheels: [], type, len: 4.4, wid: 1.8, steer: [] };
  const addWheels = (pos, r, w) => { for (const [x, z, front] of pos) { const wh = wheel(r, w); wh.position.set(x, r, z); g.add(wh); ud.wheels.push(wh); if (front) ud.steer.push(wh); } };
  const interior = (z, h) => {   // tableau de bord, volant, sièges
    const int = new THREE.Group(); int.name = 'interior';
    box(int, 1.5, 0.25, 0.5, M(0x222428, { r: 0.7 }), 0, h + 0.1, z + 0.55);
    const sw = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.03, 6, 16), SHARED.black); sw.position.set(-0.38, h + 0.32, z + 0.25); sw.rotation.x = -0.4; int.add(sw);
    for (const x of [-0.38, 0.38]) { box(int, 0.5, 0.12, 0.5, M(0x3a3530, { r: 0.9 }), x, h - 0.15, z - 0.35); box(int, 0.5, 0.65, 0.12, M(0x3a3530, { r: 0.9 }), x, h + 0.15, z - 0.62); }
    box(int, 1.4, 0.12, 0.5, M(0x3a3530, { r: 0.9 }), 0, h - 0.15, z - 1.2);
    return int;
  };
  if (type === 'car' || type === 'taxi' || type === 'police') {
    const L = 4.4, W = 1.8; ud.len = L; ud.wid = W;
    const prof = [[-2.2, 0.32], [2.2, 0.32], [2.26, 0.62], [2.12, 0.82], [0.95, 0.96], [-1.75, 1.0], [-2.2, 0.9]];
    const b = extrudeProfile(prof, W, paint); body.add(b);
    const gl = extrudeProfile([[0.95, 0.95], [0.15, 1.42], [-1.05, 1.44], [-1.72, 0.99]], W - 0.14, SHARED.glass, 0.03); body.add(gl);
    box(body, W - 0.1, 0.06, 0.9, paint, 0, 1.45, -0.45);   // pavillon
    for (const s of [1, -1]) { box(body, 0.32, 0.12, 0.05, SHARED.head, s * 0.62, 0.72, 2.25); box(body, 0.34, 0.12, 0.05, SHARED.tail, s * 0.6, 0.8, -2.22); box(body, 0.06, 0.08, 0.22, paint, s * 0.98, 0.98, 0.75); }
    box(body, 0.9, 0.22, 0.05, SHARED.black, 0, 0.5, 2.27); box(body, 0.5, 0.12, 0.04, M(0xffffff), 0, 0.5, -2.23);
    if (type === 'taxi') { box(body, 0.7, 0.2, 0.25, M(0xffffff, { e: 0xffe25a, ei: 0.8 }), 0, 1.58, -0.3); }
    body.add(interior(0.1, 0.75));
    addWheels([[-0.82, 1.38, 1], [0.82, 1.38, 1], [-0.82, -1.35], [0.82, -1.35]], 0.33, 0.24);
  } else if (type === 'van') {
    ud.len = 5.2; ud.wid = 2.0;
    const b = extrudeProfile([[-2.6, 0.38], [2.6, 0.38], [2.62, 0.95], [2.0, 1.25], [1.45, 2.35], [-2.6, 2.4]], 2.0, paint); body.add(b);
    box(body, 2.02, 0.75, 0.9, SHARED.glass, 0, 1.75, 1.6).rotation.x = -0.5;
    for (const s of [1, -1]) { box(body, 0.3, 0.15, 0.05, SHARED.head, s * 0.7, 0.85, 2.63); box(body, 0.2, 0.3, 0.05, SHARED.tail, s * 0.85, 1.0, -2.62); box(body, 0.03, 0.55, 0.8, SHARED.glass, s * 1.01, 1.75, 1.1); }
    body.add(interior(1.3, 0.95));
    addWheels([[-0.88, 1.75, 1], [0.88, 1.75, 1], [-0.88, -1.6], [0.88, -1.6]], 0.36, 0.25);
  } else if (type === 'bus') {
    ud.len = 11.5; ud.wid = 2.5;
    box(body, 2.5, 2.7, 11.5, paint, 0, 1.75, 0);
    for (const s of [1, -1]) { box(body, 0.04, 1.1, 9.6, SHARED.glass, s * 1.26, 2.3, -0.4); box(body, 0.3, 0.15, 0.05, SHARED.head, s * 0.9, 0.85, 5.76); box(body, 0.25, 0.3, 0.05, SHARED.tail, s * 1.0, 1.1, -5.76); }
    box(body, 2.3, 1.5, 0.05, SHARED.glass, 0, 2.2, 5.76);
    box(body, 1.6, 0.35, 0.06, M(0x111111, { e: 0xff9a2a, ei: 1 }), 0, 2.85, 5.77);
    box(body, 2.52, 0.3, 11.52, M(0x222222), 0, 0.55, 0);
    body.add(interior(4.6, 1.4));
    addWheels([[-1.05, 3.9, 1], [1.05, 3.9, 1], [-1.05, -3.3], [1.05, -3.3]], 0.5, 0.32);
  } else if (type === 'flatbed' || type === 'mixer' || type === 'semi' || type === 'box' || type === 'garbage') {
    ud.len = 8.2; ud.wid = 2.45;
    const cab = new THREE.Group(); body.add(cab); cab.position.z = 2.9;
    box(cab, 2.45, 2.3, 2.1, paint, 0, 1.95, 0);
    box(cab, 2.3, 1.0, 0.05, SHARED.glass, 0, 2.45, 1.06);
    for (const s of [1, -1]) { box(cab, 0.04, 0.8, 1.0, SHARED.glass, s * 1.23, 2.45, 0.3); box(cab, 0.32, 0.18, 0.05, SHARED.head, s * 0.85, 1.15, 1.06); box(cab, 0.08, 0.35, 0.22, SHARED.black, s * 1.35, 2.5, 0.9); }
    box(cab, 2.0, 0.5, 0.06, SHARED.chrome, 0, 1.3, 1.07);
    cab.add(interior(0.2, 1.75));
    box(body, 1.0, 0.4, 8.0, SHARED.black, 0, 0.85, -0.2);   // châssis
    if (type === 'flatbed') {
      box(body, 2.45, 0.25, 5.6, M(0x5a5f66, { m: 0.5, r: 0.5 }), 0, 1.2, -1.2);
      for (const s of [1, -1]) box(body, 0.08, 0.5, 5.6, M(0x6d737a, { m: 0.5 }), s * 1.2, 1.55, -1.2);
      const cargo = new THREE.Group(); cargo.position.set(0, 1.33, -1.2); body.add(cargo); ud.cargo = cargo;
    } else if (type === 'mixer') {
      const drum = new THREE.Group(); drum.position.set(0, 2.3, -1.4); body.add(drum);
      const dm = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.15, 4.4, 14), M(0xd9dde0, { r: 0.4, m: 0.3 })); dm.rotation.x = Math.PI / 2 - 0.15; drum.add(dm);
      for (let k = 0; k < 4; k++) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 4.2), M(0xe86a17)); st.position.set(Math.cos(k * 1.57) * 1.0, Math.sin(k * 1.57) * 1.0, 0); st.rotation.x = -0.15; drum.add(st); }
      ud.drum = drum;
      const chute = new THREE.Group(); chute.position.set(0, 1.6, -3.9); body.add(chute);
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 2.4), M(0x8a9096, { m: 0.7, r: 0.4 })); ch.position.z = -1.2; chute.add(ch);
      for (const s of [1, -1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 2.4), M(0x8a9096, { m: 0.7 })); w.position.set(s * 0.22, 0.08, -1.2); chute.add(w); }
      chute.rotation.x = -0.15;
      const pourMat = new THREE.MeshStandardMaterial({ color: 0x5f5d58, roughness: 0.2, metalness: 0.15 });   // béton frais, humide et sombre
      const pour = new THREE.Group(); pour.visible = false; chute.add(pour);
      const flow = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 2.3), pourMat); flow.position.set(0, 0.08, -1.2); pour.add(flow);
      const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.6, 8), pourMat); stream.position.set(0, -0.7, -2.45); pour.add(stream);
      const splash = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 1.1, 0.25, 12), pourMat); splash.position.set(0, -1.45, -2.6); pour.add(splash);
      Object.assign(ud, { chute, pour, splash });
    } else if (type === 'box') {
      box(body, 2.5, 2.7, 5.8, M(0xf4f4f2, { r: 0.6 }), 0, 2.4, -1.3);
      const logo = box(body, 0.02, 1.2, 3.6, M(0xffffff, { map: textTexture('TRANSPORTS RÉGIONAUX', { bg: '#b03a2e', fg: '#fff' }) }), 1.27, 2.6, -1.3); logo.userData.keep = true;
      const logo2 = logo.clone(); logo2.position.x = -1.27; logo2.rotation.y = Math.PI; body.add(logo2);
    } else if (type === 'garbage') {
      box(body, 2.45, 2.4, 5.2, M(0x2e7d32, { r: 0.5, m: 0.2 }), 0, 2.25, -1.4);
      box(body, 2.3, 1.6, 1.1, M(0x1b5e20), 0, 1.8, -4.3);
      for (const s of [1, -1]) box(body, 0.06, 0.15, 5.0, SHARED.yellow, s * 1.24, 1.6, -1.4);
    }
    for (const s of [1, -1]) box(body, 0.25, 0.3, 0.05, SHARED.tail, s * 1.0, 1.1, -4.1);
    addWheels([[-1.05, 2.9, 1], [1.05, 2.9, 1], [-1.05, -2.0], [1.05, -2.0], [-1.05, -3.25], [1.05, -3.25]], 0.52, 0.34);
  } else if (type === 'excavator') {
    ud.len = 5.6; ud.wid = 2.6;
    for (const s of [1, -1]) { box(body, 0.6, 0.8, 4.0, SHARED.black, s * 1.0, 0.4, 0); box(body, 0.62, 0.3, 3.6, M(0x333333), s * 1.0, 0.8, 0); }
    const up = new THREE.Group(); up.position.y = 1.0; body.add(up);
    box(up, 2.4, 0.9, 3.2, SHARED.yellow, 0, 0.45, -0.3);
    box(up, 1.1, 1.4, 1.2, SHARED.yellow, -0.6, 1.6, 0.6);
    box(up, 1.0, 1.1, 1.0, SHARED.glass, -0.6, 1.65, 0.65);
    box(up, 2.3, 0.7, 1.0, M(0x2a2a2a), 0, 0.9, -1.6);
    const boom = new THREE.Group(); boom.position.set(0.5, 1.0, 0.9); up.add(boom);
    box(boom, 0.35, 0.45, 3.6, SHARED.yellow, 0, 0, 1.8); boom.rotation.x = -0.6;
    const stick = new THREE.Group(); stick.position.set(0, 0, 3.6); boom.add(stick);
    box(stick, 0.3, 0.35, 2.4, SHARED.yellow, 0, 0, 1.2); stick.rotation.x = 1.4;
    const bucket = new THREE.Group(); bucket.position.set(0, 0, 2.4); stick.add(bucket);
    box(bucket, 0.9, 0.6, 0.6, M(0x444444, { m: 0.6 }), 0, -0.1, 0.25); bucket.rotation.x = 0.4;
    for (let k = -1; k <= 1; k++) box(bucket, 0.08, 0.08, 0.25, M(0x333333, { m: 0.7 }), k * 0.3, -0.42, 0.55);   // dents
    const load = new THREE.Mesh(new THREE.SphereGeometry(0.42, 7, 5), SHARED.dirt); load.scale.set(1, 0.6, 0.8); load.position.set(0, 0.15, 0.25); load.visible = false; bucket.add(load);
    // terre qui tombe quand le godet se vide
    const fall = new THREE.Group(); fall.visible = false; bucket.add(fall);
    for (let k = 0; k < 6; k++) { const c = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16 + Math.random() * 0.1), SHARED.dirt); c.position.set((Math.random() - 0.5) * 0.6, -0.4 - k * 0.35, 0.3); fall.add(c); }
    Object.assign(ud, { upper: up, boom, stick, bucket, load, fall });
  }
  if (['car', 'taxi', 'police', 'van', 'bus', 'box', 'garbage'].includes(type)) mergeGroup(body);   // carrosserie fusionnée : moins d'appels de rendu
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  g.userData = ud;
  return g;
}

// piles de matériaux livrés sur un chantier (palettes, bois, acier, tas de béton frais)
export function makePiles(stock) {
  const g = new THREE.Group(); let i = 0;
  const look = { briques: M(0xa4513a, { map: TEX.brick, r: 0.9 }), bois: SHARED.plank, tuiles: M(0xffffff, { map: TEX.tiles }), finitions: M(0xd9d4c8), acier: M(0x7d8790, { m: 0.8, r: 0.4 }), grave: M(0xffffff, { map: TEX.gravel }), enrobe: M(0x2b2b2b) };
  for (const m in stock) for (let q = 0; q < Math.min(4, stock[m]); q++) {
    if (m === 'beton') continue;
    const x = -9 + (i % 2) * 1.3, z = 1.2 + Math.floor(i / 2) * 1.4; i++;
    if (m === 'grave' || m === 'enrobe') { const c = new THREE.Mesh(new THREE.ConeGeometry(1.2, 0.9, 8), look[m]); c.position.set(x, 0.45, z); g.add(c); continue; }
    box(g, 1.0, 0.12, 1.1, SHARED.plank, x, 0.06, z);
    if (m === 'acier') { for (let r = 0; r < 4; r++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 5), look.acier); b.rotation.x = Math.PI / 2; b.position.set(x - 0.3 + r * 0.2, 0.2, z); g.add(b); } }
    else box(g, 0.95, m === 'bois' ? 0.5 : 0.8, 1.05, look[m] || SHARED.plank, x, m === 'bois' ? 0.37 : 0.52, z);
  }
  mergeGroup(g); return g;
}

// cargaison visible sur un plateau
export function setCargo(veh, mat, qty = 1) {
  const c = veh.userData.cargo; if (!c) return;
  while (c.children.length) c.remove(c.children[0]);
  if (!mat || qty <= 0) return;
  const look = { briques: M(0xa4513a, { map: TEX.brick, r: 0.9 }), bois: SHARED.plank, tuiles: M(0xffffff, { map: TEX.tiles }), finitions: M(0xd9d4c8), grave: M(0xffffff, { map: TEX.gravel }), enrobe: M(0x2b2b2b), marchandises: M(0xc49a5c), beton: SHARED.concrete, acier: M(0x7d8790, { m: 0.8, r: 0.4 }) }[mat] || M(0xc49a5c);
  if (mat === 'grave' || mat === 'enrobe') { const m = new THREE.Mesh(new THREE.ConeGeometry(1.6, 1.0, 8), look); m.scale.z = 1.6; m.position.y = 0.5; c.add(m); return; }
  for (let k = 0; k < 4; k++) {
    const p = new THREE.Group(); p.position.set((k % 2 - 0.5) * 1.1, 0, (Math.floor(k / 2) - 0.5) * 2.4);
    box(p, 1.0, 0.12, 1.1, SHARED.plank, 0, 0.06, 0);
    box(p, 0.95, mat === 'bois' ? 0.5 : 0.8, 1.05, look, 0, mat === 'bois' ? 0.37 : 0.52, 0);
    c.add(p);
  }
}

// ---------- Personnages ----------
const SKINS = [0xf1c9a5, 0xe0ac7e, 0xc68a5b, 0x8d5a3a, 0x5a3825, 0xf6d7bd];
const HAIRS = [0x2b1d12, 0x4a3020, 0x8a6a3a, 0xc9a06a, 0x1a1a1a, 0x9a9a9a, 0x6b3b1f];
const SHIRTS = [0x2f5d8a, 0x8a2f3d, 0x3d7a4f, 0xd8d2c4, 0x2a2a2e, 0x7a5a9a, 0xc98a2a, 0x4d6b7a, 0xe2e2e2, 0x5a3a2a];
const PANTS = [0x2a3442, 0x1e1e22, 0x5a5048, 0x3a4a5a, 0x6b5a45];
export function randomLook(rnd = Math.random) {
  return { skin: SKINS[Math.floor(rnd() * SKINS.length)], hair: HAIRS[Math.floor(rnd() * HAIRS.length)], shirt: SHIRTS[Math.floor(rnd() * SHIRTS.length)], pants: PANTS[Math.floor(rnd() * PANTS.length)], vest: false };
}
export function makeHuman(look, scale = 1) {
  const g = new THREE.Group();
  const skin = M(look.skin, { r: 0.7 }), shirt = M(look.vest ? 0xff7b1c : look.shirt, { r: 0.85 }), pants = M(look.pants, { r: 0.9 }), hair = M(look.hair, { r: 0.9 }), shoes = M(0x1d1a18, { r: 0.6 });
  const hips = new THREE.Group(); hips.position.y = 0.95; g.add(hips);
  const torso = new THREE.Group(); hips.add(torso);
  const t = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.42, 4, 8), shirt); t.position.y = 0.33; t.scale.set(1.12, 1, 0.68); torso.add(t);
  const head = new THREE.Group(); head.position.y = 0.78; torso.add(head);
  const hm = new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 10), skin); hm.scale.set(0.95, 1.1, 1); head.add(hm);
  const hr = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), hair); hr.position.y = 0.025; hr.rotation.x = -0.25; head.add(hr);
  if (look.vest) { const hel = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), SHARED.yellow); hel.position.y = 0.04; head.add(hel); }
  const limb = (parent, x, y, len, r, mat, endMat) => {
    const p = new THREE.Group(); p.position.set(x, y, 0); parent.add(p);
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 3, 6), mat); m.position.y = -len / 2 - r; p.add(m);
    if (endMat) { const e = new THREE.Mesh(new THREE.BoxGeometry(r * 2.2, r * 1.4, r * 3.6), endMat); e.position.set(0, -len - r * 2, r * 0.9); p.add(e); }
    return p;
  };
  const armL = limb(torso, -0.27, 0.6, 0.5, 0.06, shirt), armR = limb(torso, 0.27, 0.6, 0.5, 0.06, shirt);
  const handM = new THREE.SphereGeometry(0.06, 6, 5);
  for (const a of [armL, armR]) { const h = new THREE.Mesh(handM, skin); h.position.y = -0.66; a.add(h); }
  const legL = limb(hips, -0.11, 0, 0.7, 0.085, pants, shoes), legR = limb(hips, 0.11, 0, 0.7, 0.085, pants, shoes);
  let tool = null, carry = null;
  if (look.vest) {
    tool = new THREE.Group(); tool.position.set(0, -0.66, 0.02); armR.add(tool); tool.visible = false;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.95, 5), SHARED.plank); handle.rotation.x = Math.PI / 2; handle.position.z = 0.3; tool.add(handle);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 0.26), M(0x555a60, { m: 0.8, r: 0.4 })); head.position.set(0, -0.02, 0.85); tool.add(head);
    tool.userData.head = head;
    carry = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.25, 0.35), SHARED.plank); carry.position.set(0, 0.35, 0.36); torso.add(carry); carry.visible = false;
  }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  g.scale.setScalar(scale);
  // sacs de courses (cachés par défaut)
  const bagRefs = [];
  for (const arm of [armL, armR]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.14), M(arm === armL ? 0xf2efe6 : 0x3d7a4a, { r: 0.8 })); b.position.set(0, -0.86, 0); arm.add(b); bagRefs.push(b); }
  const bagCtl = { set visible(v) { for (const o of bagRefs) o.visible = v; }, get visible() { return bagRefs[0]?.visible; } };
  bagCtl.visible = false;
  g.userData = { hips, torso, head, armL, armR, legL, legR, tool, carry, bags: bagCtl, phase: Math.random() * 6 };
  return g;
}
export function animateHuman(h, speed, dt, mode = 'walk') {
  const u = h.userData;
  if (u.tool) u.tool.visible = mode === 'dig' || mode === 'work' || mode === 'hammer';
  if (u.carry) u.carry.visible = mode === 'carry';
  if (mode === 'dig') {   // pelleter : se pencher, planter la pelle, rejeter la terre
    u.phase += dt * 3.2; const k = Math.sin(u.phase);
    u.hips.position.y = 0.88; u.torso.rotation.x = 0.55 + k * 0.25;
    u.armR.rotation.x = -0.9 + k * 0.7; u.armL.rotation.x = -1.0 + k * 0.6; u.armL.rotation.z = 0.3;
    u.legL.rotation.x = -0.35; u.legR.rotation.x = 0.25;
    if (u.tool) { u.tool.rotation.x = 0.9; u.tool.userData.head.scale.set(1, 1, 1); }
    return;
  }
  if (mode === 'hammer') {   // marteau : coups secs
    u.phase += dt * 9; const k = Math.max(0, Math.sin(u.phase));
    u.hips.position.y = 0.95; u.torso.rotation.x = 0.15; u.armR.rotation.x = -2.3 + k * 1.4; u.armL.rotation.x = -0.9; u.legL.rotation.x = u.legR.rotation.x = 0;
    if (u.tool) { u.tool.rotation.x = 0.2; u.tool.userData.head.scale.set(0.5, 3, 0.5); }
    return;
  }
  if (mode === 'paint') {   // rouleau en hauteur
    u.phase += dt * 3; const k = Math.sin(u.phase);
    u.hips.position.y = 0.95; u.torso.rotation.x = -0.05; u.armR.rotation.x = -2.6 + k * 0.45; u.armL.rotation.x = -2.4 + k * 0.4; u.legL.rotation.x = u.legR.rotation.x = 0;
    return;
  }
  if (mode === 'carry') {   // marche en portant une charge
    u.phase += dt * 4.2; const a = 0.55;
    u.legL.rotation.x = Math.sin(u.phase) * a; u.legR.rotation.x = -Math.sin(u.phase) * a;
    u.armL.rotation.x = u.armR.rotation.x = -1.1; u.armL.rotation.z = 0; u.torso.rotation.x = -0.05; u.hips.position.y = 0.95 + Math.abs(Math.cos(u.phase)) * 0.03;
    return;
  }
  u.armL.rotation.z = 0;
  if (mode === 'work') { u.phase += dt * 6; u.armR.rotation.x = -1.2 + Math.sin(u.phase) * 0.8; u.armL.rotation.x = -0.4; u.legL.rotation.x = u.legR.rotation.x = 0; u.torso.rotation.x = 0.25; return; }
  if (mode === 'sit') { u.legL.rotation.x = u.legR.rotation.x = -1.5; u.hips.position.y = 0.5; u.armL.rotation.x = u.armR.rotation.x = -0.6; return; }
  u.hips.position.y = 0.95; u.torso.rotation.x = speed > 4 ? 0.15 : 0;
  if (speed < 0.1) { u.legL.rotation.x *= 0.8; u.legR.rotation.x *= 0.8; u.armL.rotation.x *= 0.8; u.armR.rotation.x *= 0.8; return; }
  u.phase += dt * (speed > 4 ? speed * 1.6 : speed * 2.6 + 1.5);
  const a = Math.min(0.9, 0.35 + speed * 0.09);
  u.legL.rotation.x = Math.sin(u.phase) * a; u.legR.rotation.x = -Math.sin(u.phase) * a;
  u.armL.rotation.x = -Math.sin(u.phase) * a * 0.8; u.armR.rotation.x = Math.sin(u.phase) * a * 0.8;
  u.hips.position.y = 0.95 + Math.abs(Math.cos(u.phase)) * 0.04;
}

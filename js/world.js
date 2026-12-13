// Rendu du monde : ciel, lumière, routes, îlots, bâtiments, végétation, mobilier, météo
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { TEX, textTexture } from './textures.js';
import { M, SHARED, makeBuilding, applyProgress, mergeGroup, makePiles } from './models.js';
import { BLOCK, N, ROAD_HW, SIDEWALK, nodeX, nodeZ, CURB_H, clamp } from './config.js';

export class World {
  constructor(canvas, net, city) {
    this.net = net; this.city = city;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    r.setSize(innerWidth, innerHeight);
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.9;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 2500);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    // ciel physique
    this.sky = new Sky(); this.sky.scale.setScalar(4000); this.scene.add(this.sky);
    const u = this.sky.material.uniforms; u.turbidity.value = 6; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.8;
    this.sunV = new THREE.Vector3();
    // lumières
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5a5040, 0.6); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.5); this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera; sc.left = -90; sc.right = 90; sc.top = 90; sc.bottom = -90; sc.near = 1; sc.far = 500;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun); this.scene.add(this.sun.target);
    this.moon = new THREE.DirectionalLight(0x8fa8ff, 0); this.scene.add(this.moon);
    this.scene.fog = new THREE.FogExp2(0xbfd3e6, 0.0016);
    // étoiles
    const sg = new THREE.BufferGeometry(); const sp = [];
    for (let i = 0; i < 2500; i++) { const t = Math.random() * Math.PI * 2, p = Math.acos(Math.random()); sp.push(Math.sin(p) * Math.cos(t) * 1800, Math.cos(p) * 1800, Math.sin(p) * Math.sin(t) * 1800); }
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false }));
    this.scene.add(this.stars);
    // post-traitement
    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.35, 0.6, 0.92);
    this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
    this.setQuality('moyenne');
    addEventListener('resize', () => this.resize());

    this.roadMats = {
      asphalt: new THREE.MeshStandardMaterial({ map: TEX.asphalt, roughness: 0.92, metalness: 0 }),
      dirt: M(0xffffff, { map: TEX.dirt, r: 1 }), gravel: M(0xffffff, { map: TEX.gravel, r: 1 }),
      line: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 }),
      sidewalk: new THREE.MeshStandardMaterial({ map: TEX.sidewalk, roughness: 0.85 }),
      curb: M(0xb5b2aa, { r: 0.8 }),
    };
    this.roads = new Map(); this.blocks = new Map(); this.views = new Map(); this.colliders = []; this.signs = new Map();
    this.buildGround();
    this.roadGroup = new THREE.Group(); this.scene.add(this.roadGroup);
    this.blockGroup = new THREE.Group(); this.scene.add(this.blockGroup);
    this.propGroup = new THREE.Group(); this.scene.add(this.propGroup);
    this.initInstancing();
    this.initRain();
    this.rebuildAllRoads();
    for (const l of city.s.lots) this.syncLot(l.id);
    this.rebuildProps();
    city.on((ev, d) => {
      if (ev === 'roadChanged') { this.rebuildRoad(d); this.rebuildBlocks(); this.rebuildProps(); this.onRoads && this.onRoads(); }
      if (ev === 'buildingChanged') { this.syncLot(d); this.rebuildProps(); }
    });
  }
  resize() { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); this.renderer.setSize(innerWidth, innerHeight); this.composer.setSize(innerWidth, innerHeight); }
  setQuality(q) {
    this.quality = q;
    this.renderer.setPixelRatio(q === 'basse' ? 0.75 : Math.min(devicePixelRatio, q === 'haute' ? 1.5 : 1));
    this.sun.shadow.mapSize.set(q === 'basse' ? 1024 : 2048, q === 'basse' ? 1024 : 2048); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
    this.renderer.shadowMap.enabled = q !== 'basse';
    if (this.bloom) this.bloom.enabled = q === 'haute';
    this.scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
    this.resize();
  }

  buildGround() {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), M(0xffffff, { map: TEX.grass, rep: [400, 400], r: 1 }));
    g.rotation.x = -Math.PI / 2; g.position.y = -0.02; g.receiveShadow = true; this.scene.add(g);
    // champs cultivés autour du village
    const fieldCols = [0xb9a24a, 0x7f9a3c, 0x9c7a4a, 0x6f8f3a, 0xc2ac5c];
    const fg = new THREE.Group();
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2, d = 520 + Math.random() * 600;
      const w = 60 + Math.random() * 90, h = 40 + Math.random() * 90;
      const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), M(fieldCols[i % fieldCols.length], { map: TEX.grass, rep: [8, 8], r: 1 }));
      f.rotation.x = -Math.PI / 2; f.rotation.z = Math.round(Math.random() * 4) * Math.PI / 2 + (Math.random() - 0.5) * 0.2;
      f.position.set(Math.cos(a) * d, -0.01, Math.sin(a) * d);
      if (Math.abs(f.position.x) < 40 && f.position.z > 150) continue;   // la départementale
      fg.add(f);
    }
    this.scene.add(fg);
    // collines lointaines
    const hills = new THREE.Group();
    for (let i = 0; i < 26; i++) {
      const a = i / 26 * Math.PI * 2; const r = 1300 + Math.random() * 300;
      const m = new THREE.Mesh(new THREE.SphereGeometry(220 + Math.random() * 200, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M(0x5f7a4a, { r: 1 }));
      m.scale.y = 0.25 + Math.random() * 0.3; m.position.set(Math.cos(a) * r, -10, Math.sin(a) * r); hills.add(m);
    }
    this.scene.add(hills);
  }

  // ---------- routes ----------
  edgeVisual(e) {
    const st = this.city.s.roads[e.id];
    const site = this.city.s.sites.find(s => s.edge === e.id);
    return { stage: site ? Math.min(2, site.stage) : st.stage, p: site ? site.p : 0, site: !!site };
  }
  rebuildAllRoads() { for (const e of this.net.edges) this.rebuildRoad(e.id); this.rebuildBlocks(); }
  rebuildRoad(id) {
    const e = this.net.edges[id];
    const old = this.roads.get(id); if (old) { this.roadGroup.remove(old.g); old.g.traverse(o => o.geometry?.dispose()); }
    const vis = this.edgeVisual(e);
    const g = new THREE.Group();
    const A = this.net.nodes[e.a], B = this.net.nodes[e.b];
    const L = e.len, mx = (A.x + B.x) / 2, mz = (A.z + B.z) / 2, ang = Math.atan2(B.x - A.x, B.z - A.z);
    g.position.set(mx, 0, mz); g.rotation.y = ang;
    const inner = L - 2 * ROAD_HW;
    const ext = A.ext || B.ext;
    const strip = (len, z0, mat, y = 0.012, w = ROAD_HW * 2) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, len), mat); m.rotation.x = -Math.PI / 2; m.position.set(0, y, z0); m.receiveShadow = true;
      if (mat.map) { const uv = m.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 8, uv.getY(i) * len / 8); }
      g.add(m); return m;
    };
    const stageMat = [null, this.roadMats.dirt, this.roadMats.gravel, this.roadMats.asphalt];
    if (vis.stage >= 3) {
      strip(inner, 0, this.roadMats.asphalt);
      // marquages : ligne centrale discontinue et rives
      const lines = new THREE.Group();
      for (let z = -inner / 2 + 2; z < inner / 2 - 3; z += 9) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 4.5), this.roadMats.line); m.rotation.x = -Math.PI / 2; m.position.set(0, 0.02, z + 2.25); lines.add(m); }
      for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.12, inner), this.roadMats.line); m.rotation.x = -Math.PI / 2; m.position.set(s * (ROAD_HW - 0.45), 0.02, 0); lines.add(m); }
      // lignes d'arrêt
      for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HW - 0.3, 0.4), this.roadMats.line); m.rotation.x = -Math.PI / 2; m.position.set(-s * (ROAD_HW / 2), 0.021, s * (inner / 2 - 2.5)); lines.add(m); }
      mergeGroup(lines, false); g.add(lines);
      if (ext) { // accotements herbeux de la départementale
        for (const s of [-1, 1]) strip(inner, 0, this.roadMats.gravel, 0.008, 1.5).position.x = s * (ROAD_HW + 0.75);
      }
    } else if (vis.site) {
      // chantier routier : couche suivante sur une portion p
      const cur = stageMat[vis.stage] || M(0x6d8a4a, { r: 1 });
      const nxt = stageMat[vis.stage + 1];
      const done = inner * vis.p;
      if (inner - done > 0.1) strip(inner - done, -done / 2, cur, 0.011);
      if (done > 0.1) strip(done, inner / 2 - done / 2, nxt, 0.013);
      // balises de chantier
      for (let z = -inner / 2; z < inner / 2; z += 6) for (const s of [-1, 1]) {
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 8), SHARED.orange); c.position.set(s * (ROAD_HW + 0.4), 0.35, z); c.castShadow = true; g.add(c);
      }
    }
    this.roadGroup.add(g);
    this.roads.set(id, { g, key: vis.stage + ':' + Math.floor(vis.p * 20) });
    this.rebuildNodes();
  }
  rebuildNodes() {
    if (this.nodeGroup) { this.scene.remove(this.nodeGroup); this.nodeGroup.traverse(o => o.geometry?.dispose()); }
    const g = this.nodeGroup = new THREE.Group();
    for (const n of this.net.nodes) {
      if (n.ext) continue;
      const deg = this.net.degree(n.id);
      if (deg < 1) continue;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HW * 2, ROAD_HW * 2), this.roadMats.asphalt); m.rotation.x = -Math.PI / 2; m.position.set(n.x, 0.012, n.z); m.receiveShadow = true; g.add(m);
      if (deg >= 3) { // passages piétons
        for (const x of this.net.adj[n.id]) {
          if (this.net.edges[x.edge].stage < 3) continue;
          const d = this.net.dir(n.id, x.to);
          for (let k = -2; k <= 2; k++) {
            const s = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 3), this.roadMats.line);
            s.rotation.x = -Math.PI / 2; s.rotation.z = -Math.atan2(d.x, d.z);
            const off = ROAD_HW + 2.2;
            s.position.set(n.x + d.x * off - d.z * k * 2.2, 0.02, n.z + d.z * off + d.x * k * 2.2); g.add(s);
          }
        }
      }
    }
    mergeGroup(g, false); this.scene.add(g);
  }
  blockUrban(i, j) {
    const id = (a, b) => b * N + a;
    const edges = [this.net.edgeBetween(id(i, j), id(i + 1, j)), this.net.edgeBetween(id(i, j + 1), id(i + 1, j + 1)), this.net.edgeBetween(id(i, j), id(i, j + 1)), this.net.edgeBetween(id(i + 1, j), id(i + 1, j + 1))];
    return edges.map(e => e.stage >= 3 || this.city.s.sites.some(s => s.edge === e.id));
  }
  rebuildBlocks() {
    while (this.blockGroup.children.length) { const c = this.blockGroup.children[0]; this.blockGroup.remove(c); c.traverse(o => o.geometry?.dispose()); }
    const S = BLOCK - ROAD_HW * 2;
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const sides = this.blockUrban(i, j); if (!sides.some(Boolean)) continue;
      const g = new THREE.Group();
      const cx = nodeX(i) + BLOCK / 2, cz = nodeZ(j) + BLOCK / 2;
      // dalle de trottoir et bordures
      const slab = new THREE.Mesh(new THREE.BoxGeometry(S, CURB_H, S), this.roadMats.sidewalk);
      const uv = slab.geometry.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * S / 4, uv.getY(k) * S / 4);
      slab.position.set(cx, CURB_H / 2, cz); slab.receiveShadow = true; g.add(slab);
      const inner = new THREE.Mesh(new THREE.PlaneGeometry(S - SIDEWALK * 2, S - SIDEWALK * 2), M(0xffffff, { map: TEX.grass, rep: [10, 10], r: 1 }));
      inner.rotation.x = -Math.PI / 2; inner.position.set(cx, CURB_H + 0.005, cz); inner.receiveShadow = true; g.add(inner);
      for (const [dx, dz, w, d] of [[0, -S / 2, S, 0.25], [0, S / 2, S, 0.25], [-S / 2, 0, 0.25, S], [S / 2, 0, 0.25, S]]) { const c = new THREE.Mesh(new THREE.BoxGeometry(w, CURB_H + 0.03, d), this.roadMats.curb); c.position.set(cx + dx, (CURB_H + 0.03) / 2, cz + dz); g.add(c); }
      mergeGroup(g, false); g.children.forEach(m => { m.castShadow = false; m.receiveShadow = true; });
      this.blockGroup.add(g);
    }
  }

  // ---------- bâtiments ----------
  syncLot(lotId) {
    const lot = this.city.s.lots[lotId]; const L = this.net.lots[lotId];
    const old = this.views.get(lotId);
    if (old) { this.scene.remove(old); old.traverse(o => o.geometry?.dispose()); this.views.delete(lotId); }
    const sg = this.signs.get(lotId); if (sg) { this.propGroup.remove(sg); this.signs.delete(lotId); }
    if (!lot.b) return;
    const v = makeBuilding(lot.b.type, lot.b.seed, lot.b.name);
    if (['house', 'apartment', 'tower'].includes(lot.b.type)) {   // fenêtres propres au logement : allumées seulement si quelqu'un est réveillé
      const wm = SHARED.winLit.clone(); v.userData.winMat = wm; v.userData.lotId = lotId;
      v.traverse(o => { if (o.isMesh && o.material === SHARED.winLit) o.material = wm; });
    }
    v.position.set(L.cx, CURB_H, L.cz); v.rotation.y = L.facing === -1 ? Math.PI : 0;
    if (lot.b.state === 'site') this.addSiteFence(v, lot);
    if (lot.b.state === 'abandoned') this.addAbandoned(v);
    this.scene.add(v); this.views.set(lotId, v);
    this.updateView(lotId, 0);
    this.rebuildColliders();
  }
  addSiteFence(v, lot) {
    const g = new THREE.Group(); g.name = 'fence';
    const mat = M(0xd9dde0, { m: 0.6, r: 0.4 }); const base = M(0x333333);
    for (let k = 0; k < 4; k++) {
      const len = 21; const a = k * Math.PI / 2;
      for (let s = -len / 2; s < len / 2; s += 3.5) {
        if (k === 0 && Math.abs(s + 1.75) < 4) continue; // portail côté rue
        const p = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.9, 0.04), mat);
        const x = k === 0 ? s + 1.75 : k === 2 ? s + 1.75 : (k === 1 ? 10.5 : -10.5), z = k === 0 ? 10.5 : k === 2 ? -10.5 : s + 1.75;
        p.position.set(x, 1.0, z); p.rotation.y = k % 2 ? Math.PI / 2 : 0; g.add(p);
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.6), base); b.position.set(x, 0.06, z); g.add(b);
      }
    }
    const site = this.city.s.sites.find(s => s.id === lot.b.site);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(4, 2.2, 0.08), M(0xffffff, { map: textTexture(`PERMIS DE CONSTRUIRE · ${site ? ({ house: 'Maison individuelle', apartment: 'Immeuble 16 logements', shop: 'Commerce', cafe: 'Café-restaurant', office: 'Bureaux', factory: 'Atelier', depot: 'Dépôt BTP' }[site.btype]) : ''}`, { w: 1024, h: 560, bg: '#f6f3ea', fg: '#1b2a3c', font: 'bold 54px Segoe UI' }) }));
    panel.position.set(6.5, 2.2, 10.7); g.add(panel);
    const pp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.1), base); pp.position.set(6.5, 1.1, 10.6); g.add(pp);
    mergeGroup(g); v.add(g);
  }
  addAbandoned(v) {
    const g = new THREE.Group();
    const { W, D, z0 } = v.userData;
    for (let k = 0; k < 5; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.25, 0.05), SHARED.plank); b.position.set(-2 + k, 1.4 + (k % 3) * 0.5, z0 + D / 2 + 0.12); b.rotation.z = (k % 2 ? 0.3 : -0.3); g.add(b); }
    const s = new THREE.Mesh(new THREE.BoxGeometry(3, 0.8, 0.05), M(0xffffff, { map: textTexture('FERMÉ', { bg: '#7a1010', fg: '#fff' }) })); s.position.set(0, 3, z0 + D / 2 + 0.15); g.add(s);
    v.add(g);
  }
  updateView(lotId, t) {
    const v = this.views.get(lotId); if (!v) return;
    const b = this.city.s.lots[lotId].b;
    if (b.state === 'site') {
      const site = this.city.s.sites.find(s => s.id === b.site);
      if (site) {
        applyProgress(v, site.stage, site.p, t);
        // matériaux déposés sur le chantier
        const all = { ...site.stock }; for (const m in site.pre || {}) all[m] = (all[m] || 0) + site.pre[m];
        const sig = JSON.stringify(all);
        if (v.userData.pileSig !== sig) { v.userData.pileSig = sig; if (v.userData.piles) { v.remove(v.userData.piles); v.userData.piles.traverse(o => o.geometry?.dispose()); } v.userData.piles = makePiles(all); v.add(v.userData.piles); }
      }
    }
    else { applyProgress(v, 5, 0, t); if (v.userData.far) { v.userData.parts.garden.visible = false; v.userData.parts.finish.visible = false; } }
  }
  rebuildColliders() {
    this.colliders = [];
    for (const [lotId, v] of this.views) {
      const L = this.net.lots[lotId]; const { W, D, z0, type } = v.userData;
      const b = this.city.s.lots[lotId].b;
      const site = b.state === 'site' ? this.city.s.sites.find(s => s.id === b.site) : null;
      if (site && site.stage < 2) continue;
      const zc = L.cz + (L.facing === -1 ? -z0 : z0);
      this.colliders.push({ x: L.cx, z: zc, hw: W / 2 + 0.1, hd: D / 2 + 0.1, lot: lotId, top: v.userData.H + 4 });
    }
  }

  // ---------- végétation & mobilier (instancié) ----------
  initInstancing() {
    const trunkG = new THREE.CylinderGeometry(0.16, 0.26, 3.2, 7); trunkG.translate(0, 1.6, 0);
    const leafG = new THREE.IcosahedronGeometry(1.9, 0); leafG.translate(0, 4.4, 0);
    const leaf2 = new THREE.IcosahedronGeometry(1.4, 0); leaf2.translate(0.8, 5.4, 0.4);
    const pineG = new THREE.ConeGeometry(1.8, 6, 6); pineG.translate(0, 5, 0);
    const trunkW = new THREE.CylinderGeometry(0.16, 0.26, 3.2, 5); trunkW.translate(0, 1.6, 0);
    this.leafMat = new THREE.MeshStandardMaterial({ color: 0x4f7d35, roughness: 0.95, flatShading: true });
    this.pineMat = new THREE.MeshStandardMaterial({ color: 0x2f5a34, roughness: 0.95, flatShading: true });
    const MAX = 3500;
    this.inst = {
      trunk: new THREE.InstancedMesh(trunkG, M(0x5a4433, { r: 1 }), MAX),
      leaf: new THREE.InstancedMesh(leafG, this.leafMat, MAX),
      leaf2: new THREE.InstancedMesh(leaf2, this.leafMat, MAX),
      pine: new THREE.InstancedMesh(pineG, this.pineMat, 1500),
      pole: new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.09, 6, 6).translate(0, 3, 0), M(0x3a3f44, { m: 0.7, r: 0.4 }), 900),
      head: new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 0.18, 0.35).translate(0.4, 6, 0), SHARED.lamp, 900),
      wtrunk: new THREE.InstancedMesh(trunkW, M(0x5a4433, { r: 1 }), 4000),
      wleaf: new THREE.InstancedMesh(leafG, this.leafMat, 4000),
      wpine: new THREE.InstancedMesh(pineG, this.pineMat, 2000),
      bench: new THREE.InstancedMesh(new THREE.BoxGeometry(1.8, 0.45, 0.5).translate(0, 0.45, 0), SHARED.plank, 400),
    };
    for (const k in this.inst) { const m = this.inst[k]; m.castShadow = k !== 'head' && !k.startsWith('w'); m.receiveShadow = !k.startsWith('w'); m.count = 0; this.scene.add(m); }
    // positions fixes de la campagne
    this.wildTrees = [];
    for (let i = 0; i < 900; i++) {
      const a = Math.random() * Math.PI * 2, d = 240 + Math.random() * 700;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (Math.abs(x) < 16 && z > 150) continue;
      // bosquets
      const n = 1 + Math.floor(Math.random() * 5);
      for (let k = 0; k < n; k++) this.wildTrees.push({ x: x + (Math.random() - 0.5) * 22, z: z + (Math.random() - 0.5) * 22, s: 0.8 + Math.random() * 0.8, pine: Math.random() < 0.35 });
    }
  }
  rebuildProps() {
    const I = this.inst; const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    let nt = 0, np = 0, nl = 0, nb = 0, wt = 0, wp = 0;
    const wild = (x, z, sz, pine) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (x * 7 + z * 3) % 6.28); p.set(x, 0, z); sc.set(sz, sz, sz); m.compose(p, q, sc);
      if (pine) { if (wp < 2000) I.wpine.setMatrixAt(wp++, m); } else if (wt < 4000) { I.wtrunk.setMatrixAt(wt, m); I.wleaf.setMatrixAt(wt++, m); }
    };
    const tree = (x, z, s, pine) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (x * 7 + z * 3) % 6.28); p.set(x, 0, z); sc.set(s, s, s); m.compose(p, q, sc);
      if (pine) { if (np < 1500) { I.pine.setMatrixAt(np++, m); I.trunk.setMatrixAt(nt, m); I.leaf.setMatrixAt(nt, new THREE.Matrix4().makeScale(0, 0, 0)); I.leaf2.setMatrixAt(nt++, new THREE.Matrix4().makeScale(0, 0, 0)); } }
      else { I.trunk.setMatrixAt(nt, m); I.leaf.setMatrixAt(nt, m); I.leaf2.setMatrixAt(nt++, m); }
    };
    const urban = new Set();
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) if (this.blockUrban(i, j).some(Boolean)) urban.add(i + ',' + j);
    const inGrid = (x, z) => { const i = Math.floor((x - nodeX(0)) / BLOCK), j = Math.floor((z - nodeZ(0)) / BLOCK); return i >= 0 && j >= 0 && i < N - 1 && j < N - 1 ? i + ',' + j : null; };
    for (const t of this.wildTrees) { const k = inGrid(t.x, t.z); if (k && urban.has(k)) continue; wild(t.x, t.z, t.s, t.pine); }
    // arbres de bosquets dans les îlots non urbanisés
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      if (urban.has(i + ',' + j)) continue;
      for (let k = 0; k < 7; k++) { const h = Math.sin(i * 12.9 + j * 78.2 + k * 3.1) * 43758.5; const fx = h - Math.floor(h); const h2 = Math.sin(i * 39.3 + j * 11.7 + k * 7.7) * 15731.7; const fz = h2 - Math.floor(h2); tree(nodeX(i) + 12 + fx * 40, nodeZ(j) + 12 + fz * 40, 0.8 + fx * 0.6, fz < 0.3); }
    }
    // alignements le long des rues bâties + lampadaires + bancs
    for (const e of this.net.edges) {
      if (e.stage < 3 || this.net.nodes[e.a].ext || this.net.nodes[e.b].ext) continue;
      const A = this.net.nodes[e.a], B = this.net.nodes[e.b];
      const d = this.net.dir(e.a, e.b); const r = { x: -d.z, z: d.x };
      for (let s = 14; s < e.len - 12; s += 17) {
        for (const side of [-1, 1]) {
          const off = ROAD_HW + 1.3;
          const x = A.x + d.x * s + r.x * off * side, z = A.z + d.z * s + r.z * off * side;
          if ((Math.round(s / 17) + (side > 0 ? 1 : 0)) % 2 === 0) { if (nl < 900) { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-r.x * side, -r.z * side) - Math.PI / 2); p.set(x, CURB_H, z); sc.set(1, 1, 1); m.compose(p, q, sc); I.pole.setMatrixAt(nl, m); I.head.setMatrixAt(nl++, m); } }
          else tree(x, z, 0.75, false);
          if (s > 25 && s < 30 && nb < 400) { const bx = A.x + d.x * (s + 5) + r.x * (ROAD_HW + 2.4) * side, bz = A.z + d.z * (s + 5) + r.z * (ROAD_HW + 2.4) * side; q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(d.x, d.z) + Math.PI / 2); p.set(bx, CURB_H, bz); m.compose(p, q, new THREE.Vector3(1, 1, 1)); I.bench.setMatrixAt(nb++, m); }
        }
      }
    }
    I.trunk.count = nt; I.leaf.count = nt; I.leaf2.count = nt; I.pine.count = np; I.pole.count = nl; I.head.count = nl; I.bench.count = nb; I.wtrunk.count = wt; I.wleaf.count = wt; I.wpine.count = wp;
    for (const k in I) I[k].instanceMatrix.needsUpdate = true;
    for (const k in I) I[k].computeBoundingSphere();
    // panneaux « terrain constructible »
    for (const l of this.city.s.lots) {
      const has = this.signs.has(l.id);
      const want = !l.b && this.city.lotAccessible(l.id);
      if (want && !has) {
        const L = this.net.lots[l.id];
        const g = new THREE.Group();
        const pan = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.3, 0.06), M(0xffffff, { map: textTexture('TERRAIN À BÂTIR', { w: 512, h: 256, bg: '#ffffff', fg: '#b4231e', font: 'bold 56px Segoe UI' }) }));
        pan.position.y = 1.6; g.add(pan);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.4, 0.08), M(0x555555)); post.position.y = 0.7; g.add(post);
        const w = { x: L.cx, z: L.cz + L.facing * -9.5 };
        g.position.set(w.x, CURB_H, w.z); g.rotation.y = L.facing === -1 ? Math.PI : 0;
        this.propGroup.add(g); this.signs.set(l.id, g);
      } else if (!want && has) { this.propGroup.remove(this.signs.get(l.id)); this.signs.delete(l.id); }
    }
  }

  initRain() {
    const n = 7000; const pos = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { const x = (Math.random() - 0.5) * 120, y = Math.random() * 60, z = (Math.random() - 0.5) * 120; pos.set([x, y, z, x, y - 0.6, z], i * 6); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xaabbcc, transparent: true, opacity: 0.0 }));
    this.rain.frustumCulled = false; this.scene.add(this.rain);
  }

  // ---------- cycle jour/nuit, météo ----------
  updateAtmosphere(clock, weather, dt, focus) {
    const sun = clock.sun(); const W = weather.v;
    const elev = sun.elev; // -0.5..0.8
    const phi = Math.PI / 2 - Math.asin(clamp(elev, -0.3, 1));
    const theta = Math.PI * 0.15 + sun.az;
    this.sunV.setFromSphericalCoords(1, phi, theta);
    this.sky.material.uniforms.sunPosition.value.copy(this.sunV);
    this.sky.material.uniforms.rayleigh.value = 1.2 + W.cloud * 2.5;
    this.sky.material.uniforms.turbidity.value = 4 + W.cloud * 14;
    const day = clamp(elev * 4 + 0.15, 0, 1);
    const dusk = clamp(1 - Math.abs(elev - 0.05) * 7, 0, 1);
    this.sun.position.copy(focus).addScaledVector(this.sunV, 220);
    this.sun.target.position.copy(focus);
    this.sun.intensity = day * (2.8 - W.cloud * 2.0);
    this.sun.color.setHSL(0.09 - dusk * 0.04, 0.6 + dusk * 0.3, 0.92 - dusk * 0.2);
    this.moon.intensity = (1 - day) * 0.35; this.moon.position.copy(focus).add(new THREE.Vector3(-100, 160, 60)); this.moon.target.position.copy(focus);
    this.hemi.intensity = 0.12 + day * (0.65 + W.cloud * 0.3);
    this.hemi.color.setHSL(0.6, 0.4, 0.55 + day * 0.25);
    this.scene.environmentIntensity = 0.15 + day * 0.85;
    this.renderer.toneMappingExposure = 0.55 + day * 0.4;
    this.stars.material.opacity = clamp((1 - day) * (1 - W.cloud), 0, 1) * 0.9;
    // brouillard aux couleurs du ciel
    const fogCol = new THREE.Color().setHSL(0.58, 0.25 - W.cloud * 0.15, 0.08 + day * 0.62 - W.rain * 0.12);
    fogCol.lerp(new THREE.Color(0xff9a5a), dusk * 0.25 * (1 - W.cloud));
    this.scene.fog.color.copy(fogCol);
    this.scene.fog.density = 0.0011 + W.fog * 0.0075 + W.rain * 0.001;
    // éclairage urbain & fenêtres
    const night = 1 - day;
    SHARED.lamp.emissiveIntensity = night > 0.35 ? 2.2 : 0;
    SHARED.winLit.emissiveIntensity = night > 0.3 ? 1.1 * night : 0;
    for (const c of SHARED.curtains) c.emissiveIntensity = night > 0.3 ? 1.3 * night : 0;
    const awake = this.city._awake;
    for (const [lotId, v] of this.views) {
      const wm = v.userData.winMat; if (!wm) continue;
      const n = awake ? (awake.get(lotId) || 0) : 1; const cap = { house: 4, apartment: 24, tower: 60 }[this.city.s.lots[lotId]?.b?.type] || 4;
      const want = night > 0.3 && n > 0 ? 1.1 * night * Math.min(1, 0.45 + n / cap * 2) : 0;
      wm.emissiveIntensity += (want - wm.emissiveIntensity) * 0.1;
    }
    SHARED.head.emissiveIntensity = night > 0.4 || W.fog > 0.5 ? 2.5 : 0.15;
    SHARED.tail.emissiveIntensity = night > 0.4 ? 1.6 : 0.25;
    this.bloom.strength = 0.18 + night * 0.45;
    // pluie et chaussée mouillée
    this.rain.material.opacity = W.rain * 0.55;
    this.rain.visible = W.rain > 0.02;
    if (this.rain.visible) {
      const pos = this.rain.geometry.attributes.position; const a = pos.array; const fall = dt * 28;
      for (let i = 0; i < a.length; i += 6) {
        a[i + 1] -= fall; a[i + 4] -= fall;
        if (a[i + 4] < 0) { const y = 55 + Math.random() * 5; a[i + 1] = y; a[i + 4] = y - 0.7; }
      }
      pos.needsUpdate = true;
      this.rain.position.set(focus.x, 0, focus.z);
    }
    const wet = W.wet;
    this.roadMats.asphalt.roughness = 0.92 - wet * 0.62; this.roadMats.asphalt.color.setScalar(1 - wet * 0.35);
    this.roadMats.sidewalk.roughness = 0.85 - wet * 0.45;
    // saisons
    const season = clock.season;
    const leaf = { printemps: 0x6a9a3e, 'été': 0x4a7a32, automne: 0xb8692a, hiver: 0x6d5f4c }[season];
    this.leafMat.color.lerp(new THREE.Color(leaf), 0.01);
  }

  update(dt, t, clock) {
    // niveaux de détail : détails des façades masqués au loin
    this.lodT = (this.lodT || 0) + dt;
    if (this.lodT > 0.5) {
      this.lodT = 0; const c = this.camera.position;
      for (const [lotId, v] of this.views) {
        const L = this.net.lots[lotId]; const d = Math.hypot(L.cx - c.x, L.cz - c.z);
        const far = d > 230, vfar = d > 520 && v.userData.H < 20;
        v.visible = !vfar;
        const p = v.userData.parts; if (!p) continue;
        if (far) { p.garden.visible = false; if (this.city.s.lots[lotId].b.state === 'built') p.finish.visible = false; }
        v.userData.far = far;
      }
    }
    // vues des chantiers
    for (const site of this.city.s.sites) {
      if (site.kind === 'building') this.updateView(site.lot, t);
      else { const r = this.roads.get(site.edge); const vis = this.edgeVisual(this.net.edges[site.edge]); if (r && r.key !== vis.stage + ':' + Math.floor(vis.p * 20)) this.rebuildRoad(site.edge); }
      if (site.kind === 'building' && site._lastStage !== site.stage) { site._lastStage = site.stage; this.rebuildColliders(); }
    }
  }
  render() { this.composer.render(); }
}

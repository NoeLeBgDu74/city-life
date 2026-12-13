// Circulation : agents véhicules sur le graphe routier, feux, suivi de véhicule, stationnement
import * as THREE from 'three';
import { makePath, samplePath } from './roads.js';
import { makeVehicle, setCargo } from './models.js';
import { LANE, ROAD_HW, clamp } from './config.js';

const VMAX = { box: 11, garbage: 9, car: 13.9, taxi: 13.9, police: 15, van: 12.5, flatbed: 11, mixer: 10, semi: 11, bus: 11.5, excavator: 6 };
const BIG = new Set(['flatbed', 'mixer', 'semi', 'bus', 'excavator', 'box', 'garbage']);

// ---------- Feux tricolores ----------
export class TrafficLights {
  constructor(net, scene) {
    this.net = net; this.scene = scene; this.t = 0; this.signals = new Map(); this.group = new THREE.Group(); scene.add(this.group);
    this.matR = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2010, emissiveIntensity: 0 });
    this.mats = [];
    this.rebuild();
  }
  rebuild() {
    while (this.group.children.length) this.group.remove(this.group.children[0]);
    const old = this.signals; this.signals = new Map();
    const pole = new THREE.MeshStandardMaterial({ color: 0x2c3034, roughness: 0.5, metalness: 0.6 });
    for (const n of this.net.nodes) {
      if (n.ext || this.net.degree(n.id) < 3) continue;
      const sig = old.get(n.id) || { offset: Math.random() * 50, heads: [] }; sig.heads = [];
      this.signals.set(n.id, sig);
      for (const x of this.net.adj[n.id]) {
        const e = this.net.edges[x.edge]; if (e.stage < 3) continue;
        const d = this.net.dir(x.to, n.id);   // sens d'arrivée
        const axis = Math.abs(d.x) > Math.abs(d.z) ? 0 : 1;
        // poteau à droite avant le carrefour
        const px = n.x - d.x * (ROAD_HW + 1.5) - d.z * (ROAD_HW + 1.2), pz = n.z - d.z * (ROAD_HW + 1.5) + d.x * (ROAD_HW + 1.2);
        const g = new THREE.Group(); g.position.set(px, 0, pz); g.rotation.y = Math.atan2(-d.x, -d.z);
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3.2, 8), pole); p.position.y = 1.6; g.add(p);
        const h = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.95, 0.26), pole); h.position.y = 3.3; g.add(h);
        const lamps = [];
        for (let k = 0; k < 3; k++) {
          const col = [0xff2010, 0xffa500, 0x20ff60][k];
          const m = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: col, emissiveIntensity: 0 });
          const l = new THREE.Mesh(new THREE.CircleGeometry(0.09, 12), m); l.position.set(0, 3.6 - k * 0.3, 0.135); g.add(l); lamps.push(m);
        }
        g.traverse(o => { if (o.isMesh) o.castShadow = true; });
        this.group.add(g); sig.heads.push({ axis, lamps });
      }
    }
  }
  state(node, axis) {
    const sig = this.signals.get(node); if (!sig) return 'g';
    const c = 52; const t = (this.t + sig.offset) % c;
    const a = t < 21 ? (axis === 0 ? 'g' : 'r') : t < 24 ? (axis === 0 ? 'y' : 'r') : t < 26 ? 'r' : t < 47 ? (axis === 1 ? 'g' : 'r') : t < 50 ? (axis === 1 ? 'y' : 'r') : 'r';
    return a;
  }
  update(dt) {
    this.t += dt;
    for (const [n, sig] of this.signals) for (const h of sig.heads) {
      const st = this.state(n, h.axis);
      h.lamps[0].emissiveIntensity = st === 'r' ? 3 : 0; h.lamps[1].emissiveIntensity = st === 'y' ? 3 : 0; h.lamps[2].emissiveIntensity = st === 'g' ? 3 : 0;
    }
  }
}

// ---------- Système de véhicules ----------
export class VehicleSystem {
  constructor(net, city, scene, lights) {
    this.net = net; this.city = city; this.scene = scene; this.lights = lights;
    this.agents = new Map();     // id -> agent
    this.spots = new Map();      // lotId -> Set(idx)
    this.player = null;          // agent piloté par le joueur
    this.tmp = {};
  }
  // conversion repère parcelle -> monde
  lotToWorld(lotId, lx, lz) {
    const L = this.net.lots[lotId]; const r = L.facing === -1 ? Math.PI : 0;
    const c = Math.cos(r), s = Math.sin(r);
    return { x: L.cx + lx * c + lz * s, z: L.cz - lx * s + lz * c, r };
  }
  spotList(lotId, big) {
    const b = this.city.s.lots[lotId]?.b;
    if (big || b?.state === 'site') return [[-5, 6.5, 1], [5, 6.5, 1], [0, 2, 1], [-6, 1, 1], [6, 1, 1]];
    if (b && b.type === 'house') return [[3.3, 7.5, 0], [-4.2, 7.5, 0], [6.5, 7.5, 0]];
    return [[-8.4, 8.6, 0], [-5.6, 8.6, 0], [-2.8, 8.6, 0], [0, 8.6, 0], [2.8, 8.6, 0], [5.6, 8.6, 0], [8.4, 8.6, 0], [-7, 3, 1], [7, 3, 1]];
  }
  takeSpot(lotId, big) {
    if (!this.spots.has(lotId)) this.spots.set(lotId, new Set());
    const used = this.spots.get(lotId); const list = this.spotList(lotId, big);
    for (let k = 0; k < list.length; k++) if (!used.has(k)) { used.add(k); return k; }
    return 0;
  }
  freeSpot(lotId, k) { this.spots.get(lotId)?.delete(k); }
  spotPose(lotId, k, big) {
    const [lx, lz, par] = this.spotList(lotId, big)[k] || [0, 8, 0];
    const w = this.lotToWorld(lotId, lx, lz);
    return { x: w.x, z: w.z, h: w.r + (par ? Math.PI / 2 : Math.PI), lx, lz };
  }

  ensureAgent(v) {
    let a = this.agents.get(v.id);
    if (a) return a;
    const mesh = makeVehicle(v.type, v.color ?? undefined);
    this.scene.add(mesh);
    a = { v, mesh, mode: 'parked', path: null, d: 0, speed: 0, lot: null, spot: -1, x: 0, z: 0, h: 0, stuck: 0, ghost: 0, stopIdx: 0, onArrive: null, vmax: VMAX[v.type] || 12, big: BIG.has(v.type), len: mesh.userData.len, cargo: null, work: 0, passengers: [] };
    this.agents.set(v.id, a);
    if (v.street) { a.mode = 'street'; a.x = v.street.x; a.z = v.street.z; a.h = v.street.h; }
    else if (v.lot != null && v.lot >= 0) this.parkAt(a, v.lot);
    else { a.mode = 'away'; mesh.visible = false; }
    this.pose(a);
    return a;
  }
  removeAgent(id) { const a = this.agents.get(id); if (!a) return; if (a.lot != null && a.spot >= 0) this.freeSpot(a.lot, a.spot); this.scene.remove(a.mesh); this.agents.delete(id); }
  parkAt(a, lotId) {
    if (a.lot != null && a.spot >= 0) this.freeSpot(a.lot, a.spot);
    a.lot = lotId; a.spot = this.takeSpot(lotId, a.big); a.mode = 'parked';
    const p = this.spotPose(lotId, a.spot, a.big); a.x = p.x; a.z = p.z; a.h = p.h; a.speed = 0;
    a.v.lot = lotId; a.v.street = null; a.mesh.visible = true;
  }

  // front d'une destination
  frontOf(target) {
    if (target.ext) return { a: this.net.adj[this.net.extNode][0].to, b: this.net.extNode, t: 0.96 };
    if (target.front) return target.front;
    return this.net.lots[target.lot].front;
  }
  nearestFront(x, z, h) {
    let best = null;
    for (const e of this.net.edges) {
      if (e.stage < 3) continue;
      const A = this.net.nodes[e.a], B = this.net.nodes[e.b];
      const dx = B.x - A.x, dz = B.z - A.z; const L2 = dx * dx + dz * dz;
      const t = clamp(((x - A.x) * dx + (z - A.z) * dz) / L2, 0.05, 0.95);
      const px = A.x + dx * t, pz = A.z + dz * t; const d = Math.hypot(px - x, pz - z);
      if (!best || d < best.d) {
        const fwd = Math.sin(h) * dx + Math.cos(h) * dz >= 0;
        best = { d, f: fwd ? { a: e.a, b: e.b, t } : { a: e.b, b: e.a, t: 1 - t } };
      }
    }
    return best?.f;
  }

  // Envoie un véhicule vers une cible. Retourne true si un itinéraire existe.
  drive(vid, target, opts = {}) {
    const v = this.city.s.vehicles.find(x => x.id === vid); if (!v) return false;
    const a = this.ensureAgent(v);
    if (a.mode === 'player') return false;
    let start, pre = [];
    if (a.mode === 'parked') {
      start = { ...this.net.lots[a.lot].front }; start.t = clamp(start.t + 0.04, 0, 0.98);
      const sp = this.spotPose(a.lot, a.spot, a.big);
      const out = this.lotToWorld(a.lot, sp.lx * 0.6, 10.8);
      pre = [{ x: a.x, z: a.z }, { x: out.x, z: out.z }];
    } else if (a.mode === 'away') {
      start = { a: this.net.extNode, b: this.net.adj[this.net.extNode][0].to, t: 0.02 };
    } else { start = this.nearestFront(a.x, a.z, a.h); pre = [{ x: a.x, z: a.z }]; }
    const goal = this.frontOf(target);
    const route = this.net.buildRoute(start, goal, { off: LANE });
    if (!route) return false;
    let pts = [...pre, ...route.pts]; const slow = [...pre.map(() => 1), ...route.slow];
    let stops = route.stops.map(s => ({ ...s, i: s.i + pre.length }));
    let spot = -1;
    if (target.lot != null) {
      spot = this.takeSpot(target.lot, a.big); const sp = this.spotPose(target.lot, spot, a.big);
      const inn = this.lotToWorld(target.lot, sp.lx * 0.6, 10.8);
      pts.push({ x: inn.x, z: inn.z }); slow.push(1);
      if (opts.workPos) { const w = this.lotToWorld(target.lot, opts.workPos[0], opts.workPos[1]); pts.push({ x: w.x, z: w.z }); slow.push(1); }
      else { pts.push({ x: sp.x + Math.sin(sp.h) * 0.01, z: sp.z + Math.cos(sp.h) * 0.01 }); slow.push(1); }
    }
    if (target.pose) { pts.push({ x: target.pose.x, z: target.pose.z }); slow.push(1); }
    // dédoublonnage
    const P = [], S = []; for (let i = 0; i < pts.length; i++) { const l = P[P.length - 1]; if (l && Math.hypot(l.x - pts[i].x, l.z - pts[i].z) < 0.2) { for (const s of stops) if (s.i >= P.length) s.i--; continue; } P.push(pts[i]); S.push(slow[i]); }
    if (P.length < 2) return false;
    if (a.lot != null && a.spot >= 0 && a.mode === 'parked') this.freeSpot(a.lot, a.spot);
    a.path = makePath(P, stops, S); a.d = 0; a.stopIdx = 0; a.mode = 'driving'; a.target = target; a.tSpot = spot; a.onArrive = opts.onArrive || null; a.lot = null; a.spot = -1;
    a.mesh.visible = true; a.stuck = 0; a.ghost = 0; a.v.lot = null; a.v.street = null;
    if (a.mode === 'driving' && start.a === this.net.extNode) { const p0 = P[0]; a.x = p0.x; a.z = p0.z; }
    return true;
  }

  sendAway(vid, minutes, onReturn) {
    const ok = this.drive(vid, { ext: true }, { onArrive: (a) => { a.mode = 'away'; a.mesh.visible = false; a.v.lot = -1; a.awayUntil = this.city.s.time.min + minutes; a.onReturn = onReturn; } });
    return ok;
  }

  update(dt, nowMin) {
    const list = [...this.agents.values()];
    const drivers = list.filter(a => a.mode === 'driving' || a.mode === 'player' || a.mode === 'street');
    for (const a of list) {
      if (a.mode === 'away') { if (a.awayUntil && nowMin >= a.awayUntil) { a.awayUntil = 0; const f = a.onReturn; a.onReturn = null; f && f(a); } continue; }
      if (a.mode !== 'driving') continue;
      this.step(a, dt, drivers);
    }
  }

  step(a, dt, drivers) {
    const path = a.path; const fx = Math.sin(a.h), fz = Math.cos(a.h);
    let target = a.vmax * (a.speedFactor || 1);
    // virages
    const look = Math.min(path.pts.length - 1, (samplePath(path, a.d + 8, this.tmp).i));
    if (path.slow[look] || path.slow[this.tmp.i + 1]) target = Math.min(target, a.big ? 4.5 : 6);
    // arrêt final
    const remain = path.len - a.d;
    let stopDist = remain;
    // feux
    while (a.stopIdx < path.stops.length && path.stops[a.stopIdx].d < a.d - 0.5) a.stopIdx++;
    const st = path.stops[a.stopIdx];
    if (st) {
      const ds = st.d - a.d;
      const sig = this.lights.state(st.node, st.axis);
      if (ds < 40 && ds > -0.3 && sig !== 'g') {
        const brakeD = a.speed * a.speed / (2 * 4.5);
        if (sig === 'r' || ds > brakeD + 2) stopDist = Math.min(stopDist, ds - 0.5);
      }
    }
    // véhicule devant (ou joueur)
    let leader = Infinity;
    if (a.ghost <= 0 && remain > 5) {   // dans les 5 derniers mètres on se gare quoi qu'il arrive (évite l'interblocage à l'arrivée)
      for (const b of drivers) {
        if (b === a) continue;
        const rx = b.x - a.x, rz = b.z - a.z; const ahead = rx * fx + rz * fz;
        if (ahead <= 0 || ahead > 30) continue;
        const lat = Math.abs(rx * fz - rz * fx);
        if (lat > 2.3) continue;
        const hd = Math.cos(b.h - a.h);
        if (hd < -0.2 && lat > 1.2) continue;   // sens inverse, autre voie
        const gap = ahead - (a.len + (b.len || 4.4)) / 2;
        leader = Math.min(leader, gap);
      }
      const pl = this.playerPos;
      if (pl && !pl.inVehicle) {
        const rx = pl.x - a.x, rz = pl.z - a.z, ahead = rx * fx + rz * fz;
        if (ahead > 0 && ahead < 16 && Math.abs(rx * fz - rz * fx) < 1.8) leader = Math.min(leader, ahead - a.len / 2 - 0.8);
      }
    } else if (a.ghost > 0) a.ghost -= dt;
    if (leader < Infinity) stopDist = Math.min(stopDist, leader - 2.5);
    const vStop = stopDist <= 0 ? 0 : Math.sqrt(2 * 3.8 * stopDist);
    target = Math.min(target, vStop);
    if (target > a.speed) a.speed = Math.min(target, a.speed + 2.4 * dt);
    else a.speed = Math.max(target, a.speed - 7 * dt);
    if (a.speed < 0.05 && target < 0.05) a.speed = 0;
    // anti-blocage (sauf au feu rouge)
    if (a.speed < 0.2 && leader < 6 && remain > 2) { a.stuck += dt; if (a.stuck > 9) { a.ghost = 3.5; a.stuck = 0; } } else a.stuck = Math.max(0, a.stuck - dt);
    a.d += a.speed * dt;
    samplePath(path, a.d, this.tmp);
    a.x = this.tmp.x; a.z = this.tmp.z;
    let dh = this.tmp.h - a.h; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    a.h += dh * Math.min(1, dt * 8);
    a.steer = clamp(dh * 2, -0.5, 0.5);
    a.v.km += a.speed * dt / 1000;
    if (a.d >= path.len - 0.3 || (remain < 1.5 && a.speed === 0 && stopDist === remain)) this.arrive(a);
  }

  arrive(a) {
    const t = a.target; a.path = null; a.speed = 0;
    if (t && t.lot != null) {
      a.mode = 'parked'; a.lot = t.lot; a.spot = a.tSpot;
      if (!this.spots.get(t.lot)?.has(a.spot)) this.takeSpot(t.lot, a.big);
      a.v.lot = t.lot;
      const sp = this.spotPose(t.lot, a.spot, a.big);
      if (!a.keepPose) { a.x = sp.x; a.z = sp.z; a.h = sp.h; }
    } else { a.mode = 'street'; a.v.street = { x: a.x, z: a.z, h: a.h }; }
    const f = a.onArrive; a.onArrive = null; f && f(a);
  }

  pose(a) { a.mesh.position.set(a.x, a.onCurb ? 0.15 : 0, a.z); a.mesh.rotation.y = a.h; }

  // rendu : position, roues, tambours, engins
  render(dt, camPos, t, adt = dt) {
    const now = t / 4;   // minutes de jeu
    for (const a of this.agents.values()) {
      if (a.mode === 'away') continue;
      if (a.mode !== 'player') {
        const off = a.mode === 'parked' && a.lot != null;
        a.mesh.position.set(a.x, off ? 0.15 : 0, a.z); a.mesh.rotation.y = a.h;
      }
      const ud = a.mesh.userData;
      const far = Math.hypot(a.x - camPos.x, a.z - camPos.z) > 220;
      a.mesh.visible = !far || ud.len > 6;
      if (far) continue;
      const spin = a.speed * dt / 0.4;
      for (const w of ud.wheels) w.rotation.x += spin;
      for (const w of ud.steer) w.rotation.y = (a.steer || 0);
      // début / fin de déchargement
      if (a.unloading && !a.unStart) a.unStart = now; if (!a.unloading) a.unStart = 0;
      const unP = a.unStart ? Math.min(1, (now - a.unStart) / 12) : 0;
      if (ud.drum) ud.drum.rotation.z += adt * (a.unloading ? 5 : 1.2);
      // toupie : la goulotte pivote et le béton coule
      if (ud.chute) {
        const pouring = a.unloading && a.v.type === 'mixer';
        const cy = a.chuteYaw ?? 0.9;
        ud.chute.rotation.y += ((pouring ? cy : 0) - ud.chute.rotation.y) * Math.min(1, adt * 2);
        ud.chute.rotation.x += ((pouring ? -0.35 : -0.15) - ud.chute.rotation.x) * Math.min(1, adt * 2);
        ud.pour.visible = pouring && Math.abs(ud.chute.rotation.x + 0.35) < 0.05;
        if (ud.pour.visible) { const w = 1 + Math.sin(performance.now() / 90) * 0.08; ud.pour.children[1].scale.set(w, 1, w); ud.splash.scale.set(0.6 + unP * 0.8, 1, 0.6 + unP * 0.8); }
      }
      // plateau : les palettes quittent le camion une à une (grue de déchargement)
      if (ud.cargo && ud.cargo.children.length) {
        const n = ud.cargo.children.length;
        ud.cargo.children.forEach((p, k) => {
          if (!p.userData.home) p.userData.home = p.position.clone();
          const h = p.userData.home; const start = k / n, end = (k + 1) / n;
          if (!a.unloading || unP < start) { p.position.copy(h); p.visible = true; }
          else if (unP >= end) p.visible = false;
          else { const q = (unP - start) / (end - start); p.visible = true; p.position.set(h.x + Math.sin(q * Math.PI / 2) * 3.2 * (k % 2 ? 1 : -1), h.y + Math.sin(q * Math.PI) * 2.2, h.z); }
        });
      }
      if (ud.upper) {
        if (a.digging) this.excavate(a, ud, adt);
        else { ud.upper.rotation.y *= 0.95; ud.boom.rotation.x += (-0.6 - ud.boom.rotation.x) * 0.1; ud.stick.rotation.x += (1.6 - ud.stick.rotation.x) * 0.1; ud.bucket.rotation.x = 0.4; ud.load.visible = false; ud.fall.visible = false; }
      }
    }
  }
  // pelleteuse : creuser, lever, pivoter, vider, revenir
  excavate(a, ud, adt) {
    a.digT = (a.digT || Math.random() * 9) + adt;
    const f = (a.digT % 9) / 9;
    const L = (x, y, t) => x + (y - x) * (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));
    let rot = 0, boom, stick, bucket, load = false, fall = false;
    if (f < 0.28) { const t = f / 0.28; boom = L(-0.15, 0.18, t); stick = L(1.0, 1.75, t); bucket = L(-0.2, 1.4, t); load = t > 0.7; }
    else if (f < 0.42) { const t = (f - 0.28) / 0.14; boom = L(0.18, -0.75, t); stick = L(1.75, 1.25, t); bucket = 1.4; load = true; }
    else if (f < 0.58) { const t = (f - 0.42) / 0.16; rot = L(0, 1.75, t); boom = -0.75; stick = 1.25; bucket = 1.4; load = true; }
    else if (f < 0.7) { const t = (f - 0.58) / 0.12; rot = 1.75; boom = -0.75; stick = L(1.25, 0.9, t); bucket = L(1.4, -0.7, t); load = t < 0.4; fall = t > 0.25; }
    else { const t = (f - 0.7) / 0.3; rot = L(1.75, 0, t); boom = L(-0.75, -0.15, t); stick = L(0.9, 1.0, t); bucket = L(-0.7, -0.2, t); fall = t < 0.15; }
    ud.upper.rotation.y = rot; ud.boom.rotation.x = boom; ud.stick.rotation.x = stick; ud.bucket.rotation.x = bucket;
    ud.load.visible = load; ud.fall.visible = fall;
    if (fall) ud.fall.children.forEach((c, k) => { c.position.y = -0.4 - (((a.digT * 3 + k * 0.4) % 2.2)); });
  }
  setCargo(a, mat, q) { a.cargo = mat; setCargo(a.mesh, mat, q); }
  agentNear(x, z, r, filter) {
    let best = null, bd = r;
    for (const a of this.agents.values()) { if (a.mode === 'away' || (filter && !filter(a))) continue; const d = Math.hypot(a.x - x, a.z - z); if (d < bd) { bd = d; best = a; } }
    return best;
  }
}

// Joueur : déplacement à pied, conduite, caméras 1re/3e personne, intérieurs
import * as THREE from 'three';
import { makeHuman, animateHuman, M, SHARED } from './models.js';
import { BLOCK, ROAD_HW, nodeX, nodeZ, N, clamp, CURB_H } from './config.js';
import { TEX } from './textures.js';

export const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; if (['Space', 'Tab'].includes(e.code)) e.preventDefault(); });
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

export class Player {
  constructor(world, city, vehicles, net) {
    this.world = world; this.city = city; this.veh = vehicles; this.net = net;
    this.s = city.s.player;
    this.mesh = makeHuman(this.s.look); world.scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.h = 0; this.vy = 0; this.onGround = true;
    this.mode = 'walk'; this.car = null; this.fp = false; this.yaw = 0; this.pitch = 0.25; this.dist = 7;
    this.carCam = new THREE.Vector3(); this.interior = null; this.collisions = 0; this.speedKmh = 0;
    this.prompt = ''; this.jobs = null;
    const home = city.s.player.home; const door = vehicles.lotToWorld(home, 0, 7.5);
    if (this.s.pos) { this.pos.set(this.s.pos.x, 0, this.s.pos.z); this.h = this.s.pos.h || 0; }
    else { this.pos.set(door.x, CURB_H, door.z); this.h = door.r; }
    this.yaw = this.h + Math.PI;
    const cv = world.renderer.domElement;
    cv.addEventListener('dblclick', () => { if (!this.uiOpen) { try { const r = cv.requestPointerLock(); r && r.catch && r.catch(() => { }); } catch (e) { } } });
    // regard : souris verrouillée (double-clic) ou clic maintenu + glisser
    addEventListener('mousemove', e => {
      const locked = document.pointerLockElement === cv;
      if (locked || (e.buttons && e.target === cv)) { this.yaw -= e.movementX * 0.0035; this.pitch = clamp(this.pitch + e.movementY * 0.003, -1.2, 1.25); }
    });
    addEventListener('wheel', e => { this.dist = clamp(this.dist + Math.sign(e.deltaY) * 0.8, 3, 22); });
    addEventListener('keydown', e => {
      if (this.uiOpen) return;
      if (e.code === 'KeyV') this.fp = !this.fp;
      if (e.code === 'KeyE') this.interact();
    });
    this.buildInterior();
  }

  groundAt(x, z) {
    const gx = x - nodeX(0), gz = z - nodeZ(0);
    if (gx < -ROAD_HW || gz < -ROAD_HW || gx > BLOCK * (N - 1) + ROAD_HW || gz > BLOCK * (N - 1) + ROAD_HW) return 0;
    const mx = ((gx % BLOCK) + BLOCK) % BLOCK, mz = ((gz % BLOCK) + BLOCK) % BLOCK;
    const onRoad = mx < ROAD_HW || mx > BLOCK - ROAD_HW || mz < ROAD_HW || mz > BLOCK - ROAD_HW;
    if (onRoad) return 0;
    const i = Math.floor(gx / BLOCK), j = Math.floor(gz / BLOCK);
    return this.world.blockUrban(i, j).some(Boolean) ? CURB_H : 0;
  }
  collide(p, r) {
    for (const c of this.world.colliders) {
      const dx = p.x - c.x, dz = p.z - c.z;
      const ox = c.hw + r - Math.abs(dx), oz = c.hd + r - Math.abs(dz);
      if (ox > 0 && oz > 0) { if (ox < oz) p.x += Math.sign(dx) * ox; else p.z += Math.sign(dz) * oz; return true; }
    }
    return false;
  }

  // évite que la caméra traverse les bâtiments
  camClip(tgt, want) {
    for (let t = 0.1; t <= 1.001; t += 0.05) {
      const x = tgt.x + (want.x - tgt.x) * t, y = tgt.y + (want.y - tgt.y) * t, z = tgt.z + (want.z - tgt.z) * t;
      for (const c of this.world.colliders) if (Math.abs(x - c.x) < c.hw + 0.3 && Math.abs(z - c.z) < c.hd + 0.3 && y < c.top) { const k = Math.max(0.05, t - 0.06); want.set(tgt.x + (want.x - tgt.x) * k, tgt.y + (want.y - tgt.y) * k, tgt.z + (want.z - tgt.z) * k); return want; }
    }
    return want;
  }
  interact() {
    if (this.interior) { this.interiorAction(); return; }
    if (this.mode === 'drive') { this.exitVehicle(); return; }
    // portes
    const door = this.nearDoor();
    if (door) { this.enterInterior(door); return; }
    const a = this.veh.agentNear(this.pos.x, this.pos.z, 4.2, x => x.mode === 'parked' || x.mode === 'street');
    if (a) {
      const why = this.jobs?.canUse(a);
      if (why === true) this.enterVehicle(a); else this.jobs?.notify(why || 'Ce véhicule ne vous appartient pas.');
    }
  }
  nearDoor() {
    for (const l of this.city.s.lots) {
      if (!l.b || l.b.state !== 'built') continue;
      if (!(l.b.player || ['shop', 'cafe', 'garage', 'yard', 'townhall'].includes(l.b.type))) continue;
      const v = this.world.views.get(l.id); if (!v) continue;
      const dz = v.userData.z0 + v.userData.D / 2 + 0.8;
      const w = this.veh.lotToWorld(l.id, 0, dz);
      if (Math.hypot(w.x - this.pos.x, w.z - this.pos.z) < 2.6) return { lot: l.id, type: l.b.player ? 'home' : l.b.type, name: l.b.name, w };
    }
    return null;
  }
  enterVehicle(a) {
    this.car = a; this.mode = 'drive'; a.mode = 'player';
    if (a.lot != null && a.spot >= 0) this.veh.freeSpot(a.lot, a.spot);
    a.lot = null; a.spot = -1; a.v.lot = null; a.v.street = null;
    this.veh.player = a; this.mesh.visible = false; a.speed = 0; a.steer = 0;
    this.yaw = a.h + Math.PI; this.jobs?.onEnter(a);
  }
  exitVehicle() {
    const a = this.car; if (!a) return;
    if (Math.abs(a.speed) > 2) { this.jobs?.notify('Arrêtez-vous avant de descendre.'); return; }
    const lx = Math.cos(a.h), lz = -Math.sin(a.h);
    this.pos.set(a.x + lx * (a.mesh.userData.wid / 2 + 0.8), 0, a.z + lz * (a.mesh.userData.wid / 2 + 0.8));
    this.pos.y = this.groundAt(this.pos.x, this.pos.z);
    a.mode = 'street'; a.speed = 0; a.v.street = { x: a.x, z: a.z, h: a.h };
    // garé dans une parcelle ?
    for (const L of this.net.lots) if (Math.abs(a.x - L.cx) < 11.5 && Math.abs(a.z - L.cz) < 11.5) { a.mode = 'parked'; a.lot = L.id; a.spot = this.veh.takeSpot(L.id, a.big); a.v.lot = L.id; a.v.street = null; a.keepPose = true; break; }
    this.veh.player = null; this.car = null; this.mode = 'walk'; this.mesh.visible = true; this.h = a.h;
    this.jobs?.onExit(a);
  }

  update(dt, clock) {
    if (this.interior) { this.updateInterior(dt); return; }
    if (this.mode === 'walk') this.walk(dt); else this.drive(dt);
    if (!this.noCam) this.updateCamera(dt);
    this.s.pos = { x: this.pos.x, z: this.pos.z, h: this.h };
    // invite contextuelle
    this.prompt = '';
    if (this.mode === 'walk') {
      const door = this.nearDoor();
      if (door) this.prompt = `E : entrer — ${door.type === 'home' ? 'Chez vous' : door.name}`;
      else {
        const a = this.veh.agentNear(this.pos.x, this.pos.z, 4.2, x => x.mode === 'parked' || x.mode === 'street');
        if (a) this.prompt = `E : monter — ${this.jobs?.vehLabel(a)}`;
      }
    } else this.prompt = Math.abs(this.car.speed) < 2 ? 'E : descendre' : '';
  }

  walk(dt) {
    const run = keys.ShiftLeft || keys.ShiftRight;
    const f = (keys.KeyW || keys.KeyZ || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
    const s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.KeyQ || keys.ArrowLeft ? 1 : 0);
    const tired = this.s.needs.energy < 10 ? 0.6 : 1;
    const sp = (run ? 7 : 3) * tired;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    // droite = (−fz, fx) en repère x/z
    const mx = fx * f + (-fz) * s, mz = fz * f + fx * s;
    const len = Math.hypot(mx, mz);
    const target = new THREE.Vector3();
    if (len > 0) { target.set(mx / len * sp, 0, mz / len * sp); const th = Math.atan2(mx, mz); let dh = th - this.h; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI; this.h += dh * Math.min(1, dt * 12); }
    this.vel.x += (target.x - this.vel.x) * Math.min(1, dt * 10); this.vel.z += (target.z - this.vel.z) * Math.min(1, dt * 10);
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    this.collide(this.pos, 0.35);
    // véhicules = obstacles
    for (const a of this.veh.agents.values()) {
      if (a.mode === 'away' || a === this.car) continue;
      const dx = this.pos.x - a.x, dz = this.pos.z - a.z;
      const c = Math.cos(a.h), sn = Math.sin(a.h);
      const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
      const hw = a.mesh.userData.wid / 2 + 0.3, hl = a.len / 2 + 0.3;
      if (Math.abs(lx) < hw && Math.abs(lz) < hl) {
        const ox = hw - Math.abs(lx), oz = hl - Math.abs(lz);
        let nlx = lx, nlz = lz; if (ox < oz) nlx = Math.sign(lx) * hw; else nlz = Math.sign(lz) * hl;
        this.pos.x = a.x + nlx * c + nlz * sn; this.pos.z = a.z - nlx * sn + nlz * c;
        if (a.mode === 'driving' && a.speed > 4) this.jobs?.notify('Attention à la circulation !');
      }
    }
    const g = this.groundAt(this.pos.x, this.pos.z);
    if (keys.Space && this.onGround) { this.vy = 5.2; this.onGround = false; }
    this.vy -= 18 * dt; this.pos.y += this.vy * dt;
    if (this.pos.y <= g) { this.pos.y = g; this.vy = 0; this.onGround = true; }
    this.mesh.position.copy(this.pos); this.mesh.rotation.y = this.h;
    const hs = Math.hypot(this.vel.x, this.vel.z);
    animateHuman(this.mesh, this.onGround ? hs : 0, dt);
    if (!this.onGround) { const u = this.mesh.userData; u.legL.rotation.x = -0.6; u.legR.rotation.x = 0.3; }
    this.mesh.visible = !this.fp;
    this.speedKmh = hs * 3.6;
  }

  drive(dt) {
    const a = this.car; const ud = a.mesh.userData;
    const big = a.big; const isExc = a.v.type === 'excavator';
    const thr = keys.KeyW || keys.KeyZ || keys.ArrowUp ? 1 : 0, brk = keys.KeyS || keys.ArrowDown ? 1 : 0;
    const st = (keys.KeyA || keys.KeyQ || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0);
    const hand = keys.Space;
    const vmax = isExc ? 7 : big ? 24 : a.v.type === 'van' ? 36 : 46;
    const acc = isExc ? 2 : big ? 2.6 : 5.2;
    if (thr) a.speed += (a.speed < 0 ? 9 : acc * (1 - Math.max(0, a.speed) / vmax)) * dt;
    if (brk) a.speed -= (a.speed > 0.5 ? 11 : 4) * dt;
    if (!thr && !brk) a.speed -= Math.sign(a.speed) * Math.min(Math.abs(a.speed), (0.6 + Math.abs(a.speed) * 0.03) * dt);
    if (hand) a.speed -= Math.sign(a.speed) * Math.min(Math.abs(a.speed), 14 * dt);
    a.speed = clamp(a.speed, -6, vmax);
    if (this.city.s.weather.wet > 0.5) a.speed *= 1 - dt * 0.02;
    const steerMax = (big ? 0.5 : 0.6) / (1 + Math.abs(a.speed) * 0.05);
    a.steer += ((st * steerMax) - a.steer) * Math.min(1, dt * 6);
    const wb = big ? 5.5 : 2.7;
    a.h += a.speed / wb * Math.tan(a.steer) * dt;
    const nx = a.x + Math.sin(a.h) * a.speed * dt, nz = a.z + Math.cos(a.h) * a.speed * dt;
    const p = { x: nx, z: nz };
    const r = ud.wid / 2 + 0.2;
    let hit = false;
    // collisions bâtiments (points avant/arrière)
    for (const k of [-1, 1]) { const q = { x: p.x + Math.sin(a.h) * (a.len / 2 - r) * k, z: p.z + Math.cos(a.h) * (a.len / 2 - r) * k }; const ox = q.x, oz = q.z; if (this.collide(q, r)) { p.x += q.x - ox; p.z += q.z - oz; hit = true; } }
    // collisions véhicules
    for (const b of this.veh.agents.values()) {
      if (b === a || b.mode === 'away' || !b.mesh.visible) continue;
      const dx = p.x - b.x, dz = p.z - b.z, d = Math.hypot(dx, dz);
      const min = (a.len + b.len) / 4 + 0.9;
      if (d < min && d > 0.01) { p.x += dx / d * (min - d); p.z += dz / d * (min - d); hit = true; }
    }
    if (hit && Math.abs(a.speed) > 3) { this.collisions++; a.v.damage = Math.min(1, a.v.damage + Math.abs(a.speed) * 0.004); this.jobs?.onCollision(Math.abs(a.speed)); this.shake = 0.3; }
    if (hit) a.speed *= 0.4;
    a.x = p.x; a.z = p.z;
    a.onCurb = this.groundAt(a.x, a.z) > 0;
    a.mesh.position.set(a.x, a.onCurb ? CURB_H : 0, a.z); a.mesh.rotation.y = a.h;
    a.mesh.rotation.z = -a.steer * a.speed * 0.004; // roulis
    this.pos.set(a.x, 0, a.z); this.h = a.h;
    a.v.km += Math.abs(a.speed) * dt / 1000;
    a.v.fuel = Math.max(0, a.v.fuel - Math.abs(a.speed) * dt * 0.0000035 * (big ? 3 : 1));
    if (isExc && keys.KeyR) { a.digging = true; } else if (isExc) a.digging = false;
    this.speedKmh = Math.abs(a.speed) * 3.6;
  }

  updateCamera(dt) {
    const cam = this.world.camera;
    if (this.mode === 'walk') {
      if (this.fp) {
        cam.position.set(this.pos.x, this.pos.y + 1.68, this.pos.z);
        cam.rotation.order = 'YXZ'; cam.rotation.set(-this.pitch * 0.9, this.yaw, 0);
      } else {
        const tgt = new THREE.Vector3(this.pos.x, this.pos.y + 1.6, this.pos.z);
        const d = this.dist * 0.6;
        const off = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)).multiplyScalar(d);
        const want = this.camClip(tgt, tgt.clone().add(off)); want.y = Math.max(want.y, 0.4);
        cam.position.lerp(want, Math.min(1, dt * 14));
        cam.lookAt(tgt);
      }
    } else {
      const a = this.car; const ud = a.mesh.userData;
      if (this.fp) {
        const seat = ud.type === 'bus' ? [-0.7, 2.3, 4.6] : ud.type === 'flatbed' || ud.type === 'mixer' ? [-0.55, 2.55, 3.0] : ud.type === 'van' ? [-0.4, 1.85, 1.2] : ud.type === 'excavator' ? [-0.6, 2.7, 0.6] : [-0.38, 1.2, -0.15];
        const c = Math.cos(a.h), s = Math.sin(a.h);
        cam.position.set(a.x + seat[0] * c + seat[2] * s, (a.onCurb ? CURB_H : 0) + seat[1], a.z - seat[0] * s + seat[2] * c);
        cam.rotation.order = 'YXZ'; cam.rotation.set(-this.pitch * 0.4 + 0.05, a.h + Math.PI, 0);
      } else {
        // caméra de poursuite qui revient derrière le véhicule
        let dy = (a.h + Math.PI) - this.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
        if (Math.abs(a.speed) > 1) this.yaw += dy * Math.min(1, dt * 2.5);
        const d = (a.len > 6 ? 13 : 7.5) * (this.dist / 7);
        const tgt = new THREE.Vector3(a.x, 1.5 + (a.len > 6 ? 1.5 : 0), a.z);
        const off = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch * 0.6), Math.sin(Math.max(0.12, this.pitch * 0.6)) + 0.15, Math.cos(this.yaw) * Math.cos(this.pitch * 0.6)).multiplyScalar(d);
        cam.position.lerp(this.camClip(tgt, tgt.clone().add(off)), Math.min(1, dt * 8));
        cam.lookAt(tgt);
      }
      const int = a.mesh.getObjectByName('interior'); if (int) int.visible = true;
    }
    if (this.shake > 0) { this.shake -= dt; cam.position.x += (Math.random() - 0.5) * this.shake; cam.position.y += (Math.random() - 0.5) * this.shake; }
    cam.fov += ((this.mode === 'drive' ? 62 + Math.min(14, this.speedKmh * 0.12) : 65) - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix();
  }

  // ---------- intérieurs ----------
  buildInterior() {
    const g = this.int = new THREE.Group(); g.position.set(4000, 0, 4000); g.visible = false; this.world.scene.add(g);
    const wall = M(0xe8e1d4, { map: TEX.plaster, r: 0.9 }), floor = M(0xffffff, { map: TEX.wood, rep: [4, 4], r: 0.6 });
    const add = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.receiveShadow = true; g.add(b); return b; };
    add(10, 0.1, 8, floor, 0, 0, 0); add(10, 0.1, 8, wall, 0, 3, 0);
    add(10, 3, 0.1, wall, 0, 1.5, -4); add(10, 3, 0.1, wall, 0, 1.5, 4); add(0.1, 3, 8, wall, -5, 1.5, 0); add(0.1, 3, 8, wall, 5, 1.5, 0);
    this.intItems = new THREE.Group(); g.add(this.intItems);
    const l = new THREE.PointLight(0xfff0d8, 25, 20, 1.6); l.position.set(0, 2.7, 0); g.add(l);
    const l2 = new THREE.PointLight(0xfff0d8, 10, 12, 1.6); l2.position.set(-3, 2.5, 2); g.add(l2);
    add(1.2, 2.2, 0.08, M(0x5b3a24), 0, 1.1, 3.95);
  }
  enterInterior(door) {
    this.interior = door; this.int.visible = true;
    const items = this.intItems; while (items.children.length) items.remove(items.children[0]);
    const add = (w, h, d, m, x, y, z, name) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = true; if (name) b.name = name; items.add(b); return b; };
    this.spots = [];
    if (door.type === 'home') {
      add(2, 0.5, 2.6, M(0xdedbd2), -3.5, 0.3, -2.4); add(2, 0.25, 0.6, M(0xffffff), -3.5, 0.65, -3.4);
      add(0.8, 1.9, 0.7, M(0xd6d9dc, { m: 0.3, r: 0.3 }), 4.3, 0.95, -3.4);
      add(1.6, 0.8, 1, SHARED.plank, 2.5, 0.4, 0); add(2.4, 0.5, 0.9, M(0x40566e), -1, 0.3, 2.5);
      add(1.6, 0.9, 0.05, SHARED.winDark, 2.5, 1.6, -3.94);
      this.spots = [{ x: -3.5, z: -1.6, label: 'E : dormir jusqu\'au matin', act: 'sleep' }, { x: 4.3, z: -2.6, label: 'E : manger (inventaire)', act: 'eat' }, { x: 0, z: 3.4, label: 'E : sortir', act: 'exit' }];
    } else {
      add(4, 1, 0.8, SHARED.plank, 0, 0.5, -2.5);
      for (let k = 0; k < 3; k++) add(0.6, 1.8, 3.5, M(0xc8ccd0, { m: 0.4 }), -4 + k * 1.2 + (k > 1 ? 6 : 0), 0.9, 0);
      const label = { shop: 'E : acheter un sandwich (6 €)', cafe: 'E : prendre un repas (14 €)', garage: 'E : réparer mon véhicule', yard: 'E : consulter les commandes', townhall: 'E : consulter les registres de la ville' }[door.type];
      this.spots = [{ x: 0, z: -1.6, label, act: door.type }, { x: 0, z: 3.4, label: 'E : sortir', act: 'exit' }];
    }
    this.ip = new THREE.Vector3(0, 0, 2.6); this.ih = Math.PI; this.mesh.visible = true;
  }
  updateInterior(dt) {
    const f = (keys.KeyW || keys.KeyZ || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
    const s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.KeyQ || keys.ArrowLeft ? 1 : 0);
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const mx = fx * f - fz * s, mz = fz * f + fx * s; const len = Math.hypot(mx, mz);
    if (len > 0) { this.ip.x += mx / len * 2.6 * dt; this.ip.z += mz / len * 2.6 * dt; this.ih = Math.atan2(mx, mz); }
    this.ip.x = clamp(this.ip.x, -4.6, 4.6); this.ip.z = clamp(this.ip.z, -3.6, 3.6);
    const o = this.int.position;
    this.mesh.position.set(o.x + this.ip.x, 0.05, o.z + this.ip.z); this.mesh.rotation.y = this.ih;
    animateHuman(this.mesh, len > 0 ? 2.6 : 0, dt);
    const cam = this.world.camera;
    const tgt = new THREE.Vector3(o.x + this.ip.x, 1.4, o.z + this.ip.z);
    if (this.fp) { cam.position.set(tgt.x, 1.65, tgt.z); cam.rotation.order = 'YXZ'; cam.rotation.set(-this.pitch * 0.9, this.yaw, 0); this.mesh.visible = false; }
    else { this.mesh.visible = true; cam.position.set(tgt.x + Math.sin(this.yaw) * 3.2, 2.6, tgt.z + Math.cos(this.yaw) * 3.2); cam.position.x = clamp(cam.position.x, o.x - 4.8, o.x + 4.8); cam.position.z = clamp(cam.position.z, o.z - 3.8, o.z + 3.8); cam.lookAt(tgt); }
    this.prompt = '';
    this.curSpot = this.spots.find(sp => Math.hypot(sp.x - this.ip.x, sp.z - this.ip.z) < 1.3);
    if (this.curSpot) this.prompt = this.curSpot.label;
  }
  interiorAction() {
    const sp = this.curSpot; if (!sp) return;
    if (sp.act === 'exit') { this.int.visible = false; const d = this.interior; this.interior = null; this.pos.set(d.w.x, CURB_H, d.w.z); this.h = this.veh.lotToWorld(d.lot, 0, 0).r; this.yaw = this.h + Math.PI; return; }
    this.jobs?.interiorAct(sp.act, this.interior);
  }
}

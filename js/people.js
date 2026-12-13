// Habitants : emplois du temps, déplacements physiques (à pied / en voiture), ouvriers, arrivées et départs
import * as THREE from 'three';
import { makePath, samplePath } from './roads.js';
import { makeHuman, animateHuman, randomLook } from './models.js';
import { WALK_OFF, WORK_START, WORK_END, rand, pick, GAME_MIN_PER_SEC } from './config.js';

const WALK = 1.45;

export class People {
  constructor(city, net, vehicles, construction, scene, sched) {
    this.city = city; this.net = net; this.veh = vehicles; this.cons = construction; this.scene = scene; this.sched = sched;
    this.agents = new Map();   // citoyen -> agent piéton
    this.tmp = {};
    this.taxiHook = null;      // fonction(c, dest) -> true si une course de taxi est demandée
    city.on((ev, data) => { if (ev === 'familyLeaving') this.leave(data); if (ev === 'citizenRemoved') this.drop(data); });
  }
  lotWorld(lotId, lx, lz) { return this.veh.lotToWorld(lotId, lx, lz); }
  look(c) { if (!c.look) { c.look = randomLook(); } return c.look; }

  agentFor(c) {
    let a = this.agents.get(c.id);
    if (!a) { a = { c, mesh: null, mode: 'idle', path: null, d: 0, x: 0, z: 0, h: 0, speed: 0, onArrive: null }; this.agents.set(c.id, a); }
    return a;
  }
  meshFor(a) {
    if (!a.mesh) {
      const look = { ...this.look(a.c) };
      if (a.c.job && this.city.company(a.c.job)?.type === 'depot') look.vest = true;
      a.mesh = makeHuman(look, a.c.adult ? 1 : 0.6 + Math.min(0.35, a.c.age / 40));
      this.scene.add(a.mesh);
    }
    return a.mesh;
  }
  drop(id) { const a = this.agents.get(id); if (a?.mesh) this.scene.remove(a.mesh); this.agents.delete(id); }

  // position (front + point) d'un lieu
  placeOf(dest) {
    if (dest.ext) return { front: { a: this.net.adj[this.net.extNode][0].to, b: this.net.extNode, t: 0.9 } };
    if (dest.site) {
      const site = this.city.s.sites.find(s => s.id === dest.site); if (!site) return null;
      if (site.kind === 'building') { const w = this.workSpot(site, dest.slot || 0); return { front: this.net.lots[site.lot].front, door: w, lot: site.lot }; }
      const pl = this.cons.place(site); if (!pl) return null;
      return { front: pl.front, door: { x: pl.center.x + rand(-6, 6), z: pl.center.z + rand(-2, 2) } };
    }
    const L = this.net.lots[dest.lot]; const b = this.city.s.lots[dest.lot].b;
    const dz = b?.type === 'house' ? 4.5 : 7.5;
    return { front: L.front, door: this.lotWorld(dest.lot, 0, dz), lot: dest.lot };
  }
  workSpot(site, k) {
    const spots = [[-6, 5], [6, 5], [-6, -6], [6, -6], [0, 6], [-3, -7], [3, 4.5], [7, 0]];
    const [lx, lz] = spots[k % spots.length];
    return this.lotWorld(site.lot, lx, lz);
  }
  curPlace(c) {
    if (c.state === 'site') return (c.site && this.placeOf({ site: c.site })) || c.lastPlace || this.placeOf({ lot: c.home });
    if (c.loc != null && c.loc >= 0) return this.placeOf({ lot: c.loc });
    return null;
  }
  dist(p1, p2) { const a = this.net.lanePoint(p1.front.a, p1.front.b, p1.front.t, 0), b = this.net.lanePoint(p2.front.a, p2.front.b, p2.front.t, 0); return Math.hypot(a.x - b.x, a.z - b.z); }

  // Lance un déplacement vers dest {lot}|{site}|{ext}. stateAfter = état à l'arrivée
  go(c, dest, stateAfter, cb) {
    const from = this.curPlace(c), to = this.placeOf(dest);
    if (!from || !to) return false;
    const dist = this.dist(from, to);
    // voiture du foyer garée ici ?
    const carAg = c.car ? this.veh.agents.get(c.car) : null;
    const carHere = carAg && carAg.mode === 'parked' && carAg.lot === c.loc && !carAg.v.busy && c.adult;
    const done = () => { c.state = stateAfter; if (dest.lot != null) c.loc = dest.lot; if (dest.site) { c.loc = -2; c.site = dest.site; c.lastPlace = { front: to.front, door: to.door, lot: to.lot }; } else c.site = null; cb && cb(); this.hide(c); };
    if (carHere && dist > 110 && !dest.ext) {
      const target = dest.site ? (to.lot != null ? { lot: to.lot } : { front: to.front, pose: to.door }) : { lot: dest.lot };
      carAg.v.busy = true;
      const ok = this.veh.drive(c.car, target, { onArrive: (a) => { a.v.busy = false; done(); this.afterCarArrive(c, a, to); } });
      if (ok) { c.state = 'travel'; c.mode = 'car'; this.hide(c); return true; }
      carAg.v.busy = false;
    }
    if (this.taxiHook && dist > 200 && !dest.ext && c.adult && this.taxiHook(c, dest, stateAfter, cb)) return true;
    // à pied
    const route = this.net.buildRoute(from.front, to.front, { off: WALK_OFF, inset: 7.4, walking: true, step: 2 });
    if (!route) return false;
    const pts = []; if (from.door) pts.push(from.door);
    if (from.door) { const curb = this.net.lanePoint(from.front.a, from.front.b, from.front.t, WALK_OFF); pts.push(curb); }
    pts.push(...route.pts);
    if (to.door) pts.push(to.door);
    const a = this.agentFor(c); this.meshFor(a);
    a.path = makePath(pts); a.d = 0; a.mode = 'walk'; a.speed = WALK * (c.adult ? rand(0.9, 1.15) : 1.2) * (c.age > 70 ? 0.75 : 1);
    a.onArrive = () => { a.mode = 'idle'; done(); };
    a.mesh.visible = true;
    c.state = 'travel'; c.mode = 'walk';
    return true;
  }
  afterCarArrive(c, a, to) { }
  hide(c) { const a = this.agents.get(c.id); if (a && a.mode !== 'walk' && a.mesh) a.mesh.visible = false; }

  // ---------- emploi du temps ----------
  update(dtSim, dtMin, clock) {
    const s = this.city.s; const now = s.time.min; const h = clock.hour;
    const workday = clock.weekday !== 0;
    const awake = this.city._awake = new Map();
    for (const c of s.citizens) {
      // besoins : faim, énergie, envie de sortir
      if (c.energy == null) { c.energy = 80; c.fun = 70; }
      const sleeping = c.state === 'home' && c.act === 'sleep';
      c.food = Math.max(0, c.food - dtMin * (sleeping ? 0.035 : 0.1));
      c.energy = sleeping ? Math.min(100, c.energy + dtMin * 0.17) : Math.max(0, c.energy - dtMin * (c.state === 'site' ? 0.095 : 0.075));
      const relax = c.state === 'leisure' ? 0.25 : (c.state === 'home' && ['tele', 'jardin', 'repos', 'joue', 'lecture', 'repas'].includes(c.act)) ? 0.04 : -0.03;
      c.fun = Math.max(0, Math.min(100, c.fun + dtMin * relax));
      if ((c.state === 'work' || c.state === 'site') && h >= 12 && h < 13.5 && c.lunch !== Math.floor(now / 1440)) { c.lunch = Math.floor(now / 1440); c.food = Math.min(100, c.food + 50); c.cash -= 7; }   // pause déjeuner
      if (c.state === 'home' && !sleeping) awake.set(c.home, (awake.get(c.home) || 0) + 1);
      if (c.state === 'travel' || c.state === 'away' || c.state === 'taxi' || c.state === 'ride') continue;
      if (now < c.nextAct) continue;
      c.nextAct = now + 4 + Math.random() * 6;
      const job = c.job ? this.city.company(c.job) : null;
      const workplace = job ? this.workplace(c, job) : null;
      const startH = WORK_START - (this.travelEst(c, workplace) / 60) - 0.15;
      if (job && workday && h >= startH && h < WORK_END - 0.5 && c.state !== 'work' && c.state !== 'site') {
        if (workplace) { this.go(c, workplace, workplace.site ? 'site' : 'work', () => { if (workplace.site) { c.site = workplace.site; } }); if (workplace.site) c.site = workplace.site; continue; }
      }
      if ((c.state === 'work' || c.state === 'site') && (h >= WORK_END || h < 5 || !workday)) {
        const groceries = this.needsGroceries(c);
        const shop = this.pickShop(groceries ? 'shop' : (c.fun < 45 && Math.random() < 0.4 ? 'cafe' : null));
        if (shop && h < 20) { if (groceries) this.fridge(c).shopper = c.id; c.act = shop.type === 'shop' ? 'courses' : 'cafe'; this.go(c, { lot: shop.lot }, shop.type === 'shop' ? 'shop' : 'leisure', () => this.visitShop(c, shop)); }
        else this.go(c, { lot: c.home }, 'home', () => { c.act = 'maison'; });
        continue;
      }
      // un ouvrier dont le chantier a changé
      if (c.state === 'site' && workplace && workplace.site !== c.site && workday && h < WORK_END) { this.go(c, workplace, workplace.site ? 'site' : 'work', () => { c.site = workplace.site || null; }); continue; }
      if (c.state === 'site' && !s.sites.some(x => x.id === c.site)) { this.go(c, workplace || { lot: c.home }, workplace?.site ? 'site' : (workplace ? 'work' : 'home')); continue; }
      if (c.state === 'shop' || c.state === 'leisure') {
        if (now > (c.stayUntil || 0)) this.goHome(c);
        continue;
      }
      if (c.state === 'home') this.homeLife(c, h, now, job, workday);
    }
    // déplacement des piétons (temps simulé)
    for (const a of this.agents.values()) {
      if (a.mode !== 'walk' || !a.path) continue;
      a.d += a.speed * dtSim;
      samplePath(a.path, a.d, this.tmp);
      a.x = this.tmp.x; a.z = this.tmp.z;
      let dh = this.tmp.h - a.h; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI; a.h += dh * Math.min(1, dtSim * 10);
      if (a.d >= a.path.len) { const f = a.onArrive; a.onArrive = null; a.path = null; a.mode = 'idle'; f && f(); }
    }
  }
  // ---------- vie quotidienne ----------
  fridge(c) { const F = this.city.s.fridges || (this.city.s.fridges = {}); return F[c.family] || (F[c.family] = { food: 10, shopper: null }); }
  family(c) { return this.city.s.citizens.filter(x => x.family === c.family); }
  needsGroceries(c) {
    if (!c.adult) return false; const f = this.fridge(c);
    if (f.shopper && f.shopper !== c.id && this.city.s.citizens.some(x => x.id === f.shopper && (x.state === 'shop' || x.bags))) return false;
    return f.food < this.family(c).length * 2;
  }
  goHome(c) {
    this.go(c, { lot: c.home }, 'home', () => {
      if (c.bags) { const f = this.fridge(c); f.food += c.bags; c.bags = 0; f.shopper = null; this.city.s.stats && (this.city.s.stats.groceries = (this.city.s.stats.groceries || 0) + 1); }
      c.act = 'maison'; c.actUntil = 0;
    });
  }
  homeLife(c, h, now, job, workday) {
    const s = this.city.s;
    const wake = c.adult ? (job && workday ? 6.4 : 7.5) + (c.id % 5) * 0.1 : 7.2, bed = c.adult ? (c.age > 65 ? 21.8 : 22.6) + (c.id % 4) * 0.15 : 20.8;
    const night = h >= bed || h < wake;
    if (night) { c.act = 'sleep'; return; }
    if (c.act === 'sleep') { c.act = 'reveil'; c.actUntil = now + 20; }
    if (now < (c.actUntil || 0)) return;
    const f = this.fridge(c);
    // repas aux heures habituelles (ou quand on a faim)
    const mealTime = (h > 7 && h < 8.5) || (h > 12 && h < 13.5) || (h > 19 && h < 20.5);
    if ((mealTime && c.food < 75) || c.food < 30) {
      if (f.food >= 1) { f.food -= 1; c.food = Math.min(100, c.food + 55); c.act = 'repas'; c.actUntil = now + 25; return; }
    }
    const free = !job || !workday || h > WORK_END || h < WORK_START - 2;
    if (!c.adult) {   // enfants : jardin l'après-midi, sinon maison
      c.act = h > 10 && h < 18.5 && s.weather.cur !== 'pluie' ? 'joue' : 'maison'; c.actUntil = now + 30; return;
    }
    if (!free || h < 8 || h > 20.5) { c.act = h > 20 ? 'tele' : 'maison'; c.actUntil = now + 20; return; }
    // courses pour la famille
    if (this.needsGroceries(c) && h < 19.5) {
      const shop = this.pickShop('shop');
      if (shop) { f.shopper = c.id; c.act = 'courses'; this.go(c, { lot: shop.lot }, 'shop', () => this.visitShop(c, shop)); return; }
    }
    const r = Math.random();
    const rain = s.weather.cur === 'pluie';
    // sorties quand on s'ennuie
    if (c.fun < 55 && r < 0.35) {
      const k = Math.random();
      const cafe = this.pickShop('cafe');
      if (cafe && k < 0.35 && c.cash > 20) { c.act = 'cafe'; this.go(c, { lot: cafe.lot }, 'leisure', () => this.visitShop(c, cafe)); return; }
      if (k < 0.65) {   // visite chez des amis
        const other = s.citizens.find(x => x.family !== c.family && x.adult && x.state === 'home' && x.act !== 'sleep' && Math.random() < 0.05);
        if (other) { c.act = 'visite'; c.visit = other.home; this.go(c, { lot: other.home }, 'leisure', () => { c.stayUntil = now + 60 + Math.random() * 90; }); return; }
      }
      if (!rain) {   // promenade
        const lots = s.lots.filter(l => l.b && l.b.state === 'built' && l.id !== c.home);
        const L = pick(lots); if (L) { c.act = c.age < 45 && Math.random() < 0.3 ? 'jogging' : 'promenade'; this.go(c, { lot: L.id }, 'leisure', () => { c.stayUntil = now + 10 + Math.random() * 20; }); return; }
      }
    }
    // à la maison : jardin, repos, télé
    const house = s.lots[c.home]?.b?.type === 'house';
    if (house && !rain && h > 9 && h < 19 && r < 0.45) { c.act = c.age > 60 || r < 0.15 ? 'repos' : 'jardin'; c.actUntil = now + 40 + Math.random() * 50; return; }
    c.act = h > 19 ? 'tele' : pick(['maison', 'maison', 'menage', 'lecture']); c.actUntil = now + 30 + Math.random() * 30;
  }
  travelEst(c, dest) {
    if (!dest) return 0; const from = this.placeOf({ lot: c.home }), to = this.placeOf(dest); if (!from || !to) return 0;
    const d = this.dist(from, to) * 1.3; const car = c.car && c.adult;
    return (d / (car && d > 110 ? 9 : WALK)) * GAME_MIN_PER_SEC;
  }
  workplace(c, job) {
    if (job.type === 'depot') {
      const sites = this.city.s.sites.filter(s => s.company === job.id);
      if (sites.length) {
        const idx = job.employees.indexOf(c.id);
        const site = sites[idx % sites.length];
        return { site: site.id, slot: Math.floor(idx / sites.length) };
      }
    }
    return { lot: job.lot };
  }
  pickShop(kind) {
    if (!kind) return null;
    const list = this.city.s.companies.filter(x => x.open && x.type === kind);
    return list.length ? pick(list) : null;
  }
  visitShop(c, shop) {
    const now = this.city.s.time.min;
    c.stayUntil = now + 15 + Math.random() * 30;
    if (shop.type === 'shop') {
      // courses de la semaine pour toute la famille
      const portions = Math.max(4, this.family(c).length * 5);
      const famCash = this.family(c).filter(x => x.adult).reduce((a, x) => a + x.cash, 0);
      const price = Math.round(portions * 5.5 * (this.city.s.market.goodsIdx || 1));
      if ((shop.stock.marchandises || 0) > 0 && famCash > price) {
        c.cash -= price; shop.cash += price; shop.revenue += price; c.bags = portions; c.act = 'courses';
        shop.sold = (shop.sold || 0) + 1; shop.stock.marchandises = Math.max(0, shop.stock.marchandises - portions / 12);
      } else { c.happiness -= 5; this.fridge(c).shopper = null; }
    } else {
      const price = 14 + Math.round(Math.random() * 12);
      if (c.cash > price) { c.cash -= price; shop.cash += price; shop.revenue += price; c.food = Math.min(100, c.food + 35); c.fun = Math.min(100, (c.fun || 50) + 25); c.happiness = Math.min(100, c.happiness + 4); c.act = 'cafe'; }
    }
  }

  // ---------- démographie physique ----------
  hourly(clock) {
    const s = this.city.s;
    // nouvelles familles : elles arrivent en voiture par la départementale
    const homes = this.city.freeHomes();
    const arrivals = Math.min(s.waitlist, 1 + Math.floor(homes.length / 2), 4);
    for (let n = 0; n < arrivals; n++) {
      const homes = this.city.freeHomes();
      if (!(s.waitlist > 0 && homes.length && (this.city.vacantJobs() > 0 || Math.random() < 0.35) && clock.hour > 7 && clock.hour < 21)) break;
      const lot = homes[Math.floor(Math.random() * homes.length)].id;
      const ids = this.city.createFamily(lot, s.time.min, true);
      s.waitlist--;
      const fam = ids.map(id => this.city.citizen(id));
      for (const c of fam) { c.state = 'away'; c.loc = -1; }
      const car = this.city.addVehicle('car', 'fam' + fam[0].family, -1);
      for (const c of fam) c.car = car.id;
      this.veh.ensureAgent(car);
      const ok = this.veh.drive(car.id, { lot }, { onArrive: () => {
        this.city.settleFamily(lot, ids);
        this.city.log(`La famille ${fam[0].last} (${ids.length} pers.) emménage ${this.net.edges[this.net.lots[lot].edge].name}.`, 'good');
      } });
      if (!ok) this.city.settleFamily(lot, ids);
      else this.city.log(`Une nouvelle famille arrive à Valbourg par la D42…`);
    }
    this.services(clock);
    // ravitaillement des commerces par un transporteur extérieur
    for (const shop of s.companies.filter(x => x.open && x.type === 'shop')) {
      if ((shop.stock.marchandises || 0) < 5 && !shop.restock && !shop.playerRestock) this.externalDelivery(shop);
    }
  }
  // tournée d'un véhicule : enchaîne les arrêts (parcelles) avec un temps d'arrêt, puis rentre
  tour(vid, lots, waitMin, home, onDone) {
    const next = (k) => {
      if (k >= lots.length) { if (home != null) this.veh.drive(vid, { lot: home }, { onArrive: (a) => { a.v.busy = false; onDone && onDone(); } }); else { onDone && onDone(); } return; }
      const ok = this.veh.drive(vid, { lot: lots[k] }, { onArrive: (a) => { a.unloading = true; this.sched.after(waitMin, () => { a.unloading = false; next(k + 1); }); } });
      if (!ok) next(k + 1);
    };
    const a = this.veh.agents.get(vid); if (a) a.v.busy = true;
    next(0);
  }
  services(clock) {
    const s = this.city.s; const h = clock.hour; const th = this.city.companiesOf('townhall')[0]; if (!th) return;
    const built = s.lots.filter(l => l.b && l.b.state === 'built');
    // camion-poubelle municipal : tournée du matin
    let gb = s.vehicles.find(v => v.type === 'garbage');
    if (!gb) gb = this.city.addVehicle('garbage', th.id, th.lot, 0x2e7d32);
    if (h >= 6 && h < 7 && !gb.busy && gb.lot === th.lot && gb.lastTour !== clock.day) {
      gb.lastTour = clock.day;
      const lots = built.filter(l => l.id !== th.lot).sort(() => Math.random() - 0.5).slice(0, 6).map(l => l.id);
      this.tour(gb.id, lots, 4, th.lot); th.cash -= 120;
    }
    // ligne de bus urbaine dès 30 habitants
    const pop = this.city.residentsCount();
    let bus = s.vehicles.find(v => v.type === 'bus');
    if (!bus && pop >= 30) { bus = this.city.addVehicle('bus', th.id, th.lot, 0x1e6fb8); this.city.log('La mairie inaugure la ligne de bus n°1 de Valbourg.', 'good'); }
    if (bus && !bus.busy && h >= 6 && h < 22) {
      const stops = s.companies.filter(c => c.open && ['shop', 'cafe', 'townhall', 'office', 'hq', 'factory', 'garage'].includes(c.type)).map(c => c.lot);
      if (stops.length >= 2) this.tour(bus.id, stops.slice(0, 8), 2, th.lot);
    }
    // livraisons des entreprises par transporteurs extérieurs (camions caisse)
    if (h > 6 && h < 19) for (const co of s.companies) {
      if (!co.open || !['office', 'hq', 'factory', 'cafe', 'garage', 'depot'].includes(co.type) || Math.random() > 0.22) continue;
      let v = s.vehicles.find(x => x.owner === 'ext' && x.type === 'box' && !x.busy);
      if (!v) { if (s.vehicles.filter(x => x.owner === 'ext' && x.type === 'box').length >= 3 + Math.floor(pop / 25)) break; v = this.city.addVehicle('box', 'ext', -1, 0xf4f4f2); }
      v.busy = true;
      const ok = this.veh.drive(v.id, { lot: co.lot }, { onArrive: (a) => { a.unloading = true; this.sched.after(8, () => { a.unloading = false; co.cash -= 150; this.veh.sendAway(v.id, 30, (x) => { x.v.busy = false; }); }); } });
      if (!ok) v.busy = false;
    }
  }
  externalDelivery(shop) {
    const s = this.city.s;
    let v = s.vehicles.find(x => x.owner === 'ext' && !x.busy);
    if (!v) { if (s.vehicles.filter(x => x.owner === 'ext').length >= 2) return; v = this.city.addVehicle('flatbed', 'ext', -1, 0xb03a2e); }
    const a = this.veh.ensureAgent(v);
    v.busy = true; shop.restock = true;
    this.veh.setCargo(a, 'marchandises', 1);
    const ok = this.veh.drive(v.id, { lot: shop.lot }, { onArrive: (ag) => {
      ag.unloading = true;
      this.sched.after(10, () => {
        ag.unloading = false; this.veh.setCargo(ag, null);
        shop.stock.marchandises = (shop.stock.marchandises || 0) + 12; shop.cash -= 12 * 30; shop.restock = false;
        this.veh.sendAway(v.id, 60 * 6, (x) => { x.v.busy = false; });
      });
    } });
    if (!ok) { v.busy = false; shop.restock = false; }
  }
  leave(ids) {
    const fam = ids.map(id => this.city.citizen(id)).filter(Boolean); if (!fam.length) return;
    const carId = fam[0].car; const ag = carId ? this.veh.agents.get(carId) : null;
    for (const c of fam) { c.state = 'away'; this.hide(c); }
    const lot = fam[0].home; const b = this.city.s.lots[lot]?.b; if (b) b.residents = b.residents.filter(r => !ids.includes(r));
    const bye = () => { for (const c of fam) this.city.removeCitizen(c); if (carId) { this.veh.removeAgent(carId); this.city.removeVehicle(carId); } };
    if (ag && ag.mode === 'parked') { if (!this.veh.drive(carId, { ext: true }, { onArrive: bye })) bye(); }
    else bye();
  }

  // ---------- rendu ----------
  // Cycle de travail d'un ouvrier : où il est, ce qu'il fait (selon l'étape du chantier)
  workerPose(a, c, site, k, adt, clock) {
    const T = a.task || (a.task = { phase: 'work', t: Math.random() * 5, spot: null });
    const rnd = (n) => { const h = Math.sin((c.id * 97 + n * 13 + (T.n || 0) * 7) * 12.9898) * 43758.5; return h - Math.floor(h); };
    if (site.kind === 'road') {
      const pl = this.cons.place(site); if (!pl) return null;
      const e = this.net.edges[site.edge]; const other = pl.node === e.a ? e.b : e.a;
      T.t += adt; if (T.t > 14) { T.t = 0; T.n = (T.n || 0) + 1; }
      const along = Math.min(0.85, 0.15 + site.p * 0.6 + rnd(1) * 0.2);
      const p = this.net.lanePoint(pl.node, other, along, (k % 3 - 1) * 2.5);
      const d = this.net.dir(pl.node, other);
      return { x: p.x, y: 0, z: p.z, h: Math.atan2(d.x, d.z) + (k % 2 ? Math.PI : 0), mode: site.stage === 2 && k % 3 === 0 ? 'hammer' : 'dig' };
    }
    const v = this.world?.views.get(site.lot); if (!v) return null;
    const { W, D, z0, NF, FH } = v.userData; const roofY = v.userData.roofY;
    const S = site.stage + site.p;
    const pile = [-9, 2.5 + (k % 3) * 1.2];
    // point de travail selon l'étape
    const workSpot = () => {
      const side = Math.floor(rnd(2) * 4); const u = rnd(3) * 2 - 1;
      let lx, lz, y = 0, mode = 'hammer';
      const edge = (off) => side === 0 ? [u * W / 2, z0 + D / 2 + off] : side === 1 ? [u * W / 2, z0 - D / 2 - off] : side === 2 ? [W / 2 + off, z0 + u * D / 2] : [-W / 2 - off, z0 + u * D / 2];
      if (site.stage === 0) { [lx, lz] = edge(-1.2); mode = 'dig'; }
      else if (site.stage === 1) { lx = u * (W / 2 - 1); lz = z0 + (rnd(4) * 2 - 1) * (D / 2 - 1); y = 0.45 * Math.min(1, site.p * 1.2); mode = 'dig'; }
      else if (site.stage === 2) { const fl = Math.min(NF - 1, Math.floor(Math.min(0.999, site.p) * NF)); [lx, lz] = side < 2 ? [u * (W / 2 - 0.8), side === 0 ? z0 + D / 2 + 1.5 : z0 - D / 2 - 1.0] : edge(1.0); y = 0.45 + fl * FH + (side === 0 && fl > 0 ? -0.3 : 0); mode = 'hammer'; if (side !== 0) y = 0.45 + fl * FH; }
      else if (site.stage === 3) { lx = u * (W / 2 - 1.5); lz = z0 + (rnd(4) * 2 - 1) * (D / 2 - 1.5); y = roofY + 0.4; mode = 'hammer'; }
      else { [lx, lz] = edge(0.6); y = 0; mode = rnd(5) < 0.6 ? 'paint' : 'hammer'; }
      return { lx, lz, y, mode };
    };
    // les étapes 2 à 4 alternent transport depuis la pile et travail ; 0 et 1 restent au poste
    const carries = site.stage >= 2 && k % 3 !== 2;
    T.t += adt;
    if (!T.spot) T.spot = workSpot();
    let lx, lz, y, mode, face = null;
    const sp = T.spot;
    if (!carries) { if (T.t > 10) { T.t = 0; T.n = (T.n || 0) + 1; T.spot = workSpot(); } lx = sp.lx; lz = sp.lz; y = sp.y; mode = sp.mode; }
    else {
      const dist = Math.hypot(sp.lx - pile[0], sp.lz - pile[1]) + sp.y * 1.5; const walk = dist / 1.3;
      const cyc = walk * 2 + 8 + 2; const t = T.t % cyc;
      if (T.t > cyc) { T.t = 0; T.n = (T.n || 0) + 1; T.spot = workSpot(); }
      if (t < walk) { const q = t / walk; lx = pile[0] + (sp.lx - pile[0]) * q; lz = pile[1] + (sp.lz - pile[1]) * q; y = sp.y * Math.max(0, (q - 0.6) / 0.4); mode = 'carry'; face = [sp.lx - pile[0], sp.lz - pile[1]]; }
      else if (t < walk + 8) { lx = sp.lx; lz = sp.lz; y = sp.y; mode = sp.mode; }
      else if (t < walk * 2 + 8) { const q = (t - walk - 8) / walk; lx = sp.lx + (pile[0] - sp.lx) * q; lz = sp.lz + (pile[1] - sp.lz) * q; y = sp.y * Math.max(0, 1 - q / 0.4); mode = 'walk'; face = [pile[0] - sp.lx, pile[1] - sp.lz]; }
      else { lx = pile[0]; lz = pile[1]; y = 0; mode = 'dig'; }
    }
    const w = this.lotWorld(site.lot, lx, lz);
    const cw = this.lotWorld(site.lot, 0, z0);
    let h;
    if (face) { const r = w.r; const fx = face[0] * Math.cos(r) + face[1] * Math.sin(r), fz = -face[0] * Math.sin(r) + face[1] * Math.cos(r); h = Math.atan2(fx, fz); }
    else h = Math.atan2(cw.x - w.x, cw.z - w.z);
    if (site.stage === 1 || site.stage === 3) h += rnd(6) * 2 - 1;
    return { x: w.x, y, z: w.z, h, mode };
  }

  render(dt, camPos, clock, simDt, adt = dt) {
    const s = this.city.s;
    // ouvriers visibles sur les chantiers et enfants au jardin
    for (const c of s.citizens) {
      const a = this.agentFor(c);
      if (a.mode === 'walk') { const m = this.meshFor(a); m.visible = true; if (m.userData.bags) m.userData.bags.visible = !!c.bags; continue; }
      let show = false, mode = 'idle';
      if (c.state === 'site' && c.site) {
        const site = s.sites.find(x => x.id === c.site);
        if (site) {
          const k = site._wk = (site._wk || {}); if (k[c.id] === undefined) k[c.id] = Object.keys(k).length;
          const working = this.cons.workTime(clock);
          const p = working ? this.workerPose(a, c, site, k[c.id], adt, clock) : null;
          if (p) { a.x = p.x; a.z = p.z; a.y = p.y; a.h = p.h; a._act = p.mode; show = true; mode = 'work'; }
        }
      } else if (c.state === 'taxi') { show = true; mode = 'idle'; a.mode = 'wait';
      } else if (c.state === 'home' && c.adult && (c.act === 'jardin' || c.act === 'repos') && s.lots[c.home]?.b?.type === 'house') {
        const w = this.lotWorld(c.home, ((c.id * 29) % 12) - 6, 7.2 + ((c.id * 7) % 3) * 0.6);
        a.x = w.x; a.z = w.z; a.h = c.act === 'repos' ? w.r + Math.PI : (c.id * 1.7) % 6.28; show = true; mode = c.act === 'repos' ? 'sit' : 'garden';
      } else if (c.state === 'leisure' && c.act === 'visite' && c.visit != null && s.lots[c.visit]?.b?.type === 'house' && clock.hour > 9 && clock.hour < 20 && s.weather.cur !== 'pluie') {
        const w = this.lotWorld(c.visit, 3 + (c.id % 3), 7.6); a.x = w.x; a.z = w.z; a.h = w.r + Math.PI * 0.5; show = true; mode = 'sit';
      } else if (c.state === 'home' && !c.adult && c.act === 'joue') {
        const L = this.net.lots[c.home];
        const w = this.lotWorld(c.home, ((c.id * 37) % 14) - 7, 7 + ((c.id * 13) % 3));
        a.x = w.x + Math.sin(clock.min * 0.05 + c.id) * 1.5; a.z = w.z; a.h = clock.min * 0.05 + c.id; show = true; mode = 'walk';
      }
      if (show) { const m = this.meshFor(a); m.visible = true; if (c.state !== 'taxi') a.mode = mode === 'work' ? 'work' : 'idle'; a._play = mode; }
      if (a.mesh) { const u = a.mesh.userData; if (u.bags) u.bags.visible = !!c.bags && a.mode === 'walk'; }
      else if (a.mesh) a.mesh.visible = false;
    }
    // au plus 70 personnages détaillés, les plus proches de la caméra
    const vis = [];
    for (const a of this.agents.values()) { if (!a.mesh || !a.mesh.visible) continue; a._d = Math.hypot(a.x - camPos.x, a.z - camPos.z); if (a._d > 160) { a.mesh.visible = false; continue; } vis.push(a); }
    if (vis.length > 70) { vis.sort((p, q) => p._d - q._d); for (const a of vis.splice(70)) a.mesh.visible = false; }
    for (const a of vis) {
      a.mesh.position.set(a.x, 0.15 + (a.mode === 'work' ? (a.y || 0) : 0), a.z); a.mesh.rotation.y = a.h;
      if (a.mode === 'work') animateHuman(a.mesh, a._act === 'walk' ? 1.3 : 0, adt, a._act === 'walk' ? 'walk' : a._act || 'work');
      else if (a.mode === 'walk') animateHuman(a.mesh, a.speed * Math.min(3, simDt / Math.max(dt, 1e-4)), dt);
      else if (a._play === 'walk') animateHuman(a.mesh, 1.2, dt);
      else if (a._play === 'sit') animateHuman(a.mesh, 0, dt, 'sit');
      else if (a._play === 'garden') animateHuman(a.mesh, 0, adt, 'dig');
      else if (a.mode === 'work') animateHuman(a.mesh, 0, dt, 'work');
      else animateHuman(a.mesh, 0, dt);
    }
  }
}

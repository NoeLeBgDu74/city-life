// Métiers jouables : chauffeur de taxi, chauffeur routier (livraisons de chantier et commerces), besoins du joueur
import * as THREE from 'three';
import { MATERIALS } from './city.js';
import { GAME_MIN_PER_SEC, pick } from './config.js';

export class Jobs {
  constructor(city, net, veh, people, cons, world, sched) {
    this.city = city; this.net = net; this.veh = veh; this.people = people; this.cons = cons; this.world = world; this.sched = sched;
    this.p = city.s.player; this.player = null;
    this.duty = null;          // 'taxi' | 'truck'
    this.mission = null;       // étape en cours
    this.marker = null;        // {x,z,label}
    this.toasts = [];
    this.fare = null; this.waiting = [];
    // balise 3D de mission
    const g = new THREE.Group();
    const col = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 40, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0x38e1ff, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    col.position.y = 20; g.add(col);
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 3, 32), new THREE.MeshBasicMaterial({ color: 0x38e1ff, transparent: true, opacity: 0.7, side: THREE.DoubleSide, fog: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.2; g.add(ring);
    this.beacon = g; g.visible = false; world.scene.add(g);
    people.taxiHook = (c, dest, stateAfter, cb) => this.taxiRequest(c, dest, stateAfter, cb);
  }
  notify(text, kind = 'info') { this.toasts.push({ text, kind, t: performance.now() }); }
  earn(amount, why) {
    this.p.cash += amount; this.p.earned += amount; this.p.jobsDone++;
    this.p.xp += Math.round(amount / 3); this.notify(`+${amount.toFixed(0)} € — ${why}`, 'money');
  }

  vehLabel(a) {
    const t = a.v.type; const own = a.v.owner;
    if (own === 'player') return 'votre voiture';
    if (t === 'taxi') return 'taxi (métier : chauffeur de taxi)';
    if (t === 'flatbed' && this.city.company(own)?.type === 'yard') return 'camion plateau (métier : chauffeur routier)';
    return { car: 'voiture', van: 'fourgon', mixer: 'toupie béton', excavator: 'pelleteuse', flatbed: 'camion' }[t] || t;
  }
  canUse(a) {
    const own = a.v.owner, co = typeof own === 'number' ? this.city.company(own) : null;
    if (own === 'player') return true;
    if (a.v.busy) return 'Ce véhicule est en service.';
    if (a.v.type === 'taxi' && co?.type === 'garage') return true;
    if (a.v.type === 'flatbed' && co?.type === 'yard') return true;
    if (a.v.type === 'excavator' && this.p.permits.includes('CACES')) return true;
    if (a.v.type === 'excavator') return 'Il faut le CACES engins (en vente à la mairie).';
    return 'Ce véhicule appartient à quelqu\'un d\'autre.';
  }
  onEnter(a) {
    const co = typeof a.v.owner === 'number' ? this.city.company(a.v.owner) : null;
    a.v.busy = true;
    if (a.v.type === 'taxi' && co?.type === 'garage') { this.duty = 'taxi'; this.dutyCo = co; this.notify('Service de taxi commencé. Des clients vont vous appeler.', 'job'); this.nextFareAt = this.city.s.time.min + 3; }
    else if (a.v.type === 'flatbed' && co?.type === 'yard') { this.duty = 'truck'; this.dutyCo = co; this.startTruckJob(a); }
  }
  onExit(a) {
    if (a.v.owner !== 'player' && !this.mission) { /* fin de service si on descend sans mission */ }
    if (this.duty === 'taxi' && this.fare?.stage === 'ride') { this.notify('Le client attend que vous repreniez le volant.', 'warn'); return; }
    if (this.duty && !this.mission && !this.fare) { this.endDuty(a); }
  }
  endDuty(a) {
    if (a) a.v.busy = false;
    this.notify(`Fin de service (${this.duty === 'taxi' ? 'taxi' : 'routier'}).`, 'job');
    this.duty = null; this.mission = null; this.marker = null; this.fare = null;
  }
  onCollision(sp) { if (this.fare && this.fare.stage === 'ride') this.fare.bumps++; this.p.rep = Math.max(0, this.p.rep - 0.5); }

  // ---------- TAXI ----------
  taxiRequest(c, dest, stateAfter, cb) {
    if (this.duty !== 'taxi' || this.fare || !this.player || this.player.mode !== 'drive') return false;
    const from = this.people.curPlace(c); if (!from || from.lot == null) return false;
    const L = this.net.lots[from.lot];
    const curb = this.veh.lotToWorld(from.lot, 0, 11.2);
    c.state = 'taxi';
    this.fare = { c, dest, stateAfter, cb, stage: 'pickup', x: curb.x, z: curb.z, lot: from.lot, t0: this.city.s.time.min, bumps: 0 };
    const a = this.people.agentFor(c); this.people.meshFor(a); a.x = curb.x; a.z = curb.z; a.h = L.facing === -1 ? Math.PI : 0; a.mode = 'wait'; a.mesh.visible = true; a._play = 'idle';
    const destName = dest.lot != null ? (this.city.s.lots[dest.lot].b?.name || this.net.edges[this.net.lots[dest.lot].edge].name) : 'chantier';
    this.notify(`Course : ${c.first} ${c.last} vous attend ${this.net.edges[L.edge].name} → ${destName}.`, 'job');
    return true;
  }
  updateTaxi(dtMin) {
    const s = this.city.s; const car = this.player.car;
    if (!this.fare && s.time.min > (this.nextFareAt || 0)) {
      // un habitant appelle un taxi pour une sortie
      this.nextFareAt = s.time.min + 6 + Math.random() * 10;
      const cands = s.citizens.filter(c => c.adult && (c.state === 'home' || c.state === 'work' || c.state === 'leisure') && (s.time.min % 1440) / 60 > 6 && (s.time.min % 1440) / 60 < 23);
      const c = pick(cands);
      if (c) {
        const places = s.companies.filter(x => x.open && ['shop', 'cafe', 'townhall', 'garage', 'office'].includes(x.type) && x.lot !== c.loc);
        const to = c.state === 'home' ? pick(places) : null;
        const dest = to ? { lot: to.lot } : { lot: c.home };
        const after = dest.lot === c.home ? 'home' : 'leisure';
        if (!this.taxiRequest(c, dest, after, () => { c.stayUntil = s.time.min + 40; })) { }
      }
    }
    const f = this.fare; if (!f) { this.marker = null; return; }
    if (f.stage === 'pickup') {
      this.marker = { x: f.x, z: f.z, label: `Client : ${f.c.first}` };
      if (s.time.min - f.t0 > 90) { this.notify(`${f.c.first} a annulé la course (attente trop longue).`, 'warn'); this.p.rep = Math.max(0, this.p.rep - 3); this.releaseFare(); return; }
      if (car && Math.hypot(car.x - f.x, car.z - f.z) < 8 && Math.abs(car.speed) < 1.5) {
        f.stage = 'ride'; f.startX = car.x; f.startZ = car.z; f.t1 = s.time.min; f.km0 = car.v.km;
        f.c.state = 'ride'; const a = this.people.agentFor(f.c); if (a.mesh) a.mesh.visible = false; a.mode = 'idle';
        const pl = this.people.placeOf(f.dest); const w = pl.lot != null ? this.veh.lotToWorld(pl.lot, 0, 11.2) : pl.door;
        f.dx = w.x; f.dz = w.z; this.notify(`${f.c.first} monte à bord. Direction : ${this.markerName(f.dest)}.`, 'job');
      }
    } else if (f.stage === 'ride') {
      this.marker = { x: f.dx, z: f.dz, label: 'Destination' };
      if (car && Math.hypot(car.x - f.dx, car.z - f.dz) < 9 && Math.abs(car.speed) < 1.5) {
        const km = Math.max(0.2, car.v.km - f.km0); const mins = s.time.min - f.t1;
        let price = 4.2 + km * 2.1 * 1.6 + mins * 0.15;
        const quality = Math.max(0, 1 - f.bumps * 0.25);
        const tip = quality > 0.9 ? price * 0.15 : 0;
        const total = Math.round((price * (0.6 + 0.4 * quality) + tip) * 100) / 100;
        const cut = total * 0.25; this.dutyCo.cash += cut; this.dutyCo.revenue += cut;
        f.c.cash -= total;
        this.earn(total - cut, `course de taxi (${km.toFixed(1)} km${tip ? ', pourboire' : ''})`);
        this.p.skills.service += 0.05; this.p.rep = Math.min(100, this.p.rep + quality * 2);
        // le client poursuit sa journée à destination
        const c = f.c; c.state = f.stateAfter; if (f.dest.lot != null) c.loc = f.dest.lot; f.cb && f.cb();
        this.fare = null; this.marker = null;
      }
    }
  }
  releaseFare() { const f = this.fare; if (!f) return; f.c.state = this.city.s.lots[f.lot]?.b ? (f.lot === f.c.home ? 'home' : 'leisure') : 'home'; f.c.loc = f.lot; const a = this.people.agentFor(f.c); if (a.mesh) a.mesh.visible = false; a.mode = 'idle'; this.fare = null; this.marker = null; }
  markerName(dest) { return dest.lot != null ? (this.city.s.lots[dest.lot].b?.name || this.net.edges[this.net.lots[dest.lot].edge].name) : '?'; }

  // ---------- CHAUFFEUR ROUTIER ----------
  startTruckJob(a) {
    const order = this.cons.takeOrderForPlayer();
    const yard = this.dutyCo;
    if (order) {
      const site = this.city.s.sites.find(s => s.id === order.site);
      if ((yard.stock[order.mat] || 0) <= 0) { order.taken = false; this.notify(`Stock de ${MATERIALS[order.mat]} épuisé au négoce. Livraison impossible pour le moment.`, 'warn'); }
      else { yard.stock[order.mat]--; this.mission = { kind: 'site', order, site, stage: 'load', t: 0 }; this.notify(`Commande : ${MATERIALS[order.mat]} pour le chantier ${site.kind === 'road' ? this.net.edges[site.edge].name : this.markerName({ lot: site.lot })}. Chargement…`, 'job'); return; }
    }
    // sinon : réassort d'un commerce
    const shop = this.city.s.companies.find(c => c.open && c.type === 'shop' && (c.stock.marchandises || 0) < 10 && !c.restock && !c.playerRestock);
    if (shop) { shop.playerRestock = true; this.mission = { kind: 'shop', shop, stage: 'fetch' }; this.notify(`Mission : aller chercher des marchandises à la plateforme régionale (sortie D42) pour ${shop.name}.`, 'job'); return; }
    this.notify('Aucune livraison en attente. Revenez plus tard ou explorez la ville.', 'job');
  }
  updateTruck(dtReal) {
    const m = this.mission; const car = this.player.car;
    if (!m) { this.marker = null; return; }
    const yardLot = this.dutyCo.lot;
    if (m.kind === 'site') {
      const site = m.site;
      if (!this.city.s.sites.includes(site)) { this.notify('Le chantier est terminé : livraison annulée, rapportez le camion.', 'warn'); this.dutyCo.stock[m.order.mat]++; this.veh.setCargo(car, null); m.stage = 'return'; m.kind = 'return'; return; }
      const pl = this.cons.place(site);
      const w = site.kind === 'building' ? this.veh.lotToWorld(site.lot, 0, 6) : pl.pose;
      if (m.stage === 'load') {
        this.marker = null; m.t += dtReal; this.progress = { label: 'Chargement', p: m.t / 6 };
        if (car && Math.abs(car.speed) > 0.5) { m.t = Math.max(0, m.t - dtReal * 2); }
        if (m.t > 6) { this.progress = null; this.veh.setCargo(car, m.order.mat, 1); m.stage = 'go'; m.km0 = car.v.km; this.notify('Chargé ! Livrez le chantier (balise bleue).', 'job'); }
      } else if (m.stage === 'go') {
        this.marker = { x: w.x, z: w.z, label: 'Chantier' };
        if (car && Math.hypot(car.x - w.x, car.z - w.z) < 13 && Math.abs(car.speed) < 1) { m.stage = 'unload'; m.t = 0; }
      } else if (m.stage === 'unload') {
        m.t += dtReal; this.progress = { label: 'Déchargement', p: m.t / 6 };
        if (car && Math.abs(car.speed) > 0.5) m.stage = 'go';
        if (m.t > 6) {
          this.progress = null; this.veh.setCargo(car, null);
          this.cons.receive(site, m.order.mat, m.order.pre, this.dutyCo);
          const km = Math.max(0.3, car.v.km - m.km0);
          this.earn(Math.round(85 + km * 60), `livraison de ${MATERIALS[m.order.mat]}`);
          this.p.skills.logistique += 0.06;
          this.notify('Livré. Ramenez le camion au négoce ou attendez une nouvelle commande ici.', 'job');
          m.kind = 'return'; m.stage = 'return';
        }
      }
    } else if (m.kind === 'shop') {
      const ext = this.net.lanePoint(this.net.adj[this.net.extNode][0].to, this.net.extNode, 0.7, 2.1);
      const sh = this.veh.lotToWorld(m.shop.lot, 0, 9);
      if (m.stage === 'fetch') { this.marker = { x: ext.x, z: ext.z, label: 'Plateforme régionale' }; if (car && Math.hypot(car.x - ext.x, car.z - ext.z) < 14 && Math.abs(car.speed) < 1) { m.stage = 'load'; m.t = 0; } }
      else if (m.stage === 'load') { m.t += dtReal; this.progress = { label: 'Chargement', p: m.t / 6 }; if (m.t > 6) { this.progress = null; this.veh.setCargo(car, 'marchandises', 1); m.stage = 'deliver'; m.km0 = car.v.km; } }
      else if (m.stage === 'deliver') { this.marker = { x: sh.x, z: sh.z, label: m.shop.name }; if (car && Math.hypot(car.x - sh.x, car.z - sh.z) < 12 && Math.abs(car.speed) < 1) { m.stage = 'unload'; m.t = 0; } }
      else if (m.stage === 'unload') { m.t += dtReal; this.progress = { label: 'Déchargement', p: m.t / 6 }; if (m.t > 6) { this.progress = null; this.veh.setCargo(car, null); m.shop.stock.marchandises = (m.shop.stock.marchandises || 0) + 12; m.shop.cash -= 12 * 30; m.shop.playerRestock = false; this.earn(Math.round(140 + (car.v.km - m.km0) * 50), `réassort de ${m.shop.name}`); m.kind = 'return'; m.stage = 'return'; } }
    }
    if (m.kind === 'return') {
      const yw = this.veh.lotToWorld(yardLot, 0, 6);
      this.marker = { x: yw.x, z: yw.z, label: 'Négoce (retour)' };
      if (car && Math.hypot(car.x - yw.x, car.z - yw.z) < 12 && Math.abs(car.speed) < 1) {
        this.mission = null; this.marker = null; this.notify('Camion rendu. Commande suivante…', 'job');
        this.startTruckJob(car);
      }
    }
  }

  // ---------- intérieurs & besoins ----------
  interiorAct(act, door) {
    const p = this.p; const co = this.city.s.companies.find(c => c.lot === door.lot);
    if (act === 'sleep') { if (p.needs.energy > 85) { this.notify('Vous n\'êtes pas fatigué.'); return; } this.sleeping = true; this.notify('Vous dormez… (le temps passe)', 'info'); return; }
    if (act === 'eat') { const it = p.inventory.find(i => i.id === 'sandwich' && i.n > 0); if (!it) { this.notify('Frigo vide : achetez à manger à la supérette.', 'warn'); return; } it.n--; p.needs.food = Math.min(100, p.needs.food + 40); this.notify('Miam. Faim +40.'); return; }
    if (act === 'shop') { if (p.cash < 6) return this.notify('Pas assez d\'argent.', 'warn'); if ((co?.stock.marchandises || 0) <= 0) return this.notify('Rayons vides : la supérette attend une livraison.', 'warn'); p.cash -= 6; co.cash += 6; co.revenue += 6; const it = p.inventory.find(i => i.id === 'sandwich'); if (it) it.n++; else p.inventory.push({ id: 'sandwich', n: 1 }); this.notify('Sandwich acheté (−6 €).'); return; }
    if (act === 'cafe') { if (p.cash < 14) return this.notify('Pas assez d\'argent.', 'warn'); p.cash -= 14; co.cash += 14; co.revenue += 14; p.needs.food = 100; p.needs.energy = Math.min(100, p.needs.energy + 10); this.notify('Bon repas ! Faim au maximum (−14 €).'); return; }
    if (act === 'garage') {
      const car = [...this.veh.agents.values()].find(a => a.v.owner === 'player'); if (!car) return;
      const cost = Math.round(car.v.damage * 900 + (1 - car.v.fuel) * 70);
      if (cost < 5) return this.notify('Votre voiture est en parfait état, réservoir plein.');
      if (p.cash < cost) return this.notify(`Réparation + plein : ${cost} €. Fonds insuffisants.`, 'warn');
      p.cash -= cost; co.cash += cost; co.revenue += cost; car.v.damage = 0; car.v.fuel = 1; this.notify(`Voiture réparée et plein fait (−${cost} €).`); return;
    }
    if (act === 'yard') { const n = this.cons.orders.filter(o => !o.taken).length; this.notify(`${n} commande(s) de matériaux en attente. Montez dans un camion plateau pour livrer.`); return; }
    if (act === 'townhall') {
      if (!p.permits.includes('CACES') && p.cash >= 450) { p.cash -= 450; p.permits.push('CACES'); this.city.companiesOf('townhall')[0].cash += 450; this.notify('Vous obtenez le CACES engins de chantier (−450 €).', 'job'); }
      else this.ui && this.ui.openStats();
    }
  }
  update(dtReal, dtMin, clock) {
    const p = this.p;
    p.needs.food = Math.max(0, p.needs.food - dtMin / 16);
    p.needs.energy = Math.max(0, p.needs.energy - dtMin / (this.duty ? 11 : 15));
    if (this.sleeping) { p.needs.energy = Math.min(100, p.needs.energy + dtMin / 4); if (p.needs.energy >= 100 && clock.hour > 6 && clock.hour < 10) { this.sleeping = false; this.notify('Bonjour ! Vous êtes reposé.'); } if (p.needs.energy >= 100 && (clock.hour >= 10)) this.sleeping = false; }
    if (!this.player) return;
    if (this.duty === 'taxi') this.updateTaxi(dtMin);
    if (this.duty === 'truck') this.updateTruck(dtReal);
    if (this.duty && this.player.mode === 'walk' && !this.mission && !this.fare) this.duty = null;
    if (this.marker) { this.beacon.visible = true; this.beacon.position.set(this.marker.x, 0, this.marker.z); this.beacon.children[1].scale.setScalar(1 + Math.sin(performance.now() / 300) * 0.1); }
    else this.beacon.visible = false;
  }
}

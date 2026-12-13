// Chantiers : avancement physique, commandes de matériaux, livraisons par camions, engins, ouvriers
import { PROGRAMS, MATERIALS } from './city.js';
import { WORK_START, WORK_END } from './config.js';

export class Construction {
  constructor(city, net, vehicles, sched) {
    this.city = city; this.net = net; this.veh = vehicles; this.sched = sched;
    this.orders = [];          // commandes au négoce : {site, mat, taken}
    this.playerOrder = null;
  }
  // lieu d'accès d'un chantier (camions & ouvriers)
  place(site) {
    if (site.kind === 'building') return { lot: site.lot };
    if (site._place) return site._place;
    const e = this.net.edges[site.edge];
    for (const n of [e.a, e.b]) {
      const other = n === e.a ? e.b : e.a;
      const nb = this.net.adj[n].find(x => this.net.edges[x.edge].stage >= 3);
      if (!nb) continue;
      const p = this.net.lanePoint(n, other, 0.22, 4.2);
      const p2 = this.net.lanePoint(n, other, 0.5, 0);
      site._place = { front: { a: nb.to, b: n, t: 0.8 }, pose: p, center: p2, node: n };
      return site._place;
    }
    return null;
  }
  workTime(clock) { const h = clock.hour; return !clock.isWeekend || clock.weekday === 6 ? h >= WORK_START && h < WORK_END : false; }

  update(dtMin, clock) {
    const s = this.city.s;
    const working = this.workTime(clock);
    for (const site of [...s.sites]) {
      const prog = PROGRAMS[site.btype];
      const need = prog.mats[site.stage] || {};
      site.need = need;
      // commandes (étape en cours + anticipation de l'étape suivante)
      this.orderFor(site, need, site.stock);
      if (site.p > 0.55 && prog.mats[site.stage + 1]) {
        const nxt = prog.mats[site.stage + 1]; site.pre = site.pre || {};
        this.orderFor(site, nxt, site.pre, true);
      }
      // engin de terrassement
      if (site.stage === 0) this.callExcavator(site);
      // avancement
      const workers = s.citizens.filter(c => c.state === 'site' && c.site === site.id).length;
      site.workers = workers;
      let fr = 1;
      for (const m in need) fr = Math.min(fr, (site.stock[m] || 0) / need[m]);
      if (site.stage === 0 && !site.excavatorOn) fr = Math.min(fr, 0.15);
      site.blocked = fr <= site.p + 0.001 ? (site.stage === 0 && !site.excavatorOn ? 'Attente de la pelleteuse' : Object.keys(need).some(m => (site.stock[m] || 0) < need[m]) ? 'Attente de matériaux' : '') : '';
      if (working && workers > 0) {
        site.p = Math.min(fr, site.p + workers * 3.5 * (dtMin / 60) / prog.work[site.stage]);  // équipes outillées : ×3,5
      }
      if (site.p >= 0.999) this.nextStage(site);
    }
    this.dispatchOrders(clock);
    // le négoce agrandit sa flotte quand les commandes s'accumulent
    this.fleetT = (this.fleetT || 0) + dtMin;
    if (this.fleetT > 60) {
      this.fleetT = 0; const yard = this.city.companiesOf('yard')[0];
      if (yard) {
        const mine = [...this.veh.agents.values()].filter(a => a.v.owner === yard.id);
        const flat = mine.filter(a => a.v.type === 'flatbed').length, mix = mine.filter(a => a.v.type === 'mixer').length;
        const waiting = this.orders.filter(o => !o.taken);
        const wb = waiting.filter(o => o.mat === 'beton').length, wo = waiting.length - wb;
        if (wo > flat && flat < 14 && yard.cash > 95000) { this.city.addVehicle('flatbed', yard.id, yard.lot, 0x2a5a9a); yard.cash -= 65000; this.city.log(`${yard.name} achète un camion plateau supplémentaire (${flat + 1} camions).`); }
        if (wb > mix && mix < 6 && yard.cash > 120000) { this.city.addVehicle('mixer', yard.id, yard.lot, 0xe0e3e6); yard.cash -= 90000; this.city.log(`${yard.name} achète une nouvelle toupie béton.`); }
      }
    }
  }
  orderFor(site, need, stock, pre = false) {
    for (const m in need) {
      const key = (pre ? 'p_' : '') + m;
      const missing = need[m] - (stock[m] || 0) - (site.ordered[key] || 0);
      for (let k = 0; k < missing; k++) { this.orders.push({ id: Math.random(), site: site.id, mat: m, pre, taken: false, created: this.city.s.time.min }); site.ordered[key] = (site.ordered[key] || 0) + 1; }
    }
  }
  nextStage(site) {
    const prog = PROGRAMS[site.btype];
    const c = this.city; const company = c.company(site.company), payer = c.company(site.payer);
    // paiement d'une tranche au constructeur
    const part = Math.round(site.budget / prog.stages.length);
    c.pay(payer, company, part); site.spent += part;
    c.log(`${site.kind === 'road' ? this.net.edges[site.edge].name : (site.name || prog.stages && c.net.edges[c.net.lots[site.lot].edge].name)} : étape « ${prog.stages[site.stage]} » terminée.`, 'site');
    for (const m in prog.mats[site.stage]) site.stock[m] = 0;
    if (site.stage === 0) this.releaseExcavator(site);
    site.stage++; site.p = 0;
    // l'anticipation devient le stock de l'étape
    site.stock = { ...(site.pre || {}) }; site.pre = {};
    const o = {}; for (const k in site.ordered) if (k.startsWith('p_')) o[k.slice(2)] = site.ordered[k]; site.ordered = o;
    for (const ord of this.orders) if (ord.site === site.id && ord.pre) ord.pre = false;
    if (site.kind === 'road') { c.s.roads[site.edge].stage = Math.min(2, site.stage); c.net.edges[site.edge].stage = Math.min(2, site.stage); c.emit('roadChanged', site.edge); }
    if (site.stage >= prog.stages.length) {
      // départ des ouvriers, fin du chantier
      for (const cz of c.s.citizens) if (cz.site === site.id) { cz.nextAct = 0; }
      this.orders = this.orders.filter(x => x.site !== site.id);
      c.finishSite(site);
    }
  }
  callExcavator(site) {
    if (site.excavatorOn || site.excavatorComing) return;
    const ag = [...this.veh.agents.values()].find(a => a.v.type === 'excavator' && a.v.owner === site.company && !a.v.busy && a.mode !== 'player');
    if (!ag) return;
    const pl = this.place(site); if (!pl) return;
    ag.v.busy = true; site.excavatorComing = ag.v.id;
    const target = site.kind === 'building' ? { lot: site.lot } : { front: pl.front, pose: pl.center };
    const ok = this.veh.drive(ag.v.id, target, { workPos: site.kind === 'building' ? [2, -1] : null, onArrive: (a) => {
      site.excavatorOn = true; a.digging = true; a.keepPose = false;
      if (site.kind === 'building') { const w = this.veh.lotToWorld(site.lot, -1.5, 8.2); a.x = w.x; a.z = w.z; a.h = w.r + Math.PI; } this.city.log(`La pelleteuse est arrivée sur le chantier et commence le terrassement.`, 'site'); } });
    if (!ok) { ag.v.busy = false; site.excavatorComing = null; }
  }
  releaseExcavator(site) {
    const a = this.veh.agents.get(site.excavatorComing); site.excavatorOn = false; site.excavatorComing = null;
    if (!a) return;
    a.digging = false;
    const depot = this.city.company(a.v.owner);
    this.veh.drive(a.v.id, { lot: depot.lot }, { onArrive: (ag) => { ag.v.busy = false; } });
  }

  // logistique du négoce : camions disponibles -> commandes
  dispatchOrders(clock) {
    const c = this.city; const yard = c.companiesOf('yard')[0]; if (!yard) return;
    if (clock.hour < 6.5 || clock.hour > 19.5) return;
    for (const ord of this.orders) {
      if (ord.taken) continue;
      const site = c.s.sites.find(x => x.id === ord.site); if (!site) { ord.taken = true; continue; }
      if ((yard.stock[ord.mat] || 0) <= 0) { this.restock(yard, ord.mat); continue; }
      const type = ord.mat === 'beton' ? 'mixer' : 'flatbed';
      const ag = [...this.veh.agents.values()].find(a => a.v.owner === yard.id && (a.v.type === type || (type === 'mixer' && a.v.type === 'flatbed' && !this.hasMixer(yard))) && !a.v.busy && a.mode === 'parked' && a.lot === yard.lot);
      if (!ag) continue;
      this.deliver(ag, yard, site, ord);
    }
    this.orders = this.orders.filter(o => !o.taken);
  }
  hasMixer(yard) { return [...this.veh.agents.values()].some(a => a.v.owner === yard.id && a.v.type === 'mixer'); }
  deliver(ag, yard, site, ord) {
    const c = this.city; ord.taken = true; ag.v.busy = true; yard.stock[ord.mat]--;
    const pl = this.place(site);
    // chargement au négoce
    this.sched.after(8, () => {
      this.veh.setCargo(ag, ord.mat, 1);
      const target = site.kind === 'building' ? { lot: site.lot } : { front: pl.front, pose: pl.pose };
      const ok = this.veh.drive(ag.v.id, target, { onArrive: (a) => {
        a.unloading = true;
        if (site.kind === 'building') {   // aire de livraison : cul du camion vers la fosse
          const mix = a.v.type === 'mixer';
          const w = this.veh.lotToWorld(site.lot, mix ? 5.5 : -5, mix ? 10.5 : 9.5);
          a.x = w.x; a.z = w.z; a.h = w.r; a.chuteYaw = 0;
        }
        this.sched.after(12, () => {
          a.unloading = false; this.veh.setCargo(a, null);
          this.receive(site, ord.mat, ord.pre, yard);
          this.veh.drive(a.v.id, { lot: yard.lot }, { onArrive: (b) => { b.v.busy = false; } });
        });
      } });
      if (!ok) { ag.v.busy = false; yard.stock[ord.mat]++; this.veh.setCargo(ag, null); const key = (ord.pre ? 'p_' : '') + ord.mat; site.ordered[key] = Math.max(0, (site.ordered[key] || 1) - 1); }
    });
  }
  // réception d'un chargement par le chantier (IA ou joueur)
  receive(site, mat, pre, yard) {
    const c = this.city;
    if (!c.s.sites.includes(site)) return;
    const store = pre ? (site.pre = site.pre || {}) : site.stock;
    // si l'étape a changé entre temps, la livraison anticipée devient stock
    store[mat] = (store[mat] || 0) + 1;
    const key = (pre ? 'p_' : '') + mat;
    if (site.ordered[key]) site.ordered[key]--; else if (site.ordered[mat]) site.ordered[mat]--;
    const price = Math.round(c.s.market[mat]);
    c.pay(c.company(site.company), yard, price);
    yard.revenue = (yard.revenue || 0) + price;
  }
  restock(yard, mat) {
    if (yard.restocking) return;
    const ag = [...this.veh.agents.values()].find(a => a.v.owner === yard.id && a.v.type === 'flatbed' && !a.v.busy && a.mode === 'parked');
    if (!ag) return;
    yard.restocking = true; ag.v.busy = true;
    const mats = Object.keys(MATERIALS).filter(m => m !== 'marchandises').sort((a, b) => (yard.stock[a] || 0) - (yard.stock[b] || 0)).slice(0, 3);
    if (!mats.includes(mat)) mats[2] = mat;
    this.city.log(`${yard.name} envoie un camion se réapprovisionner chez le fournisseur régional.`);
    this.veh.sendAway(ag.v.id, 45, (a) => {
      this.veh.setCargo(a, mats[0], 1);
      this.veh.drive(a.v.id, { lot: yard.lot }, { onArrive: (b) => {
        for (const m of mats) { yard.stock[m] = (yard.stock[m] || 0) + 4; yard.cash -= Math.round(this.city.s.market[m] * 0.62 * 4); }
        this.veh.setCargo(b, null); b.v.busy = false; yard.restocking = false;
      } });
    });
  }
  // les commandes peuvent être prises par le joueur (métier de chauffeur routier)
  takeOrderForPlayer() {
    const o = this.orders.find(x => !x.taken && this.city.s.sites.some(s => s.id === x.site));
    if (o) { o.taken = true; }
    return o;
  }
}

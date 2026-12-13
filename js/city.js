// État logique de la ville : parcelles, bâtiments, entreprises, habitants, économie, promoteur, démographie
import { FIRST_NAMES, LAST_NAMES, pick, rand, randi, N, HALF, uid, clamp } from './config.js';
import { BTYPES } from './models.js';

export const MATERIALS = { beton: 'Béton', briques: 'Briques', bois: 'Bois de charpente', tuiles: 'Tuiles', finitions: 'Finitions', acier: 'Acier', grave: 'Grave', enrobe: 'Enrobé', marchandises: 'Marchandises' };
export const BASE_PRICE = { beton: 900, briques: 1400, bois: 1200, tuiles: 1000, finitions: 1800, acier: 2200, grave: 600, enrobe: 1500, marchandises: 800 };

// Programmes de construction : travail (heures-ouvrier) et matériaux (chargements) par étape
export const PROGRAMS = {
  house: { stages: ['Terrassement', 'Fondations', 'Gros œuvre', 'Charpente & toiture', 'Finitions'], work: [5, 7, 20, 10, 12], mats: [{}, { beton: 2 }, { briques: 3 }, { bois: 1, tuiles: 1 }, { finitions: 1 }] },
  apartment: { stages: ['Terrassement', 'Fondations', 'Gros œuvre', 'Toiture-terrasse', 'Finitions'], work: [10, 16, 60, 16, 34], mats: [{}, { beton: 4 }, { briques: 4, beton: 3, acier: 2 }, { beton: 1 }, { finitions: 3 }] },
  shop: { stages: ['Terrassement', 'Fondations', 'Gros œuvre', 'Toiture', 'Aménagement'], work: [6, 8, 20, 8, 14], mats: [{}, { beton: 2 }, { briques: 2, acier: 1 }, { acier: 1 }, { finitions: 2 }] },
  office: { stages: ['Terrassement', 'Fondations', 'Structure', 'Toiture-terrasse', 'Finitions'], work: [10, 16, 56, 14, 30], mats: [{}, { beton: 4 }, { beton: 3, acier: 3 }, { beton: 1 }, { finitions: 3 }] },
  road: { stages: ['Terrassement', 'Couche de grave', 'Enrobé'], work: [6, 6, 6], mats: [{}, { grave: 2 }, { enrobe: 2 }] },
};
PROGRAMS.tower = { stages: ['Terrassement profond', 'Fondations spéciales', 'Structure (étages)', 'Couronnement', 'Façade vitrée & finitions'], work: [16, 26, 150, 18, 60], mats: [{}, { beton: 6 }, { beton: 6, acier: 6, briques: 2 }, { acier: 2 }, { finitions: 6 }] };
PROGRAMS.hq = PROGRAMS.tower;
PROGRAMS.cafe = PROGRAMS.shop; PROGRAMS.depot = PROGRAMS.shop; PROGRAMS.factory = PROGRAMS.office;

const SHOP_NAMES = ['Le Panier Frais', 'Boulangerie Martin', 'Pharmacie du Centre', 'Tabac-Presse', 'Fleurs & Co', 'Boucherie Roux', 'Librairie des Tilleuls', 'Primeur du Marché', 'Coiffure Élégance', 'Épicerie Fine'];
const CAFE_NAMES = ['Le Petit Zinc', 'Café de la Place', 'Brasserie du Moulin', 'Le Bistrot', 'Pizzeria Bella'];
const HQ_NAMES = ['Tour Horizon', 'Tour Valmont', 'Tour Lumière', 'Tour Atlas', 'Tour Émeraude', 'Tour Cristal', 'Tour Boréale', 'Tour Majestic'];
const OFFICE_NAMES = ['Assurances Lambert', 'Cabinet Moreau', 'Agence Numérique Val', 'Banque Régionale', 'Notaires Associés'];

export function lotIndex(i, j, qx, qz) { return ((j * (N - 1)) + i) * 4 + qz * 2 + qx; }

export class City {
  constructor(net, state) {
    this.net = net; this.s = state;
    this.listeners = [];
  }
  on(fn) { this.listeners.push(fn); }
  emit(ev, data) { for (const f of this.listeners) f(ev, data); }
  log(text, kind = 'info') {
    this.s.history.unshift({ min: this.s.time.min, text, kind });
    if (this.s.history.length > 400) this.s.history.length = 400;
    this.emit('news', { text, kind });
  }
  // ---------- accès ----------
  company(id) { return this.s.companies.find(c => c.id === id); }
  citizen(id) { return this.s.citizens.find(c => c.id === id); }
  lot(id) { return this.s.lots[id]; }
  companiesOf(type) { return this.s.companies.filter(c => c.type === type && c.open); }
  lotAccessible(lotId) { return this.net.edges[this.net.lots[lotId].edge].stage >= 3; }
  freeLots() { return this.s.lots.filter(l => !l.b && this.lotAccessible(l.id)); }
  housingCapacity() { let c = 0; for (const l of this.s.lots) if (l.b && l.b.state === 'built') c += BTYPES[l.b.type].cap || 0; return c; }
  residentsCount() { return this.s.citizens.length + 1; }
  vacantJobs() { let v = 0; for (const c of this.s.companies) if (c.open) v += Math.max(0, c.jobs - c.employees.length); return v; }
  freeHomes() { return this.s.lots.filter(l => l.b && l.b.state === 'built' && BTYPES[l.b.type].cap > 0 && l.b.residents.length < BTYPES[l.b.type].cap && !l.b.player); }

  // ---------- nouvelle partie ----------
  static newState(net, playerInfo) {
    const s = {
      version: 2, created: Date.now(), savedAt: Date.now(),
      time: { min: 6 * 60 + 30, speedIdx: 0 }, weather: {},
      roads: net.edges.map(e => ({ stage: e.stage, p: 0 })),
      lots: net.lots.map(l => ({ id: l.id, b: null })),
      sites: [], companies: [], citizens: [], vehicles: [], history: [], stats: [],
      market: { ...BASE_PRICE }, waitlist: 2, uid: 1,
      player: { name: playerInfo.name, look: playerInfo.look, cash: 850, xp: 0, rep: 50, skills: { conduite: 1, logistique: 1, service: 1 }, permits: ['B'], home: null, inventory: [{ id: 'sandwich', n: 2 }], needs: { food: 80, energy: 90 }, pos: null, jobsDone: 0, earned: 0 },
    };
    return s;
  }

  seedVillage() {
    const s = this.s;
    const L = (i, j, qx, qz) => lotIndex(i + HALF - 3, j + HALF - 3, qx, qz);
    const place = (lot, type, extra = {}) => { s.lots[lot].b = { type, state: 'built', seed: randi(1, 1e9), residents: [], built: 0, name: extra.name || '', company: null, ...extra }; return s.lots[lot].b; };
    // logements
    const homes = [L(2, 2, 0, 0), L(2, 2, 1, 0), L(2, 2, 0, 1), L(2, 2, 1, 1), L(3, 2, 0, 0), L(3, 2, 1, 0), L(2, 3, 0, 0)];
    homes.forEach(l => place(l, 'house'));
    s.lots[homes[3]].b.player = true; s.player.home = homes[3];
    // entreprises
    const mk = (type, lot, name, jobs, cash, wage) => {
      const c = { id: uid(), type, name, lot, cash, jobs, wage, employees: [], stock: {}, open: true, debtDays: 0, revenue: 0, founded: 0, vehicles: [] };
      s.companies.push(c); place(lot, type, { name, company: c.id }); return c;
    };
    mk('townhall', L(3, 2, 0, 1), 'Mairie de Valbourg', 2, 450000, 125);
    mk('cafe', L(3, 2, 1, 1), 'Le Petit Zinc', 2, 18000, 105);
    mk('shop', L(2, 3, 1, 0), 'Le Panier Frais', 2, 25000, 110).stock = { marchandises: 14 };
    mk('garage', L(3, 3, 0, 0), 'Garage Central & Taxis', 2, 30000, 120);
    mk('depot', L(3, 3, 0, 1), 'Bâtir & Fils', 9, 160000, 135);
    mk('yard', L(3, 3, 1, 1), 'Matériaux du Val', 4, 90000, 125).stock = { beton: 14, briques: 14, bois: 8, tuiles: 8, finitions: 8, acier: 8, grave: 8, enrobe: 8 };
    // promoteur (sans bâtiment propre : bureau à la mairie)
    s.companies.push({ id: uid(), type: 'developer', name: 'Val Promotion', lot: L(3, 2, 0, 1), cash: 2400000, jobs: 0, wage: 0, employees: [], stock: {}, open: true, debtDays: 0, revenue: 0, founded: 0, vehicles: [] });
    // habitants
    for (const l of homes) {
      if (s.lots[l].b.player) continue;
      this.createFamily(l, 0);
    }
    // emplois initiaux
    this.dailyJobMarket(true);
    // véhicules d'entreprise
    const depot = this.companiesOf('depot')[0], yard = this.companiesOf('yard')[0], garage = this.companiesOf('garage')[0];
    for (let k = 0; k < 3; k++) this.addVehicle('excavator', depot.id, depot.lot, 0xf5c518);
    this.addVehicle('van', depot.id, depot.lot, 0xf2f2f2);
    this.addVehicle('mixer', yard.id, yard.lot, 0xe0e3e6);
    for (let k = 0; k < 4; k++) this.addVehicle('flatbed', yard.id, yard.lot, 0x2a5a9a);
    this.addVehicle('mixer', yard.id, yard.lot, 0xe0e3e6);
    this.addVehicle('taxi', garage.id, garage.lot, 0xf3c623);
    this.addVehicle('taxi', garage.id, garage.lot, 0xf3c623);
    this.addVehicle('car', 'player', s.player.home, 0x7d8a96);
    // premier projet du promoteur : une maison, pour accueillir les futurs employés
    const devId = this.companiesOf('developer')[0].id;
    for (const [t, name] of [['house'], ['house'], ['shop', 'Boulangerie Martin'], ['apartment']]) {
      const lot = this.bestLot(this.freeLots().filter(l => !s.sites.some(x => x.lot === l.id)));
      if (lot) this.startSite({ kind: 'building', lot: lot.id, btype: t, budget: BTYPES[t].cost, payer: devId, name });
    }
    const road = this.pickRoadExtension(); if (road) this.startSite({ kind: 'road', edge: road.id, btype: 'road', budget: Math.round(road.len * 520), payer: this.companiesOf('townhall')[0].id });
    this.log('Le village de Valbourg compte ' + s.citizens.length + ' habitants. Une nouvelle vie commence pour ' + s.player.name + '.', 'big');
  }

  addVehicle(type, owner, lot, color) {
    const v = { id: uid(), type, owner, lot, color: color ?? null, fuel: 1, km: 0, damage: 0, busy: false };
    this.s.vehicles.push(v);
    const c = typeof owner === 'number' ? this.company(owner) : null; if (c) c.vehicles.push(v.id);
    this.emit('vehicleAdded', v);
    return v;
  }
  removeVehicle(id) { const i = this.s.vehicles.findIndex(v => v.id === id); if (i >= 0) { this.emit('vehicleRemoved', this.s.vehicles[i]); this.s.vehicles.splice(i, 1); } }

  createFamily(lot, nowMin, arriving = false) {
    const last = pick(LAST_NAMES);
    const n = randi(1, 4);
    const fam = uid(); const ids = [];
    for (let k = 0; k < n; k++) {
      const adult = k < 2;
      const age = adult ? randi(23, 62) : randi(1, 15);
      const c = { id: uid(), first: pick(FIRST_NAMES), last, age, born: nowMin, family: fam, home: lot, job: null, cash: adult ? randi(800, 4000) : 0, food: rand(60, 100), happiness: 70, state: 'home', loc: lot, adult, car: null, nextAct: 0, unemployedDays: 0, look: null };
      if (age > 67) c.retired = true;
      this.s.citizens.push(c); ids.push(c.id);
      if (this.s.lots[lot]?.b) this.s.lots[lot].b.residents.push(c.id);
    }
    if (Math.random() < 0.6 && !arriving) {
      const v = this.addVehicle('car', 'fam' + fam, lot);
      for (const id of ids) this.citizen(id).car = v.id;
    }
    return ids;
  }

  // ---------- économie ----------
  dailyJobMarket(initial = false) {
    const seekers = this.s.citizens.filter(c => c.adult && !c.job && !c.retired && c.age >= 18);
    for (const c of seekers) {
      const open = this.s.companies.filter(co => co.open && co.employees.length < co.jobs).sort((a, b) => b.wage - a.wage);
      if (!open.length) break;
      const co = open[0]; co.employees.push(c.id); c.job = co.id; c.unemployedDays = 0;
      if (!initial) this.log(`${c.first} ${c.last} est embauché(e) chez ${co.name}.`);
    }
  }
  pay(from, to, amount) { if (from) from.cash -= amount; if (to) to.cash += amount; }

  hourly(min) {
    const s = this.s; const hour = Math.floor((min % 1440) / 60);
    // revenus horaires des entreprises productives (services vendus à l'extérieur)
    for (const c of s.companies) {
      if (!c.open) continue;
      const present = c.employees.filter(id => this.citizen(id)?.state === 'work').length;
      if (c.type === 'office') { c.cash += present * 42; c.revenue += present * 42; }
      if (c.type === 'factory') { c.cash += present * 38; c.revenue += present * 38; }
      if (c.type === 'townhall') { /* budget public */ }
      if (c.type === 'garage' && hour >= 8 && hour < 18 && Math.random() < 0.35) { const r = randi(60, 260); c.cash += r; c.revenue += r; }
    }
    // prix des matériaux : offre (stock du négoce) / demande (chantiers)
    const yard = this.companiesOf('yard')[0];
    for (const m of Object.keys(BASE_PRICE)) {
      if (m === 'marchandises') continue;
      const stock = yard?.stock[m] ?? 0;
      const demand = s.sites.reduce((a, st) => a + Math.max(0, (st.need[m] || 0) - (st.stock[m] || 0)), 0);
      const target = BASE_PRICE[m] * clamp(1 + (demand - stock) * 0.04, 0.75, 1.6);
      s.market[m] += (target - s.market[m]) * 0.1;
    }
  }

  daily(min) {
    const s = this.s; const day = Math.floor(min / 1440);
    const townhall = this.companiesOf('townhall')[0], dev = this.companiesOf('developer')[0];
    // salaires, impôts, loyers
    for (const c of s.citizens) {
      if (c.job) {
        const co = this.company(c.job);
        if (co && co.open) { const tax = Math.round(co.wage * 0.12); this.pay(co, c, co.wage - tax); co.cash -= tax; if (townhall) townhall.cash += tax; }
      }
      if (c.retired) c.cash += 70;
      // humeur : nourri, reposé, sorti ?
      c.happiness = Math.max(0, Math.min(100, c.happiness + (c.food > 40 ? 1 : -4) + ((c.energy ?? 80) > 30 ? 1 : -3) + ((c.fun ?? 70) > 35 ? 1 : -2)));
    }
    // loyers par foyer -> promoteur (propriétaire)
    const fams = new Map();
    for (const c of s.citizens) { if (!fams.has(c.family)) fams.set(c.family, []); fams.get(c.family).push(c); }
    for (const [, m] of fams) {
      const payer = m.filter(x => x.adult).sort((a, b) => b.cash - a.cash)[0] || m[0];
      const home = s.lots[payer.home]?.b; const rent = home?.type === 'apartment' ? 32 : 45;
      payer.cash -= rent; if (dev) dev.cash += rent;
      // entraide familiale
      const adults = m.filter(x => x.adult); const tot = adults.reduce((a, x) => a + x.cash, 0);
      for (const a of adults) a.cash = tot / Math.max(1, adults.length);
    }
    // taxe foncière : chaque bâtiment rapporte à la mairie
    if (townhall) for (const l of s.lots) if (l.b && l.b.state === 'built') { const t = { house: 25, apartment: 90, tower: 300, hq: 420, office: 160, factory: 160 }[l.b.type] || 60; townhall.cash += t; const owner = l.b.company ? this.company(l.b.company) : dev; if (owner) owner.cash -= t; }
    // frais fixes des entreprises, faillites
    for (const co of s.companies) {
      if (!co.open || co.type === 'developer') continue;
      const fixed = { shop: 140, cafe: 110, garage: 150, depot: 260, yard: 220, townhall: 300, office: 380, factory: 460 }[co.type] || 100;
      co.cash -= fixed;
      if (co.cash < 0) co.debtDays++; else co.debtDays = 0;
      if (co.debtDays === 5) this.log(`${co.name} est en difficulté financière (${Math.round(co.cash)} €).`, 'warn');
      if (co.debtDays > 12 && co.type !== 'townhall' && !(co.type === 'yard' && this.companiesOf('yard').length <= 1)) this.closeCompany(co);   // le seul négoce de la ville ne ferme jamais
    }
    // marché de l'emploi
    for (const c of s.citizens) if (c.adult && !c.job && !c.retired) c.unemployedDays++;
    this.dailyJobMarket();
    // croissance : entreprises qui recrutent quand elles sont prospères
    for (const co of s.companies) {
      if (!co.open) continue;
      if (co.type === 'depot' && s.sites.length > co.jobs / 3 && co.cash > 40000 && co.jobs < 20) { co.jobs++; this.log(`${co.name} ouvre un poste supplémentaire (carnet de commandes plein).`); }
      if ((co.type === 'shop' || co.type === 'cafe') && co.cash > 45000 && co.jobs < 5) { co.jobs++; co.cash -= 2000; }
    }
    this.demography(min);
    this.recordStats(day);
  }

  closeCompany(co) {
    co.open = false;
    for (const id of co.employees) { const c = this.citizen(id); if (c) c.job = null; }
    co.employees = [];
    const b = this.s.lots[co.lot]?.b; if (b && b.company === co.id) b.state = 'abandoned';
    this.log(`Faillite : ${co.name} ferme ses portes. Le bâtiment est abandonné.`, 'warn');
    this.emit('buildingChanged', co.lot);
  }

  demography(min) {
    const s = this.s; const yearMin = 1440 * 28; // une « année démographique » = 28 jours de jeu
    for (const c of [...s.citizens]) {
      const ageNow = c.age + (min - c.born) / yearMin;
      if (!c.adult && ageNow >= 18) { c.adult = true; c.cash = 300; this.log(`${c.first} ${c.last} devient majeur(e) et cherche un emploi.`); }
      if (!c.retired && ageNow >= 67) { c.retired = true; if (c.job) { const co = this.company(c.job); if (co) co.employees = co.employees.filter(x => x !== c.id); c.job = null; } this.log(`${c.first} ${c.last} part à la retraite.`); }
      if (ageNow > 82 && Math.random() < 0.03) { this.removeCitizen(c); this.log(`Décès de ${c.first} ${c.last}, ${Math.floor(ageNow)} ans. La ville lui rend hommage.`, 'warn'); }
    }
    // naissances
    const fams = new Map(); for (const c of s.citizens) { if (!fams.has(c.family)) fams.set(c.family, []); fams.get(c.family).push(c); }
    for (const [fid, m] of fams) {
      const adults = m.filter(x => x.adult && (x.age + (min - x.born) / yearMin) < 42);
      const kids = m.filter(x => !x.adult).length;
      const home = s.lots[m[0].home]?.b; const cap = home ? BTYPES[home.type].cap : 4;
      if (adults.length >= 2 && kids < 3 && m.length < cap && Math.random() < 0.025) {
        const c = { id: uid(), first: pick(FIRST_NAMES), last: m[0].last, age: 0, born: min, family: fid, home: m[0].home, job: null, cash: 0, food: 100, happiness: 80, state: 'home', loc: m[0].home, adult: false, car: m[0].car, nextAct: 0, unemployedDays: 0 };
        s.citizens.push(c); home?.residents.push(c.id);
        this.log(`Naissance de ${c.first} ${c.last} !`, 'good');
      }
    }
    // départs : chômage long ou pauvreté
    for (const [, m] of fams) {
      const adults = m.filter(x => x.adult && !x.retired);
      if (adults.length && adults.every(a => a.unemployedDays > 9) && Math.random() < 0.3) {
        this.emit('familyLeaving', m.map(x => x.id));
        this.log(`La famille ${m[0].last} quitte Valbourg faute d'emploi.`, 'warn');
        break;
      }
    }
    // attractivité : liste d'attente de nouveaux arrivants
    const vac = this.vacantJobs();
    const pop = this.residentsCount();
    s.waitlist = clamp(s.waitlist + Math.ceil(vac / 3) + 1 + Math.floor(pop / 40), 0, 60);
  }
  removeCitizen(c) {
    const s = this.s;
    s.citizens = s.citizens.filter(x => x.id !== c.id);
    for (const l of s.lots) if (l.b) l.b.residents = l.b.residents.filter(x => x !== c.id);
    for (const co of s.companies) co.employees = co.employees.filter(x => x !== c.id);
    this.emit('citizenRemoved', c.id);
  }

  recordStats(day) {
    const s = this.s;
    const companies = s.companies.filter(c => c.open && c.type !== 'developer');
    const gdp = companies.reduce((a, c) => a + c.revenue, 0);
    s.stats.push({ day, pop: this.residentsCount(), buildings: s.lots.filter(l => l.b && l.b.state === 'built').length, companies: companies.length, vehicles: s.vehicles.length, sites: s.sites.length, cash: Math.round(s.citizens.reduce((a, c) => a + c.cash, 0)), gdp, jobs: this.vacantJobs() });
    for (const c of companies) c.revenue = 0;
    if (s.stats.length > 365) s.stats.shift();
  }

  // ---------- promoteur & mairie : décisions autonomes ----------
  planner(min) {
    const s = this.s;
    const dev = this.companiesOf('developer')[0]; const th = this.companiesOf('townhall')[0];
    const depots = this.companiesOf('depot');
    const capacity = depots.reduce((a, d) => a + 2 + Math.floor(d.employees.length / 3), 0);
    const active = s.sites.length;
    const free = this.freeLots().filter(l => !s.sites.some(st => st.lot === l.id));
    const pop = this.residentsCount();
    // 1) routes : la mairie viabilise de nouvelles rues quand les terrains manquent
    const roadSites = s.sites.filter(x => x.kind === 'road').length;
    if (free.length < 10 && roadSites < 3 && th) {
      const e = this.pickRoadExtension();
      // la mairie paie ; si elle est à court, le promoteur finance la voirie (participation)
      const payer = th.cash > 40000 ? th : dev;
      if (e && payer && payer.cash > 40000) { this.startSite({ kind: 'road', edge: e.id, btype: 'road', budget: Math.round(e.len * 520), payer: payer.id }); if (payer === dev) this.log(`${dev.name} finance la nouvelle voirie (participation aux équipements publics).`); }
    }
    // 2) promoteur : plusieurs projets par décision tant que les équipes le permettent
    let launched = 0;
    while (s.sites.length < capacity && dev && launched < 3) {
      const free = this.freeLots().filter(l => !s.sites.some(st => st.lot === l.id));
      if (!free.length) break;
      const housingFree = this.freeHomes().reduce((a, l) => a + BTYPES[l.b.type].cap - l.b.residents.length, 0);
      const pending = s.sites.filter(x => BTYPES[x.btype]?.cap).reduce((a, x) => a + BTYPES[x.btype].cap, 0);
      const demand = s.waitlist * 2.5 + this.vacantJobs();
      const unemployed = s.citizens.filter(c => c.adult && !c.retired && !c.job).length;
      const pendingJobs = s.sites.filter(x => BTYPES[x.btype]?.jobs).reduce((a, x) => a + BTYPES[x.btype].jobs, 0);
      const shops = s.lots.filter(l => l.b && ['shop', 'cafe'].includes(l.b.type) && l.b.state !== 'abandoned').length + s.sites.filter(x => ['shop', 'cafe'].includes(x.btype)).length;
      const lot = this.bestLot(free);
      if (depots.length < 1 + Math.floor(pop / 70) && !s.sites.some(x => x.btype === 'depot') && dev.cash > 300000) {
        this.startSite({ kind: 'building', lot: lot.id, btype: 'depot', budget: 400000, payer: dev.id, name: pick(['Constructions Leroy', 'BTP Mercier', 'Maçonnerie Girard', 'Bâti-Val', 'Gros Œuvre Bernard', 'Bâtisseurs du Val']) });
      } else if (pop / Math.max(1, shops) > 16 && dev.cash > 200000) {
        const type = Math.random() < 0.6 ? 'shop' : 'cafe';
        this.startSite({ kind: 'building', lot: lot.id, btype: type, budget: BTYPES[type].cost, payer: dev.id, name: type === 'shop' ? pick(SHOP_NAMES.filter(n => !s.companies.some(c => c.name === n))) || 'Commerce' : pick(CAFE_NAMES.filter(n => !s.companies.some(c => c.name === n))) || 'Café' });
      } else if (demand + 4 > housingFree + pending && dev.cash > 150000) {
        const r = Math.random();
        const type = pop < 35 ? (r < 0.25 ? 'apartment' : 'house') : pop < 110 ? (r < 0.65 ? 'apartment' : 'house') : (r < 0.45 ? 'tower' : r < 0.9 ? 'apartment' : 'house');
        if (BTYPES[type].cost > dev.cash) break;
        this.startSite({ kind: 'building', lot: lot.id, btype: type, budget: BTYPES[type].cost, payer: dev.id, name: type === 'tower' ? pick(HQ_NAMES) : '' });
      } else if (pop > 25 && s.waitlist + unemployed + 4 > this.vacantJobs() + pendingJobs && dev.cash > 600000) {
        const type = pop > 100 && Math.random() < 0.45 ? 'hq' : Math.random() < 0.6 ? 'office' : 'factory';
        this.startSite({ kind: 'building', lot: lot.id, btype: type, budget: BTYPES[type].cost, payer: dev.id, name: type === 'hq' ? pick(HQ_NAMES) : pick(OFFICE_NAMES) });
      } else break;
      launched++;
    }
  }
  bestLot(free) {
    // préfère les parcelles proches du centre
    return free.map(l => { const L = this.net.lots[l.id]; return { l, d: Math.hypot(L.cx, L.cz) + Math.random() * 30 }; }).sort((a, b) => a.d - b.d)[0].l;
  }
  pickRoadExtension() {
    const net = this.net; const s = this.s;
    const cand = [];
    for (const e of net.edges) {
      if (s.roads[e.id].stage >= 3 || net.nodes[e.a].ext || net.nodes[e.b].ext) continue;
      if (s.sites.some(x => x.edge === e.id)) continue;
      const touches = [e.a, e.b].some(n => net.adj[n].some(x => net.edges[x.edge].stage >= 3));
      if (!touches) continue;
      const A = net.nodes[e.a], B = net.nodes[e.b];
      cand.push({ e, d: Math.hypot((A.x + B.x) / 2, (A.z + B.z) / 2) + Math.random() * 40 });
    }
    cand.sort((a, b) => a.d - b.d);
    return cand[0]?.e;
  }

  startSite(o) {
    const s = this.s; const prog = PROGRAMS[o.btype];
    const site = { id: uid(), kind: o.kind, lot: o.lot ?? null, edge: o.edge ?? null, btype: o.btype, name: o.name || '', stage: 0, p: 0, stock: {}, need: { ...prog.mats[0] }, ordered: {}, budget: o.budget, spent: 0, payer: o.payer, company: null, started: s.time.min, excavatorOn: false, seed: randi(1, 1e9), paidStages: 0 };
    const depots = this.companiesOf('depot').sort((a, b) => s.sites.filter(x => x.company === a.id).length - s.sites.filter(x => x.company === b.id).length);
    site.company = depots[0]?.id;
    s.sites.push(site);
    if (site.kind === 'building') {
      s.lots[site.lot].b = { type: site.btype, state: 'site', seed: site.seed, residents: [], built: 0, name: site.name, company: null, site: site.id };
      const where = this.net.edges[this.net.lots[site.lot].edge].name;
      this.log(`Nouveau chantier : ${BTYPES[site.btype].label.toLowerCase()} ${site.name ? '« ' + site.name + ' » ' : ''}${where} (budget ${Math.round(site.budget / 1000)} k€), confié à ${this.company(site.company)?.name}.`, 'site');
      this.emit('buildingChanged', site.lot);
    } else {
      s.roads[site.edge].stage = 0;
      this.log(`La mairie lance la viabilisation de la ${this.net.edges[site.edge].name} (nouveau tronçon).`, 'site');
      this.emit('roadChanged', site.edge);
    }
    return site;
  }

  finishSite(site) {
    const s = this.s;
    s.sites = s.sites.filter(x => x !== site);
    if (site.kind === 'road') {
      s.roads[site.edge].stage = 3; this.net.edges[site.edge].stage = 3;
      this.log(`Le nouveau tronçon de la ${this.net.edges[site.edge].name} est ouvert à la circulation.`, 'good');
      this.emit('roadChanged', site.edge);
      return;
    }
    const b = s.lots[site.lot].b; b.state = 'built'; b.built = s.time.min; b.site = null;
    const label = BTYPES[site.btype].label;
    if (['shop', 'cafe', 'office', 'factory', 'depot', 'hq'].includes(site.btype)) {
      const jobs = BTYPES[site.btype].jobs; const name = site.name || label;
      const c = { id: uid(), type: site.btype, name, lot: site.lot, cash: 30000 + (site.btype === 'office' ? 60000 : 0), jobs, wage: randi(105, 150), employees: [], stock: site.btype === 'shop' ? { marchandises: 8 } : {}, open: true, debtDays: 0, revenue: 0, founded: s.time.min, vehicles: [] };
      s.companies.push(c); b.company = c.id; b.name = name;
      if (site.btype === 'depot') { this.addVehicle('excavator', c.id, site.lot, 0xf5c518); this.addVehicle('van', c.id, site.lot, 0xffffff); c.jobs = 7; }
      this.log(`Ouverture de « ${name} » : ${jobs} emplois créés.`, 'good');
      const dv = this.company(site.payer); if (dv && dv.type === 'developer') dv.cash += Math.round(site.budget * 1.2);
    } else { const dv = this.company(site.payer); if (dv) dv.cash += Math.round(site.budget * 1.25); this.log(`${label} terminé(e) ${this.net.edges[this.net.lots[site.lot].edge].name}. Logements disponibles : ${BTYPES[site.btype].cap}.`, 'good'); }
    this.emit('buildingChanged', site.lot);
  }

  // arrivée d'une nouvelle famille (appelée quand la voiture de déménagement arrive)
  settleFamily(lotId, ids) {
    const b = this.s.lots[lotId].b;
    for (const id of ids) { const c = this.citizen(id); if (c) { c.home = lotId; c.loc = lotId; c.state = 'home'; if (!b.residents.includes(id)) b.residents.push(id); } }
  }
}

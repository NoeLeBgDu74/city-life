// Progression hors ligne : simulation agrégée heure par heure (sans déplacements individuels)
import { PROGRAMS } from './city.js';
import { Construction } from './construction.js';
import { GAME_MIN_PER_SEC, WORK_START, WORK_END, pick } from './config.js';
import { Scheduler } from './timers.js';

export function offlineMinutes(savedAt) {
  const sec = (Date.now() - savedAt) / 1000;
  return Math.min(sec * GAME_MIN_PER_SEC, 14 * 1440);   // au plus 14 jours de jeu
}

export function fastForward(city, minutes) {
  const s = city.s;
  const before = { pop: city.residentsCount(), built: s.lots.filter(l => l.b && l.b.state === 'built').length, sites: s.sites.length, hist: s.history.length, cash: s.player.cash };
  const stubVeh = { agents: new Map(), drive: () => false, setCargo() { }, lotToWorld: () => ({ x: 0, z: 0, r: 0 }) };
  const cons = new Construction(city, city.net, stubVeh, new Scheduler());
  const leaving = (ev, ids) => { if (ev === 'familyLeaving') for (const id of ids) { const c = city.citizen(id); if (c) city.removeCitizen(c); } };
  city.on(leaving);
  const hours = Math.floor(minutes / 60);
  for (let k = 0; k < hours; k++) {
    s.time.min += 60;
    const min = s.time.min; const hour = Math.floor((min % 1440) / 60); const wd = new Date(Date.UTC(2027, 3, 6) + min * 60000).getUTCDay();
    city.hourly(min);
    if (hour === 0) {
      city.daily(min);
      // courses abstraites
      const F = s.fridges || (s.fridges = {}); const done = new Set();
      for (const c of s.citizens) {
        c.food = 80; c.energy = 80; c.fun = Math.max(40, c.fun ?? 70);
        if (!c.adult || done.has(c.family)) continue; done.add(c.family);
        const f = F[c.family] || (F[c.family] = { food: 10, shopper: null }); const n = s.citizens.filter(x => x.family === c.family).length;
        f.food = Math.max(0, f.food - n * 3);
        const shop = pick(s.companies.filter(x => x.open && x.type === 'shop'));
        if (f.food < n * 2 && shop && (shop.stock.marchandises || 0) > 0) { const p = n * 5, price = Math.round(p * 5.5); if (c.cash > price) { c.cash -= price; shop.cash += price; shop.revenue += price; f.food += p; shop.stock.marchandises = Math.max(0, shop.stock.marchandises - p / 12); } }
      }
    }
    if (hour % 3 === 0) city.planner(min);
    // chantiers
    const working = wd !== 0 && hour >= WORK_START && hour < WORK_END;
    const yard = city.companiesOf('yard')[0];
    for (const site of [...s.sites]) {
      const prog = PROGRAMS[site.btype]; const need = prog.mats[site.stage] || {};
      for (const m in need) while ((site.stock[m] || 0) < need[m] && yard) {
        if ((yard.stock[m] || 0) <= 0) { yard.stock[m] = (yard.stock[m] || 0) + 4; yard.cash -= Math.round(s.market[m] * 0.62 * 4); }
        yard.stock[m]--; site.stock[m] = (site.stock[m] || 0) + 1; city.pay(city.company(site.company), yard, Math.round(s.market[m]));
      }
      site.excavatorOn = true; site.ordered = {};
      if (!working) continue;
      const depot = city.company(site.company);
      const nSites = s.sites.filter(x => x.company === site.company).length;
      const workers = depot ? depot.employees.length / Math.max(1, nSites) : 0;
      site.p = Math.min(1, site.p + workers * 3.5 / prog.work[site.stage]);
      if (site.p >= 0.999) { site.excavatorOn = false; site.excavatorComing = null; cons.nextStage(site); }
    }
    // installations de nouvelles familles
    const homes = city.freeHomes();
    if (s.waitlist > 0 && homes.length && hour > 8 && hour < 19) {
      const ids = city.createFamily(homes[0].id, min, false); s.waitlist--;
      city.log(`La famille ${city.citizen(ids[0]).last} s'installe à Valbourg.`, 'good');
    }
    for (const shop of s.companies.filter(x => x.open && x.type === 'shop')) if ((shop.stock.marchandises || 0) < 5) { shop.stock.marchandises += 12; shop.cash -= 360; }
  }
  city.listeners = city.listeners.filter(f => f !== leaving);
  // tout le monde se trouve à un endroit cohérent
  const h = (s.time.min % 1440) / 60;
  for (const c of s.citizens) { c.state = 'home'; c.loc = c.home; c.site = null; c.nextAct = 0; }
  for (const v of s.vehicles) { v.busy = false; if (v.street) continue; if (v.lot == null || v.lot < 0) { if (v.owner === 'ext') v.lot = -1; else { const co = typeof v.owner === 'number' ? city.company(v.owner) : null; v.lot = co ? co.lot : (s.citizens.find(c => c.car === v.id)?.home ?? s.player.home); } } }
  for (const yard of city.companiesOf('yard')) yard.restocking = false;
  for (const shop of s.companies) { shop.restock = false; shop.playerRestock = false; }
  return { hours, popDelta: city.residentsCount() - before.pop, builtDelta: s.lots.filter(l => l.b && l.b.state === 'built').length - before.built, news: s.history.slice(0, Math.max(0, s.history.length - before.hist)).slice(0, 8) };
}

// après chargement d'une sauvegarde : remet à zéro ce qui était « en vol »
export function normalizeLoaded(city) {
  const s = city.s;
  for (const site of s.sites) { site.ordered = {}; site.excavatorOn = false; site.excavatorComing = null; }
  for (const f of Object.values(s.fridges || {})) f.shopper = null;
  for (const c of s.citizens) { if (c.bags) { const f = (s.fridges || {})[c.family]; if (f) f.food += c.bags; c.bags = 0; } if (['travel', 'taxi', 'ride'].includes(c.state)) { c.state = 'home'; c.loc = c.home; } if (c.state === 'away' && c.home != null) { c.state = 'home'; c.loc = c.home; } c.nextAct = 0; }
  for (const v of s.vehicles) { v.busy = false; if (!v.street && (v.lot == null || v.lot < 0)) { if (v.owner === 'ext') v.lot = -1; else { const co = typeof v.owner === 'number' ? city.company(v.owner) : null; v.lot = co ? co.lot : (s.citizens.find(c => c.car === v.id)?.home ?? s.player.home); } } }
  for (const co of s.companies) { co.restocking = false; co.restock = false; co.playerRestock = false; }
  for (const l of s.lots) if (l.b) l.b.residents = l.b.residents.filter(id => s.citizens.some(c => c.id === id));
}

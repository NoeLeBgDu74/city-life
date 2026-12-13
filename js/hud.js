// Interface : HUD, mini-carte, notifications, panneau de statistiques, inspecteur de chantier
import { BTYPES } from './models.js';
import { PROGRAMS, MATERIALS } from './city.js';
import { SPEEDS, BLOCK, N, nodeX, nodeZ } from './config.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString('fr-FR');
const TYPE_COL = { house: '#d9b99b', apartment: '#c9a27e', shop: '#5fbf8f', cafe: '#e07a5f', depot: '#f2c14e', yard: '#e09f3e', garage: '#7fa7d9', townhall: '#a78bfa', office: '#8ecae6', factory: '#9aa5b1' };

export class HUD {
  constructor(game) {
    this.g = game; this.t = 0; this.mm = $('minimap').getContext('2d');
    this.newsEl = $('news'); this.toastEl = $('toasts');
    game.city.on((ev, d) => { if (ev === 'news') this.news(d.text, d.kind); });
    $('statsClose').onclick = () => this.closeStats();
    document.querySelectorAll('#statsTabs button').forEach(b => b.onclick = () => { this.tab = b.dataset.tab; this.renderStats(); });
    this.tab = 'ville';
    document.querySelectorAll('#speedBar button').forEach(b => b.onclick = () => game.setSpeed(+b.dataset.i));
  }
  news(text, kind) {
    const d = document.createElement('div'); d.className = 'newsItem ' + (kind || ''); d.innerHTML = `<span>${this.g.clock.label().time}</span>${text}`;
    this.newsEl.prepend(d); while (this.newsEl.children.length > 5) this.newsEl.lastChild.remove();
    setTimeout(() => d.classList.add('fade'), 9000); setTimeout(() => d.remove(), 10500);
  }
  toast(text, kind) {
    const d = document.createElement('div'); d.className = 'toast ' + (kind || ''); d.textContent = text; this.toastEl.append(d);
    setTimeout(() => d.classList.add('fade'), 3800); setTimeout(() => d.remove(), 4400);
  }
  update(dt) {
    const g = this.g; const p = g.city.s.player;
    for (const t of g.jobs.toasts.splice(0)) this.toast(t.text, t.kind);
    this.t += dt; if (this.t < 0.2) { this.drawMinimap(); return; } this.t = 0;
    const L = g.clock.label();
    $('clockTime').textContent = L.time; $('clockDate').textContent = L.date;
    $('weather').textContent = `${g.weather.v.icon} ${g.weather.v.label} · ${g.weather.temp(g.clock)}°C · ${g.clock.season}`;
    $('money').textContent = fmt(p.cash) + ' €';
    $('needFood').style.width = p.needs.food + '%'; $('needEnergy').style.width = p.needs.energy + '%';
    $('needFood').parentElement.classList.toggle('low', p.needs.food < 20); $('needEnergy').parentElement.classList.toggle('low', p.needs.energy < 20);
    $('pname').textContent = p.name; $('plevel').textContent = `Niv. ${1 + Math.floor(Math.sqrt(p.xp / 40))} · Réputation ${Math.round(p.rep)}`;
    document.querySelectorAll('#speedBar button').forEach(b => b.classList.toggle('on', +b.dataset.i === g.city.s.time.speedIdx && !g.paused));
    $('pauseBtn').classList.toggle('on', g.paused);
    // mission
    const j = g.jobs; let mt = '';
    if (j.duty === 'taxi') mt = j.fare ? (j.fare.stage === 'pickup' ? `🚕 Récupérer ${j.fare.c.first} ${j.fare.c.last}` : `🚕 Conduire ${j.fare.c.first} à destination`) : '🚕 En service — attente d\'un client…';
    else if (j.duty === 'truck') { const m = j.mission; mt = !m ? '🚚 Aucune commande' : m.kind === 'site' ? `🚚 ${m.stage === 'load' ? 'Chargement' : m.stage === 'go' ? 'Livrer' : 'Déchargement'} : ${MATERIALS[m.order.mat]}` : m.kind === 'shop' ? `🚚 Réassort : ${m.shop.name}` : '🚚 Ramener le camion au négoce'; }
    else mt = 'Libre — trouvez un métier : taxis au Garage Central, camions au Négoce.';
    if (j.marker && g.player) { const d = Math.hypot(j.marker.x - g.player.pos.x, j.marker.z - g.player.pos.z); mt += ` <b>${d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(1) + ' km'}</b>`; }
    $('mission').innerHTML = mt;
    $('prompt').textContent = g.player?.prompt || ''; $('prompt').style.display = g.player?.prompt ? 'block' : 'none';
    const pr = j.progress; $('progress').style.display = pr ? 'block' : 'none'; if (pr) { $('progressLbl').textContent = pr.label; $('progressBar').style.width = Math.min(100, pr.p * 100) + '%'; }
    // compteur de vitesse
    const car = g.player?.car;
    $('speedo').style.display = car ? 'block' : 'none';
    if (car) { $('kmh').textContent = Math.round(g.player.speedKmh); $('fuel').style.width = car.v.fuel * 100 + '%'; $('vehName').textContent = j.vehLabel(car); }
    this.siteInspector();
    $('sleepOverlay').style.opacity = j.sleeping ? 0.85 : 0;
    if (this.open) this.renderStatsLive();
  }
  siteInspector() {
    const g = this.g; const el = $('siteInfo');
    const p = g.spectate ? g.spectatePos() : g.player?.pos; if (!p) return;
    let best = null, bd = 34;
    for (const site of g.city.s.sites) {
      let x, z;
      if (site.kind === 'building') { const L = g.net.lots[site.lot]; x = L.cx; z = L.cz; } else { const pl = g.cons.place(site); if (!pl) continue; x = pl.center.x; z = pl.center.z; }
      const d = Math.hypot(x - p.x, z - p.z); if (d < bd) { bd = d; best = site; }
    }
    if (!best) { el.style.display = 'none'; return; }
    el.style.display = 'block'; el.innerHTML = this.siteHTML(best);
  }
  siteHTML(site) {
    const g = this.g; const prog = PROGRAMS[site.btype];
    const where = site.kind === 'road' ? g.net.edges[site.edge].name : g.net.edges[g.net.lots[site.lot].edge].name;
    const total = (site.stage + site.p) / prog.stages.length;
    const need = prog.mats[site.stage] || {};
    const mats = Object.keys(need).map(m => `<span class="mat ${(site.stock[m] || 0) >= need[m] ? 'ok' : ''}">${MATERIALS[m]} ${site.stock[m] || 0}/${need[m]}</span>`).join('');
    const steps = prog.stages.map((s, i) => `<li class="${i < site.stage ? 'done' : i === site.stage ? 'cur' : ''}">${s}${i === site.stage ? ` · ${Math.round(site.p * 100)} %` : ''}</li>`).join('');
    return `<h4>🏗️ ${site.kind === 'road' ? 'Chantier routier' : BTYPES[site.btype].label}${site.name ? ' « ' + site.name + ' »' : ''}</h4>
      <div class="sub">${where} · ${g.city.company(site.company)?.name || '—'}</div>
      <div class="bar"><i style="width:${total * 100}%"></i></div>
      <ul class="steps">${steps}</ul>
      <div class="mats">${mats || '<span class="mat ok">Aucun matériau requis</span>'}</div>
      <div class="sub">👷 ${site.workers || 0} ouvrier(s) présent(s) · budget ${fmt(site.budget)} € · payé ${fmt(site.spent)} €</div>
      ${site.blocked ? `<div class="warn">⏳ ${site.blocked}</div>` : ''}`;
  }

  drawMinimap() {
    const g = this.g; const ctx = this.mm; const W = 230, H = 230; const sc = 0.55;
    const c = g.spectate ? g.spectatePos() : g.player?.pos; if (!c) return;
    ctx.clearRect(0, 0, W, H);
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(sc, sc); ctx.translate(-c.x, -c.z);
    ctx.fillStyle = '#26332a'; ctx.fillRect(c.x - 300, c.z - 300, 600, 600);
    // îlots
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) if (g.world.blockUrban(i, j).some(Boolean)) { ctx.fillStyle = '#39443c'; ctx.fillRect(nodeX(i) + 6, nodeZ(j) + 6, BLOCK - 12, BLOCK - 12); }
    // routes
    ctx.lineCap = 'round';
    for (const e of g.net.edges) {
      const A = g.net.nodes[e.a], B = g.net.nodes[e.b];
      const site = g.city.s.sites.find(s => s.edge === e.id);
      if (e.stage >= 3) { ctx.strokeStyle = '#9aa3ad'; ctx.lineWidth = 11; ctx.setLineDash([]); }
      else if (site) { ctx.strokeStyle = '#f08a24'; ctx.lineWidth = 8; ctx.setLineDash([8, 6]); }
      else { ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 4; ctx.setLineDash([4, 8]); }
      ctx.beginPath(); ctx.moveTo(A.x, A.z); ctx.lineTo(B.x, B.z); ctx.stroke();
    }
    ctx.setLineDash([]);
    // bâtiments
    for (const l of g.city.s.lots) {
      if (!l.b) continue; const L = g.net.lots[l.id];
      ctx.fillStyle = l.b.state === 'site' ? '#f08a24' : l.b.state === 'abandoned' ? '#5a5a5a' : (TYPE_COL[l.b.type] || '#ccc');
      ctx.fillRect(L.cx - 7, L.cz - 7, 14, 14);
      if (l.b.player) { ctx.strokeStyle = '#38e1ff'; ctx.lineWidth = 2.5; ctx.strokeRect(L.cx - 8, L.cz - 8, 16, 16); }
    }
    // véhicules
    for (const a of g.veh.agents.values()) {
      if (a.mode === 'away' || a.mode === 'player') continue;
      ctx.fillStyle = a.v.type === 'taxi' ? '#ffd23f' : a.big ? '#ff9f43' : '#e8eef5';
      ctx.beginPath(); ctx.arc(a.x, a.z, a.big ? 3.2 : 2.4, 0, 7); ctx.fill();
    }
    // piétons
    ctx.fillStyle = '#7ee08a';
    for (const a of g.people.agents.values()) if (a.mode === 'walk') { ctx.fillRect(a.x - 1.2, a.z - 1.2, 2.4, 2.4); }
    // balise
    const m = g.jobs.marker;
    if (m) { ctx.strokeStyle = '#38e1ff'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(m.x, m.z, 9 + Math.sin(performance.now() / 200) * 2, 0, 7); ctx.stroke(); }
    ctx.restore();
    if (m) { // flèche en bord de carte si la balise est loin
      const dx = (m.x - c.x) * sc, dz = (m.z - c.z) * sc;
      if (Math.abs(dx) > W / 2 - 6 || Math.abs(dz) > H / 2 - 6) { const a = Math.atan2(dz, dx); ctx.fillStyle = '#38e1ff'; ctx.beginPath(); const r = W / 2 - 10; ctx.arc(W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r, 6, 0, 7); ctx.fill(); }
    }
    // joueur
    const h = g.player ? g.player.h : 0;
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(-h + Math.PI);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#0b1320'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(6, 7); ctx.lineTo(0, 4); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.font = '600 11px Inter, Segoe UI'; ctx.fillText('N', W / 2 - 3, 13);
  }

  // ---------- panneau ville ----------
  openStats() { this.open = true; this.g.player.uiOpen = true; document.exitPointerLock?.(); $('stats').classList.add('show'); this.renderStats(); }
  closeStats() { this.open = false; this.g.player.uiOpen = false; $('stats').classList.remove('show'); }
  toggleStats() { this.open ? this.closeStats() : this.openStats(); }
  renderStatsLive() { this.liveT = (this.liveT || 0) + 1; if (this.liveT % 5 === 0) this.renderStats(); }
  renderStats() {
    const g = this.g; const s = g.city.s; const c = g.city; const body = $('statsBody');
    document.querySelectorAll('#statsTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === this.tab));
    const pop = c.residentsCount();
    const built = s.lots.filter(l => l.b && l.b.state === 'built');
    const unemployed = s.citizens.filter(x => x.adult && !x.retired && !x.job).length;
    const adults = s.citizens.filter(x => x.adult && !x.retired).length;
    const comps = s.companies.filter(x => x.open && x.type !== 'developer');
    if (this.tab === 'ville') {
      const first = s.stats[0], last = s.stats[s.stats.length - 1];
      body.innerHTML = `
      <div class="kpis">
        ${[['Population', pop], ['Bâtiments', built.length], ['Entreprises', comps.length], ['Véhicules', s.vehicles.length], ['Chantiers', s.sites.length], ['Logements libres', c.freeHomes().reduce((a, l) => a + BTYPES[l.b.type].cap - l.b.residents.length, 0)], ['Emplois vacants', c.vacantJobs()], ['Chômage', adults ? Math.round(unemployed / adults * 100) + ' %' : '—'], ['Candidats à l\'installation', s.waitlist], ['Budget mairie', fmt(c.companiesOf('townhall')[0]?.cash || 0) + ' €'], ['Trésorerie promoteur', fmt(c.companiesOf('developer')[0]?.cash || 0) + ' €'], ['Jour', g.clock.day + 1]].map(([k, v]) => `<div class="kpi"><b>${v}</b><span>${k}</span></div>`).join('')}
      </div>
      <h3>Évolution</h3><canvas id="chart" width="760" height="190"></canvas>
      <div class="legend"><i style="background:#38e1ff"></i>Population <i style="background:#f2c14e"></i>Activité économique (€/jour) <i style="background:#7ee08a"></i>Bâtiments</div>
      <h3>Prix des matériaux (négoce)</h3><div class="mats">${Object.keys(MATERIALS).filter(m => m !== 'marchandises').map(m => `<span class="mat">${MATERIALS[m]} ${fmt(s.market[m])} €</span>`).join('')}</div>`;
      this.drawChart();
    } else if (this.tab === 'chantiers') {
      body.innerHTML = s.sites.length ? s.sites.map(st => `<div class="card">${this.siteHTML(st)}<button class="obs" data-site="${st.id}">👁 Observer ce chantier</button></div>`).join('') : '<p class="muted">Aucun chantier en cours. Le promoteur et la mairie évaluent la demande en continu.</p>';
      body.querySelectorAll('[data-site]').forEach(b => b.onclick = () => { g.startSpectate({ site: +b.dataset.site }); this.closeStats(); });
    } else if (this.tab === 'entreprises') {
      body.innerHTML = `<table><tr><th>Entreprise</th><th>Secteur</th><th>Employés</th><th>Trésorerie</th><th>État</th></tr>${s.companies.filter(x => x.type !== 'developer').map(co => `<tr class="${co.open ? '' : 'closed'}"><td>${co.name}</td><td>${BTYPES[co.type]?.label || co.type}</td><td>${co.employees.length}/${co.jobs}</td><td>${fmt(co.cash)} €</td><td>${co.open ? (co.debtDays > 0 ? '⚠️ difficultés' : '✅ active') : '❌ fermée'}</td></tr>`).join('')}</table>
      <h3>Stocks du négoce</h3><div class="mats">${Object.entries(c.companiesOf('yard')[0]?.stock || {}).map(([m, q]) => `<span class="mat">${MATERIALS[m]} : ${q}</span>`).join('')}</div>`;
    } else if (this.tab === 'habitants') {
      const rows = s.citizens.slice().sort((a, b) => a.last.localeCompare(b.last)).map(x => {
        const job = x.job ? c.company(x.job)?.name : (x.retired ? 'Retraité(e)' : x.adult ? 'Sans emploi' : 'Enfant');
        const ACT = { sleep: '😴 dort', reveil: '☀️ se réveille', repas: '🍽️ mange', courses: '🛒 fait les courses', cafe: '☕ au café', visite: '👋 chez des amis', promenade: '🚶 se promène', jogging: '🏃 fait son jogging', jardin: '🌱 jardine', repos: '🪑 se repose au jardin', joue: '⚽ joue dehors', tele: '📺 regarde la télé', menage: '🧹 fait le ménage', lecture: '📖 lit', maison: '🏠 chez soi' };
        const st0 = { home: '🏠 chez soi', work: '💼 au travail', site: '🏗️ sur chantier', shop: '🛒 en courses', leisure: '☕ sortie', travel: x.mode === 'car' ? '🚗 en voiture' : '🚶 à pied', away: '🛣️ en route', taxi: '🚕 attend un taxi', ride: '🚕 en taxi' }[x.state] || x.state;
        const st = x.bags && x.state === 'travel' ? '🛍️ rentre avec les courses' : (['home', 'leisure', 'shop'].includes(x.state) && ACT[x.act]) ? ACT[x.act] : st0;
        const age = Math.floor(x.age + (s.time.min - x.born) / (1440 * 28));
        return `<tr><td>${x.first} ${x.last}</td><td>${age} ans</td><td>${job}</td><td>${st}</td><td>${fmt(x.cash)} €</td><td><button class="obs" data-cit="${x.id}">👁</button></td></tr>`;
      }).join('');
      body.innerHTML = `<p class="muted">Cliquez sur 👁 pour suivre la vie d'un habitant.</p><table><tr><th>Nom</th><th>Âge</th><th>Emploi</th><th>Activité</th><th>Épargne</th><th></th></tr>${rows}</table>`;
      body.querySelectorAll('[data-cit]').forEach(b => b.onclick = () => { g.startSpectate({ cit: +b.dataset.cit }); this.closeStats(); });
    } else if (this.tab === 'histoire') {
      body.innerHTML = `<div class="hist">${s.history.map(h => `<div class="${h.kind}"><span>${g.clock.shortDate(h.min)} ${String(Math.floor((h.min % 1440) / 60)).padStart(2, '0')}h</span>${h.text}</div>`).join('')}</div>`;
    } else if (this.tab === 'joueur') {
      const p = s.player;
      body.innerHTML = `<div class="kpis">${[['Argent', fmt(p.cash) + ' €'], ['Gagné au total', fmt(p.earned) + ' €'], ['Missions', p.jobsDone], ['Expérience', p.xp + ' XP'], ['Réputation', Math.round(p.rep) + '/100'], ['Permis', p.permits.join(', ')]].map(([k, v]) => `<div class="kpi"><b>${v}</b><span>${k}</span></div>`).join('')}</div>
      <h3>Compétences</h3><div class="mats">${Object.entries(p.skills).map(([k, v]) => `<span class="mat">${k} ${v.toFixed(1)}</span>`).join('')}</div>
      <h3>Inventaire</h3><div class="mats">${p.inventory.map(i => `<span class="mat">${i.id} × ${i.n}</span>`).join('') || '—'}</div>
      <h3>Métiers</h3><ul class="jobs"><li>🚕 <b>Chauffeur de taxi</b> — prenez un taxi au Garage Central, récupérez les habitants qui vous appellent.</li><li>🚚 <b>Chauffeur routier</b> — prenez un camion plateau au Négoce : livrez les matériaux qu'attendent les chantiers, ou réapprovisionnez les commerces.</li><li>🚜 <b>Conducteur d'engins</b> — obtenez le CACES à la mairie (450 €) pour conduire la pelleteuse (R : creuser).</li><li>🔧 <b>Mécanicien</b>, 🚌 <b>conducteur de bus</b>, 🚆 <b>train</b> — prévus dans les prochaines étapes.</li></ul>`;
    }
  }
  drawChart() {
    const cv = $('chart'); if (!cv) return; const ctx = cv.getContext('2d'); const st = this.g.city.s.stats; const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H); ctx.strokeStyle = 'rgba(255,255,255,.08)';
    for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.moveTo(0, H * k / 4); ctx.lineTo(W, H * k / 4); ctx.stroke(); }
    if (st.length < 2) { ctx.fillStyle = '#8a97a8'; ctx.font = '13px Segoe UI'; ctx.fillText('Les courbes apparaîtront après quelques jours de jeu.', 20, H / 2); return; }
    const line = (key, col) => { const mx = Math.max(...st.map(s => s[key])) || 1; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); st.forEach((s, i) => { const x = i / (st.length - 1) * W, y = H - 8 - (s[key] / mx) * (H - 20); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); };
    line('gdp', '#f2c14e'); line('buildings', '#7ee08a'); line('pop', '#38e1ff');
  }
}

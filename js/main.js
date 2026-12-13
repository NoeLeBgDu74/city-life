// CITY LIFE — point d'entrée : menus, création des systèmes, boucle de jeu
import * as THREE from 'three';
import { initTextures } from './textures.js';
import { initSharedMaterials, randomLook } from './models.js';
import { createLayout } from './roads.js';
import { City } from './city.js';
import { Clock, Weather } from './time.js';
import { World } from './world.js';
import { TrafficLights, VehicleSystem } from './vehicles.js';
import { Construction } from './construction.js';
import { People } from './people.js';
import { Player, keys } from './player.js';
import { Jobs } from './jobs.js';
import { HUD } from './hud.js';
import { Scheduler } from './timers.js';
import { saveGame, loadGame, deleteGame } from './save.js';
import { fastForward, offlineMinutes, normalizeLoaded } from './simulation.js';
import { SPEEDS, GAME_MIN_PER_SEC, setUid, getUid } from './config.js';

const $ = (id) => document.getElementById(id);
const SLOT = new URLSearchParams(location.search).get('slot') || 'slot1';

class Game {
  async start(state, offlineReport) {
    initTextures(); initSharedMaterials();
    this.net = createLayout();
    if (state) { setUid(state.uid || 1); state.roads.forEach((r, i) => { if (this.net.edges[i]) this.net.edges[i].stage = r.stage; }); }
    const fresh = !state;
    if (fresh) state = City.newState(this.net, this.newPlayer);
    this.city = new City(this.net, state);
    if (fresh) this.city.seedVillage(); else normalizeLoaded(this.city);
    let report = null;
    if (!fresh) { const mins = offlineMinutes(state.savedAt); if (mins > 60) report = fastForward(this.city, mins); }
    this.clock = new Clock(state.time); this.weather = new Weather(state.weather);
    this.sched = new Scheduler(); this.sched.now = state.time.min;
    this.world = new World($('game'), this.net, this.city);
    this.lights = new TrafficLights(this.net, this.world.scene);
    this.world.onRoads = () => this.lights.rebuild();
    this.veh = new VehicleSystem(this.net, this.city, this.world.scene, this.lights);
    for (const v of state.vehicles) this.veh.ensureAgent(v);
    this.city.on((ev, v) => { if (ev === 'vehicleAdded') this.veh.ensureAgent(v); if (ev === 'vehicleRemoved') this.veh.removeAgent(v.id); });
    this.cons = new Construction(this.city, this.net, this.veh, this.sched);
    this.people = new People(this.city, this.net, this.veh, this.cons, this.world.scene, this.sched);
    this.player = new Player(this.world, this.city, this.veh, this.net);
    this.people.world = this.world;
    this.jobs = new Jobs(this.city, this.net, this.veh, this.people, this.cons, this.world, this.sched);
    this.jobs.player = this.player; this.player.jobs = this.jobs;
    this.hud = new HUD(this); this.jobs.ui = this.hud;
    this.paused = false; this.lastHour = Math.floor(state.time.min / 60); this.lastDay = Math.floor(state.time.min / 1440); this.nextPlan = state.time.min + 5;
    this.t = 0; this.saveT = 0; this.fpsT = 0; this.frames = 0;
    // le joueur commence chez lui, prêt à sortir
    this.bindKeys();
    $('menu').style.display = 'none'; $('loading').style.display = 'none'; $('hud').style.display = 'block';
    if (report) this.showReport(report);
    else if (fresh) setTimeout(() => this.hud.toast('Bienvenue à Valbourg ! Clic maintenu + glisser = regarder · H = aide', 'job'), 800);
    this.loop = this.loop.bind(this); this.last = performance.now(); requestAnimationFrame(this.loop);
    addEventListener('beforeunload', () => this.save());
    window.game = this;
  }
  showReport(r) {
    const el = $('report');
    el.innerHTML = `<h2>Pendant votre absence…</h2><p>${Math.round(r.hours / 24 * 10) / 10} jour(s) se sont écoulés à Valbourg.</p>
      <div class="kpis"><div class="kpi"><b>${r.popDelta >= 0 ? '+' : ''}${r.popDelta}</b><span>habitants</span></div><div class="kpi"><b>+${r.builtDelta}</b><span>bâtiments achevés</span></div></div>
      <div class="hist">${r.news.map(n => `<div class="${n.kind}">${n.text}</div>`).join('')}</div><button id="reportOk">Reprendre</button>`;
    el.style.display = 'block'; $('reportOk').onclick = () => el.style.display = 'none';
  }
  setSpeed(i) { this.city.s.time.speedIdx = i; this.paused = false; }
  bindKeys() {
    addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      if (e.code === 'Tab') this.hud.toggleStats();
      if (e.code === 'KeyH') $('help').classList.toggle('show');
      if (e.code === 'KeyP') this.paused = !this.paused;
      if (e.code.startsWith('Digit')) { const n = +e.code.slice(5); if (n >= 1 && n <= 5) this.setSpeed(n - 1); }
      if (e.code === 'Escape') { if (this.spectate) this.stopSpectate(); else if (this.hud.open) this.hud.closeStats(); else this.togglePause(); }
      if (e.code === 'KeyM') this.hud.openStats();
      if (e.code === 'F5') { e.preventDefault(); this.save().then(() => this.hud.toast('Partie sauvegardée.')); }
    });
    $('pauseBtn').onclick = () => this.paused = !this.paused;
    $('btnResume').onclick = () => this.togglePause();
    $('btnSave').onclick = () => this.save().then(() => this.hud.toast('Partie sauvegardée.'));
    $('btnQuality').onclick = () => { const q = ['haute', 'moyenne', 'basse']; const n = q[(q.indexOf(this.world.quality) + 1) % 3]; this.world.setQuality(n); $('btnQuality').textContent = 'Qualité graphique : ' + n; };
    $('btnQuit').onclick = () => this.save().then(() => location.reload());
  }
  togglePause() { const p = $('pauseMenu'); const show = p.style.display !== 'flex'; p.style.display = show ? 'flex' : 'none'; this.menuPaused = show; this.player.uiOpen = show; if (show) document.exitPointerLock?.(); }
  async save() { if (!this.city) return; this.city.s.uid = getUid(); this.city.s.time.min = this.clock.min; return saveGame(SLOT, this.city.s); }

  // ---------- spectateur : suivre un habitant ou un chantier ----------
  startSpectate(t) { this.spectate = t; this.specYaw = 0.8; $('specBar').style.display = 'flex'; this.updateSpecLabel(); }
  stopSpectate() { this.spectate = null; $('specBar').style.display = 'none'; }
  spectatePos() {
    const t = this.spectate; const s = this.city.s;
    if (t.site) { const site = s.sites.find(x => x.id === t.site); if (!site) { this.stopSpectate(); return this.player.pos; } if (site.kind === 'building') { const L = this.net.lots[site.lot]; return { x: L.cx, z: L.cz, y: 4 }; } const pl = this.cons.place(site); return { x: pl.center.x, z: pl.center.z, y: 2 }; }
    const c = this.city.citizen(t.cit); if (!c) { this.stopSpectate(); return this.player.pos; }
    const a = this.people.agents.get(c.id);
    if (c.state === 'travel' && c.mode === 'car' && c.car) { const v = this.veh.agents.get(c.car); if (v) return { x: v.x, z: v.z, y: 1.5 }; }
    if (a && (a.mode === 'walk' || a.mode === 'work' || a.mode === 'wait' || (a.mesh && a.mesh.visible))) return { x: a.x, z: a.z, y: 1.5 };
    const lot = c.loc >= 0 ? c.loc : c.home; const L = this.net.lots[lot]; return L ? { x: L.cx, z: L.cz, y: 3 } : this.player.pos;
  }
  updateSpecLabel() {
    const t = this.spectate; if (!t) return; let txt = '';
    if (t.site) { const site = this.city.s.sites.find(x => x.id === t.site); txt = site ? `Chantier : ${this.hud.siteHTML(site).match(/<h4>(.*?)<\/h4>/)[1]}` : ''; }
    else { const c = this.city.citizen(t.cit); if (c) { const ACT = { sleep: 'dort', reveil: 'se réveille', repas: 'mange', courses: 'fait les courses', cafe: 'boit un café', visite: 'rend visite à des amis', promenade: 'se promène', jogging: 'fait son jogging', jardin: 'jardine', repos: 'se repose au jardin', joue: 'joue dehors', tele: 'regarde la télé', menage: 'fait le ménage', lecture: 'lit un livre', maison: 'est chez lui/elle' };
      const st = c.bags && c.state === 'travel' ? 'rentre avec ses sacs de courses' : (['home', 'leisure', 'shop'].includes(c.state) && ACT[c.act]) ? ACT[c.act] : { home: 'est chez lui/elle', work: 'travaille', site: 'travaille sur un chantier', shop: 'fait des courses', leisure: 'se promène', travel: c.mode === 'car' ? 'roule en voiture' : 'marche', away: 'est sur la route', taxi: 'attend un taxi', ride: 'est en taxi' }[c.state]; txt = `👁 ${c.first} ${c.last} ${st}${c.job ? ' · ' + this.city.company(c.job)?.name : ''}`; } }
    $('specLabel').textContent = txt;
  }

  loop(now) {
    requestAnimationFrame(this.loop);
    try { this.frame(now); } catch (e) { if (!this._errT || now - this._errT > 5000) { this._errT = now; console.error('CITY LIFE frame error', e); } }
  }
  frame(now) {
    const dt = Math.max(0, Math.min(0.1, (now - this.last) / 1000)); this.last = now;
    const st = this.city.s;
    const running = !this.paused && !this.menuPaused;
    let speed = SPEEDS[st.time.speedIdx];
    if (this.jobs.sleeping) speed = 120;
    const simDt = running ? dt * speed : 0;
    const dMin = simDt * GAME_MIN_PER_SEC;
    if (running) {
      st.time.min += dMin;
      this.sched.update(st.time.min);
      const h = Math.floor(st.time.min / 60), d = Math.floor(st.time.min / 1440);
      if (h !== this.lastHour) { this.lastHour = h; this.city.hourly(st.time.min); this.people.hourly(this.clock); }
      if (d !== this.lastDay) { this.lastDay = d; this.city.daily(st.time.min); this.hud.toast(`Nouveau jour : ${this.clock.label().date}`); }
      if (st.time.min >= this.nextPlan) { this.nextPlan = st.time.min + 120; this.city.planner(st.time.min); }
      // sous-pas pour la circulation
      const n = Math.max(1, Math.ceil(simDt / 0.1)); const sub = simDt / n;
      this.veh.playerPos = { x: this.player.pos.x, z: this.player.pos.z, inVehicle: this.player.mode === 'drive' || !!this.player.interior };
      for (let k = 0; k < n; k++) { this.veh.update(sub, st.time.min); this.lights.update(sub); }
      this.people.update(simDt, dMin, this.clock);
      this.cons.update(dMin, this.clock);
      this.weather.update(dMin, st.time.min, this.clock.season);
    }
    this.jobs.update(running ? dt : 0, dMin, this.clock);
    this.player.noCam = !!this.spectate;
    if (!this.menuPaused) this.player.update(dt, this.clock);
    // caméra spectateur
    if (this.spectate) {
      const p = this.spectatePos(); this.specYaw += dt * 0.12;
      const site = this.spectate.site && this.city.s.sites.find(x => x.id === this.spectate.site);
      const vh = site && site.kind === 'building' ? (this.world.views.get(site.lot)?.userData.H || 10) : 6;
      const d = (this.spectate.site ? 45 + vh * 0.8 : 14) * (this.player.dist / 7), cam = this.world.camera;   // molette = zoom
      const want = new THREE.Vector3(p.x + Math.sin(this.specYaw) * d, (p.y || 1.5) + (this.spectate.site ? vh * 0.6 + d * 0.6 : d * 0.55), p.z + Math.cos(this.specYaw) * d);
      if (!this.spectate.site) want.y = Math.max(want.y, (p.y || 0) + 6);   // jamais dans le plafond d'un magasin
      cam.position.lerp(want, Math.min(1, dt * 3)); cam.lookAt(p.x, (p.y || 1.5) + (this.spectate.site ? vh * 0.35 : 0), p.z);
      if ((this.specLabT = (this.specLabT || 0) + dt) > 0.5) { this.specLabT = 0; this.updateSpecLabel(); }
    }
    const focus = this.spectate ? new THREE.Vector3(this.spectatePos().x, 0, this.spectatePos().z) : this.player.interior ? new THREE.Vector3(4000, 0, 4000) : this.player.pos.clone();
    this.t += dt;
    this.world.updateAtmosphere(this.clock, this.weather, dt * Math.max(1, speed / 4), focus);
    this.world.update(dt, st.time.min * 4, this.clock);
    const adt = running ? dt * Math.min(speed, 4) : 0;   // animations : vitesse plafonnée pour rester lisibles
    this.veh.render(simDt, this.world.camera.position, st.time.min * 4, adt);
    this.people.render(dt, this.world.camera.position, this.clock, simDt, adt);
    this.hud.update(dt);
    this.world.render();
    // sauvegarde automatique toutes les 30 s
    this.saveT += dt; if (this.saveT > 30) { this.saveT = 0; this.save().then(() => { $('saveDot').classList.add('on'); setTimeout(() => $('saveDot').classList.remove('on'), 1200); }); }
    this.frames++; this.fpsT += dt; if (this.fpsT > 1) { $('fps').textContent = this.frames + ' i/s'; this.frames = 0; this.fpsT = 0; }
  }
}

// ---------- menu principal ----------
const game = new Game();
const SKIN = ['#f1c9a5', '#e0ac7e', '#c68a5b', '#8d5a3a', '#5a3825'];
const SHIRT = ['#2f5d8a', '#8a2f3d', '#3d7a4f', '#d8d2c4', '#2a2a2e', '#7a5a9a', '#c98a2a'];
let look = randomLook(); let skinI = 0, shirtI = 0;
function swatches(id, cols, cb) { const el = $(id); el.innerHTML = cols.map((c, i) => `<i style="background:${c}" data-i="${i}"></i>`).join(''); el.querySelectorAll('i').forEach(x => x.onclick = () => { el.querySelectorAll('i').forEach(y => y.classList.remove('on')); x.classList.add('on'); cb(+x.dataset.i); }); el.firstChild.classList.add('on'); }
swatches('skinSw', SKIN, i => skinI = i); swatches('shirtSw', SHIRT, i => shirtI = i);
(async () => {
  const saved = await loadGame(SLOT).catch(() => null);
  if (saved && saved.version !== 2) { $('saveInfo').textContent = 'Ancienne sauvegarde (petite carte) incompatible avec la nouvelle grande ville : lancez une nouvelle vie.'; }
  else if (saved) { $('btnContinue').style.display = 'block'; $('saveInfo').textContent = `Sauvegarde : ${saved.player.name} · population ${saved.citizens.length + 1} · ${new Date(saved.savedAt).toLocaleString('fr-FR')}`; }
  $('btnContinue').onclick = () => { $('loading').style.display = 'flex'; setTimeout(() => game.start(saved), 50); };
  $('btnNew').onclick = () => { $('newPanel').style.display = 'block'; $('mainBtns').style.display = 'none'; };
  $('btnStart').onclick = async () => {
    const name = $('pName').value.trim() || 'Alex Moreau';
    look.skin = parseInt(SKIN[skinI].slice(1), 16); look.shirt = parseInt(SHIRT[shirtI].slice(1), 16);
    game.newPlayer = { name, look };
    await deleteGame(SLOT).catch(() => { });
    $('loading').style.display = 'flex'; setTimeout(() => game.start(null), 50);
  };
})();

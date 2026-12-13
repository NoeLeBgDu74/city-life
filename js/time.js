// Horloge, calendrier, saisons, météo (état logique uniquement)
const BASE = Date.UTC(2027, 3, 6, 0, 0); // 6 avril 2027
const MONTHS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
const DAYS = ['dimanche','lundi','mardi','mercredi','jeudi','vendredi','samedi'];

export class Clock {
  constructor(state) { this.s = state; }          // state.time = {min, speedIdx, paused}
  get min() { return this.s.min; }
  get day() { return Math.floor(this.s.min / 1440); }
  get hour() { return (this.s.min % 1440) / 60; }
  get date() { return new Date(BASE + this.s.min * 60000); }
  get weekday() { return this.date.getUTCDay(); }
  get isWeekend() { const d = this.weekday; return d === 0 || d === 6; }
  get month() { return this.date.getUTCMonth(); }
  get season() { const m = this.month; return m < 2 || m === 11 ? 'hiver' : m < 5 ? 'printemps' : m < 8 ? 'été' : 'automne'; }
  label() {
    const d = this.date; const h = Math.floor(this.hour), mi = Math.floor(this.s.min % 60);
    return { time: `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`, date: `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
  }
  shortDate(min = this.s.min) { const d = new Date(BASE + min * 60000); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 4)}. ${d.getUTCFullYear()}`; }
  // élévation du soleil (-1..1) avec durée du jour selon la saison
  sun() {
    const doy = Math.floor((this.date - Date.UTC(this.date.getUTCFullYear(), 0, 1)) / 864e5);
    const daylen = 12 + 3.5 * Math.sin((doy - 80) / 365 * Math.PI * 2);
    const rise = 13 - daylen / 2 - 0.5;
    const h = this.hour;
    const t = (h - rise) / daylen;   // 0 lever, 1 coucher
    const elev = Math.sin(t * Math.PI) * (0.55 + 0.25 * Math.sin((doy - 80) / 365 * Math.PI * 2));
    return { elev: t < 0 || t > 1 ? -Math.min(0.5, Math.abs(t < 0 ? t : t - 1) * 3) : elev, az: t * Math.PI, daylen, rise };
  }
}

// Météo : transitions douces entre états
const WEATHERS = {
  clair: { cloud: 0.1, rain: 0, fog: 0.0, label: 'Ensoleillé', icon: '☀️' },
  nuageux: { cloud: 0.6, rain: 0, fog: 0.15, label: 'Nuageux', icon: '⛅' },
  couvert: { cloud: 0.9, rain: 0, fog: 0.3, label: 'Couvert', icon: '☁️' },
  pluie: { cloud: 1, rain: 1, fog: 0.45, label: 'Pluie', icon: '🌧️' },
  brouillard: { cloud: 0.8, rain: 0, fog: 1, label: 'Brouillard', icon: '🌫️' },
};
const NEXT = { clair: ['clair', 'nuageux'], nuageux: ['clair', 'couvert', 'nuageux'], couvert: ['nuageux', 'pluie', 'brouillard'], pluie: ['couvert', 'pluie', 'nuageux'], brouillard: ['nuageux', 'clair'] };

export class Weather {
  constructor(state) { this.s = state; if (!this.s.cur) Object.assign(this.s, { cur: 'clair', next: 'clair', mix: 1, until: 240, wet: 0 }); this.v = { ...WEATHERS.clair }; }
  update(gameMinDt, nowMin, season) {
    const s = this.s;
    if (nowMin > s.until) {
      s.cur = s.next;
      let opts = NEXT[s.cur];
      if (season === 'été') opts = opts.filter(o => o !== 'brouillard');
      s.next = opts[Math.floor(Math.random() * opts.length)];
      s.mix = 0; s.until = nowMin + 180 + Math.random() * 420;
    }
    s.mix = Math.min(1, s.mix + gameMinDt / 40);
    const A = WEATHERS[s.cur], B = WEATHERS[s.next];
    for (const k of ['cloud', 'rain', 'fog']) this.v[k] = A[k] + (B[k] - A[k]) * s.mix;
    const w = s.mix > 0.5 ? B : A; this.v.label = w.label; this.v.icon = w.icon;
    s.wet = Math.max(0, Math.min(1, s.wet + (this.v.rain > 0.3 ? gameMinDt / 20 : -gameMinDt / 120)));
    this.v.wet = s.wet;
  }
  temp(clock) {
    const base = { hiver: 4, printemps: 13, 'été': 24, automne: 12 }[clock.season];
    return Math.round(base + 5 * Math.sin((clock.hour - 9) / 24 * Math.PI * 2) - this.v.rain * 3);
  }
}

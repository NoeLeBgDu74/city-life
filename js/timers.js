// Planificateur en minutes de jeu (exécution différée des actions de simulation)
export class Scheduler {
  constructor() { this.q = []; this.now = 0; }
  after(min, fn) { this.q.push({ at: this.now + min, fn }); }
  update(now) {
    this.now = now;
    if (!this.q.length) return;
    const due = this.q.filter(t => t.at <= now); if (!due.length) return;
    this.q = this.q.filter(t => t.at > now);
    for (const t of due) t.fn();
  }
}

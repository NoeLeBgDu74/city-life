// Réseau routier : graphe de carrefours, parcelles, itinéraires (voies et trottoirs)
import { BLOCK, N, HALF, nodeX, nodeZ, ROAD_HW, SIDEWALK, LOT, LANE, INSET, STREET_NAMES } from './config.js';

export class RoadNetwork {
  constructor() {
    this.nodes = [];   // {id,x,z,ext}
    this.edges = [];   // {id,a,b,len,stage,name}  stage 0 prévu,1 terrassé,2 grave,3 enrobé
    this.adj = [];     // node -> [{to, edge}]
    this.lots = [];    // parcelles
  }
  addNode(x, z, ext = false) { const id = this.nodes.length; this.nodes.push({ id, x, z, ext }); this.adj.push([]); return id; }
  addEdge(a, b, stage = 0) {
    const A = this.nodes[a], B = this.nodes[b];
    const id = this.edges.length;
    const e = { id, a, b, len: Math.hypot(B.x - A.x, B.z - A.z), stage, name: '' };
    this.edges.push(e); this.adj[a].push({ to: b, edge: id }); this.adj[b].push({ to: a, edge: id });
    return e;
  }
  edgeBetween(a, b) { for (const n of this.adj[a]) if (n.to === b) return this.edges[n.edge]; return null; }
  built(e) { return e.stage >= 3; }
  degree(n, onlyBuilt = true) { return this.adj[n].filter(x => !onlyBuilt || this.built(this.edges[x.edge])).length; }

  // point sur la voie (a->b), t ∈ [0,1], décalage latéral (droite positive)
  lanePoint(a, b, t, off) {
    const A = this.nodes[a], B = this.nodes[b];
    const dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz);
    const ux = dx / L, uz = dz / L;
    return { x: A.x + dx * t - uz * off, z: A.z + dz * t + ux * off };
  }
  dir(a, b) { const A = this.nodes[a], B = this.nodes[b]; const L = Math.hypot(B.x - A.x, B.z - A.z); return { x: (B.x - A.x) / L, z: (B.z - A.z) / L }; }

  // Recherche d'itinéraire sur arêtes orientées (sans demi-tour sauf impasse)
  // start/goal: {a,b,t}
  findEdgeSeq(start, goal, walking = false) {
    const ok = (e) => walking ? e.stage >= 1 || this.built(e) : this.built(e);
    const key = (u, v) => u * 1000 + v;
    if (start.a === goal.a && start.b === goal.b && goal.t >= start.t) return [[start.a, start.b]];
    const dist = new Map(), prev = new Map();
    const open = [];
    const s = key(start.a, start.b);
    // expansions depuis l'arête de départ
    const push = (u, v, d, from) => {
      const k = key(u, v);
      if (dist.has(k) && dist.get(k) <= d) return;
      dist.set(k, d); prev.set(k, from); open.push([d, u, v]);
    };
    const expand = (u, v, d, fromKey) => {
      const nb = this.adj[v];
      const valid = nb.filter(x => ok(this.edges[x.edge]));
      for (const x of valid) {
        if (x.to === u && valid.length > 1 && !walking) continue; // pas de demi-tour
        push(v, x.to, d + this.edges[x.edge].len, fromKey);
      }
    };
    expand(start.a, start.b, (1 - start.t) * this.edgeBetween(start.a, start.b).len, s);
    const gk = key(goal.a, goal.b);
    let guard = 0;
    while (open.length && guard++ < 5000) {
      open.sort((p, q) => p[0] - q[0]);
      const [d, u, v] = open.shift();
      const k = key(u, v);
      if (d > dist.get(k)) continue;
      if (k === gk) {
        const seq = [[u, v]]; let c = prev.get(k);
        while (c !== undefined && c !== s) { seq.push([Math.floor(c / 1000), c % 1000]); c = prev.get(c); }
        seq.push([start.a, start.b]);
        return seq.reverse();
      }
      expand(u, v, d, k);
    }
    return null;
  }

  // Construit une polyligne échantillonnée pour un trajet.
  // off: décalage latéral (voie ou trottoir) ; inset: distance au carrefour
  buildRoute(start, goal, { off = LANE, inset = INSET, walking = false, step = 1.5 } = {}) {
    const seq = this.findEdgeSeq(start, goal, walking);
    if (!seq) return null;
    const pts = []; const stops = []; const slow = [];
    const addPt = (p, isTurn) => {
      const last = pts[pts.length - 1];
      if (last && Math.hypot(last.x - p.x, last.z - p.z) < 0.3) return;
      pts.push({ x: p.x, z: p.z }); slow.push(isTurn ? 1 : 0);
    };
    for (let k = 0; k < seq.length; k++) {
      const [a, b] = seq[k]; const e = this.edgeBetween(a, b); const L = e.len;
      const ins = Math.min(inset / L, 0.45);
      const t0 = k === 0 ? start.t : ins;
      const t1 = k === seq.length - 1 ? goal.t : 1 - ins;
      const n = Math.max(1, Math.ceil((t1 - t0) * L / step));
      for (let s = 0; s <= n; s++) addPt(this.lanePoint(a, b, t0 + (t1 - t0) * s / n, off), false);
      if (k < seq.length - 1) {
        // virage au carrefour b
        const [, c] = seq[k + 1];
        const B = this.nodes[b];
        const d1 = this.dir(a, b), d2 = this.dir(b, c);
        const p0 = pts[pts.length - 1];
        const p2 = this.lanePoint(b, c, Math.min(inset / this.edgeBetween(b, c).len, 0.45), off);
        let cx, cz;
        const dot = d1.x * d2.x + d1.z * d2.z;
        if (dot > 0.9) { cx = (p0.x + p2.x) / 2; cz = (p0.z + p2.z) / 2; }
        else if (dot < -0.9) { cx = B.x + d1.x * 6; cz = B.z + d1.z * 6; }
        else { cx = B.x - d1.z * off - d2.z * off; cz = B.z + d1.x * off + d2.x * off; }
        stops.push({ i: pts.length - 1, node: b, axis: Math.abs(d1.x) > Math.abs(d1.z) ? 0 : 1, turn: dot < 0.9 });
        const m = 8;
        for (let s = 1; s < m; s++) {
          const t = s / m, it = 1 - t;
          addPt({ x: it * it * p0.x + 2 * it * t * cx + t * t * p2.x, z: it * it * p0.z + 2 * it * t * cz + t * t * p2.z }, dot < 0.9);
        }
      }
    }
    return makePath(pts, stops, slow);
  }
}

export function makePath(pts, stops = [], slow = []) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  for (const s of stops) s.d = cum[s.i];
  return { pts, cum, stops, slow, len: cum[cum.length - 1] };
}

// position & cap sur une polyligne à la distance d
export function samplePath(path, d, out) {
  const { pts, cum } = path;
  if (d <= 0) { out.x = pts[0].x; out.z = pts[0].z; out.i = 0; }
  else if (d >= path.len) { const p = pts[pts.length - 1]; out.x = p.x; out.z = p.z; out.i = pts.length - 2; }
  else {
    let lo = out.i || 0; if (!(lo < pts.length - 1) || cum[lo] > d) lo = 0;
    while (lo < pts.length - 2 && cum[lo + 1] < d) lo++;
    const t = (d - cum[lo]) / Math.max(1e-6, cum[lo + 1] - cum[lo]);
    out.x = pts[lo].x + (pts[lo + 1].x - pts[lo].x) * t;
    out.z = pts[lo].z + (pts[lo + 1].z - pts[lo].z) * t;
    out.i = lo;
  }
  const i = Math.max(0, Math.min(out.i, pts.length - 2));
  if (pts.length < 2) { out.h = 0; return out; }
  out.h = Math.atan2(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
  return out;
}

// Génère la grille complète (routes prévues) + parcelles
export function createLayout() {
  const net = new RoadNetwork();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) net.addNode(nodeX(i), nodeZ(j));
  const id = (i, j) => j * N + i;
  let sn = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N - 1; i++) net.addEdge(id(i, j), id(i + 1, j)).name = STREET_NAMES[j % STREET_NAMES.length];
  for (let i = 0; i < N; i++) for (let j = 0; j < N - 1; j++) net.addEdge(id(i, j), id(i, j + 1)).name = STREET_NAMES[(7 + i) % STREET_NAMES.length];
  // route départementale vers l'extérieur (sud)
  const ext = net.addNode(nodeX(HALF), nodeZ(N - 1) + 260, true);
  const eExt = net.addEdge(id(HALF, N - 1), ext, 3); eExt.name = 'route départementale D42';
  // noyau du village : carrefours i,j ∈ [2..4] + liaison vers la départementale
  for (const e of net.edges) {
    const A = net.nodes[e.a], B = net.nodes[e.b];
    const inCore = (n) => !n.ext && Math.abs(n.x) <= BLOCK && Math.abs(n.z) <= BLOCK;
    if (inCore(A) && inCore(B)) e.stage = 3;
  }
  for (let j = HALF + 1; j < N - 1; j++) net.edgeBetween(id(HALF, j), id(HALF, j + 1)).stage = 3;
  net.extNode = ext;
  net.extEdge = eExt.id;

  // Parcelles : 4 par îlot, chacune donne sur une rue horizontale
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    for (let qz = 0; qz < 2; qz++) for (let qx = 0; qx < 2; qx++) {
      const x0 = nodeX(i), z0 = nodeZ(j);
      const cx = x0 + ROAD_HW + SIDEWALK + LOT / 2 + qx * (LOT + 0.5) + 0.5;
      const cz = qz === 0 ? z0 + ROAD_HW + SIDEWALK + LOT / 2 + 0.5 : z0 + BLOCK - ROAD_HW - SIDEWALK - LOT / 2 - 0.5;
      // la parcelle doit être à droite du sens a->b de sa rue de façade
      let a, b, t;
      if (qz === 0) { a = id(i, j); b = id(i + 1, j); t = (cx - x0) / BLOCK; }              // rue au nord, sens ouest->est : droite = sud
      else { a = id(i + 1, j + 1); b = id(i, j + 1); t = 1 - (cx - x0) / BLOCK; }       // rue au sud, sens est->ouest : droite = nord
      const edge = net.edgeBetween(a, b);
      net.lots.push({ id: net.lots.length, cx, cz, w: LOT, d: LOT, front: { a, b, t }, edge: edge.id, facing: qz === 0 ? -1 : 1, block: [i, j] });
    }
  }
  return net;
}

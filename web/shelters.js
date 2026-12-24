// Public shelters: how long people walk to them, who is too far, and where another one helps most.
// Numbers and choices only; web/strike.js draws them. shelters.py writes the places and the paths.
import { WARHEADS, pressure, survival } from './blast.js';

export const LEAVE = 15; // Seconds from the siren to the front door. An assumption.
// Metres per second. Assumptions, on the careful side of common figures for walking.
export const PACES = [{ name: 'Slow', speed: .8 }, { name: 'Walk', speed: 1.3 }, { name: 'Run', speed: 2.5 }];
export const WARNINGS = [{ name: '60 s', seconds: 60 }, { name: '90 s', seconds: 90 }, { name: '10 min', seconds: 600 }];
export const LATE = [
  { to: 0, name: 'In time', color: '#2c8c86' },
  { to: 60, name: 'Up to 1 min late', color: '#f3e08a' },
  { to: 180, name: '1 to 3 min late', color: '#f0962e' },
  { to: Infinity, name: 'Over 3 min late', color: '#d2412a' },
];
export const lateness = (seconds, warning) => LATE.find(({ to }) => seconds-warning <= to);
export const minutes = seconds => seconds === Infinity ? 'no way' : `${Math.floor(Math.round(seconds)/60)}:${String(Math.round(seconds)%60).padStart(2, '0')}`;

/** The saved choices. Whatever does not have the right form is left out: the picture must never stop because of it. */
export function readPlans(text) {
  let saved = null;
  try { saved = JSON.parse(text); } catch { /* Not readable: start afresh. */ }
  const list = value => Array.isArray(value) ? value : [], pick = (value, options, usual = 1) => options.hasOwnProperty(value) && Number.isInteger(value) ? value : usual;
  return {
    mamad: list(saved?.mamad).filter(key => typeof key === 'string'),
    counted: Object.fromEntries(Object.entries(saved?.counted ?? {}).filter(([, on]) => typeof on === 'boolean')),
    added: list(saved?.added).filter(place => Array.isArray(place) && place.length === 2 && place.every(Number.isFinite)),
    pace: pick(saved?.pace, PACES),
    warning: pick(saved?.warning, WARNINGS),
    warhead: pick(saved?.warhead, WARHEADS, 0),
  };
}
/** Does this shelter count? One that is not confirmed only after the user has said so. */
export const counts = (shelter, plans) => plans.counted[shelter.id] ?? shelter.confirmed;

/** The streets and paths as a net to walk on. */
export function walkNetwork({ points, chains }) {
  const links = points.map(() => []);
  for (const chain of chains) for (let i = 1; i < chain.length; i++) {
    const [a, b] = [chain[i-1], chain[i]], metres = Math.hypot(points[a][0]-points[b][0], points[a][1]-points[b][1]);
    links[a].push([b, metres]);
    links[b].push([a, metres]);
  }
  return {
    points,
    /** The nearest point of a path, and how far away it is. */
    nearest(x, z) {
      let node = 0, best = Infinity;
      points.forEach(([px, pz], i) => {
        const d = (px-x)**2+(pz-z)**2;
        if (d < best) [node, best] = [i, d];
      });
      return { node, metres: Math.sqrt(best) };
    },
    /** Metres from every point to the nearest of the starts [{ node, metres }], which start it is, and the way back to it. open(point): whether one can pass there. */
    walk(starts, limit = Infinity, open = () => true) {
      const far = new Float64Array(points.length).fill(Infinity), by = new Int32Array(points.length).fill(-1), back = new Int32Array(points.length).fill(-1);
      const heap = [];
      const push = (d, node) => { // A binary heap: the nearest is always first.
        let i = heap.push([d, node])-1;
        for (let up; i > 0 && heap[up = (i-1) >> 1][0] > d; i = up) [heap[i], heap[up]] = [heap[up], heap[i]];
      };
      const pop = () => {
        const top = heap[0], last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          for (let i = 0, k; (k = 2*i+1) < heap.length; i = k) {
            if (k+1 < heap.length && heap[k+1][0] < heap[k][0]) k++;
            if (heap[k][0] >= heap[i][0]) break;
            [heap[i], heap[k]] = [heap[k], heap[i]];
          }
        }
        return top;
      };
      starts.forEach(({ node, metres }, i) => {
        if (metres > limit || metres >= far[node]) return;
        far[node] = metres;
        by[node] = i;
        push(metres, node);
      });
      while (heap.length) {
        const [d, node] = pop();
        if (d > far[node]) continue;
        for (const [next, metres] of links[node]) {
          if (d+metres >= far[next] || d+metres > limit || !open(next)) continue;
          far[next] = d+metres;
          by[next] = by[node];
          back[next] = node;
          push(d+metres, next);
        }
      }
      return { far, by, back };
    },
  };
}

/** Give every home { door } its nearest shelter: metres, seconds from the siren, and the way there. */
export function assign(net, homes, shelters, speed) {
  const { far, by, back } = net.walk(shelters.map(shelter => shelter.door));
  for (const home of homes) {
    const { node, metres } = home.door;
    home.metres = metres+far[node];
    home.seconds = LEAVE+home.metres/speed;
    home.shelter = shelters[by[node]] ?? null;
    home.way = () => {
      const way = [];
      for (let i = node; i >= 0; i = back[i]) way.push(net.points[i]);
      return way;
    };
  }
}

/** The place beside a street or path that the most of these homes reach within so many metres. Between equals, the shortest walks. */
export function bestPlace(net, homes, metres) {
  const count = new Uint16Array(net.points.length), total = new Float64Array(net.points.length);
  for (const { door } of homes) {
    net.walk([door], metres).far.forEach((far, i) => {
      if (far === Infinity) return;
      count[i]++;
      total[i] += far;
    });
  }
  let best = -1;
  count.forEach((n, i) => { if (n && (best < 0 || n > count[best] || (n === count[best] && total[i] < total[best]))) best = i; });
  return best < 0 ? null : { x: net.points[best][0], z: net.points[best][1], homes: count[best] };
}

/** Where people of a home are when the missile lands: { room, x, z }. Who cannot reach a shelter in time stays in. */
export function refuge(home, warning) {
  if (home.mamad) return { room: 'mamad', ...home.at };
  return home.shelter && home.seconds <= warning ? { room: 'mamad', x: home.shelter.x, z: home.shelter.z } : { room: 'home', ...home.at };
}

/** Deaths among 1,000 residents at home, averaged over impacts everywhere among the homes: { none, plan, all }. */
export function averageRisk(homes, warning, kg) {
  const dead = { home: [], mamad: [] };
  for (let m = 0; m < 2600; m++) for (const room of ['home', 'mamad']) dead[room].push(1-survival(pressure(m, kg), room));
  const impacts = [], xs = homes.map(({ at }) => at.x), zs = homes.map(({ at }) => at.z);
  for (let x = Math.min(...xs)-60; x <= Math.max(...xs)+60; x += 30) for (let z = Math.min(...zs)-60; z <= Math.max(...zs)+60; z += 30)
    if (homes.some(({ at }) => Math.hypot(at.x-x, at.z-z) < 60)) impacts.push([x, z]);
  const sum = { none: 0, plan: 0, all: 0 };
  for (const home of homes) {
    const safe = refuge(home, warning);
    for (const [x, z] of impacts) {
      const away = Math.round(Math.hypot(home.at.x-x, home.at.z-z));
      sum.none += dead.home[away];
      sum.all += dead.mamad[away];
      sum.plan += dead[safe.room][Math.round(Math.hypot(safe.x-x, safe.z-z))];
    }
  }
  const people = homes.length*impacts.length/1000;
  return { none: sum.none/people, plan: sum.plan/people, all: sum.all/people, impacts: impacts.length };
}

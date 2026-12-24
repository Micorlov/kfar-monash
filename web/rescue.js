// After the blast: which homes to search first, where the rescue forces come in and where they gather, with the gas cylinders in mind.
// Numbers and choices only; web/strike.js draws them.
import { walkNetwork } from './shelters.js';

// Metres. A cylinder of up to 48 kg makes a fireball of about 10 m radius. Transport Canada's advice on burning gas tanks keeps crews four such
// radii away and no nearer than 90 m, and everyone else 15 radii away. shortcut: the 90 and the 15 come from summaries of it, not from the original.
export const CREW = 90, PUBLIC = 155;
const WIND = [.953, .303]; // The way the smoke goes in web/strike.js (east, south).

// The damage from 0 to 1 (LEVELS in web/strike.js) and the share of the people inside who cannot get out by themselves. The shares are from
// Coburn, Spence and Pomonis (1992): 10%, 37.5% and 75% where a tenth, half and all of a low house has collapsed. Which damage is which collapse is an assumption.
const TRAPPED = [[.3, 0], [.55, .1], [.8, .375], [1, .75]];
export function trapped(hit) {
  const next = TRAPPED.findIndex(([h]) => hit <= h);
  if (next < 0) return .75;
  if (!next) return 0;
  const [[a, s], [b, t]] = TRAPPED.slice(next-1);
  return s+(t-s)*(hit-a)/(b-a);
}

export const ORDER = [
  { id: 'first', name: 'Search first', color: '#d2412a' },
  { id: 'next', name: 'Search next', color: '#f0962e' },
  { id: 'check', name: 'Damaged: knock and check', color: '#f3e08a' },
  { id: 'last', name: 'Little hope: search last', color: '#4a4550' },
  { id: 'none', name: 'No search needed', color: '#b9cfc6' },
];
/** Homes in the order to search them, as in the UN's guide for rescue teams (INSARAG, annex B22): where the most people may still be alive comes
    first, not where the damage is worst. homes: { hit, alive, inside }, alive: the chance to survive the blast, inside: whether they were at home.
    Every home gets { saved, order, place }. saved: how many of its people are alive and cannot get out, from 0 to 1. */
export function triage(homes) {
  for (const home of homes) {
    home.saved = home.inside ? home.alive*trapped(home.hit) : 0;
    home.order = home.hit < .3 ? 'none' : home.inside && home.alive < .1 ? 'last' : 'check';
    home.place = 0;
  }
  const sites = homes.filter(({ order, hit }) => order === 'check' && hit >= .55).filter(({ saved }) => saved > 0).sort((a, b) => b.saved-a.saved);
  const total = sites.reduce((sum, { saved }) => sum+saved, 0);
  let sum = 0;
  sites.forEach((home, i) => {
    home.order = sum < total/2 ? 'first' : 'next'; // Half of the people who can be saved are in the first ones.
    home.place = i+1;
    sum += home.saved;
  });
  return { sites, total };
}

/** The streets that vehicles use, as a net of their own. */
export function streetNetwork({ points, chains, streets, gates }) {
  const number = new Map(), id = i => number.get(i) ?? number.set(i, number.size).get(i);
  const own = streets.map(c => chains[c].map(id));
  return { net: walkNetwork({ points: [...number.keys()].map(i => points[i]), chains: own }), gates: gates.map(gate => ({ ...gate, node: id(gate.node) })) };
}

/** The way in: { gate, gather, way, last, on, other }. gather: a street point where all forces wait, away from the gas and out of the smoke. on: from
    there to the first home. closed(x, z): whether rubble or the crater lies on a street there. Null if no street from outside is open. */
export function access({ net, gates }, { impact, gas, sites, closed }) {
  const { points } = net, blocked = points.map(([x, z]) => closed(x, z)), open = i => !blocked[i];
  const gap = (a, b) => Math.hypot(a.x-b.x, a.z-b.z), at = i => ({ x: points[i][0], z: points[i][1] });
  const trace = (back, node) => { const way = []; for (let i = node; i >= 0; i = back[i]) way.push(points[i]); return way.reverse(); };
  const keep = [impact, ...gas], first = sites.slice(0, 5), danger = points.map((_, i) => Math.min(...keep.map(place => gap(place, at(i)))));
  // The way in stays out of the danger as well. Only if that is impossible does it pass nearer.
  let starts, far, by, back;
  for (const clear of [PUBLIC, CREW, 0]) {
    const free = i => open(i) && danger[i] >= clear;
    starts = gates.filter(({ node }) => free(node));
    ({ far, by, back } = net.walk(starts.map(({ node }) => ({ node, metres: 0 })), Infinity, free));
    if (far.some((metres, i) => metres < Infinity && danger[i] >= PUBLIC)) break;
  }
  let gather = -1, best = Infinity;
  far.forEach((metres, i) => {
    if (metres === Infinity || danger[i] < PUBLIC) return;
    const here = at(i), away = gap(here, impact), smoke = ((here.x-impact.x)*WIND[0]+(here.z-impact.z)*WIND[1])/away;
    const worth = (first.length ? first.reduce((sum, site) => sum+gap(site, here), 0)/first.length : away)+.15*metres+(smoke > .6 ? 300 : 0);
    if (worth < best) [gather, best] = [i, worth];
  });
  if (gather < 0) return null;
  const onward = net.walk([{ node: gather, metres: 0 }], Infinity, open);
  let on = null, last = 0;
  if (first.length) {
    let end = gather;
    onward.far.forEach((metres, i) => { if (metres < Infinity && gap(at(i), first[0]) < gap(at(end), first[0])) end = i; });
    on = [...trace(onward.back, end), [first[0].x, first[0].z]];
    last = gap(at(end), first[0]);
  }
  const gate = starts[by[gather]];
  return { gate, gather: at(gather), metres: far[gather], way: trace(back, gather), on, last, other: starts.find(other => other !== gate && danger[other.node] >= PUBLIC) ?? null };
}

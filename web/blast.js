// What a warhead on the ground does with distance: the pressure, and who survives it indoors.

export const WARHEADS = [500, 1000, 2000]; // Kilograms, counted as TNT. 500 is the Israeli army's estimate for a standard Iranian warhead.

// Pressure of the blast wave beside a charge of TNT on the ground: Swisdak's formulas for the Kingery-Bulmash tables (1994), in
// kPa for metres per cube root of kilograms. Checked against the tests of Rigby and others (2014) at 6.68: 59.5 kPa reflected, measured about 60.
export const CURVES = [
  { to: 2.9, terms: [7.2106, -2.1069, -.3229, .1117, .0685] },
  { to: 23.8, terms: [7.5938, -3.0523, .40977, .0261, -.01267] },
  { to: Infinity, terms: [6.0536, -1.4066] },
];
/** Peak pressure in kPa at this many metres from the impact of so many kilograms. */
export function pressure(metres, kg = WARHEADS[0]) {
  const z = Math.max(metres/Math.cbrt(kg), .2), log = Math.log(z);
  return Math.exp(CURVES.find(({ to }) => z <= to).terms.reduceRight((sum, term) => sum*log+term, 0));
}

// Pressure in kPa and the share of the people inside who die: the curves of the Chemical Industries Association
// as printed in DNV's "Vulnerability model theory" (2023), building type 3 (brick home) and type 1 (hardened, no windows).
// shortcut: a safe room counts as type 1, because its real design load is not public. Replace it if the Home Front Command's figures are found.
const DEATHS = {
  home: [[5, .01], [10, .048], [30, .5], [60, .7], [100, 1]],
  mamad: [[43, .01], [58, .56], [100, 1]],
};
/** The chance to survive inside, from 0 to 1. Straight lines between the points on logarithmic scales, as in the source. */
export function survival(kPa, room) {
  const points = DEATHS[room], last = points.findIndex(([p]) => kPa <= p);
  if (last < 0) return 0;
  const [[p, d], [q, e]] = points.slice(Math.max(0, last-1)); // Below the first point the first line goes on.
  return 1-d*(e/d)**(Math.log(kPa/p)/Math.log(q/p));
}

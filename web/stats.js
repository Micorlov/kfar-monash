/** Tell Google Analytics what a visitor did. index.html defines gtag on the public site only, so nothing is sent elsewhere. */
export const track = (name, details) => globalThis.gtag?.('event', name, details);

let mode = 'loading', since = performance.now(), metres = 0;

/** Count the way a visitor walks or drives. */
export function cover(distance) {
  metres += distance;
}

/** Report the time spent in the mode that ends now, and start the next one. */
export function switchMode(next = mode) {
  const seconds = Math.round((performance.now()-since)/1000);
  if (seconds) track('mode_time', { mode, seconds, metres: Math.round(metres) });
  mode = next;
  since = performance.now();
  metres = 0;
}

// Phones rarely say that a page closes, only that it is hidden. Time in the background does not count.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) switchMode();
  else since = performance.now();
});

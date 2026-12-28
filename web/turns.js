// Long jobs, cut into bits that share a few milliseconds of every picture, so that nothing freezes while the map fills in.
export const turns = { budget: 7 }; // Milliseconds of each picture. More while someone waits for the result.

let spent = 0, fresh = 0, next = null;
const picture = () => next ??= new Promise(resolve => {
  let over = false;
  const go = () => {
    if (over) return; // The slower of the two timers must not end the wait of a later picture.
    over = true;
    next = null;
    spent = 0;
    fresh = performance.now();
    resolve();
  };
  requestAnimationFrame(() => setTimeout(go));
  setTimeout(go, 200); // A page in the background draws nothing.
});

/** Do a short job as soon as a picture has time left for it. */
export async function bit(job) {
  if (performance.now()-fresh > 100 && !next) { spent = 0; fresh = performance.now(); }
  while (spent >= turns.budget) await picture();
  const start = performance.now(), result = job();
  spent += performance.now()-start;
  return result;
}

/** Run a generator to its end, a bit at a time. */
export async function ease(steps) {
  while (!await bit(() => {
    const until = performance.now()+Math.min(3, turns.budget);
    do if (steps.next().done) return true; while (performance.now() < until);
    return false;
  }));
}

// What one hears on foot in the village: wind in the leaves, birds, dogs, passing cars and one's own steps.
// Computed here, without recordings, like the car in sound.js.
import { engineLoop } from './sound.js';
import { bit } from './turns.js';

const TAU = 2*Math.PI;
const hann = t => t <= 0 || t >= 1 ? 0 : .5-.5*Math.cos(TAU*t);

/** Whistled notes: each [start, seconds, from Hz, to Hz, loudness, bend], where bend lifts the middle of the note. */
export function whistle(rate, notes, overtone = .12) {
  const wave = new Float32Array(Math.ceil(rate*(.02+Math.max(...notes.map(([start, long]) => start+long)))));
  for (const [start, long, from, to, loud = 1, bend = 0] of notes) {
    let turn = 0;
    for (let i = 0; i < long*rate; i++) {
      const t = i/rate/long;
      turn += (from+(to-from)*t+bend*Math.sin(Math.PI*t))/rate;
      wave[Math.floor(start*rate)+i] += loud*hann(t)**.6*(Math.sin(TAU*turn)+overtone*Math.sin(2*TAU*turn))/(1+overtone);
    }
  }
  return wave;
}

const any = (low, high) => low+Math.random()*(high-low);

/** Common birds of the Sharon. Each call gives a new song of its kind. `every` is the pause between songs in seconds. */
export const BIRDS = {
  bulbul: { loud: .5, every: [5, 14], song: rate => { // Fluting, a few quick rounded notes
    const top = any(2300, 2650), notes = [[0,.10,top*.78,top*.9,.8,120], [.13,.09,top*.95,top*.72,.8,0], [.25,.15,top*.7,top,1,260], [.44,.12,top*.86,top*.62,.7,0]];
    return whistle(rate, notes.slice(0, Math.random() < .4 ? 3 : 4));
  } },
  sparrow: { loud: .3, every: [2, 9], song: rate => { // Chirps
    let at = 0;
    return whistle(rate, Array.from({ length: Math.round(any(1, 5)) }, () => {
      const note = [at, any(.05, .085), any(3000, 3500), any(2800, 3300), any(.6, 1), any(900, 1500)];
      at += any(.16, .42);
      return note;
    }), .3);
  } },
  dove: { loud: .42, every: [9, 22], song: rate => whistle(rate, // The laughing dove: five soft coos
    [[0,.14,520,540,.6,20], [.21,.13,530,550,.7,20], [.40,.21,590,610,1,35], [.68,.16,560,530,.8,10], [.92,.24,520,490,.65,0]], .2) },
  hoopoe: { loud: .4, every: [14, 34], song: rate => whistle(rate, [0,.27,.54].map(start => [start,.15,500,485,1,12]), .15) },
  prinia: { loud: .16, every: [7, 20], song: rate => whistle(rate, // A dry fast trill from the bushes
    Array.from({ length: Math.round(any(9, 20)) }, (_, i) => [i*.082,.045,5400,4300,.8,300]), .1) },
  tit: { loud: .26, every: [10, 26], song: rate => whistle(rate, // Tea-cher, tea-cher, tea-cher
    Array.from({ length: Math.round(any(2, 5)) }, (_, i) => [[i*.36,.11,4350,4250,.8,0], [i*.36+.15,.15,3250,3200,1,0]]).flat(), .08) },
};

/** One bark: a hoarse throat that drops in pitch, through an open mouth. */
export function bark(rate, size = 1) {
  const long = any(.15, .21), wave = new Float32Array(rate*long|0);
  let turn = 0, low = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i/wave.length, pitch = (430-190*t+130*Math.exp(-t*14))/size;
    turn += pitch/rate;
    let throat = 0;
    for (let k = 1; k < 13; k++) {
      const f = k*pitch*size;
      throat += (Math.exp(-(((f-820)/420)**2))+.55*Math.exp(-(((f-1750)/520)**2))+.08)*Math.sin(TAU*k*turn+k*k);
    }
    low += (Math.random()*2-1-low)*.35;
    wave[i] = .34*(throat*(1+.35*low)+1.5*low)*Math.min(1, t*22)*(1-t)**1.4;
  }
  return wave;
}

/** A dove that takes off: its wings clap, then beat ever softer as it gets away. */
export function takeoff(rate) {
  const wave = new Float32Array(rate*.95|0), pace = any(.062, .074);
  let soft = 0, body = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i/rate, beat = (t/pace)%1, noise = Math.random()*2-1;
    soft += (noise-soft)*.32; body += (soft-body)*.08;
    wave[i] = 2.6*(soft-body)*Math.exp(-beat*(t < .3 ? 7 : 4))*Math.min(1, beat*25)*Math.exp(-t*3.2)*Math.min(1, (.95-t)*9);
  }
  return wave;
}

/** The horn of a small car, two notes a little out of tune. long: after a crash it is held, otherwise it is tapped twice. */
export function honk(rate, long) {
  const wave = new Float32Array(rate*(long ? 1.1 : .5)|0), low = any(395, 440);
  let soft = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i/rate, from = long || t < .2 ? t : t-.2, until = long ? 1.05-t : t < .2 ? .14-t : .48-t;
    const edge = note => { const turn = note*t%1; return turn < .5 ? 1 : -1; };
    soft += ((edge(low)+.8*edge(low*1.26))*.5-soft)*.22;
    wave[i] = .62*soft*Math.min(1, Math.max(0, from)*90)*Math.min(1, Math.max(0, until)*60);
  }
  return wave;
}

/** Me-ow: the mouth opens and closes, and the pitch rises and falls with it. */
export function meow(rate) {
  const long = any(.45, .8), top = any(640, 820), wave = new Float32Array(rate*long|0);
  let turn = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i/wave.length, open = Math.sin(Math.PI*t**.8), pitch = top*(.72+.28*open)*(1+.012*Math.sin(TAU*t*long*6.5));
    turn += pitch/rate;
    let voice = 0;
    for (let k = 1; k < 9; k++) voice += (Math.exp(-(((k*pitch-700-900*open)/520)**2))+.45*Math.exp(-(((k*pitch-2300-500*open)/600)**2))+.05)*Math.sin(TAU*k*turn);
    wave[i] = .55*voice*hann(t)**.45;
  }
  return wave;
}

/** A footstep: heel, then sole. On soft ground the grass and small stones speak, on paving the shoe. */
export function footstep(rate, paved) {
  const wave = new Float32Array(rate*.26|0), crumbs = Array.from({ length: paved ? 5 : 26 }, () => [any(.004, paved ? .11 : .2), any(.1, 1)**2, any(900, 2600)]);
  let soft = 0, hiss = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i/rate, noise = Math.random()*2-1;
    soft += (noise-soft)*(paved ? .30 : .16);
    hiss += (noise-hiss)*.55;
    const heel = Math.exp(-t*(paved ? 60 : 38)), sole = t > .07 ? Math.exp(-(t-.07)*(paved ? 48 : 26)) : 0;
    let v = (paved ? .42 : .30)*Math.sin(TAU*(paved ? 118 : 82)*t)*heel + soft*(.75*heel+.5*sole) + (paved ? .05 : .20)*(noise-hiss)*(sole+.4*heel);
    for (const [start, loud, pitch] of crumbs) if (t > start && t < start+.012) v += (paved ? .05 : .16)*loud*noise*Math.exp(-(t-start)*430)*(.5+.5*Math.sin(TAU*pitch*(t-start)));
    wave[i] = v*Math.min(1, t*700);
  }
  return wave;
}

/** Two seconds of rustling whose end runs into its beginning. */
export function rustle(rate) {
  const long = rate*2, seam = rate/2|0, raw = new Float32Array(long+seam);
  let a = 0, b = 0;
  for (let i = 0; i < raw.length; i++) {
    const noise = Math.random()*2-1;
    a += (noise-a)*.42; b += (a-b)*.06;
    raw[i] = a-b;
  }
  for (let i = 0; i < seam; i++) { // Fade the tail in over the head, at equal strength.
    const t = i/seam;
    raw[i] = raw[i]*Math.sqrt(t)+raw[long+i]*Math.sqrt(1-t);
  }
  return raw.slice(0, long);
}

/** The wind at a spot, 0 to 1: the same gusts that bend the trees in daylight.js. */
export const gust = (time, x, z) => .55+.45*Math.sin(time*.7-x*.045-z*.021);

/** Steps of someone walking. `along` runs from 0 to 1 between two footfalls; walk() is true each time a foot comes down. */
export function stride() {
  return {
    along: 0,
    walk(metres, speed) {
      this.along += metres/(speed > 5 ? 1.35 : .82);
      if (this.along < 1) return false;
      this.along %= 1;
      return true;
    },
  };
}

/** Create this in a click or key press, or the browser keeps it silent. `dogs` and `cats` are [x, y, z], `lawns` have x and z and a sprinkler. */
export function villageSounds(dogs, cats = [], lawns = []) {
  const context = new AudioContext(), rate = context.sampleRate;
  const buffer = wave => {
    const made = context.createBuffer(1, wave.length, rate);
    made.copyToChannel(wave, 0);
    return made;
  };
  const master = new GainNode(context, { gain: 0 });
  master.connect(new DynamicsCompressorNode(context)).connect(context.destination);
  const set = (param, value, slow = .08) => param.setTargetAtTime(value, context.currentTime, slow);

  // The listener stays at the origin and looks along -z. Everything else is brought to where the eye sees it,
  // because not every browser lets the listener turn.
  const eye = { x: 0, y: 0, z: 0, yaw: 0 };
  const spot = (near = 5) => new PannerNode(context, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: near, rolloffFactor: 1.25 });
  const place = (panner, x, y, z) => {
    const dx = x-eye.x, dz = z-eye.z, c = Math.cos(eye.yaw), s = Math.sin(eye.yaw);
    set(panner.positionX, c*dx-s*dz, .03); set(panner.positionY, y-eye.y, .03); set(panner.positionZ, s*dx+c*dz, .03);
  };
  const play = (wave, loud, to, speed = 1) => {
    const source = new AudioBufferSourceNode(context, { buffer: buffer(wave), playbackRate: speed });
    source.connect(new GainNode(context, { gain: loud })).connect(to);
    source.start();
  };
  const loop = (sound, filter, to) => {
    const source = new AudioBufferSourceNode(context, { loop: true });
    const tone = new BiquadFilterNode(context, filter), volume = new GainNode(context, { gain: 0 });
    source.connect(tone).connect(volume).connect(to);
    sound.then(made => { source.buffer = made; source.start(0, Math.random()); });
    return { tone: tone.frequency, volume: volume.gain, pitch: source.playbackRate };
  };

  // Computed a little at a time, so that the first step into the street does not falter. Of the engine only the low notes are heard.
  const low = 8000, air = bit(() => buffer(rustle(rate))), hum = bit(() => {
    const wave = engineLoop(low), made = context.createBuffer(1, wave.length, low);
    made.copyToChannel(wave, 0);
    return made;
  });
  const wind = [-.7, .7].map(pan => {
    const side = new StereoPannerNode(context, { pan });
    side.connect(master);
    return loop(air, { type: 'lowpass', frequency: 1800 }, side);
  });
  // The two nearest cars.
  const cars = [0, 1].map(() => {
    const at = spot(4);
    at.connect(master);
    return { at, car: null, tyres: loop(air, { type: 'bandpass', frequency: 700, Q: .6 }, at), motor: loop(hum, { type: 'lowpass', frequency: 420 }, at) };
  });
  // Birds sit about the listener, as high as the trees. One that is left behind finds another place.
  const kinds = ['bulbul', 'sparrow', 'sparrow', 'dove', 'tit', 'hoopoe', 'prinia', 'bulbul'];
  const birds = kinds.map((kind, i) => {
    const at = spot(7);
    at.connect(master);
    return { kind, at, perch: null, wait: 1+i*1.7*Math.random() };
  });
  const barkers = dogs.map(dog => ({ dog, wait: any(.4, 1.2), left: 0 }));
  const kennel = spot(4);
  kennel.connect(master);
  const doorstep = spot(2.5), sky = [0, 1, 2].map(() => spot(3)), lawn = spot(3);
  for (const at of [doorstep, lawn, ...sky]) at.connect(master);
  const spray = loop(air, { type: 'highpass', frequency: 2600 }, lawn);
  let mew = any(2, 6), next = 0;
  const steps = [[], []];
  steps.forEach((some, k) => { for (let i = 0; i < 5; i++) bit(() => some.push(footstep(rate, k === 0))); });
  const soles = new GainNode(context, { gain: 1 });
  soles.connect(master);

  let active = false, muted = false, last = -1;
  const loudness = () => set(master.gain, active && !muted ? .85 : 0);
  const wake = () => { active && !muted && !document.hidden ? context.resume() : context.suspend(); };
  document.addEventListener('visibilitychange', wake);

  function sing(bird, delta) {
    if (!bird.perch || Math.hypot(bird.perch[0]-eye.x, bird.perch[2]-eye.z) > 55) {
      const way = any(0, TAU), far = any(8, 38);
      bird.perch = [eye.x+far*Math.cos(way), eye.y+any(1.5, 6), eye.z+far*Math.sin(way)];
    }
    place(bird.at, ...bird.perch);
    if ((bird.wait -= delta) > 0) return;
    const { loud, every, song } = BIRDS[bird.kind];
    bird.wait = any(...every);
    play(song(rate), loud*any(.6, 1), bird.at, any(.96, 1.04));
    if (Math.random() < .2) bird.perch = null; // Off to another tree.
  }

  return {
    on(outside) {
      active = outside;
      loudness();
      if (active) wake();
      else setTimeout(wake, 300); // Once it has faded out.
    },
    mute(on) {
      muted = on;
      loudness();
      if (!on) wake();
      else setTimeout(wake, 300);
    },
    step(paved, running) {
      const pick = (last+1+Math.floor(Math.random()*4))%5; // Never the same twice in a row.
      last = pick;
      const sound = steps[paved ? 0 : 1][pick];
      if (sound) play(sound, (running ? .5 : .3)*any(.8, 1.1), soles, any(.93, 1.08));
    },
    /** A bird close by flies up. */
    fly({ x, y, z, kind }) {
      if (!active || muted || context.state !== 'running' || Math.hypot(x-eye.x, z-eye.z) > 22) return;
      const at = sky[next = (next+1)%sky.length];
      place(at, x, y+.6, z);
      play(takeoff(rate), .5, at, kind === 'crow' ? .62 : any(.94, 1.06));
    },
    /** A car sounds its horn at x, z. */
    honk({ x, z }, long) {
      if (!active || muted || context.state !== 'running' || Math.hypot(x-eye.x, z-eye.z) > 60) return;
      const at = sky[next = (next+1)%sky.length];
      place(at, x, eye.y-.8, z);
      play(honk(rate, long), .55, at);
    },
    /** at: { x, y, z, yaw } of the ears. time: that of the wind in the trees. inside: sitting in the car, where the world is quieter. */
    update(delta, at, time, moving, inside) {
      if (!active || muted || context.state !== 'running') return;
      Object.assign(eye, at);
      const strength = gust(time, eye.x, eye.z);
      wind.forEach(({ tone, volume }, i) => {
        const here = Math.max(0, strength+.12*Math.sin(time*(1.3+i*.37)+i*2));
        set(tone, 700+2300*here, .3);
        set(volume, (inside ? .02 : .055)+(inside ? .03 : .16)*here*here, .3);
      });
      if (!inside) for (const bird of birds) sing(bird, delta);

      const close = moving.map(car => [Math.hypot(car.x-eye.x, car.z-eye.z), car]).filter(([d]) => d < 70).sort(([a], [b]) => a-b).slice(0, 2).map(([, car]) => car);
      for (const slot of cars) if (!close.includes(slot.car)) slot.car = null;
      for (const car of close) if (!cars.some(slot => slot.car === car)) (cars.find(slot => !slot.car) ?? cars[1]).car = car;
      for (const slot of cars) {
        const { car } = slot, pace = car ? Math.abs(car.speed) : 0;
        set(slot.tyres.volume, car ? Math.min(1, pace/12)*(inside ? .35 : 1.1) : 0);
        set(slot.motor.volume, car ? (inside ? .03 : .10)+pace*.006 : 0);
        if (!car) continue;
        set(slot.tyres.tone, 420+pace*45);
        set(slot.motor.pitch, .55+(pace%6)*.07);
        place(slot.at, car.x, eye.y-1.2, car.z);
      }

      const nearest = some => some.map(one => [Math.hypot((one.x ?? one[0])-eye.x, (one.z ?? one[2])-eye.z), one]).reduce((a, b) => b[0] < a[0] ? b : a, [Infinity]);
      const [wet, sprinkler] = nearest(lawns);
      set(spray.volume, wet < 30 && !inside ? .16+.05*Math.sin(time*2.3) : 0, .2);
      if (wet < 30) place(lawn, sprinkler.x, eye.y-1.2, sprinkler.z);
      const [close_, cat] = nearest(cats);
      if (close_ < 6 && !inside && (mew -= delta) < 0) {
        place(doorstep, ...cat);
        play(meow(rate), .4, doorstep);
        mew = any(7, 20);
      }

      for (const one of barkers) {
        const [x, y, z] = one.dog, away = Math.hypot(x-eye.x, z-eye.z);
        if (away > 40) { one.left = 0; continue; }
        if (away > 16 || inside) continue;
        if (!one.left && (one.wait -= delta) < 0) one.left = Math.round(any(2, 5));
        else if (one.left && (one.wait -= delta) < 0) {
          place(kennel, x, y+.5, z);
          play(bark(rate, one.size ??= any(.85, 1.35)), .55, kennel);
          one.left--;
          one.wait = one.left ? any(.22, .5) : any(7, 22);
        }
      }
    },
  };
}

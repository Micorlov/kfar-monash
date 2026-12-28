// Sounds of driving the Terrano: diesel engine, rolling tyres, squeal, horn and crashes. Computed here, without recordings.
import { slipping } from './car.js';

const IDLE = 800, REDLINE = 4200; // Turns of the engine per minute.
const GEARS = [9, 17, 26, 36, 50]; // Speed in m/s at the red line in each gear.
const LOOP_RPM = 1500; // The engine speed at which the loop is computed.

/** Advance engine { rpm, gear } with an automatic gearbox. load is 1 while the car is pulling, else 0. */
export function rev(engine, speed, load, dt) {
  const wheels = () => Math.abs(speed)/GEARS[engine.gear]*REDLINE;
  if (speed < 0) engine.gear = 1;
  else if (wheels() > 3900 && engine.gear < GEARS.length-1) engine.gear++;
  else if (wheels() < 1600 && engine.gear > 0) engine.gear--;
  engine.rpm += (Math.max(IDLE + load*900, wheels()) - engine.rpm) * (1 - Math.exp(-9*dt));
}

/** How hard the tyres squeal, from 0 to 1. */
export const squeal = (car, handbrake) => Math.min(1, Math.max(...slipping(car, handbrake)));

/** Sixteen cycles of a four-cylinder diesel. What rings past the end wraps round, so the loop has no seam. */
export function engineLoop(rate) {
  const firing = Math.round(rate*30/LOOP_RPM), wave = new Float32Array(firing*64);
  for (let n = 0; n < 64; n++) {
    const force = [1, .84, .95, .78][n%4] * (.92 + Math.random()*.16);
    for (let i = 0; i < firing*4; i++) {
      const t = i/rate;
      const thump = Math.sin(2*Math.PI*75*t)*Math.exp(-t*38) + .8*Math.sin(2*Math.PI*330*t)*Math.exp(-t*75); // The higher note is what small speakers can play.
      const knock = (Math.random()-.5)*Math.exp(-t*200) + .5*Math.sin(2*Math.PI*1150*t)*Math.exp(-t*220);
      wave[(n*firing+i) % wave.length] += force*(.4*thump + .45*knock);
    }
  }
  return wave;
}

const noise = rate => Float32Array.from({ length: rate*2 }, () => Math.random()*2-1);

function crash(rate) {
  return Float32Array.from({ length: rate*.7 }, (_, i) => {
    const t = i/rate;
    const panels = [310, 517, 843, 1370].reduce((sum, pitch) => sum + Math.sin(2*Math.PI*pitch*t), 0);
    return .7*Math.sin(2*Math.PI*62*t)*Math.exp(-t*14) + .6*(Math.random()*2-1)*Math.exp(-t*20) + .06*panels*Math.exp(-t*9);
  });
}

/** A hollow plastic bin that is knocked over: a dull boom, a crack, and its lid that claps twice more. */
function tumbling(rate) {
  return Float32Array.from({ length: rate*.9 }, (_, i) => {
    const t = i/rate;
    const clap = (from, loud) => t < from ? 0 : loud*Math.exp(-(t-from)*38)*((Math.random()*2-1)*.7+.6*Math.sin(2*Math.PI*205*(t-from))+.35*Math.sin(2*Math.PI*331*(t-from)));
    return .55*Math.sin(2*Math.PI*96*t)*Math.exp(-t*17)+clap(0, 1)+clap(.21, .42)+clap(.38, .26)+clap(.62, .12);
  });
}

/** Create this in a click or key press, or the browser keeps it silent. */
export function carSounds() {
  const context = new AudioContext(), rate = context.sampleRate;
  const buffer = wave => {
    const made = context.createBuffer(1, wave.length, rate);
    made.copyToChannel(wave, 0);
    return made;
  };
  const master = new GainNode(context, { gain: 0 });
  master.connect(new DynamicsCompressorNode(context)).connect(context.destination);
  const layer = (wave, filter) => {
    const source = new AudioBufferSourceNode(context, { buffer: wave, loop: true });
    const tone = new BiquadFilterNode(context, filter), volume = new GainNode(context, { gain: 0 });
    source.connect(tone).connect(volume).connect(master);
    source.start();
    return { pitch: source.playbackRate, tone: tone.frequency, volume: volume.gain };
  };
  const hiss = buffer(noise(rate)), dent = buffer(crash(rate)), hollow = buffer(tumbling(rate));
  const motor = layer(buffer(engineLoop(rate)), { type: 'lowpass' });
  const road = layer(hiss, { type: 'lowpass' });
  const tyres = layer(hiss, { type: 'bandpass', frequency: 1000, Q: 9 });
  // Two notes a third apart, like the pair of horns behind the grille.
  const horn = new GainNode(context, { gain: 0 }), brass = new BiquadFilterNode(context, { type: 'lowpass', frequency: 2600 });
  for (const frequency of [415, 523]) {
    const note = new OscillatorNode(context, { type: 'sawtooth', frequency });
    note.connect(brass);
    note.start();
  }
  brass.connect(horn).connect(master);
  const set = (param, value) => param.setTargetAtTime(value, context.currentTime, .04);

  const engine = { rpm: IDLE, gear: 0 };
  let active = false, muted = false, lastCrash = 0, lastKnock = 0;
  const loudness = () => set(master.gain, active && !muted ? .8 : 0);
  const wake = () => { active && !document.hidden ? context.resume() : context.suspend(); };
  document.addEventListener('visibilitychange', wake);
  context.resume();

  return {
    on(inCar) {
      active = inCar;
      loudness();
      if (active) wake();
      else setTimeout(wake, 300); // Once it has faded out.
    },
    mute(on) {
      muted = on;
      loudness();
    },
    /** Something light was thrown over at this speed in m/s. */
    clatter(knock) {
      if (knock < .8 || context.currentTime < lastKnock+.18) return;
      lastKnock = context.currentTime;
      const source = new AudioBufferSourceNode(context, { buffer: hollow, playbackRate: .9+Math.random()*.25 });
      source.connect(new GainNode(context, { gain: Math.min(1.1, .12+knock/14) })).connect(master);
      source.start();
    },
    /** paved: whether the car is on asphalt or paving, where tyres squeal. */
    update(car, { throttle, handbrake, horn: pressed }, paved, dt) {
      set(horn.gain, pressed ? .3 : 0);
      const load = throttle && !car.braking ? 1 : 0, pace = Math.hypot(car.speed, car.side);
      rev(engine, car.speed, load, dt);
      set(motor.pitch, engine.rpm/LOOP_RPM);
      set(motor.tone, 1500 + engine.rpm*.35 + load*1400);
      set(motor.volume, .4 + load*.3 + engine.rpm/REDLINE*.15);
      set(road.tone, (paved ? 350 : 180) + pace*22);
      set(road.volume, Math.min(1, pace/40) * (paved ? .35 : .9));
      const slide = squeal(car, handbrake);
      set(tyres.tone, 850 + slide*300);
      set(tyres.volume, paved ? slide*1.3 : 0);
      if (car.hit > 1 && context.currentTime > lastCrash + .15) {
        lastCrash = context.currentTime;
        const source = new AudioBufferSourceNode(context, { buffer: dent, playbackRate: .85 + Math.random()*.3 });
        source.connect(new GainNode(context, { gain: Math.min(1.4, .15 + car.hit/10) })).connect(master);
        source.start();
      }
    },
  };
}

// Original, procedural Foley and animal voices. All pitches, envelopes and resonances
// are generated locally and the reusable breath and fibre textures are generated on first use.
const clip = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const tau = 2 * Math.PI;

// Rounded attack and release with independent durations (air drawn in through the nose
// is shorter and thinner than air blown out through the mouth).
function airEnvelope(t, start, length, attack) {
  const v = (t - start) / length;
  if (v < 0 || v >= 1) return 0;
  const u = v < attack ? v / attack : (1 - v) / (1 - attack);
  return u * u * (3 - 2 * u);
}

function breathBuffer(ctx, cat) {
  const rate = Math.min(ctx.sampleRate, 16000);
  const periods = cat ? [2.44, 2.13, 2.68, 2.28] : [2.22, 1.88, 2.58, 2.33];
  const count = Math.ceil(rate * periods.reduce((sum, seconds) => sum + seconds, 0));
  const buffer = ctx.createBuffer(1, count, rate), data = buffer.getChannelData(0);
  let phase = 0, pitch = 1, amplitude = 1, chest = 0, nose = 0, offset = 0;
  const chestCut = 1 - Math.exp(-tau * (cat ? 125 : 290) / rate);
  const noseCut = 1 - Math.exp(-tau * (cat ? 490 : 990) / rate);
  for (let breath = 0; breath < periods.length; breath++) {
    const n = Math.min(count - offset, Math.round(rate * periods[breath]));
    const body = .81 + .25 * Math.random();
    for (let i = 0; i < n; i++) {
      const u = i / n, t = (offset + i) / rate, noise = 2 * Math.random() - 1;
      chest += chestCut * (noise - chest);
      nose += noseCut * (noise - nose);
      if (cat) {
        const out = airEnvelope(u, .008, .58, .27), intake = airEnvelope(u, .57, .425, .35);
        phase += (22.6 + 2.7 * intake - 1.2 * out + .50 * Math.sin(tau * .53 * t)) * pitch / rate;
        if (phase >= 1) {
          phase -= 1;
          pitch = .934 + .136 * Math.random();
          amplitude = .78 + .44 * Math.random();
        }
        // Two resonating surfaces close on each throat pulse. The soft harmonics at
        // 90–150 Hz keep the purr audible on a small speaker without a sharp buzzy edge.
        const p = tau * phase, flutter = amplitude * (1 + .075 * Math.sin(tau * 2.7 * t));
        const low = .14 * Math.sin(p) + .105 * Math.sin(2 * p - .44) + .078 * Math.sin(3 * p + .63);
        const throat = .069 * Math.sin(4 * p - .96) + .050 * Math.sin(5 * p + .47) + .030 * Math.sin(6 * p);
        const breathLevel = .10 + .76 * out + .46 * intake;
        const pulse = (.5 + .5 * Math.cos(p - .25)) ** 2;
        data[offset + i] = body * breathLevel * (flutter * (low + (.93 - .42 * intake)*throat)
          + .27 * chest * (.24 + .76 * pulse) + .043 * (nose - chest) * intake);
      } else {
        // A relaxed dog breathes through its nose. A second little intake on some
        // cycles leaves a pause before the lower, softer, much longer exhale.
        const sniff = airEnvelope(u, .026, .126, .35) + (breath % 3 === 1 ? .61 * airEnvelope(u, .176, .089, .34) : 0);
        const exhale = airEnvelope(u, .32, .44, .23);
        const nostril = nose - .72 * chest;
        data[offset + i] = body * (sniff * (.39 * nostril + .13 * chest) +
          exhale * (.54 * chest + .075 * nostril) * (1 + .075 * Math.sin(tau * 17 * t)));
      }
    }
    offset += n;
  }
  const fade = Math.round(.035 * rate);
  for (let i = 0; i < fade; i++) {
    data[i] *= i / fade;
    data[count - 1 - i] *= i / fade;
  }
  return buffer;
}

// A few fibres flex together, rub, then lose contact. Short, damped wavelets put a
// grain inside each soft cuff of sound. No noise bed plays between patches of coat.
function fibreBuffer(ctx, wool, rough, load) {
  const rate = Math.min(ctx.sampleRate, 22050);
  const seconds = .083 + .027 * wool + .009 * rough + .013 * load;
  const buffer = ctx.createBuffer(2, Math.ceil(rate * seconds), rate);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  const tufts = 2 + Number(wool > .5) + Number(rough > .5);
  const side = Math.random() < .5 ? -1 : 1;
  for (let tuft = 0; tuft < tufts; tuft++) {
    const start = seconds * (.014 + tuft * .48 / tufts + .045 * Math.random());
    const span = seconds * (.48 + .33 * Math.random());
    const pan = side * (.12 - .24 * tuft / (tufts - 1));
    const fibrePitch = (530 + 470 * (1 - wool) + 465 * rough) * (.79 + .46 * Math.random());
    let at = .0007 + .0017 * Math.random();
    while (at < span) {
      const u = at / span;
      const first = Math.round(rate * (start + at));
      const pitch = fibrePitch * (.56 + .84 * Math.random());
      const decay = (.0019 + .0027 * Math.random() + .0011 * wool) * (1.08 - .17 * rough);
      const duration = Math.min(left.length - first, Math.ceil(4.4 * decay * rate));
      const peak = airEnvelope(u, 0, 1, .28 + .09 * rough);
      const sign = Math.random() < .5 ? -1 : 1;
      const strength = sign * (.39 + .61 * Math.random()) * peak * (.54 + .15 * load) / Math.sqrt(tufts);
      // The lower lobe is the pad bearing weight; the upper lobe dies quickly
      // as a small cluster slips past it. Each release has a different pitch.
      for (let j = 0; j < duration; j++) {
        const t = j / rate, z = t / decay;
        const phase = tau * pitch * t * (1 - .055 * Math.min(z, 2));
        const grain = z * Math.exp(-1.55 * z) * (.52 * Math.sin(phase * .46) + .48 * Math.sin(phase + .24));
        const sample = strength * grain;
        left[first + j] += sample * (1 - pan);
        right[first + j] += sample * (1 + pan);
      }
      at += (.0016 + .0037 * Math.random()) * (1 + .18 * wool - .18 * rough);
    }
  }
  return buffer;
}

const CALLS = {
  hello: { duration: .53, notes: [410, 611, 485, 326], vowels: [[520, 1540], [1070, 2240], [830, 1670], [530, 1190]] },
  mrrp: { duration: .26, notes: [244, 273, 348, 227], vowels: [[365, 960], [410, 1050], [515, 1280], [385, 990]] },
  cross: { duration: .50, notes: [380, 515, 474, 305], vowels: [[465, 1510], [990, 2070], [840, 1760], [600, 1330]] },
  woof: { duration: .27, notes: [144, 199, 137, 93], vowels: [[510, 1320], [770, 1510], [535, 1120], [356, 880]] },
  huff: { duration: .29, notes: [100, 111, 98, 80], vowels: [[350, 910], [475, 1120], [386, 890], [290, 690]] }
};

function callBuffer(ctx, name, pitch) {
  const cat = !["huff", "woof"].includes(name), call = CALLS[name];
  const dur = call.duration * (.94 + .12 * Math.random()), rate = Math.min(24000, ctx.sampleRate);
  const buffer = ctx.createBuffer(1, Math.ceil(dur * rate), rate), data = buffer.getChannelData(0);
  const damping = [Math.exp(-Math.PI * (cat ? 145 : 225) / rate), Math.exp(-Math.PI * (cat ? 240 : 410) / rate)];
  let phase = 0, air = 0, body = 0, jitter = 1, y1 = 0, y2 = 0, z1 = 0, z2 = 0, c1 = 0, c2 = 0;
  const variant = .97 + Math.random() * .06;
  for (let i = 0; i < data.length; i++) {
    const u = i / data.length, t = i / rate;
    // The mouth opens quickly, then rounds off over the longer tail of the syllable.
    const at = Math.min(2.99999, u < .20 ? u / .20 : u < .57 ? 1 + (u - .20) / .37 : 2 + (u - .57) / .43);
    const k = Math.floor(at), f = at - k, blend = f * f * (3 - 2 * f);
    const note = (call.notes[k] + (call.notes[k + 1] - call.notes[k]) * blend) * pitch * variant;
    phase += note * (jitter + .014 * Math.sin(tau * t * (cat ? 6.3 : 13))) / rate;
    if (phase >= 1) { phase--; jitter = 1 + (Math.random() - .5) * (cat ? .022 : .09); }
    const white = Math.random() * 2 - 1;
    air += .24 * (white - air);
    body += .105 * (air - body);
    const opening = phase < .49 ? Math.sin(Math.PI * phase / .49) ** 1.15 : 0;
    const voiced = opening - .295;
    let source;
    if (name === "huff") {
      // A soft greeting is mainly an open-mouth exhale. A little chest tone
      // comes in behind the first puff, then disappears before the air runs out.
      source = 1.12 * body + .14 * (air - body) + .07 * voiced * airEnvelope(u, .09, .39, .34);
    } else if (name === "woof") {
      source = voiced * (.20 + .80 * airEnvelope(u, .025, .79, .25)) + body * (.70 + .46 * u);
    } else {
      source = voiced + (.04 + .12 * u ** 2) * air;
    }
    if (!(i % 32)) {
      const mouth = call.vowels[k], next = call.vowels[k + 1];
      c1 = 2 * damping[0] * Math.cos(tau * pitch * (mouth[0] + (next[0] - mouth[0]) * blend) / rate);
      c2 = 2 * damping[1] * Math.cos(tau * pitch * (mouth[1] + (next[1] - mouth[1]) * blend) / rate);
    }
    const y = (1 - damping[0]) * source + c1 * y1 - damping[0] ** 2 * y2;
    const z = (1 - damping[1]) * source + c2 * z1 - damping[1] ** 2 * z2;
    y2 = y1; y1 = y; z2 = z1; z1 = z;
    const onset = 1 - Math.exp(-t / (cat ? .032 : .013));
    const fall = cat ? (1 - u ** 2) ** 1.4 : name === "huff" ? airEnvelope(u, 0, 1, .22) : Math.exp(-2.1 * u) * (1 - u);
    const trill = name === "mrrp" ? .76 + .24 * Math.sin(tau * (19 * t + 4 * t * t)) : 1;
    data[i] = Math.tanh((y * .88 + z * .94 + .27 * source) * 1.65) * onset * fall * trill;
  }
  return buffer;
}

/** A gesture-primed bank on the campus speaker bus. Levels below use acoustic proximity, 0–1. */
export function createPetVoiceBank(ctx, destination, noiseBuffer) {
  const active = new Set(), breaths = new Map(), buffers = new Map();
  let brush = null;
  const fibres = new Map();

  function play(buffer, pan, { loop = false, filter = false, at = ctx.currentTime, offset = 0 } = {}) {
    const source = ctx.createBufferSource(), amp = ctx.createGain();
    const panner = ctx.createStereoPanner?.() || ctx.createGain();
    if (panner.pan) panner.pan.value = clip(pan, -1, 1);
    amp.gain.value = 0;
    source.buffer = buffer;
    source.loop = loop;
    const band = filter && ctx.createBiquadFilter();
    if (band) { band.type = "bandpass"; band.Q.value = .66; source.connect(band).connect(amp); }
    else source.connect(amp);
    amp.connect(panner).connect(destination);
    const voice = { source, amp, band, panner, level: 0 };
    active.add(voice);
    voice.disconnect = () => {
      if (!active.delete(voice)) return;
      for (const node of [source, amp, band, panner]) if (node) node.disconnect();
    };
    source.onended = voice.disconnect;
    source.start(at, offset);
    return voice;
  }

  function stop(voice, release = .06) {
    if (!voice || voice.ending) return;
    voice.ending = true;
    const t = ctx.currentTime, gain = voice.amp.gain;
    gain.cancelScheduledValues(t);
    gain.setTargetAtTime(0, t, release / 4);
    voice.source.stop(t + release);
  }

  function releaseBrush() {
    if (!brush) return;
    for (const voice of brush.grains) if (active.has(voice)) stop(voice, .048);
    brush = null;
  }

  function stroke({ speed, distance, nap = 0, pressure = .7, coat = .35, gain = 1, pan = 0, tail = false }) {
    if (speed < .007 || pressure < .015 || gain < .005) { releaseBrush(); return; }
    const t = ctx.currentTime, movement = Math.tanh(speed * 2.15);
    const rough = (1 - clip(nap, -1, 1)) / 2, wool = clip(coat), load = clip(pressure);
    if (!brush || t - brush.last > .15) {
      releaseBrush();
      brush = { last: t - 1 / 60, remaining: 0, length: 0, grains: new Set() };
    }
    const elapsed = clip(t - brush.last, 0, .075);
    brush.last = t;
    const travel = Math.min(.12, distance ?? speed * elapsed);
    if (!(travel > 0)) return;
    const spacing = (.036 + .014 * wool) / (1 + .30 * rough + .16 * load);
    const coatIndex = wool < .4 ? 0 : wool < .8 ? 1 : 2, grains = brush.grains;
    for (const v of grains) if (!active.has(v)) grains.delete(v);
    // Distribute coalesced pointer samples over a few milliseconds rather than piling up
    // their transients at the same audio frame.
    let atDistance = brush.remaining, emitted = 0;
    while (atDistance < travel && emitted < 5) {
      const raised = Math.random() < rough * rough * (3 - 2 * rough) ? 1 : 0;
      const fullPalm = Math.random() < load * load * (3 - 2 * load) ? 1 : 0;
      const family = coatIndex * 4 + raised * 2 + fullPalm;
      if (!fibres.has(family)) {
        fibres.set(family, Array.from({ length: 6 }, () => fibreBuffer(ctx, [0, .59, .96][coatIndex], raised, fullPalm)));
      }
      const bank = fibres.get(family);
      const at = t + Math.min(.026, elapsed) * atDistance / travel;
      const voice = play(bank[Math.floor(Math.random() * bank.length)], pan, { at });
      voice.source.playbackRate.value = (.91 + movement * .16 + rough * .10) * (.87 + Math.random() * .24);
      const attack = .55 + .45 * Math.tanh((brush.length + atDistance) / .031);
      voice.amp.gain.value = gain * attack * (tail ? .36 : 1) * (.12 + .80 * load ** .8) *
        (.33 + .78 * Math.sqrt(movement)) * (.88 - .09 * rough) * (.86 + .24 * wool) * (.80 + Math.random() * .40);
      grains.add(voice);
      atDistance += spacing * (.56 + Math.random() * 1.0);
      emitted++;
    }
    brush.remaining = Math.max(0, atDistance - travel);
    brush.length += travel;
  }

  function breath(name, level, pan = 0) {
    let voice = breaths.get(name);
    if (level < .008) { if (voice) { stop(voice, .19); breaths.delete(name); } return; }
    if (!voice) {
      if (!buffers.has(name)) buffers.set(name, breathBuffer(ctx, name === "purr"));
      voice = play(buffers.get(name), pan, { loop: true });
      breaths.set(name, voice);
    }
    if (Math.abs(level - voice.level) > .009) {
      voice.amp.gain.setTargetAtTime(level * (name === "purr" ? .83 : .75), ctx.currentTime, .16);
      voice.level = level;
    }
    if (voice.panner.pan && Math.abs(voice.panner.pan.value - pan) > .03) {
      voice.panner.pan.setTargetAtTime(clip(pan, -1, 1), ctx.currentTime, .07);
    }
  }

  function call(name, { gain = .7, pan = 0, pitch = 1, count = 1 } = {}) {
    let at = ctx.currentTime + .006, end = at;
    for (let i = 0; i < count; i++) {
      const buffer = callBuffer(ctx, name, pitch);
      const voice = play(buffer, pan, { at });
      const level = name === "huff" ? .33 : name === "mrrp" ? .56 : .85;
      voice.amp.gain.value = clip(gain) * (i ? .75 : 1) * level;
      end = at + buffer.duration;
      at = end + .12 + .05 * Math.random();
    }
    return end - ctx.currentTime;
  }

  function pat(kind = "cat") {
    const t = ctx.currentTime;
    const voice = play(noiseBuffer(), 0, { filter: true, offset: Math.random() });
    voice.band.frequency.value = kind === "dog" ? 480 : 690;
    voice.amp.gain.setValueAtTime(0, t);
    voice.amp.gain.linearRampToValueAtTime(.085, t + .018);
    voice.amp.gain.setTargetAtTime(0, t + .022, .023);
    voice.source.stop(t + .15);
  }

  function hush(immediate = false) {
    brush = null;
    breaths.clear();
    for (const voice of active) {
      if (immediate) {
        voice.source.stop();
        voice.disconnect();
      } else stop(voice);
    }
  }

  return {
    stroke, releaseBrush, breath, hush, pat,
    meow(options = {}) { return call(["hello", "mrrp", "cross"].includes(options.mood) ? options.mood : "hello", options); },
    bark(options = {}) { return call(options.mood === "huff" ? "huff" : "woof", { ...options, pitch: 1 / (options.size || 1) }); },
    dispose() { hush(true); buffers.clear(); fibres.clear(); }
  };
}

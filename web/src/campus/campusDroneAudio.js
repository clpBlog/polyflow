// Local rotor and air noise for the sightseeing drone and helicopter. The mix feeds both speakers
// and an optional recording branch; no microphone, sample download or device access is used.
const SOUND_KEY = "polyflow.campusDroneSound";
const OFFSETS = [-0.023, -0.007, 0.011, 0.027];

function glide(param, value, now, seconds) {
  if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(now);
  else {
    const current = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(current, now);
  }
  param.linearRampToValueAtTime(value, now + seconds);
}

function buildVoice(context, helicopter) {
  const mix = context.createGain(), filter = context.createBiquadFilter(), thrust = context.createGain();
  filter.type = "lowpass";
  filter.frequency.value = 460;
  filter.Q.value = 0.55;
  thrust.gain.value = 0.23;
  thrust.connect(filter).connect(mix);
  mix.gain.value = 0;
  mix.connect(context.destination);

  // The drone beats between four motors. For the helicopter, the first oscillator
  // instead pulses both the engine and the wash as each main rotor blade passes.
  const pulse = helicopter ? context.createGain() : null;
  if (pulse) {
    pulse.gain.value = 0.18;
    pulse.connect(thrust.gain);
  }
  const wave = context.createPeriodicWave(new Float32Array(7), new Float32Array([0, 1, 0.46, 0.23, 0.11, 0.05, 0.018]));
  const rotors = OFFSETS.map((offset, i) => {
    const osc = context.createOscillator();
    osc.setPeriodicWave(wave);
    osc.frequency.value = helicopter ? 0 : 46 * (1 + offset);
    osc.connect(pulse && i === 0 ? pulse : thrust);
    osc.start();
    return osc;
  });
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 1.25), context.sampleRate);
  const samples = buffer.getChannelData(0);
  let smooth = 0;
  for (let i = 0; i < samples.length; i++) {
    smooth = 0.64 * smooth + 0.36 * (Math.random() * 2 - 1);
    // Fade both ends of the loop to the same zero crossing.
    samples[i] = smooth * Math.min(1, i / 160, (samples.length - i - 1) / 160);
  }
  const air = context.createBufferSource(), band = context.createBiquadFilter(), airGain = context.createGain();
  air.buffer = buffer;
  air.loop = true;
  band.type = "bandpass";
  band.frequency.value = helicopter ? 410 : 670;
  band.Q.value = 0.64;
  airGain.gain.value = 0.23;
  pulse?.connect(airGain.gain);
  air.connect(band).connect(airGain).connect(mix);
  air.start();
  return { context, mix, filter, rotors, air, airGain, helicopter, output: null };
}

export function createDroneAudio(win) {
  const doc = win.document, Audio = win.AudioContext || win.webkitAudioContext;
  let muted = false;
  try { muted = win.localStorage.getItem(SOUND_KEY) === "off"; } catch { /* Preferences are optional in private browsing. */ }
  let flight = null, voice = null, retiring = null, timer = 0;
  let inView = true, foreground = true, pageActive = true, disposed = false, failed = false;
  let lastLoad = NaN, lastTurn = NaN, lastAudible = false;

  function destroy(v) {
    if (!v) return;
    for (const node of [...v.rotors, v.air]) {
      try { node.stop(); } catch { /* Already stopped by the audio device. */ }
    }
    for (const track of v.output?.stream.getTracks() || []) track.stop();
    try { v.context.close().catch(() => {}); } catch { /* Already closed. */ }
  }

  function finishTail() {
    win.clearTimeout(timer);
    timer = 0;
    destroy(retiring);
    retiring = null;
  }

  function release(tail = false) {
    finishTail();
    const v = voice;
    voice = null;
    lastLoad = lastTurn = NaN;
    lastAudible = false;
    if (!v) return;
    if (tail && v.context.state === "running") {
      const now = v.context.currentTime;
      glide(v.mix.gain, 0, now, 0.16);
      if (!v.helicopter) v.rotors.forEach((rotor, i) => glide(rotor.frequency, 43 * (1 + OFFSETS[i]), now, 0.15));
      retiring = v;
      timer = win.setTimeout(finishTail, 185);
    } else destroy(v);
  }

  function shouldPlay() {
    return !!flight && !disposed && !muted && inView && foreground && pageActive && !doc.hidden;
  }

  function resume() {
    if (!shouldPlay()) return;
    const ctx = voice?.context;
    if (ctx && ctx.state !== "running" && ctx.state !== "closed") {
      try { ctx.resume().catch(() => {}); } catch { /* A later user gesture may unlock audio. */ }
    }
  }

  function updateVoice() {
    const play = shouldPlay();
    const helicopter = Number.isFinite(flight?.rotorSpeed);
    if (voice && voice.helicopter !== helicopter) release();
    if (play && !voice && Audio && !failed) {
      finishTail();
      let ctx;
      try {
        ctx = new Audio();
        voice = buildVoice(ctx, helicopter);
        resume();
      } catch {
        failed = true;
        try { ctx?.close().catch(() => {}); } catch { /* Audio unavailable on this device. */ }
      }
    }
    if (!voice) return;
    const { context, mix, rotors, filter, airGain } = voice, now = context.currentTime;
    if (!play) {
      if (lastAudible) glide(mix.gain, 0, now, 0.035);
      lastAudible = false;
      return;
    }
    if (helicopter) {
      const speed = Math.max(0, Math.min(1, flight.rotorSpeed));
      if (lastAudible && speed === lastLoad) return;
      const pass = 24 * speed; // Four blades at six revolutions per second.
      const frequencies = [pass, pass * 3, pass * 5.01, pass * 8.34];
      rotors.forEach((osc, i) => glide(osc.frequency, frequencies[i], now, 0.075));
      glide(filter.frequency, 95 + 275 * speed, now, 0.075);
      glide(airGain.gain, 0.22 + 0.16 * speed, now, 0.075);
      glide(mix.gain, 0.14 * speed, now, lastAudible ? 0.075 : 0.2);
      lastLoad = speed;
      lastAudible = true;
      return;
    }
    const { forward = 0, right = 0, lift = 0, turn = 0 } = flight.input || {};
    const load = Math.max(-0.3, Math.min(1, 0.49 * Math.min(1, Math.hypot(forward, right)) +
      0.76 * Math.max(0, lift) + 0.3 * Math.min(0, lift) + 0.16 * Math.abs(turn) + (flight.takingOff ? 0.48 : 0)));
    if (lastAudible && Math.abs(load - lastLoad) < 0.018 && Math.abs(turn - lastTurn) < 0.025) return;
    const transition = lastAudible ? 0.15 : 0.28;
    const frequency = 90 + 34 * load;
    rotors.forEach((rotor, i) => glide(rotor.frequency, frequency * (1 + OFFSETS[i]) + (i % 2 ? 2.4 : -2.4) * turn, now, transition));
    glide(filter.frequency, 490 + 235 * load, now, transition);
    glide(airGain.gain, 0.22 + 0.13 * load, now, transition);
    glide(mix.gain, 0.122 + 0.023 * load, now, transition);
    lastLoad = load;
    lastTurn = turn;
    lastAudible = true;
  }

  function endFlight() {
    if (!flight) return;
    flight = null;
    release(pageActive && foreground && !doc.hidden);
  }

  function visibility() {
    if (doc.hidden) release();
    else { updateVoice(); resume(); }
  }
  function blur() { foreground = false; updateVoice(); }
  function focus() { foreground = true; updateVoice(); resume(); }
  function hide() { pageActive = false; release(); }
  function show() { pageActive = true; updateVoice(); resume(); }
  win.addEventListener("blur", blur);
  win.addEventListener("focus", focus);
  win.addEventListener("pagehide", hide);
  win.addEventListener("pageshow", show);
  doc.addEventListener("visibilitychange", visibility);

  return {
    get muted() { return muted; },
    get available() { return typeof Audio === "function" && !failed; },
    update(view) {
      if (!view) { endFlight(); return; }
      if (!flight) failed = false;
      flight = view;
      updateVoice();
    },
    setSceneActive(value) {
      inView = value;
      if (!value) release();
      else { updateVoice(); resume(); }
    },
    toggle() {
      muted = !muted;
      try { win.localStorage.setItem(SOUND_KEY, muted ? "off" : "on"); } catch { /* This session still remembers the choice. */ }
      failed = false;
      updateVoice();
      if (!muted) resume();
      return !muted;
    },
    unlock: resume,
    endFlight,
    recordingStream() {
      if (!shouldPlay()) return null;
      updateVoice();
      resume();
      if (!voice || typeof voice.context.createMediaStreamDestination !== "function") return null;
      try {
        if (!voice.output) {
          voice.output = voice.context.createMediaStreamDestination();
          voice.mix.connect(voice.output);
        }
        return voice.output.stream;
      } catch { return null; }
    },
    dispose() {
      disposed = true;
      flight = null;
      release();
      win.removeEventListener("blur", blur);
      win.removeEventListener("focus", focus);
      win.removeEventListener("pagehide", hide);
      win.removeEventListener("pageshow", show);
      doc.removeEventListener("visibilitychange", visibility);
    }
  };
}

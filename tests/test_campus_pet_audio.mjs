import assert from "node:assert/strict";
import test from "node:test";
import { createPetVoiceBank } from "../web/src/campus/campusPetAudio.js";

function testBank() {
  const sources = [];
  const node = () => ({ connect: (to) => to, disconnect() {} });
  const param = () => ({ value: 0, cancelScheduledValues() {}, setTargetAtTime() {} });
  const ctx = {
    currentTime: 0, sampleRate: 24000,
    createGain: () => ({ ...node(), gain: param() }),
    createStereoPanner: () => ({ ...node(), pan: param() }),
    createBuffer: (channels, n, rate) => {
      const data = Array.from({ length: channels }, () => new Float32Array(n));
      return { duration: n / rate, getChannelData: (i) => data[i] };
    },
    createBufferSource() {
      const source = {
        ...node(), playbackRate: param(),
        connect(to) { this.output = to; return to; },
        start(t) { this.at = t; },
        stop(t) { this.stopAt = t; }
      };
      sources.push(source);
      return source;
    }
  };
  const bank = createPetVoiceBank(ctx, node());
  return { bank, ctx, sources };
}

test("brush grains follow distance, end without another pointer event and release with the hand", () => {
  const { bank, ctx, sources } = testBank();
  const sample = { speed: .43, pressure: .63, coat: .94, nap: -.8 };
  for (let i = 0; i < 16; i++) {
    ctx.currentTime += .018;
    bank.stroke({ ...sample, distance: .008 });
  }
  assert.ok(sources.length > 2 && sources.length < 20);
  for (const voice of sources) {
    assert.equal(voice.loop, false, "a motionless pointer cannot leave a continuous friction sound");
    assert.ok(voice.buffer.duration / voice.playbackRate.value < .23);
  }
  const moving = sources.length;
  for (let i = 0; i < 10; i++) {
    ctx.currentTime += .015;
    bank.stroke({ ...sample, distance: 0 });
  }
  assert.equal(sources.length, moving, "stationary pressure never starts a grain");
  bank.releaseBrush();
  assert.ok(sources.every((voice) => voice.stopAt <= ctx.currentTime + .06));
  bank.dispose();
});

test("a tail stroke is softer than the same palm stroke on the body", () => {
  const { bank, sources } = testBank();
  const sample = { distance: .002, speed: .45, pressure: .65, nap: .85, coat: .94 };
  bank.stroke(sample);
  bank.releaseBrush();
  bank.stroke({ ...sample, tail: true });
  assert.equal(sources.length, 2);
  const ratio = sources[1].output.gain.value / sources[0].output.gain.value;
  assert.ok(ratio > .23 && ratio < .55);
  bank.dispose();
});

test("the dog's nasal breathing leaves silence between breaths", () => {
  const { bank, ctx, sources } = testBank();
  bank.breath("pant", .7);
  const [voice] = sources, buffer = voice.buffer;
  const data = buffer.getChannelData(0), rate = data.length / buffer.duration;
  let longest = 0, quiet = 0, audible = 0;
  for (const sample of data) {
    if (Math.abs(sample) < .00001) {
      longest = Math.max(longest, ++quiet);
    } else {
      if (Math.abs(sample) > .01) audible++;
      quiet = 0;
    }
  }
  assert.ok(longest / rate > .4);
  assert.ok(audible / rate > .75);
  bank.breath("pant", 0);
  assert.ok(voice.stopAt < ctx.currentTime + .2);
  bank.dispose();
});

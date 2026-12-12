import test from "node:test";
import assert from "node:assert/strict";
import { createCampusLandscape } from "../web/src/campus/campusLandscape.js";

function fixture() {
  const doc = Object.assign(new EventTarget(), { documentElement: {}, fullscreenElement: null });
  const orientation = new EventTarget();
  const win = Object.assign(new EventTarget(), {
    innerWidth: 390, innerHeight: 844, screen: { orientation }, navigator: { maxTouchPoints: 5 }
  });
  const history = [];
  const controls = createCampusLandscape(win, doc, view => history.push(view));
  const resize = (width, height) => {
    Object.assign(win, { innerWidth: width, innerHeight: height });
    win.dispatchEvent(new Event("resize"));
  };
  const native = element => {
    doc.fullscreenElement = element;
    doc.dispatchEvent(new Event("fullscreenchange"));
  };
  return { controls, win, doc, orientation, history, resize, native };
}

test("the landscape button requests fullscreen during activation and follows the actual viewport while locked", async () => {
  const { controls, doc, orientation, history, resize, native } = fixture();
  const events = [];
  doc.documentElement.requestFullscreen = () => { events.push("fullscreen"); native(doc.documentElement); };
  orientation.lock = direction => events.push(direction);
  orientation.unlock = () => events.push("unlock");
  const entered = controls.enter();
  assert.deepEqual(events, ["fullscreen"]);
  assert.deepEqual(history.at(-1), { active: true, rotated: true, restore: true });
  await entered;
  assert.deepEqual(events, ["fullscreen", "landscape"]);
  resize(844, 390);
  assert.deepEqual(history.at(-1), { active: true, rotated: false, restore: true });
  resize(390, 844);
  assert.equal(history.at(-1).rotated, true);
  native(null);
  assert.deepEqual(history.at(-1), { active: false, rotated: false, restore: true });
  assert.equal(events.at(-1), "unlock");
  controls.dispose();
});

test("fullscreen and lock denial still allow a portrait-locked or API-less phone to play and exit", async () => {
  for (const denied of [false, true]) {
    const { controls, doc, orientation, history } = fixture();
    if (denied) {
      doc.documentElement.requestFullscreen = async () => { throw new Error("denied"); };
      orientation.lock = async () => { throw new Error("portrait-locked"); };
    }
    await controls.enter();
    assert.equal(history.at(-1).rotated, true);
    controls.exit();
    assert.equal(history.at(-1).active, false);
    controls.dispose();
  }
});

test("turning a phone during play enters a landscape stage without requesting permissions and respects dismissal", () => {
  const { controls, win, doc, orientation, history, resize } = fixture();
  doc.documentElement.requestFullscreen = () => assert.fail("a physical turn must not request fullscreen");
  orientation.lock = () => assert.fail("a physical turn needs no lock");
  resize(844, 390);
  assert.equal(history.length, 0);
  controls.setPlaying(true);
  assert.deepEqual(history.at(-1), { active: true, rotated: false, restore: true });
  controls.exit();
  resize(850, 380);
  assert.equal(history.at(-1).active, false);
  resize(390, 844);
  resize(844, 390);
  assert.equal(history.at(-1).active, true);
  resize(390, 844);
  assert.equal(history.at(-1).active, false);
  win.navigator.maxTouchPoints = 0;
  resize(844, 390);
  assert.equal(history.at(-1).active, false);
  controls.dispose();
});

test("leaving the campus while fullscreen is pending releases a later native grant", async () => {
  const { controls, doc, history, native, resize } = fixture();
  let grant, exits = 0;
  doc.documentElement.requestFullscreen = () => new Promise(resolve => {
    grant = () => { native(doc.documentElement); resolve(); };
  });
  doc.exitFullscreen = () => { exits++; native(null); };
  const entered = controls.enter();
  controls.dispose();
  assert.deepEqual(history.at(-1), { active: false, rotated: false, restore: false });
  grant();
  await entered;
  controls.setPlaying(true);
  resize(844, 390);
  assert.equal(history.length, 2);
  assert.equal(exits, 1);
});

test("page navigation releases only the native session this game owns", async () => {
  for (const alreadyFullscreen of [false, true]) {
    const { controls, win, doc, orientation, history, native } = fixture();
    let locks = 0, unlocks = 0, exits = 0;
    if (alreadyFullscreen) native(doc.documentElement);
    doc.documentElement.requestFullscreen = () => native(doc.documentElement);
    doc.exitFullscreen = () => { exits++; native(null); };
    orientation.lock = () => { locks++; };
    orientation.unlock = () => { unlocks++; };
    await controls.enter();
    win.dispatchEvent(new Event("pagehide"));
    assert.deepEqual(history.at(-1), { active: false, rotated: false, restore: false });
    assert.equal(exits, alreadyFullscreen ? 0 : 1);
    assert.equal(unlocks, locks);
    assert.equal(unlocks, alreadyFullscreen ? 0 : 1);
    controls.dispose();
  }
});

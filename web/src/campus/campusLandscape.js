// The stage can remain horizontal even when the OS declines a fullscreen or
// orientation request. Use the layout viewport to decide whether to rotate it.
export function createCampusLandscape(win, doc, onChange) {
  const root = doc.documentElement;
  const orientation = win.screen?.orientation;
  const fullscreenElement = () => doc.fullscreenElement || doc.webkitFullscreenElement;
  const wide = () => win.innerWidth > win.innerHeight;
  const phone = () => Math.min(win.innerWidth, win.innerHeight) <= 700 &&
    (win.navigator?.maxTouchPoints > 0 || win.matchMedia?.("(pointer: coarse)").matches);
  let current = null, playing = false, dismissed = false, disposed = false;
  let active = false, rotated = false;

  function publish(restore = true) {
    const next = !!current, turn = next && !wide();
    if (active === next && rotated === turn) return;
    active = next;
    rotated = turn;
    onChange({ active, rotated, restore });
  }

  function unlock() {
    try { orientation?.unlock?.(); } catch { /* The OS may already have released it. */ }
  }

  function leaveFullscreen() {
    if (fullscreenElement() !== root) return;
    try { Promise.resolve((doc.exitFullscreen || doc.webkitExitFullscreen)?.call(doc)).catch(() => {}); }
    catch { /* A native exit can race the in-game exit button. */ }
  }

  function finish(restore = true) {
    const previous = current;
    if (!previous) return;
    current = null;
    dismissed = playing && wide();
    publish(restore);
    if (previous.locked) unlock();
    if (previous.requested) leaveFullscreen();
  }

  function viewportChanged() {
    if (disposed) return;
    if (!wide() || !playing) dismissed = false;
    if (current?.natural && (!playing || !wide())) finish();
    else if (!current && playing && !dismissed && wide() && phone()) {
      // An already-sideways phone needs neither permission nor a direction lock.
      current = { natural: true };
    }
    publish();
  }

  function fullscreenChanged() {
    if (!current || current.natural) return;
    if (fullscreenElement() === root) current.sawFullscreen = true;
    else if (current.sawFullscreen) finish();
  }

  async function enter() {
    if (disposed || current) return;
    const session = { natural: false, requested: false, locked: false, sawFullscreen: fullscreenElement() === root };
    current = session;
    publish();
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!fullscreenElement() && request) {
      session.requested = true;
      // Run in the click handler, before the first await, to retain user activation.
      try { await request.call(root); } catch { session.requested = false; }
      if (current !== session) {
        if (!current?.requested && session.requested) leaveFullscreen();
        return;
      }
      session.sawFullscreen ||= fullscreenElement() === root;
    }
    if (!orientation?.lock || (fullscreenElement() && !session.requested)) return;
    session.locked = true;
    try {
      await orientation.lock("landscape");
      if (current !== session && !current?.locked) unlock();
    } catch { session.locked = false; }
  }

  const onPageHide = () => finish(false);
  win.addEventListener("resize", viewportChanged);
  win.addEventListener("orientationchange", viewportChanged);
  win.addEventListener("pagehide", onPageHide);
  orientation?.addEventListener?.("change", viewportChanged);
  doc.addEventListener("fullscreenchange", fullscreenChanged);
  doc.addEventListener("webkitfullscreenchange", fullscreenChanged);
  return {
    enter, exit: finish,
    setPlaying(value) {
      playing = value;
      viewportChanged();
    },
    dispose() {
      disposed = true;
      finish(false);
      win.removeEventListener("resize", viewportChanged);
      win.removeEventListener("orientationchange", viewportChanged);
      win.removeEventListener("pagehide", onPageHide);
      orientation?.removeEventListener?.("change", viewportChanged);
      doc.removeEventListener("fullscreenchange", fullscreenChanged);
      doc.removeEventListener("webkitfullscreenchange", fullscreenChanged);
    }
  };
}

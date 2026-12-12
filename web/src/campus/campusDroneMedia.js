// Drone media is copied from the freshly rendered WebGL canvas; controls stay in the DOM.
const FPS = 30, VIDEO_LONG_EDGE = 1920;
const VIDEO_TYPES = [
  "video/mp4;codecs=avc1", "video/mp4;codecs=avc1.42E028", "video/mp4",
  "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"
];
const VIDEO_AUDIO_TYPES = [
  "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4",
  "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"
];

/** Center crop in the coordinate system supplied by the caller (CSS or backing-store pixels). */
export function droneMediaFrame(width, height, ratio = "original") {
  let aspect = width / height;
  if (ratio === "3:4") aspect = 3 / 4;
  else if (ratio === "9:16") aspect = 9 / 16;
  else if (Number.isFinite(ratio) && ratio > 0) aspect = ratio;
  if (!(width > 0 && height > 0)) return { x: 0, y: 0, width: 0, height: 0 };
  const w = Math.min(width, height * aspect), h = Math.min(height, width / aspect);
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

function outputSize(source, ratio, video, nativeRender = false) {
  const rect = droneMediaFrame(source.width, source.height, ratio), long = Math.max(rect.width, rect.height);
  if (!long) throw new DOMException("The flight view has no image yet.", "InvalidStateError");
  const portrait = ratio === "3:4" ? [3, 4] : ratio === "9:16" ? [9, 16] : null;
  const minimum = portrait ? (video ? 720 : 1080) / rect.width : (video ? 1280 : 1920) / long;
  const requested = nativeRender ? Math.max(1, minimum) : 1;
  const scale = Math.min(requested, (video ? VIDEO_LONG_EDGE : 4096) / long, Math.sqrt((video ? 3_500_000 : 5_000_000) / (rect.width * rect.height)));
  const dimension = n => video ? Math.max(2, 2 * Math.round(n * scale / 2)) : Math.max(1, Math.round(n * scale));
  if (portrait) {
    // Exact publishing ratios, with even dimensions for chroma-subsampled video encoders.
    const quantum = video ? 2 : 1;
    const units = Math.max(quantum, quantum * Math.floor(Math.min(rect.width / portrait[0], rect.height / portrait[1]) * scale / quantum + 1e-7));
    return { width: portrait[0] * units, height: portrait[1] * units };
  }
  return { width: dimension(rect.width), height: dimension(rect.height) };
}

function captureSurface(source, size) {
  const canvas = source.ownerDocument.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new DOMException("An image surface is unavailable.", "NotSupportedError");
  context.imageSmoothingQuality = "high";
  function copy() {
    // Lock the output aspect and dimensions even if the user rotates or resizes during a clip.
    const crop = droneMediaFrame(source.width, source.height, canvas.width / canvas.height);
    if (!crop.width || !crop.height) throw new DOMException("The flight image is unavailable.", "InvalidStateError");
    context.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
  }
  return { canvas, copy };
}

function extensionFor(type) {
  const container = type.toLowerCase().split(";")[0].trim();
  if (container === "video/mp4") return "mp4";
  if (container === "video/webm") return "webm";
  if (container === "video/x-matroska") return "mkv";
  if (container === "video/ogg") return "ogv";
  throw new DOMException("The recorder returned an unknown video format.", "EncodingError");
}

/** Photos resolve to a Blob and dimensions; recording.done also includes duration in seconds. */
export function createDroneMedia(scene) {
  if (scene.droneMedia) return scene.droneMedia;
  const source = scene.canvas, doc = source.ownerDocument, win = doc.defaultView;
  let current = null, pendingFrame = null, disposed = false;

  function checkFlight() {
    if (disposed || scene.disposed || !scene.droneView || scene.active === false || doc.hidden) {
      throw new DOMException("Capture needs an active drone flight.", "InvalidStateError");
    }
  }

  function prepare(ratio, video) {
    checkFlight();
    const nativePhoto = !video && !!scene.renderDronePhoto;
    const size = outputSize(source, ratio, video, nativePhoto);
    const surface = captureSurface(source, size);
    if (nativePhoto) {
      const crop = droneMediaFrame(scene.size.width, scene.size.height, size.width / size.height);
      scene.renderDronePhoto(size, crop, surface.copy);
      return surface;
    }
    // One on-demand shutter render. Copy inside that render, before the browser can discard
    // the WebGL drawing buffer. All subsequent video frames share the scene's normal renders.
    pendingFrame = surface;
    try { scene.render(); } finally { pendingFrame = null; }
    return surface;
  }

  async function photo(ratio = "original") {
    const { canvas } = prepare(ratio, false);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(value => {
      if (value?.size && value.type === "image/jpeg") resolve(value);
      else reject(new DOMException("JPEG encoding failed.", "EncodingError"));
    }, "image/jpeg", 0.94));
    return { blob, extension: "jpg", width: canvas.width, height: canvas.height };
  }

  function start(ratio = "original") {
    if (current) throw new DOMException("A recording is already open.", "InvalidStateError");
    if (!api.canRecord) throw new DOMException("This browser cannot record canvas video.", "NotSupportedError");
    checkFlight();
    const target = outputSize(source, ratio, true, true);
    let boosted = false;
    function restore() {
      if (!boosted) return;
      boosted = false;
      scene.setDroneVideoSize(null);
    }
    try {
      if (scene.setDroneVideoSize) {
        boosted = true;
        scene.setDroneVideoSize(target);
      }
      return record(ratio, restore);
    } catch (error) { restore(); throw error; }
  }

  function record(ratio, restore) {
    const surface = prepare(ratio, true), { canvas } = surface;
    const stream = canvas.captureStream(FPS), track = stream.getVideoTracks()[0];
    if (!track) {
      for (const item of stream.getTracks()) item.stop();
      throw new DOMException("The canvas has no video track.", "NotSupportedError");
    }
    // The flight owns the speaker output. Each clip owns a private track from that same mix.
    let mix, audioTrack, audioUnavailable = false;
    try {
      mix = scene.droneAudio?.recordingStream();
      const sourceTrack = mix?.getAudioTracks().find(item => item.readyState === "live");
      if (sourceTrack) {
        audioTrack = sourceTrack.clone();
        stream.addTrack(audioTrack);
      }
    } catch {
      audioUnavailable = true;
      audioTrack?.stop();
      audioTrack = null;
    }
    let recorder, failure, stopping = false, finished = false, timeout, endTime;
    let resolveDone, rejectDone;
    const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
    const chunks = [], { width, height } = canvas;
    const handle = { done, stop, width, height };
    let started, manualSamples = typeof track.requestFrame === "function";
    const videoBitsPerSecond = Math.round(Math.min(10_000_000, Math.max(1_500_000, width * height * 5)));

    function requestSample() {
      if (!manualSamples) return;
      try { track.requestFrame(); } catch { manualSamples = false; }
    }

    function finish() {
      if (finished) return;
      finished = true;
      win.clearTimeout(timeout);
      doc.removeEventListener("visibilitychange", visibility);
      win.removeEventListener("pagehide", stop);
      track.removeEventListener("ended", stop);
      source.removeEventListener("webglcontextlost", stop);
      for (const item of stream.getTracks()) item.stop();
      if (recorder) recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      if (current?.handle === handle) current = null;
      restore();
      try {
        if (failure) throw failure;
        if (!chunks.length) throw new DOMException("The recorder produced no video frames.", "EncodingError");
        const type = chunks.find(chunk => chunk.type)?.type || recorder.mimeType;
        const extension = extensionFor(type);
        const blob = new Blob(chunks, { type });
        resolveDone({ blob, extension, width, height, audioUnavailable: audioUnavailable || (!!mix && !audioTrack),
          duration: ((endTime ?? win.performance.now()) - started) / 1000 });
      } catch (error) { rejectDone(error); }
      chunks.length = 0;
    }

    function stop() {
      if (stopping || finished) return done;
      stopping = true;
      endTime = win.performance.now();
      restore();
      try {
        if (recorder.state !== "inactive") recorder.stop();
        // The last dataavailable precedes stop. A broken encoder must still release its stream.
        timeout = win.setTimeout(() => {
          failure ||= new DOMException("The video encoder did not finish.", "EncodingError");
          finish();
        }, 5000);
      } catch (error) { failure = error; finish(); }
      return done;
    }

    function visibility() { if (doc.hidden) stop(); }

    // Browsers can advertise a codec and still reject its configuration at start time.
    // Try the next supported encoder, and finally the browser's own default configuration.
    let lastError;
    function startEncoder(types) {
      for (const mimeType of [...types, ""]) {
        if (mimeType && win.MediaRecorder.isTypeSupported && !win.MediaRecorder.isTypeSupported(mimeType)) continue;
        try {
          const options = { videoBitsPerSecond };
          if (mimeType) options.mimeType = mimeType;
          if (audioTrack) options.audioBitsPerSecond = 96000;
          recorder = new win.MediaRecorder(stream, options);
          recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
          recorder.onerror = event => {
            failure = event.error || new DOMException("The video encoder failed.", "EncodingError");
            stop();
          };
          recorder.onstop = finish;
          recorder.start(1000);
          return;
        } catch (error) {
          lastError = error;
          if (recorder) recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
          recorder = null;
        }
      }
    }
    if (audioTrack) {
      startEncoder(VIDEO_AUDIO_TYPES);
      if (!recorder) {
        stream.removeTrack(audioTrack);
        audioTrack.stop();
        audioTrack = null;
      }
    }
    if (!recorder) startEncoder(VIDEO_TYPES);
    if (!recorder) {
      for (const item of stream.getTracks()) item.stop();
      throw lastError || new DOMException("No supported video encoder was found.", "NotSupportedError");
    }
    started = win.performance.now();
    let nextFrame = started;
    current = { handle, get active() { return !stopping && !finished; }, frame(now) {
      if (stopping || finished || now + 1 < nextFrame) return;
      try {
        surface.copy();
        // Some canvases coalesce identical frames while hovering. Request a fresh sample
        // where the browser exposes that option; captureStream(FPS) also works without it.
        requestSample();
        nextFrame = Math.max(nextFrame + 1000 / FPS, now);
      } catch (error) { failure = error; stop(); }
    } };
    track.addEventListener("ended", stop);
    source.addEventListener("webglcontextlost", stop);
    doc.addEventListener("visibilitychange", visibility);
    win.addEventListener("pagehide", stop);
    requestSample();
    scene.requestRender();
    return handle;
  }

  const api = {
    get canRecord() { return typeof win.MediaRecorder === "function" && typeof source.captureStream === "function"; },
    get needsFrames() { return !!current?.active; },
    get recording() { return current?.handle || null; },
    photo, start,
    stop() { return current?.handle.stop() || Promise.resolve(null); },
    frame(now) {
      pendingFrame?.copy();
      current?.frame(now);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      current?.handle.stop();
      if (scene.droneMedia === api) scene.droneMedia = null;
    }
  };
  scene.droneMedia = api;
  return api;
}

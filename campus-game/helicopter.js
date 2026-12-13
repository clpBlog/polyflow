import * as THREE from "three";
import { createInstruments } from "./flight-instruments.js";
import { pilotControls } from "./pilot-controls.js";
import { createHelicopterModel } from "./src/campus/campusHelicopterModel.js";
import { helicopterRoute, helicopterWalkWorld, manualFlight } from "./src/campus/campusHelicopterRoute.js";
import { droneContactShadow } from "./src/campus/campusDrone.js";
import { clamp, smooth } from "./src/campus/campusGeometry.js";

const el = id => document.getElementById(id);
const phases = { spool: "旋翼启动", lift: "垂直起飞", cruise: "飞越红磡", approach: "接近唯港荟",
  hover: "唯港荟上空", land: "降落草坪", parked: "已抵达草坪", manual: "手动驾驶", return:"自动返航" };
const limits = { roof:"前方有障碍，请上升", edge:"已到校园边界", ceiling:"已达高度上限", floor:"已到此处最低飞行高度" };

// Render the same aircraft once for the route selector. Reuse the campus WebGL context
// and immediately restore the normal camera pass, including on portrait phones.
function paintAircraft(scene, model) {
  const card = el("aircraft"), renderer = scene.renderer, source = renderer.domElement;
  const studio = new THREE.Scene();
  studio.environment = scene.scene.environment;
  studio.environmentIntensity = .57;
  studio.add(new THREE.HemisphereLight(0xfff4ea, 0x6d5142, .63), model.group);
  function panel(color, power, x,y,z) {
    const light = new THREE.DirectionalLight(color, power);
    light.position.set(x,y,z);
    studio.add(light);
  }
  panel(0xffe1c8,1.68, -5,6,-4);
  panel(0xffe1c8,3.85, 4,6,2);
  panel(0xb6dcff,1.31, -1,4,6);
  const camera = new THREE.PerspectiveCamera(13.2, card.width/card.height, .1, 70);
  camera.position.set(-17.4, 1.42, -8.02);
  camera.lookAt(0, 1.975, .65);
  const ratio = renderer.getPixelRatio(), viewport = renderer.getViewport(new THREE.Vector4());
  const width = Math.min(card.width, source.width, source.height * card.width / card.height);
  const height = width * card.height / card.width;
  try {
    model.update(0, 1, 0);
    renderer.setViewport(0, 0, width / ratio, height / ratio);
    renderer.render(studio, camera);
    const ctx = card.getContext("2d");
    ctx.clearRect(0, 0, card.width, card.height);
    // A narrow contact shadow under each runner anchors the aircraft in the menu.
    for (const [x, y, w, h] of [[.438,.949,.40,.046],[.401,.934,.224,.018],[.48,.966,.23,.021]]) {
      ctx.save();
      ctx.translate(card.width*x,card.height*y);
      ctx.scale(card.width*w,card.height*h);
      const falloff = ctx.createRadialGradient(0,0,0,0,0,1);
      falloff.addColorStop(0, "#000c");
      falloff.addColorStop(1, "#0000");
      ctx.fillStyle = falloff;
      ctx.fillRect(-1,-1,2,2);
      ctx.restore();
    }
    ctx.drawImage(source, 0, source.height - height, width, height, 0, 0, card.width, card.height);
  } finally {
    renderer.setViewport(viewport);
    model.group.removeFromParent();
    model.update(0, 0, 0);
    scene.render();
  }
}

export function createAirTour(scene, audio, hooks) {
  const {controls, note} = hooks;
  const route = helicopterRoute(scene);
  if (!route) throw new Error("Campus flight route is unavailable");
  const model = createHelicopterModel(), craft = model.group;

  const title = new Image();
  title.alt = "";
  title.onload = () => title.classList.add("lettering");

  const shade = new THREE.Mesh(droneContactShadow(), new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1
  }));
  shade.position.copy(route.start);
  const { start, end, duration } = route;
  const target = new THREE.Vector3();
  let elapsed = 0, returning = false, hoverSeconds = 0, sample, lastPhase, lastHeight, lastPath;
  const hud = el("air-hud"), altitude = el("air-altitude"), progress = el("air-progress");
  const action = el("air-return"), sound = el("air-sound"), reset = el("air-reset");
  const manual = el("air-manual"), panel = el("air-panel"), speed = el("air-speed"), routeText = el("air-route");
  const input = pilotControls(hud);
  let pilot, closeUp = false, rightSeat = false;
  const path = el("air-path"), arc = el("air-arc"), marker = el("air-marker");
  const departure = el("air-start"), arrival = el("air-end");

  const door = { x:start.x + .24, z:start.z + 1.95 };
  const button = el("air-board"), buttonText = button.querySelector("span"), metres = button.querySelector("small");
  const exit = el("air-exit"), changeCamera = el("air-camera");
  const raycaster = new THREE.Raycaster();
  let world, instruments, mode = "ground", inside = false, fastReturn = false, prepared = false;
  let transfer = 0, readyToBoard = null, lastPrompt;
  const aisle = new THREE.Vector3(-.025, 1.865, .079);
  const threshold = new THREE.Vector3(-1.95, 1.638, .24);
  const localLook = new THREE.Euler(0,0,0,"YXZ"), rotation = new THREE.Quaternion();
  const transferTime = scene.reduced ? .18 : 3.1;

  function setInside(enabled) {
    inside = enabled;
    model.setCabin(inside,scene.night);
    if (inside) instruments ||= createInstruments(craft);
    if (instruments) instruments.visible = inside;
    if (inside) instruments.update(sample,Math.max(0,sample.y-start.y));
    panel.hidden = !inside || mode==="boarding" || mode==="leaving";
  }

  function park() {
    rightSeat = false;
    endPilot();
    setInside(false);
    craft.position.copy(start);
    craft.rotation.set(0,Math.PI/2,0,"YXZ");
    model.setDoor(0);
    model.update(0,0,0,scene.currentLook?.sunSize ?? 1);
    shade.visible = true;
    shade.material.opacity = 1.5;
    shade.scale.set(5,1,4.5);
  }
  park();

  const distance = eye => Math.hypot(eye.x - door.x, eye.z - door.z);
  const nearDoor = eye => eye.z > start.z + 1.37 && distance(eye) <= 3.25;

  // The route card and a tap on the actual parked aircraft both lead here.
  // The walker can turn, jump, or touch the joystick to interrupt the approach.
  function approach() {
    if (!scene.lawnView || scene.droneView || scene.petFocus || scene.helicopterView) return false;
    if (!scene.walkView && !controls.walk()) return false;
    const walk = scene.walkView;
    if (walk.jump) return false;
    el("toast").hidden = true;
    scene.canvas.focus({preventScroll:true});
    if (walk.guide) {
      walk.guide = null;
      scene.requestRender();
      return true;
    }
    const {eye} = walk, board = nearDoor(eye);
    const stops = [];
    if (!board && eye.z < start.z + 1.62) {
      // Approach the port side around the nearest end, clear of the skids.
      const x = start.x + (eye.x < start.x + 1.9 ? -4.3 : 7.95);
      if (eye.z < start.z && eye.x > start.x-4 && eye.x < start.x+7.6) {
        stops.push({x:eye.x,z:start.z-2.3},{x,z:start.z-2.3});
      }
      stops.push({x,z:start.z+2.15});
    }
    stops.push(board ? door : {x:door.x-.77,z:door.z+2.12});
    let best = Infinity, stalled = 0;
    walk.guide = (walker, dt) => {
      const goal = stops[0], dx = goal.x-eye.x, dz = goal.z-eye.z;
      const span = Math.hypot(dx,dz);
      const toward = Math.atan2(door.x-eye.x,eye.z-start.z);
      const delta = toward - walker.yaw;
      const ease = 1 - Math.exp(-Math.min(dt,.1)*8);
      walker.yaw += Math.atan2(Math.sin(delta),Math.cos(delta))*ease;
      walker.pitch += (-.08-walker.pitch)*ease;
      // Also catch a moving obstruction pushing the walker back each frame.
      if (span < best - .015) { best = span; stalled = 0; }
      else stalled += Math.min(dt,.1);
      if (walker.blockedSeconds > .55 || stalled > .8) {
        walker.guide = null;
        note("前面有障碍，绕到舱门旁再登机。",2300);
        return null;
      }
      if (span < .045) {
        stops.shift();
        best = Infinity;
        if (!stops.length) {
          walker.guide = null;
          if (board) readyToBoard = walker;
        }
        return {forward:0, right:0};
      }
      const fast = span > 3.5;
      const scale = Math.min(1,span / Math.max(.01,dt*(fast ? 4.5 : 2.5))) / span;
      const sin = Math.sin(walker.yaw), cos = Math.cos(walker.yaw);
      return {forward:(dx*sin-dz*cos)*scale, right:(dx*cos+dz*sin)*scale, fast};
    };
    scene.requestRender();
    return true;
  }
  button.onclick = approach;

  function groundFrame() {
    if (scene.helicopterView) return;
    if (scene.lawnView && !craft.parent) {
      scene.scene.add(craft,shade);
      scene.requestRender();
    } else if (!scene.lawnView && craft.parent) {
      craft.removeFromParent();
      shade.removeFromParent();
      scene.requestRender();
    }
    if (scene.walkWorld && scene.walkWorld !== world) {
      world = scene.walkWorld = helicopterWalkWorld(scene.walkWorld,start);
    }
    const walk = scene.walkView, ground = walk || scene.lawnView;
    if (readyToBoard) {
      const arrived = walk === readyToBoard && !walk.jump && !scene.petFocus && distance(walk.eye) < .10;
      readyToBoard = null;
      if (arrived) return boardAircraft();
    }
    if (!ground || scene.droneView || scene.petFocus || walk?.jump || distance(ground.eye)>30) {
      button.hidden = true;
      return;
    }
    const {width,height} = scene.size;
    const near = nearDoor(ground.eye), guiding = !!walk?.guide;
    const anchor = scene.project(door.x,start.y+3.5,start.z);
    if (!near && !guiding && (!anchor.visible || anchor.x < 0 || anchor.x > width || anchor.y > height-48)) {
      button.hidden = true;
      return;
    }
    const prompt = guiding ? "停止前往" : near ? "登机" : "走向直升机";
    if (lastPrompt !== prompt) {
      button.dataset.state = guiding ? "moving" : near ? "near" : "far";
      buttonText.textContent = lastPrompt = prompt;
    }
    const label = near ? "" : Math.round(distance(ground.eye)) + " m";
    if (metres.textContent !== label) metres.textContent = label;
    const x = guiding || near ? width/2 : clamp(anchor.x,93,width-93);
    const y = guiding || near ? height*.66 : clamp(anchor.y-32,93,height*.62);
    const position = "translate("+Math.round(x)+"px,"+Math.round(y)+"px) translate(-50%,-50%)";
    if (button.style.transform !== position) button.style.transform = position;
    button.hidden = false;
  }

  function tap(point) {
    if (button.hidden || scene.helicopterView) return;
    const {width,height}=scene.size;
    raycaster.setFromCamera({x:point.x*2/width-1,y:1-point.y*2/height},scene.camera);
    if (raycaster.intersectObject(craft,true).length) approach();
  }

  function frameRoute(instant = false) {
    // Compose the tower on the left and the lawn on the right. Keep the space
    // above both points for their labels and the space below for the dock.
    const { width, height } = scene.size;
    const aspect = width / height;
    const dist = Math.max(680, 670 / aspect);
    const cy = aspect > 1.4 ? (height < 560 ? .51 : .424) : .47;
    scene.setLayout({cx: .5, cy, fillH: .92, fillV: .88, focus: 1});
    scene.focus({ x: (start.x + end.x) / 2, z: start.z * .68 + end.z * .32, radius: 160, height: end.y },
      {yaw: 126, pitch: 37, lift: 32, dist, fov: 40, instant});
  }

  function drawRoute() {
    const a = scene.project(start.x, start.y, start.z), b = scene.project(end.x, end.y - 12, end.z);
    const {width, height} = scene.size;
    const clipped = !a.visible || !b.visible || Math.min(a.x,b.x) < 9 || Math.max(a.x,b.x) > width - 9 ||
      Math.min(a.y,b.y) < 58 || Math.max(a.y,b.y) > height - 48 || Math.hypot(a.x-b.x, a.y-b.y) < 60;
    if (path.hasAttribute("hidden") !== clipped) path.toggleAttribute("hidden", clipped);
    if (clipped) return;
    const signature = [a.x,a.y,b.x,b.y,width,height].map(Math.round).join();
    if (signature === lastPath) return;
    lastPath = signature;
    const x = (a.x + b.x) / 2, y = Math.min(a.y,b.y) - Math.min(140, height * .19, Math.min(a.y,b.y) - 62);
    const placement = (node, x, y) => node.setAttribute("transform", "translate(" + x + " " + y + ")");
    placement(departure, a.x, a.y);
    placement(arrival, b.x, b.y);
    arc.setAttribute("d", "M" + a.x + " " + a.y + " Q" + x + " " + y + " " + b.x + " " + b.y);
    const u = .56, v = 1 - u;
    placement(marker, v*v*a.x + 2*u*v*x + u*u*b.x, v*v*a.y + 2*u*v*y + u*u*b.y - 13);
  }

  function resetLook(zoom = false) {
    closeUp = zoom;
    panel.setAttribute("aria-pressed",String(zoom));
    panel.textContent = zoom ? "看前方" : "看仪表";
    view.yaw = view.pitch = 0;
    scene.requestRender();
  }

  function updateSound() {
    sound.disabled = !audio.available;
    sound.textContent = !audio.available || audio.muted ? "音效关" : "音效开";
    sound.setAttribute("aria-pressed", String(audio.available && !audio.muted));
  }
  sound.onclick = () => { audio.toggle(); updateSound(); };
  reset.onclick = () => resetLook();
  panel.onclick = () => resetLook(!closeUp);
  function boardAircraft() {
    button.hidden = true;
    sample = { ...route.sample(0), night:scene.night };
    scene.cancelCanvasGesture();
    hooks.boarding();
    mode = "boarding";
    setInside(true);
    fastReturn = returning = false;
    transfer = elapsed = hoverSeconds = 0;
    scene.helicopterView = view;
    hud.hidden = false;
    scene.clock = performance.now();
    resetLook();
    updateSound();
    setPhase("boarding");
    altitude.textContent = "";
    progress.value = 0;
    routeText.textContent = "校园草坪　→　唯港荟";
    controls.update();
    scene.canvas.focus({preventScroll:true});
  }

  function setPhase(phase) {
    lastPhase = phase;
    const moving = phase === "boarding" || phase === "leaving";
    const parked = phase === "seated" || phase === "parked";
    const titles = { boarding:"正在登机", leaving:"正在下机", seated:"已入座" };
    el("air-phase").textContent = titles[phase] || (returning && phase === "approach" ? "接近草坪" : phases[phase]);
    changeCamera.hidden = reset.hidden = moving;
    panel.hidden = moving || !inside;
    changeCamera.textContent = inside ? "机外视角" : "舱内视角";
    action.hidden = moving || fastReturn || (!parked && phase !== "hover");
    action.textContent = phase === "hover" ? "飞回草坪" : "观光起飞";
    action.classList.toggle("action",phase==="hover");
    manual.hidden = !parked;
    exit.hidden = moving;
    exit.disabled = fastReturn || !!pilot?.returning;
    exit.textContent = parked ? "下机" : exit.disabled ? "正在返航" : pilot ? "自动返航" : "快速返航";
  }

  function endPilot() {
    pilot = null;
    hud.classList.remove("is-pilot");
    routeText.classList.remove("limit");
    speed.hidden = true;
    progress.hidden = false;
    input.enable(false);
  }

  manual.onclick = () => {
    if (mode !== "seated") return;
    pilot = manualFlight(scene,start);
    mode = "flight";
    returning = fastReturn = false;
    elapsed = 0;
    lastHeight = null;
    rightSeat = true;
    setInside(true);
    resetLook();
    hud.classList.add("is-pilot");
    speed.hidden = false;
    progress.hidden = true;
    input.enable(true);
    view.step(0);
    audio.unlock();
    scene.canvas.focus({preventScroll:true});
  };

  function setLeg(inbound) {
    rightSeat = false;
    returning = inbound;
    hoverSeconds = inbound ? Math.max(0, elapsed - duration) : 0;
    elapsed = 0;
    mode = "flight";
    lastHeight = null;
    routeText.textContent = inbound ? "唯港荟　→　校园草坪" : "校园草坪　→　唯港荟";
    view.step(0);
    audio.unlock();
    scene.requestRender();
    scene.canvas.focus({preventScroll:true});
  }
  action.onclick = () => {
    if (mode === "seated") setLeg(false);
    else if (lastPhase === "hover") setLeg(true);
  };
  changeCamera.onclick = () => {
    setInside(!inside);
    resetLook();
    changeCamera.textContent = inside ? "机外视角" : "舱内视角";
  };
  function leave() {
    if (mode === "seated") {
      mode = "leaving";
      setInside(true);
      transfer = 1;
      resetLook();
      setPhase("leaving");
      scene.cancelCanvasGesture();
    } else if (pilot) {
      pilot.returnHome();
      input.enable(false);
      resetLook();
      setPhase("return");
    } else if (mode === "flight" && !fastReturn) {
      fastReturn = true;
      if (lastPhase === "hover") setLeg(true);
      else setPhase(lastPhase);
    }
    scene.requestRender();
  }
  exit.onclick = leave;

  function stepTransfer(dt) {
    const boarding = mode === "boarding";
    transfer = clamp(transfer + dt/transferTime*(boarding ? 1 : -1), 0, 1);
    model.setDoor(smooth(0,.26,transfer)*(1-smooth(.76,1,transfer)));
    if (boarding && transfer >= 1) {
      mode = "seated";
      setPhase("seated");
    } else if (!boarding && transfer <= 0) {
      view.stop();
      hooks.disembarked();
      const walk = scene.walkView;
      if (walk) {
        walk.eye.set(door.x, start.y+threshold.y, door.z);
        walk.cameraY = walk.eye.y;
        walk.yaw = 0;
        walk.pitch = -.08;
      }
      scene.canvas.focus({preventScroll:true});
    }
    return true;
  }

  function composeSeat(camera, aspect) {
    // Follow the door's opening before stepping across the skid. This same
    // path runs in reverse on exit, ending on the walkable side of the door.
    const climb = smooth(.23,.61,transfer), turn = smooth(.40,.72,transfer);
    const settle = smooth(.56,.94,transfer);
    const moving = mode === "boarding" || mode === "leaving";
    const yaw = moving ? 0 : view.yaw, pitch = moving ? 0 : view.pitch;
    // Pass between the headrests before sliding into the left seat.
    // When looking back, lean into that same aisle to see past the seat.
    const angle = Math.abs(yaw);
    view.eye.lerpVectors(threshold,aisle,climb);
    const lean = .43 + .326*smooth(.47,1,aspect);
    view.eye.z -= 1.275*settle - lean*smooth(2.34,3.12,angle);
    view.eye.x += (rightSeat ? .445 : -.395)*smooth(.825,1,transfer)*(1-smooth(1.62,2.49,angle));
    view.eye.y += .105*Math.sin(Math.PI*climb) - .052*settle;
    view.eye.applyQuaternion(craft.quaternion).add(craft.position);
    camera.position.copy(view.eye);
    const down = pilot ? .16*smooth(2,24,sample.y-start.y) : .18*smooth(3,10,returning ? duration-elapsed : elapsed);
    // A narrow phone frames the pair directly in front of the active seat.
    const focus = aspect<.83 ? .075 : .368;
    const look = closeUp ? (rightSeat ? focus : -focus) : (turn-1)*Math.PI/2;
    localLook.set((closeUp ? -.646 : -.135-down) + pitch, look-yaw, 0, "YXZ");
    camera.quaternion.copy(craft.quaternion).multiply(rotation.setFromEuler(localLook));
    const panelFov = clamp(2*Math.atan((aspect<.83 ? .32 : .74)/aspect)*180/Math.PI,37,84);
    lens(camera,aspect,closeUp ? panelFov : 76 + (aspect < .85 ? 17 : 4)*climb,.027);
  }

  function lens(camera,aspect,fov,near) {
    if (camera.aspect !== aspect || camera.fov !== fov || camera.near !== near || camera.view?.enabled) {
      camera.aspect = aspect;
      camera.fov = fov;
      camera.near = near;
      camera.far = 3500;
      camera.clearViewOffset();
    }
    camera.updateMatrixWorld();
  }

  const view = {
    eye: new THREE.Vector3(), yaw: 0, pitch: 0, rotorSpeed: 0,
    step(dt) {
      if (mode === "boarding" || mode === "leaving") return stepTransfer(dt);
      if (mode !== "flight") {
        if (inside && sample.night!==scene.night) {
          sample.night=scene.night;
          model.setCabin(true,scene.night);
          instruments.update(sample,0);
        }
        return false;
      }
      const seconds = dt * (fastReturn ? 6 : 1);
      elapsed += seconds;
      const prev = sample;
      sample = pilot ? pilot.step(dt,input.axes) : route.sample(elapsed, returning, hoverSeconds);
      const { x, y, z, yaw, pitch, roll, rotorSpeed, phase } = sample;
      sample.speed = seconds && phase!=="parked" ? Math.hypot(x-prev.x,z-prev.z)/seconds : 0;
      sample.climb = seconds && phase!=="parked" ? (y-prev.y)/seconds : 0;
      sample.homeDistance = Math.hypot(x-start.x,z-start.z);
      sample.homeBearing = (Math.atan2(start.x-x,z-start.z)*180/Math.PI+360)%360;
      sample.night = scene.night;
      sample.returning = returning;
      sample.time = elapsed;
      craft.position.set(x, y, z);
      craft.rotation.set(pitch, yaw, roll, "YXZ");
      view.rotorSpeed = rotorSpeed;
      model.update(dt, rotorSpeed, elapsed, scene.currentLook?.sunSize ?? 1,sample);
      const above = Math.max(0, y - start.y);
      const refreshReadout = instruments.update(sample, above) !== false;
      shade.visible = above < 16;
      if (shade.visible) {
        shade.position.set(x,start.y,z);
        shade.material.opacity = 1.5 * (1 - smooth(0, 16, above));
        shade.scale.set(5 + above * .2, 1, 4.5 + above * .3);
      }
      if (phase === "hover" && fastReturn) {
        setLeg(true);
        return true;
      }
      if (phase === "parked") {
        if (pilot) endPilot();
        mode = "seated";
        fastReturn = false;
        elapsed = 0;
        returning = false;
        routeText.textContent = "校园草坪　→　唯港荟";
      } else if (pilot && refreshReadout) {
        if (pilot.returning && progress.hidden) {
          progress.hidden = false;
          input.enable(false);
        }
        const kmh = Math.round(sample.speed*3.6)+" km/h";
        const hdg = (Math.round(-yaw*180/Math.PI)%360+360)%360;
        const line = limits[sample.limit] || (phase==="spool" ? "辅助起飞 · 推动升降杆可接管" :
          "航向 "+String(hdg).padStart(3,"0")+"°　草坪 "+Math.round(sample.homeDistance)+" m");
        if (speed.textContent!==kmh) speed.textContent=kmh;
        if (routeText.textContent!==line) routeText.textContent=line;
        routeText.classList.toggle("limit",!!sample.limit);
      }
      if (phase !== lastPhase) setPhase(phase);
      const metres = Math.round(above);
      if (refreshReadout && metres !== lastHeight) { altitude.textContent = metres + " m"; lastHeight = metres; }
      if (progress.value !== sample.progress) progress.value = sample.progress;
      return phase !== "parked";
    },
    compose(camera, { width, height }) {
      if (inside) return composeSeat(camera,width/height);
      const t = pilot ? (sample.y-start.y)*.34 : returning ? duration - elapsed : elapsed;
      const high = smooth(3, 8, t), arrive = smooth(14, 25, t);
      const angle = (pilot || rightSeat ? sample.yaw : -.38 + high * 1.55 - arrive * .7) - view.yaw;
      const aspect = width / height;
      const basePitch = .13 + high * .22 + arrive * .12;
      view.pitch = clamp(view.pitch, basePitch - 1.38, basePitch - .025);
      const elevation = basePitch - view.pitch;
      const distance = (12.2 + 5.6 * high + 2.8 * arrive) * Math.max(1, Math.min(1.36, .8 / aspect));
      let horizontal = distance * Math.cos(elevation);
      target.copy(craft.position);
      target.y += 1.5 - high * .68 - arrive * 1.35;
      if (pilot) {
        // Keep the chase camera on the aircraft's side of nearby buildings.
        for (let r=6; r<=horizontal; r+=.5) {
          if (pilot.floor(target.x+r*Math.sin(angle),target.z+r*Math.cos(angle),true)>target.y+distance*Math.sin(elevation)) {
            horizontal=r;
            break;
          }
        }
      }
      view.eye.set(horizontal * Math.sin(angle), distance * Math.sin(elevation), horizontal * Math.cos(angle)).add(target);
      camera.position.copy(view.eye);
      camera.lookAt(target);
      const fov = Math.max(44, Math.min(86, 47 / aspect));
      lens(camera,aspect,fov,.1);
    },
    stop() {
      mode = "ground";
      scene.helicopterView = null;
      park();
      hud.hidden = true;
      audio.endFlight();
    }
  };

  return {
    drawRoute, frameRoute, approach, groundFrame, tap, exit:leave,
    occupies(x,z) {
      // Keep the touchdown area and the boarding side clear on both legs.
      return Math.hypot(x-start.x,z-start.z) < 5.15 ||
        Math.hypot(x-start.x-5.45,z-start.z) < 2.55;
    },
    interact() {
      if (mode === "seated") { leave(); return true; }
      if (!button.hidden) return approach();
      return false;
    },
    showTitle(heading) {
      if (!prepared) {
        craft.position.set(0,0,0);
        craft.rotation.set(0,0,0);
        paintAircraft(scene,model);
        park();
        title.src = new URL("./assets/flight-title.svg", import.meta.url);
        prepared = true;
      }
      heading.replaceChildren("飞越红磡", title);
    },
    dispose() {
      if (scene.helicopterView === view) view.stop();
      instruments?.dispose();
      input.dispose();
      model.dispose();
      shade.removeFromParent();
      shade.geometry.dispose();
      shade.material.dispose();
    }
  };
}

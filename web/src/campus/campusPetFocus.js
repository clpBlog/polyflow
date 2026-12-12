import * as THREE from "three";
import { PettingHand } from "./campusPetHand.js";
import { clamp } from "./campusGeometry.js";

/** Frame the coat from above, retaining the visitor's exact standing or walking viewpoint. */
export class PetFocus {
  constructor(scene, pet) {
    this.pet = pet;
    this.zoom = this.zoomTarget = 1;
    this.waitingForRest = true;
    if (scene.renderer) {
      scene.pettingHand ||= new PettingHand(scene);
      scene.pettingHand.load();
    }
    const mesh = pet.shells[0];
    pet.root.updateMatrixWorld(true);
    mesh.computeBoundingBox();
    // The skinned bounding box omits the nose, whiskers and head movement
    // towards the hand. Leave room in front without cropping the tail.
    const frame = mesh.boundingBox.clone();
    frame.max.x += .047 * pet.spec.scale;
    this.center = frame.getCenter(new THREE.Vector3());
    this.size = frame.getSize(new THREE.Vector3());
    this.startEye = scene.camera.position.clone();
    this.startLook = scene.camera.quaternion.clone();
    this.startFov = scene.camera.fov;
    this.campusShadowRadius = scene.sun?.shadow.radius;
    this.campusShadowIntensity = scene.sun?.shadow.intensity;
    this.started = performance.now();
    this.entering = !scene.reduced;
    this.target = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.ribcage = new THREE.Vector3();
  }

  compose(scene) {
    const camera = scene.camera, aspect = scene.size.width / scene.size.height;
    // One campus shadow texel covers about half a metre. Rotating PCF taps over
    // that footprint creates visible stipple across a hand-sized subject.
    if (scene.sun) {
      scene.sun.shadow.radius = 0;
      // A small amount of directional fill preserves the coat's curvature
      // under trees. Night and overcast skies already supply diffuse lighting.
      const daylight = !scene.night && scene.weather === "clear";
      scene.sun.shadow.intensity = this.campusShadowIntensity * (daylight ? .55 : 1);
    }
    const width = Math.max(this.size.x, .55 * this.pet.spec.scale);
    const now = performance.now(), elapsed = Math.max(0, now - (this.lastFrame ?? now));
    this.lastFrame = now;
    this.zoom = scene.reduced ? this.zoomTarget : THREE.MathUtils.damp(this.zoom, this.zoomTarget, 15, elapsed / 1000);
    if (Math.abs(this.zoom - this.zoomTarget) < .001) this.zoom = this.zoomTarget;
    const span = Math.max(width / (aspect * .88), (this.size.z + this.size.y * .17) / .64) / this.zoom;
    const detail = THREE.MathUtils.smoothstep(this.zoom, 1, 1.72);
    const fov = THREE.MathUtils.lerp(32, 24, detail);
    const distance = span / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    this.target.copy(this.center);
    // A sleeping cat can uncurl on the first stroke. Frame its posed ribcage even
    // as the head rises, without following the pointer or the local skin stretch.
    if (detail) {
      this.ribcage.copy(this.pet.hitBody.c);
      this.pet.spine.localToWorld(this.ribcage);
      this.pet.root.worldToLocal(this.ribcage);
      this.ribcage.y += .55 * this.pet.hitBody.r.y;
      this.target.lerp(this.ribcage, .83 * detail);
    }
    this.eye.set(.012, 1, -.17).normalize().multiplyScalar(distance).add(this.target);
    this.pet.root.localToWorld(this.target);
    this.pet.root.localToWorld(this.eye);
    const t = this.entering ? clamp((performance.now() - this.started) / 360, 0, 1) : 1;
    this.entering = t < 1;
    const mix = t*t*(3-2*t);
    camera.position.copy(this.eye);
    camera.lookAt(this.target);
    camera.quaternion.slerp(this.startLook, 1 - mix);
    camera.position.lerp(this.startEye, 1 - mix);
    camera.aspect = aspect;
    camera.near = .018;
    camera.far = 3500;
    camera.fov = this.startFov + (fov - this.startFov) * mix;
    if (camera.view?.enabled) camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (this.waitingForRest && !this.entering && scene.pettingHand?.model) {
      this.waitingForRest = false;
      this.restContact = scene.pets.restingContact(this.pet);
      if (this.restContact) scene.pettingHand.touch(this.restContact, this.restContact.pressure);
    }
    scene.pettingHand?.update();
  }

  hand(scene, contact, pressure = 0) {
    if (!contact && this.waitingForRest) return;
    this.waitingForRest = false;
    this.restContact = null;
    if (contact) scene.pettingHand?.touch(contact, pressure);
    else scene.pettingHand?.withdraw();
  }

  restoreShadow(scene) {
    if (!scene.sun) return;
    scene.sun.shadow.radius = scene.currentLook?.shadowRadius ?? this.campusShadowRadius;
    scene.sun.shadow.intensity = this.campusShadowIntensity;
  }
}

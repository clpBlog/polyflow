// The CSS fallback turns the stage clockwise. Browser pointer events and
// DOMRects stay in physical viewport space; the camera and HUD use stage axes.
export const campusIsRotated = element => Boolean(element.closest?.(".campus-landscape-rotated"));

export function campusPointerAxes(event, rotated) {
  return rotated ? { x: event.clientY, y: -event.clientX } : { x: event.clientX, y: event.clientY };
}

export function campusPointerFrame(element) {
  const { left, top, width, height } = element.getBoundingClientRect();
  const rotated = campusIsRotated(element);
  return rotated
    ? { x: top, y: -(left + width), width: height, height: width, rotated }
    : { x: left, y: top, width, height, rotated };
}

export function campusPointerPoint(element, event, frame = campusPointerFrame(element)) {
  const axes = campusPointerAxes(event, frame.rotated);
  return { x: axes.x - frame.x, y: axes.y - frame.y };
}

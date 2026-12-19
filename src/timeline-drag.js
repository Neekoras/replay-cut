export function bindTimelineDrag(control, track, { getTime, getDuration, constrain, update, commit }) {
  let drag;
  control.addEventListener('pointerdown', event => {
    if (control.disabled || !event.isPrimary || event.button !== 0) return;
    const width = track.getBoundingClientRect().width;
    if (!width) return;
    const time = getTime();
    drag = { id: event.pointerId, x: event.clientX, time, width, duration: getDuration(), moved: false };
    control.setPointerCapture(event.pointerId);
  });
  const updateDrag = event => {
    const delta = event.clientX - drag.x;
    drag.moved ||= Math.abs(delta) >= 3;
    if (!drag.moved) return drag.time;
    const time = constrain(drag.time + delta / drag.width * drag.duration);
    update(time, true);
    return time;
  };
  control.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) updateDrag(event);
  });
  control.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const time = updateDrag(event);
    const { moved } = drag;
    drag = null;
    if (moved) {
      update(time, false);
      commit(time);
    }
  });
  control.addEventListener('lostpointercapture', () => {
    if (drag?.moved) update(getTime(), false);
    drag = null;
  });
}

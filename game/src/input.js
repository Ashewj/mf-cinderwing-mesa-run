// Cinderwing: Mesa Run - keyboard, mouse-drag steering and click input for the canvas.
const VIEW_W = 1280;
const VIEW_H = 720;
const PREVENT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
const MISSION_KEYS = {
  Digit1: 0, Digit2: 1, Digit3: 2,
  Numpad1: 0, Numpad2: 1, Numpad3: 2,
};
const PAUSE_KEYS = new Set(['KeyP', 'Escape']);
const ENTER_KEYS = new Set(['Enter', 'Space', 'NumpadEnter']);
const DRAG_ROLL_RANGE = 210;
const DRAG_PITCH_RANGE = 150;
const DRAG_DEADZONE = 6;

function axis(value, range, dead) {
  const a = Math.abs(value);
  if (a <= dead) return 0;
  return Math.sign(value) * Math.min(1, (a - dead) / (range - dead));
}

export function createInput(canvas) {
  const win = typeof window !== 'undefined' ? window : null;
  const drag = { active: false, id: -1, ox: 0, oy: 0, roll: 0, pitch: 0 };
  const input = {
    throttleDelta: 0, pitch: 0, roll: 0, yaw: 0, mouseSteer: false,
    pausePressed: false, restartPressed: false, missionPressed: false, missionIndex: 0, enterPressed: false,
    clicks: [], keys: new Set(),
    consumeClicks() {
      const out = input.clicks.slice();
      input.clicks.length = 0;
      return out;
    },
    endFrame() {
      input.pausePressed = false;
      input.restartPressed = false;
      input.missionPressed = false;
      input.enterPressed = false;
      input.clicks.length = 0;
    },
  };

  const held = (...codes) => codes.some((c) => input.keys.has(c));

  function refresh() {
    input.throttleDelta = (held('KeyW', 'ShiftLeft', 'ShiftRight') ? 1 : 0)
      - (held('KeyS', 'ControlLeft', 'ControlRight') ? 1 : 0);
    const keyRoll = (held('ArrowRight') ? 1 : 0) - (held('ArrowLeft') ? 1 : 0);
    const keyPitch = (held('ArrowUp') ? 1 : 0) - (held('ArrowDown') ? 1 : 0);
    input.yaw = (held('KeyD') ? 1 : 0) - (held('KeyA') ? 1 : 0);
    input.mouseSteer = drag.active;
    input.roll = drag.active ? drag.roll : keyRoll;
    input.pitch = drag.active ? drag.pitch : keyPitch;
  }

  function toLogical(e) {
    const r = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
    const w = r && r.width ? r.width : VIEW_W;
    const h = r && r.height ? r.height : VIEW_H;
    const left = r ? r.left : 0;
    const top = r ? r.top : 0;
    return { x: ((e.clientX - left) / w) * VIEW_W, y: ((e.clientY - top) / h) * VIEW_H };
  }

  function stopDrag(e) {
    if (!drag.active) return;
    if (e && e.pointerId !== undefined && e.pointerId !== drag.id) return;
    if (drag.id >= 0 && canvas.releasePointerCapture) {
      try { canvas.releasePointerCapture(drag.id); } catch (_) { /* already released */ }
    }
    drag.active = false;
    drag.id = -1;
    drag.roll = 0;
    drag.pitch = 0;
    refresh();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const p = toLogical(e);
    input.clicks.push({ x: p.x, y: p.y });
    drag.active = true;
    drag.id = e.pointerId;
    drag.ox = p.x;
    drag.oy = p.y;
    drag.roll = 0;
    drag.pitch = 0;
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    }
    if (canvas.focus) canvas.focus();
    refresh();
    e.preventDefault();
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  if (win) {
    win.addEventListener('pointermove', (e) => {
      if (!drag.active || e.pointerId !== drag.id) return;
      const p = toLogical(e);
      const dx = p.x - drag.ox;
      const dy = p.y - drag.oy;
      drag.roll = axis(dx, DRAG_ROLL_RANGE, DRAG_DEADZONE);
      drag.pitch = axis(-dy, DRAG_PITCH_RANGE, DRAG_DEADZONE);
      refresh();
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) e.preventDefault();
    }, { passive: false });
    win.addEventListener('pointerup', stopDrag);
    win.addEventListener('pointercancel', stopDrag);

    win.addEventListener('keydown', (e) => {
      if (e.metaKey || e.altKey) return;
      const code = e.code;
      if (PREVENT.has(code)) e.preventDefault();
      input.keys.add(code);
      if (!e.repeat) {
        if (PAUSE_KEYS.has(code)) input.pausePressed = true;
        else if (code === 'KeyR') input.restartPressed = true;
        else if (ENTER_KEYS.has(code)) input.enterPressed = true;
        if (code in MISSION_KEYS) {
          input.missionPressed = true;
          input.missionIndex = MISSION_KEYS[code];
        }
      }
      refresh();
    });

    win.addEventListener('keyup', (e) => {
      input.keys.delete(e.code);
      refresh();
    });

    win.addEventListener('blur', () => {
      input.keys.clear();
      drag.active = false;
      drag.id = -1;
      drag.roll = 0;
      drag.pitch = 0;
      refresh();
    });
  }

  input.refresh = refresh;
  refresh();
  return input;
}

// Keyboard and pointer input. Held keys steer the controlled player; one-shot
// presses (pass, shoot, switch, start, pause) are queued as bit flags and
// taken once by the loop, so a press between two frames is never lost and
// never counted twice. Left click passes toward the click point, right click
// shoots toward it; Shift held down is sprint.
export const ACTION_PASS = 1;
export const ACTION_SHOOT = 2;
export const ACTION_SWITCH = 4;
export const ACTION_CONFIRM = 8;
export const ACTION_PAUSE = 16;

const UP = new Set(['ArrowUp', 'KeyW']);
const DOWN = new Set(['ArrowDown', 'KeyS']);
const LEFT = new Set(['ArrowLeft', 'KeyA']);
const RIGHT = new Set(['ArrowRight', 'KeyD']);
const PASS = new Set(['Space', 'KeyX']);
const SHOOT = new Set(['KeyC']);
const SPRINT = new Set(['ShiftLeft', 'ShiftRight']);
const SWITCH = new Set(['KeyQ']);
const CONFIRM = new Set(['Enter']);
const PAUSE = new Set(['KeyP', 'Escape']);

export function createInput(canvas) {
  const held = { up: false, down: false, left: false, right: false, sprint: false };
  let actions = 0;
  let clickPoint = null; // {x, y} in canvas CSS pixels, consumed once
  let clickShoot = false;
  let lastKey = '';

  window.addEventListener('keydown', (event) => {
    lastKey = event.code;
    if (UP.has(event.code)) held.up = true;
    else if (DOWN.has(event.code)) held.down = true;
    else if (LEFT.has(event.code)) held.left = true;
    else if (RIGHT.has(event.code)) held.right = true;
    else if (SPRINT.has(event.code)) held.sprint = true;
    else if (PASS.has(event.code)) { if (!event.repeat) actions |= ACTION_PASS; }
    else if (SHOOT.has(event.code)) { if (!event.repeat) actions |= ACTION_SHOOT; }
    else if (SWITCH.has(event.code)) { if (!event.repeat) actions |= ACTION_SWITCH; }
    else if (CONFIRM.has(event.code)) { if (!event.repeat) actions |= ACTION_CONFIRM; }
    else if (PAUSE.has(event.code)) { if (!event.repeat) actions |= ACTION_PAUSE; }
    else return;
    event.preventDefault();
  });
  window.addEventListener('keyup', (event) => {
    if (UP.has(event.code)) held.up = false;
    else if (DOWN.has(event.code)) held.down = false;
    else if (LEFT.has(event.code)) held.left = false;
    else if (RIGHT.has(event.code)) held.right = false;
    else if (SPRINT.has(event.code)) held.sprint = false;
  });
  // A key released while the tab is hidden never sends keyup: let go of all.
  window.addEventListener('blur', () => {
    held.up = false; held.down = false; held.left = false; held.right = false; held.sprint = false;
  });
  canvas.addEventListener('pointerdown', (event) => {
    const rect = canvas.getBoundingClientRect();
    clickPoint = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    clickShoot = event.button === 2;
    actions |= clickShoot ? ACTION_SHOOT : ACTION_PASS;
    actions |= ACTION_CONFIRM;
    event.preventDefault();
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  return {
    /** Steering direction as {x, y}, each -1, 0 or 1, normalised by the caller. */
    direction() {
      return {
        x: (held.right ? 1 : 0) - (held.left ? 1 : 0),
        y: (held.down ? 1 : 0) - (held.up ? 1 : 0),
      };
    },
    sprinting() { return held.sprint; },
    /** The one-shot presses since the last call, as ACTION_* flags. */
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
    /** The last click point in CSS pixels plus whether it was a shoot click. */
    takeClick() {
      const point = clickPoint;
      const shoot = clickShoot;
      clickPoint = null;
      clickShoot = false;
      return point === null ? null : { x: point.x, y: point.y, shoot };
    },
    /** The most recent key code, for menu shortcuts (1/2/3, F, C, ...). */
    takeKey() {
      const key = lastKey;
      lastKey = '';
      return key;
    },
  };
}

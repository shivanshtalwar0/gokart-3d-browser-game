const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

const KEY_CONTROL = {
  ArrowUp: 'accelerate',
  KeyW: 'accelerate',
  Space: 'accelerate',
  ArrowDown: 'brake',
  KeyS: 'brake',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

const KEY_ACTION = {
  Enter: 'start',
  KeyP: 'pause',
  Escape: 'pause',
  KeyR: 'restart',
};

const CONTROLS = ['accelerate', 'brake', 'left', 'right'];

const NATIVE_ACTIONABLE_SELECTOR = 'button, input, select, textarea, summary, a[href]';

function isEditable(target) {
  if (!target) return false;
  if (EDITABLE_TAGS.has(target.tagName)) return true;
  if (target.isContentEditable) return true;

  if (typeof target.closest === 'function') {
    try {
      const boundary = target.closest('[contenteditable]');
      if (!boundary) return false;

      if (typeof boundary.getAttribute === 'function') {
        const attr = boundary.getAttribute('contenteditable');
        if (attr !== null && attr.trim().toLowerCase() === 'false') return false;
        return true;
      }

      return boundary.isContentEditable;
    } catch (_) { /* selector engine incompatibility */ }
  }

  return false;
}

function isNativeActionable(target) {
  if (!target) return false;

  const tag = target.tagName;
  if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' ||
      tag === 'TEXTAREA' || tag === 'SUMMARY') return true;

  if (tag === 'A') {
    try {
      if (typeof target.hasAttribute === 'function' && target.hasAttribute('href') === true) return true;
    } catch (_) { /* defensive */ }
    try {
      if (typeof target.getAttribute === 'function' && typeof target.getAttribute('href') === 'string') return true;
    } catch (_) { /* defensive */ }
  }

  if (typeof target.closest === 'function') {
    try {
      const match = target.closest(NATIVE_ACTIONABLE_SELECTOR);
      return !!match;
    } catch (_) { /* selector engine incompatibility */ }
  }

  return false;
}

export function createInputController(options) {
  if (!options || typeof options !== 'object') {
    throw new TypeError('options object required');
  }

  const root = options.root === undefined ? globalThis.window : options.root;
  const docRef = options.documentRef === undefined ? globalThis.document : options.documentRef;
  const { buttons, onAction, isGameplayActive } = options;

  if (typeof onAction !== 'function') {
    throw new TypeError('onAction must be a function');
  }
  if (typeof isGameplayActive !== 'function') {
    throw new TypeError('isGameplayActive must be a function');
  }
  if (!buttons || typeof buttons !== 'object') {
    throw new TypeError('buttons must be an object');
  }

  if (!root || typeof root.addEventListener !== 'function') {
    throw new TypeError('root must be EventTarget-like');
  }
  if (!docRef || typeof docRef.addEventListener !== 'function') {
    throw new TypeError('documentRef must be EventTarget-like');
  }

  for (const ctrl of CONTROLS) {
    const el = buttons[ctrl];
    if (!el || typeof el.addEventListener !== 'function') {
      throw new TypeError(`buttons.${ctrl} must be an EventTarget-like element`);
    }
  }

  // --- Internal state ---
  const state = { accelerate: false, brake: false, left: false, right: false };
  const keyboardCount = new Map();
  const pointerMap = new Map();
  const controlPointers = {
    accelerate: new Set(),
    brake: new Set(),
    left: new Set(),
    right: new Set(),
  };

  const ac = new AbortController();
  let disposed = false;

  function updateState() {
    for (const ctrl of CONTROLS) {
      state[ctrl] = (keyboardCount.get(ctrl) || 0) > 0 || controlPointers[ctrl].size > 0;
    }
  }

  function releasePointer(pointerId) {
    if (!pointerMap.has(pointerId)) return;
    const ctrl = pointerMap.get(pointerId);
    pointerMap.delete(pointerId);
    controlPointers[ctrl].delete(pointerId);

    if (controlPointers[ctrl].size === 0) {
      try {
        buttons[ctrl].setAttribute('aria-pressed', 'false');
      } catch (_) { /* narrow guard */ }
    }
    updateState();
  }

  function clearAll() {
    keyboardCount.clear();

    const ids = [...pointerMap.keys()];
    for (const pid of ids) {
      const ctrl = pointerMap.get(pid);
      try {
        const btn = buttons[ctrl];
        if (btn && typeof btn.releasePointerCapture === 'function') {
          btn.releasePointerCapture(pid);
        }
      } catch (_) { /* narrow guard */ }
    }
    pointerMap.clear();

    for (const ctrl of CONTROLS) {
      controlPointers[ctrl].clear();
      try {
        buttons[ctrl].setAttribute('aria-pressed', 'false');
      } catch (_) { /* narrow guard */ }
    }
    updateState();
  }

  // --- Keyboard handlers ---
  function onKeyDown(e) {
    if (disposed) return;
    if (isEditable(e.target)) return;
    if (isNativeActionable(e.target)) return;

    const action = KEY_ACTION[e.code];
    if (action) {
      if (e.repeat) return;
      e.preventDefault();
      onAction(action);
      return;
    }

    const ctrl = KEY_CONTROL[e.code];
    if (ctrl) {
      if (e.repeat) return;
      if (isGameplayActive()) {
        e.preventDefault();
      }
      keyboardCount.set(ctrl, (keyboardCount.get(ctrl) || 0) + 1);
      updateState();
    }
  }

  function onKeyUp(e) {
    if (disposed) return;
    const ctrl = KEY_CONTROL[e.code];
    if (ctrl) {
      const n = keyboardCount.get(ctrl);
      if (n > 1) {
        keyboardCount.set(ctrl, n - 1);
      } else {
        keyboardCount.delete(ctrl);
      }
      updateState();
    }
  }

  // --- Pointer handlers ---
  function onPointerDown(e) {
    if (disposed) return;
    if (!isGameplayActive()) return;

    const btn = e.currentTarget;
    const ctrl = btn && btn.dataset && btn.dataset.control;
    if (!ctrl || !CONTROLS.includes(ctrl)) return;
    if (pointerMap.has(e.pointerId)) return;

    e.preventDefault();

    pointerMap.set(e.pointerId, ctrl);
    controlPointers[ctrl].add(e.pointerId);

    try {
      if (typeof btn.setPointerCapture === 'function') {
        btn.setPointerCapture(e.pointerId);
      }
    } catch (_) { /* narrow guard */ }

    try {
      btn.setAttribute('aria-pressed', 'true');
    } catch (_) { /* narrow guard */ }

    updateState();
  }

  function onPointerUp(e) {
    if (disposed) return;
    releasePointer(e.pointerId);
  }

  function onPointerCancel(e) {
    if (disposed) return;
    releasePointer(e.pointerId);
  }

  function onLostCapture(e) {
    if (disposed) return;
    releasePointer(e.pointerId);
  }

  // --- Lifecycle handlers ---
  function onBlur() {
    if (disposed) return;
    clearAll();
  }

  function onVisibility() {
    if (disposed) return;
    if (docRef.hidden) {
      clearAll();
    }
  }

  // --- Register listeners ---
  docRef.addEventListener('keydown', onKeyDown, { signal: ac.signal });
  docRef.addEventListener('keyup', onKeyUp, { signal: ac.signal });

  for (const ctrl of CONTROLS) {
    const btn = buttons[ctrl];
    btn.addEventListener('pointerdown', onPointerDown, { signal: ac.signal });
    btn.addEventListener('pointerup', onPointerUp, { signal: ac.signal });
    btn.addEventListener('pointercancel', onPointerCancel, { signal: ac.signal });
    btn.addEventListener('lostpointercapture', onLostCapture, { signal: ac.signal });
  }

  root.addEventListener('blur', onBlur, { signal: ac.signal });
  docRef.addEventListener('visibilitychange', onVisibility, { signal: ac.signal });

  // --- Public API ---
  function getState() {
    if (disposed) {
      return { accelerate: false, brake: false, left: false, right: false };
    }
    return {
      accelerate: state.accelerate,
      brake: state.brake,
      left: state.left,
      right: state.right,
    };
  }

  function clear() {
    if (disposed) return;
    clearAll();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    ac.abort();
    clearAll();
  }

  return { getState, clear, dispose };
}

// input.test.mjs — behavioral public-API tests for R01-interactive-key-boundary
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInputController } from '../src/input.mjs';

// ---------- mock helpers ----------

function mockEventTarget() {
  const listeners = {};
  return {
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    _fire(type, event) {
      const fns = listeners[type] || [];
      for (const fn of fns) fn(event);
    },
  };
}

function mockButton(controlName) {
  const listeners = {};
  return {
    dataset: { control: controlName },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    _fire(type, event) {
      const fns = listeners[type] || [];
      for (const fn of fns) fn(event);
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    setAttribute() {},
  };
}

function keyEvent(code, target, { repeat = false } = {}) {
  let _prevented = false;
  return {
    code,
    target,
    repeat,
    preventDefault() { _prevented = true; },
    defaultPrevented() { return _prevented; },
  };
}

function pointerEvent(pointerId, currentTarget) {
  let _prevented = false;
  return {
    pointerId,
    currentTarget,
    preventDefault() { _prevented = true; },
    defaultPrevented() { return _prevented; },
  };
}

function setup({ isGameplayActive = () => false } = {}) {
  const docRef = mockEventTarget();
  const root = mockEventTarget();
  const buttons = {
    accelerate: mockButton('accelerate'),
    brake: mockButton('brake'),
    left: mockButton('left'),
    right: mockButton('right'),
  };
  const actions = [];
  const ctrl = createInputController({
    root,
    documentRef: docRef,
    buttons,
    onAction(action) { actions.push(action); },
    isGameplayActive,
  });
  return { docRef, root, buttons, actions, ctrl };
}

// ---------- target fixtures ----------

const nativeButton = { tagName: 'BUTTON' };
const nativeInput = { tagName: 'INPUT' };
const nativeSelect = { tagName: 'SELECT' };
const nativeTextarea = { tagName: 'TEXTAREA' };
const nativeSummary = { tagName: 'SUMMARY' };

const anchorWithHref = {
  tagName: 'A',
  hasAttribute(attr) { return attr === 'href'; },
  getAttribute(attr) { return attr === 'href' ? '#' : null; },
};

const anchorNoHref = {
  tagName: 'A',
  hasAttribute() { return false; },
  getAttribute() { return null; },
};

const spanInButton = {
  tagName: 'SPAN',
  closest(selector) {
    if (selector.includes('button')) return { tagName: 'BUTTON' };
    return null;
  },
};

const spanInAnchorHref = {
  tagName: 'SPAN',
  closest(selector) {
    if (selector.includes('a[href]')) return { tagName: 'A' };
    return null;
  },
};

const divInSelect = {
  tagName: 'DIV',
  closest(selector) {
    if (selector.includes('select')) return { tagName: 'SELECT' };
    return null;
  },
};

const canvas = { tagName: 'CANVAS' };
const body = { tagName: 'BODY' };

// ---------- tests ----------

describe('createInputController — native actionable keyboard boundary', () => {
  // ---- native actionable keydown bypass ----

  describe('native actionable keydown bypass', () => {
    it('direct BUTTON: Enter → no preventDefault, no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', nativeButton);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false, 'preventDefault must not be called');
      assert.deepStrictEqual(actions, [], 'no action dispatched');
    });

    it('direct BUTTON: Space → no preventDefault, no control state', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      const ev = keyEvent('Space', nativeButton);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(ctrl.getState(), { accelerate: false, brake: false, left: false, right: false });
    });

    it('direct INPUT: Enter → no preventDefault, no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', nativeInput);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });

    it('direct SELECT: Space → no preventDefault, no state', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      const ev = keyEvent('Space', nativeSelect);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(ctrl.getState(), { accelerate: false, brake: false, left: false, right: false });
    });

    it('direct TEXTAREA: Enter → no preventDefault, no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', nativeTextarea);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });

    it('direct SUMMARY: Enter → no preventDefault, no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', nativeSummary);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });

    it('nested SPAN inside BUTTON: Enter → no preventDefault, no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', spanInButton);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });

    it('nested SPAN inside BUTTON: Space → no preventDefault, no state', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      const ev = keyEvent('Space', spanInButton);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(ctrl.getState(), { accelerate: false, brake: false, left: false, right: false });
    });

    it('A with href: Enter → no preventDefault, no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', anchorWithHref);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });

    it('A with href: Space → no preventDefault, no state', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      const ev = keyEvent('Space', anchorWithHref);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(ctrl.getState(), { accelerate: false, brake: false, left: false, right: false });
    });

    it('nested SPAN inside A[href]: Enter → no preventDefault, no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', spanInAnchorHref);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });

    it('DIV inside SELECT: Enter → no preventDefault, no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', divInSelect);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });
  });

  // ---- A without href remains global ----

  describe('A without href remains global', () => {
    it('Enter → onAction called, preventDefault called', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', anchorNoHref);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('Space + gameplay active → preventDefault, control state set', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      const ev = keyEvent('Space', anchorNoHref);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.strictEqual(ctrl.getState().accelerate, true);
    });

    it('Space + gameplay inactive → no preventDefault, state still set', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => false });
      const ev = keyEvent('Space', anchorNoHref);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.strictEqual(ctrl.getState().accelerate, true);
    });
  });

  // ---- global gameplay keys on noninteractive targets ----

  describe('global gameplay keys on noninteractive targets', () => {
    it('canvas Enter → onAction called', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', canvas);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('canvas Space + gameplay active → preventDefault, state set', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      const ev = keyEvent('Space', canvas);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.strictEqual(ctrl.getState().accelerate, true);
    });

    it('canvas Space + gameplay inactive → no preventDefault, state set', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => false });
      const ev = keyEvent('Space', canvas);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.strictEqual(ctrl.getState().accelerate, true);
    });

    it('body Enter → onAction called', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', body);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('P/pause on canvas', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('KeyP', canvas);
      docRef._fire('keydown', ev);
      assert.deepStrictEqual(actions, ['pause']);
    });

    it('Escape/pause on canvas', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Escape', canvas);
      docRef._fire('keydown', ev);
      assert.deepStrictEqual(actions, ['pause']);
    });

    it('R/restart on canvas', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('KeyR', canvas);
      docRef._fire('keydown', ev);
      assert.deepStrictEqual(actions, ['restart']);
    });

    it('Arrow keys / WASD set control state on canvas', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      docRef._fire('keydown', keyEvent('ArrowUp', canvas));
      assert.strictEqual(ctrl.getState().accelerate, true);
      docRef._fire('keydown', keyEvent('ArrowLeft', canvas));
      assert.strictEqual(ctrl.getState().left, true);
      docRef._fire('keyup', keyEvent('ArrowUp', canvas));
      docRef._fire('keyup', keyEvent('ArrowLeft', canvas));
      assert.strictEqual(ctrl.getState().accelerate, false);
      assert.strictEqual(ctrl.getState().left, false);
    });
  });

  // ---- keyup over native target clears held state ----

  describe('keyup over native target clears held state', () => {
    it('Space down on canvas, Space up on button → state cleared', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      docRef._fire('keydown', keyEvent('Space', canvas));
      assert.strictEqual(ctrl.getState().accelerate, true);
      docRef._fire('keyup', keyEvent('Space', nativeButton));
      assert.strictEqual(ctrl.getState().accelerate, false);
    });

    it('ArrowUp down on canvas, ArrowUp up on button → state cleared', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      docRef._fire('keydown', keyEvent('ArrowUp', canvas));
      assert.strictEqual(ctrl.getState().accelerate, true);
      docRef._fire('keyup', keyEvent('ArrowUp', nativeInput));
      assert.strictEqual(ctrl.getState().accelerate, false);
    });

    it('keyup on native target does not set state (only clears)', () => {
      const { docRef, ctrl } = setup();
      docRef._fire('keyup', keyEvent('Space', nativeButton));
      assert.strictEqual(ctrl.getState().accelerate, false);
    });
  });

  // ---- editable regression ----

  describe('editable boundary regression', () => {
    it('INPUT text: Enter → no onAction, no preventDefault', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', nativeInput);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });

    it('TEXTAREA: Space → no control state', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      const ev = keyEvent('Space', nativeTextarea);
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.strictEqual(ctrl.getState().accelerate, false);
    });

    it('contenteditable DIV: Enter → no onAction', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', { tagName: 'DIV', isContentEditable: true });
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });
  });

  // ---- repeat semantics ----

  describe('repeat key semantics preserved', () => {
    it('Enter repeat on canvas → no action dispatched', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', canvas, { repeat: true });
      docRef._fire('keydown', ev);
      assert.deepStrictEqual(actions, []);
    });

    it('Space repeat on canvas → no additional state accumulation', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      docRef._fire('keydown', keyEvent('Space', canvas));
      assert.strictEqual(ctrl.getState().accelerate, true);
      docRef._fire('keydown', keyEvent('Space', canvas, { repeat: true }));
      assert.strictEqual(ctrl.getState().accelerate, true);
    });

    it('Enter repeat on button → no action (bypassed entirely)', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', nativeButton, { repeat: true });
      docRef._fire('keydown', ev);
      assert.strictEqual(ev.defaultPrevented(), false);
      assert.deepStrictEqual(actions, []);
    });
  });

  // ---- simultaneous pointers remain independent ----

  describe('simultaneous pointer independence', () => {
    it('accelerate + steer pointers active simultaneously', () => {
      const { buttons, ctrl } = setup({ isGameplayActive: () => true });
      buttons.accelerate._fire('pointerdown', pointerEvent(1, buttons.accelerate));
      buttons.left._fire('pointerdown', pointerEvent(2, buttons.left));
      const state = ctrl.getState();
      assert.strictEqual(state.accelerate, true);
      assert.strictEqual(state.left, true);
      assert.strictEqual(state.brake, false);
      assert.strictEqual(state.right, false);
    });

    it('pointer up on one control does not affect other', () => {
      const { buttons, ctrl } = setup({ isGameplayActive: () => true });
      buttons.accelerate._fire('pointerdown', pointerEvent(1, buttons.accelerate));
      buttons.left._fire('pointerdown', pointerEvent(2, buttons.left));
      buttons.accelerate._fire('pointerup', pointerEvent(1, buttons.accelerate));
      const state = ctrl.getState();
      assert.strictEqual(state.accelerate, false);
      assert.strictEqual(state.left, true);
    });

    it('pointer cancel releases only that pointer', () => {
      const { buttons, ctrl } = setup({ isGameplayActive: () => true });
      buttons.accelerate._fire('pointerdown', pointerEvent(1, buttons.accelerate));
      buttons.brake._fire('pointerdown', pointerEvent(2, buttons.brake));
      buttons.accelerate._fire('pointercancel', pointerEvent(1, buttons.accelerate));
      const state = ctrl.getState();
      assert.strictEqual(state.accelerate, false);
      assert.strictEqual(state.brake, true);
    });
  });

  // ---- dispose and lifecycle ----

  describe('dispose and lifecycle', () => {
    it('dispose prevents further keydown processing', () => {
      const { docRef, actions, ctrl } = setup();
      ctrl.dispose();
      const ev = keyEvent('Enter', canvas);
      docRef._fire('keydown', ev);
      assert.deepStrictEqual(actions, []);
    });

    it('dispose prevents further keyup processing', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      docRef._fire('keydown', keyEvent('Space', canvas));
      ctrl.dispose();
      docRef._fire('keyup', keyEvent('Space', canvas));
      assert.deepStrictEqual(ctrl.getState(), { accelerate: false, brake: false, left: false, right: false });
    });

    it('dispose prevents pointer processing', () => {
      const { buttons, ctrl } = setup({ isGameplayActive: () => true });
      ctrl.dispose();
      buttons.accelerate._fire('pointerdown', pointerEvent(1, buttons.accelerate));
      assert.strictEqual(ctrl.getState().accelerate, false);
    });

    it('disposed getState returns all false', () => {
      const { ctrl } = setup({ isGameplayActive: () => true });
      ctrl.dispose();
      assert.deepStrictEqual(ctrl.getState(), { accelerate: false, brake: false, left: false, right: false });
    });

    it('clear resets all state mid-game', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      docRef._fire('keydown', keyEvent('Space', canvas));
      assert.strictEqual(ctrl.getState().accelerate, true);
      ctrl.clear();
      assert.deepStrictEqual(ctrl.getState(), { accelerate: false, brake: false, left: false, right: false });
    });

    it('blur clears all state', () => {
      const { docRef, root, ctrl } = setup({ isGameplayActive: () => true });
      docRef._fire('keydown', keyEvent('Space', canvas));
      assert.strictEqual(ctrl.getState().accelerate, true);
      root._fire('blur', {});
      assert.deepStrictEqual(ctrl.getState(), { accelerate: false, brake: false, left: false, right: false });
    });

    it('double dispose does not throw', () => {
      const { ctrl } = setup();
      assert.doesNotThrow(() => {
        ctrl.dispose();
        ctrl.dispose();
      });
    });
  });

  // ---- defensive target introspection ----

  describe('defensive target introspection', () => {
    it('null target → does not crash keydown', () => {
      const { docRef } = setup();
      assert.doesNotThrow(() => {
        docRef._fire('keydown', keyEvent('Enter', null));
      });
    });

    it('target without tagName → does not crash, action fires', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', {});
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.deepStrictEqual(actions, ['start']);
    });

    it('target without closest → does not crash, action fires', () => {
      const { docRef, actions } = setup();
      const ev = keyEvent('Enter', { tagName: 'DIV' });
      docRef._fire('keydown', ev);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('target with throwing closest → does not crash, actions fire', () => {
      const { docRef, actions } = setup();
      const target = {
        tagName: 'SPAN',
        closest() { throw new Error('boom'); },
      };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('target with throwing hasAttribute → does not crash, actions fire', () => {
      const { docRef, actions } = setup();
      const target = {
        tagName: 'A',
        hasAttribute() { throw new Error('boom'); },
        getAttribute() { throw new Error('boom'); },
      };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('closest returns undefined → global Enter fires', () => {
      const { docRef, actions } = setup();
      const target = {
        tagName: 'SPAN',
        closest() { return undefined; },
      };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('closest returns false → global Enter fires', () => {
      const { docRef, actions } = setup();
      const target = {
        tagName: 'SPAN',
        closest() { return false; },
      };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('closest returns undefined + Space active → preventDefault, state set', () => {
      const { docRef, ctrl } = setup({ isGameplayActive: () => true });
      const target = {
        tagName: 'SPAN',
        closest() { return undefined; },
      };
      const ev = keyEvent('Space', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.strictEqual(ctrl.getState().accelerate, true);
    });

    it('A hasAttribute false + getAttribute undefined → global Enter fires', () => {
      const { docRef, actions } = setup();
      const target = {
        tagName: 'A',
        hasAttribute() { return false; },
        getAttribute() { return undefined; },
      };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('A without hasAttribute/getAttribute → global Enter fires', () => {
      const { docRef, actions } = setup();
      const target = { tagName: 'A' };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('DIV with role=button → global Enter fires', () => {
      const { docRef, actions } = setup();
      const target = {
        tagName: 'DIV',
        role: 'button',
      };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('undefined target → does not crash', () => {
      const { docRef } = setup();
      assert.doesNotThrow(() => {
        docRef._fire('keydown', keyEvent('Space', undefined));
      });
    });

    it('A hasAttribute returns numeric 1 + getAttribute null → global Enter fires (truthy nonboolean rejected)', () => {
      const { docRef, actions } = setup();
      const target = {
        tagName: 'A',
        hasAttribute() { return 1; },
        getAttribute() { return null; },
      };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });

    it('A hasAttribute returns string "true" + getAttribute non-string → global Enter fires (truthy nonboolean rejected)', () => {
      const { docRef, actions } = setup();
      const target = {
        tagName: 'A',
        hasAttribute() { return 'true'; },
        getAttribute() { return null; },
      };
      const ev = keyEvent('Enter', target);
      assert.doesNotThrow(() => docRef._fire('keydown', ev));
      assert.strictEqual(ev.defaultPrevented(), true);
      assert.deepStrictEqual(actions, ['start']);
    });
  });

  // ---- public API contract ----

  describe('public API contract', () => {
    it('returns getState, clear, dispose only', () => {
      const { ctrl } = setup();
      assert.strictEqual(typeof ctrl.getState, 'function');
      assert.strictEqual(typeof ctrl.clear, 'function');
      assert.strictEqual(typeof ctrl.dispose, 'function');
      assert.strictEqual(Object.keys(ctrl).length, 3);
    });

    it('throws for missing options', () => {
      assert.throws(() => createInputController(), TypeError);
      assert.throws(() => createInputController(null), TypeError);
    });

    it('throws for missing onAction', () => {
      assert.throws(() => createInputController({
        root: mockEventTarget(),
        documentRef: mockEventTarget(),
        buttons: {},
        isGameplayActive: () => false,
      }), TypeError);
    });

    it('throws for missing isGameplayActive', () => {
      assert.throws(() => createInputController({
        root: mockEventTarget(),
        documentRef: mockEventTarget(),
        buttons: {},
        onAction: () => {},
      }), TypeError);
    });

    it('throws for invalid buttons', () => {
      assert.throws(() => createInputController({
        root: mockEventTarget(),
        documentRef: mockEventTarget(),
        buttons: null,
        onAction: () => {},
        isGameplayActive: () => false,
      }), TypeError);
    });
  });
});

// main-runtime.test.mjs — audio lifecycle truth for browser go-kart runtime
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createGameAudio } from '../src/audio.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

function buildHarness(caseName) {
  return `
import { SourceTextModule } from 'node:vm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const SRC = resolve(ROOT, 'src');

const CASE = ${JSON.stringify(caseName)};

// ---- Observable logs ----
const engineLog = [];
const cueLog = [];
const disposeLog = [];
const setEnabledLog = [];
const announceLog = [];
let persistenceRecordLog = [];
let persistenceGetterLog = [];
let _setAttrCallCount = 0;
let _unavailableAttrSets = 0;

// Default: audio starts disabled (real adapter behaviour)
let mockIsEnabled = false;
let mockDisposed = false;
let mockGraphAlive = false;
let mockGraphCreateCount = 0;
let mockPlayCueResult = true;

// Configurable fault injection — set before test actions
let engineThrow = false;
let engineThrowKeepEnabled = false;
let engineFlipAfterCall = false;
let engineFlipCount = 0;
let cueThrow = false;
let cueThrowKeepEnabled = false;
let cueThrowSawEnabled = null;
let isEnabledThrow = false;
let flipEnabledAfterCue = false;

// Deferred setEnabled control
let deferredSetEnabled = false;
let resolveDeferred = null;

const mockAudio = {
  createGameAudio() {
    const inst = {
      setEngineSpeed(v) {
        engineLog.push(v);
        if (engineThrow) {
          if (!engineThrowKeepEnabled) mockIsEnabled = false;
          const e = new Error('engine throw'); throw e;
        }
        if (engineFlipAfterCall) {
          mockIsEnabled = false;
          engineFlipCount++;
        }
      },
      playCue(type) {
        cueLog.push(type);
        if (cueThrow) {
          cueThrowSawEnabled = mockIsEnabled;
          if (!cueThrowKeepEnabled) mockIsEnabled = false;
          const e = new Error('cue throw'); throw e;
        }
        const r = mockPlayCueResult;
        if (flipEnabledAfterCue) mockIsEnabled = false;
        return r;
      },
      dispose() {
        disposeLog.push('dispose');
        mockIsEnabled = false;
        mockDisposed = true;
        mockGraphAlive = false;
      },
      async setEnabled(v) {
        setEnabledLog.push(v);
        if (mockDisposed) return false;
        if (deferredSetEnabled) {
          return new Promise((resolve) => {
            resolveDeferred = (success) => {
              if (mockDisposed) {
                resolve(false);
                return;
              }
              if (success) {
                mockIsEnabled = v;
                if (v && !mockGraphAlive) {
                  mockGraphAlive = true;
                  mockGraphCreateCount++;
                }
                resolve(true);
              } else {
                resolve(false);
              }
            };
          });
        }
        if (v) {
          mockIsEnabled = true;
          if (!mockGraphAlive) {
            mockGraphAlive = true;
            mockGraphCreateCount++;
          }
        } else {
          mockIsEnabled = false;
        }
        return true;
      },
      isEnabled() {
        if (isEnabledThrow) { const e = new Error('isEnabled throw'); throw e; }
        return mockIsEnabled;
      },
    };
    return inst;
  },
};

// ---- Mock game-core with lap/finish event support ----
const mockGameCore = {
  createRaceState() {
    return {
      phase: 'ready', resumePhase: null, countdownRemainingMs: 1, elapsedMs: 0,
      targetLaps: 3, playerId: 'player', result: null, events: [], seed: 1,
      config: { targetLaps: 3, countdownMs: 60, maxDt: 0.05, playerAcceleration: 22,
        playerBrake: 32, maxForwardSpeed: 38, maxReverseSpeed: 9, linearDrag: 1.4,
        lateralGrip: 7, steerRate: 2.25, highSpeedSteerFactor: 0.45, offRoadMaxSpeed: 16,
        offRoadDrag: 5, barrierRestitution: 0.2, recoveryDistance: 32, maxProgressDelta: 0.18,
        aiLookAhead: 0.035, aiSpeeds: [31,30,29,28,27], aiLaneOffsets: [-4,4,-2,2,0] },
      racers: [
        { id:'player',isPlayer:true,name:'You',x:0,z:-72,yaw:0,speed:38,lateralSpeed:0,steer:0,lap:0,nextCheckpoint:0,finished:false,finishTimeMs:null,finishPosition:null,recoveryCount:0,progress:0,lastProgress:0 },
        { id:'ai-1',isPlayer:false,name:'Comet',x:-3,z:-66,yaw:0,speed:31,lateralSpeed:0,steer:0,lap:0,nextCheckpoint:0,finished:false,finishTimeMs:null,finishPosition:null,recoveryCount:0,progress:0,lastProgress:0 },
        { id:'ai-2',isPlayer:false,name:'Bolt',x:3,z:-66,yaw:0,speed:30,lateralSpeed:0,steer:0,lap:0,nextCheckpoint:0,finished:false,finishTimeMs:null,finishPosition:null,recoveryCount:0,progress:0,lastProgress:0 },
        { id:'ai-3',isPlayer:false,name:'Drift',x:-6,z:-60,yaw:0,speed:29,lateralSpeed:0,steer:0,lap:0,nextCheckpoint:0,finished:false,finishTimeMs:null,finishPosition:null,recoveryCount:0,progress:0,lastProgress:0 },
        { id:'ai-4',isPlayer:false,name:'Nova',x:6,z:-60,yaw:0,speed:28,lateralSpeed:0,steer:0,lap:0,nextCheckpoint:0,finished:false,finishTimeMs:null,finishPosition:null,recoveryCount:0,progress:0,lastProgress:0 },
        { id:'ai-5',isPlayer:false,name:'Apex',x:0,z:-54,yaw:0,speed:27,lateralSpeed:0,steer:0,lap:0,nextCheckpoint:0,finished:false,finishTimeMs:null,finishPosition:null,recoveryCount:0,progress:0,lastProgress:0 },
      ],
      rankings: ['player','ai-1','ai-2','ai-3','ai-4','ai-5'],
    };
  },
  startRace(s) { return { ...s, phase:'countdown', countdownRemainingMs:1, events:[{type:'countdown-start'}] }; },
  stepRace(s, dt, input) {
    const next = JSON.parse(JSON.stringify(s));
    if (next.phase === 'countdown') {
      next.countdownRemainingMs -= dt * 1000;
      if (next.countdownRemainingMs <= 0) {
        next.phase = 'racing';
        next.countdownRemainingMs = 0;
        next.events = [{ type:'race-start' }];
      } else {
        next.events = [];
      }
    } else if (next.phase === 'racing') {
      next.elapsedMs += Math.round(dt * 1000);
      next.events = [];
      const player = next.racers.find(r => r.id === 'player');
      if (player && !player.finished) {
        const oldLap = player.lap;
        // Simulate lap every ~600ms, finish at targetLaps reached
        player.lap = Math.min(Math.floor(next.elapsedMs / 600), next.targetLaps - 1);
        for (let l = oldLap + 1; l <= player.lap; l++) {
          next.events.push({ type:'lap', racerId:'player', lap:l });
        }
        if (next.elapsedMs >= 1500 && !player.finished) {
          player.finished = true;
          player.finishPosition = 1;
          next.events.push({ type:'finish', racerId:'player' });
          if (CASE === 'persistence_long') {
            player.finishTimeMs = 86400001;
            next.elapsedMs = 86400001;
            next.result = { timeMs: 86400001, position:1, totalRacers:6 };
          } else {
            player.finishTimeMs = next.elapsedMs;
            next.result = { timeMs: next.elapsedMs, position:1, totalRacers:6 };
          }
          next.phase = 'finished';
        }
      }
    } else {
      next.events = [];
    }
    return next;
  },
  togglePause(s) {
    if (s.phase === 'countdown' || s.phase === 'racing') {
      return { ...s, phase:'paused', resumePhase:s.phase, events:[] };
    }
    if (s.phase === 'paused') {
      return { ...s, phase:s.resumePhase||'racing', resumePhase:null, events:[] };
    }
    return JSON.parse(JSON.stringify(s));
  },
  resetRace(s) { return mockGameCore.createRaceState(); },
  formatRaceTime(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '0:00.000';
    const totalSec = ms / 1000;
    const minutes = Math.floor(totalSec / 60);
    const seconds = Math.floor(totalSec % 60);
    const millis = Math.floor(ms % 1000);
    const secStr = String(seconds).padStart(2, '0');
    const millisStr = String(millis).padStart(3, '0');
    return minutes + ':' + secStr + '.' + millisStr;
  },
};

const mockInput = {
  createInputController() {
    return {
      getState() { return { accelerate:false, brake:false, left:false, right:false }; },
      clear() {},
      dispose() {},
    };
  },
};

const mockPersistence = (() => {
  let preexistingBest = null;
  if (CASE === 'persistence_throw') preexistingBest = 1234;
  if (CASE === 'persistence_valid_success') preexistingBest = 2000;
  const getterCases = ['persistence_updated_getter_throw', 'persistence_best_getter_throw',
    'persistence_missing_best', 'persistence_invalid_best',
    'persistence_null_result', 'persistence_primitive_result'];
  if (getterCases.includes(CASE)) preexistingBest = 1234;

  return {
    createBestTimeStore() {
      return {
        read() { return preexistingBest; },
        record(ms) {
          persistenceRecordLog.push(ms);
          if (CASE === 'persistence_long') {
            throw new RangeError('Invalid timeMs. Must be a positive integer <= 86400000.');
          }
          if (CASE === 'persistence_throw') {
            throw new Error('storage failure');
          }
          switch (CASE) {
            case 'persistence_null_result':
              return null;
            case 'persistence_primitive_result':
              return 42;
            case 'persistence_updated_getter_throw': {
              const obj = {};
              Object.defineProperty(obj, 'bestTimeMs', {
                get() { persistenceGetterLog.push('bestTimeMs'); return 999; },
                enumerable: true, configurable: true,
              });
              Object.defineProperty(obj, 'updated', {
                get() { persistenceGetterLog.push('updated'); throw new Error('updated getter throw'); },
                enumerable: true, configurable: true,
              });
              return obj;
            }
            case 'persistence_best_getter_throw': {
              const obj = {};
              Object.defineProperty(obj, 'bestTimeMs', {
                get() { persistenceGetterLog.push('bestTimeMs'); throw new Error('best getter throw'); },
                enumerable: true, configurable: true,
              });
              Object.defineProperty(obj, 'updated', {
                get() { persistenceGetterLog.push('updated'); return true; },
                enumerable: true, configurable: true,
              });
              return obj;
            }
            case 'persistence_missing_best': {
              const obj = {};
              Object.defineProperty(obj, 'updated', {
                get() { persistenceGetterLog.push('updated'); return true; },
                enumerable: true, configurable: true,
              });
              return obj;
            }
            case 'persistence_invalid_best': {
              const obj = {};
              Object.defineProperty(obj, 'bestTimeMs', {
                get() { persistenceGetterLog.push('bestTimeMs'); return -5; },
                enumerable: true, configurable: true,
              });
              Object.defineProperty(obj, 'updated', {
                get() { persistenceGetterLog.push('updated'); return true; },
                enumerable: true, configurable: true,
              });
              return obj;
            }
            case 'persistence_valid_success': {
              const obj = {};
              Object.defineProperty(obj, 'bestTimeMs', {
                get() { persistenceGetterLog.push('bestTimeMs'); return 1513; },
                enumerable: true, configurable: true,
              });
              Object.defineProperty(obj, 'updated', {
                get() { persistenceGetterLog.push('updated'); return true; },
                enumerable: true, configurable: true,
              });
              return obj;
            }
            default:
              return { bestTimeMs: ms, updated: true };
          }
        },
      };
    },
  };
})();

let onContextLost = null;
let onContextRestored = null;
const mockScene = {
  createGameScene(opts) {
    onContextLost = opts.onContextLost;
    onContextRestored = opts.onContextRestored;
    return { resize(){}, update(){}, render(){}, setReducedMotion(){}, dispose(){} };
  },
};

// ---- Module stubs ----
const moduleSources = new Map();
moduleSources.set('./game-core.mjs', 'export const { createRaceState, startRace, stepRace, togglePause, resetRace, formatRaceTime } = globalThis.__mocks__.gameCore;');
moduleSources.set('./input.mjs', 'export const { createInputController } = globalThis.__mocks__.input;');
moduleSources.set('./persistence.mjs', 'export const { createBestTimeStore } = globalThis.__mocks__.persistence;');
moduleSources.set('./audio.mjs', 'export const { createGameAudio } = globalThis.__mocks__.audio;');
moduleSources.set('./scene.mjs', 'export const { createGameScene } = globalThis.__mocks__.scene;');

async function link(specifier, referencingModule) {
  const src = moduleSources.get(specifier);
  if (!src) throw new Error('Unknown specifier: ' + specifier);
  const mod = new SourceTextModule(src, { context: referencingModule.context });
  await mod.link(() => {});
  await mod.evaluate();
  return mod;
}

// ---- DOM mock factory ----
function createMockDOM() {
  const elements = {};
  const listeners = {};

  function makeEl(id, extra = {}) {
    const el = {
      id, textContent:'', hidden:false, disabled:false,
      _attrs: { 'aria-pressed':'false', 'aria-label':'' },
      getAttribute(name) { return this._attrs[name] || null; },
      setAttribute(name, value) { this._attrs[name] = value; },
      focus(opts) {},
      addEventListener(type, fn) {
        if (!listeners[id]) listeners[id] = [];
        listeners[id].push({ type, fn });
      },
      ...extra,
    };
    elements[id] = el;
    return el;
  }

  makeEl('app'); makeEl('game-stage'); makeEl('game-canvas');
  const fallback = makeEl('webgl-fallback', { hidden:true });
  makeEl('phase-value'); makeEl('lap-value'); makeEl('position-value');
  makeEl('speed-value'); makeEl('time-value'); makeEl('best-value');
  makeEl('start-screen');
  const resultPanel = makeEl('result-panel', { hidden:true });
  const resultTitle = makeEl('result-title');
  const resultDetail = makeEl('result-detail');
  makeEl('start-button'); makeEl('restart-button');
  makeEl('pause-button', { disabled:true });
  const soundButton = makeEl('sound-button', { _attrs:{'aria-pressed':'false','aria-label':'Unmute sound'} });
  const soundIcon = makeEl('sound-icon', { textContent:'\\uD83D\\uDD07' });
  makeEl('touch-left'); makeEl('touch-right'); makeEl('touch-accelerate'); makeEl('touch-brake');

  // Announcer with observable textContent for announce log
  const announcer = makeEl('announcer');
  let _annText = '';
  Object.defineProperty(announcer, 'textContent', {
    get() { return _annText; },
    set(v) { _annText = v; announceLog.push(v); },
  });

  const doc = {
    getElementById(id) { return elements[id] || null; },
    addEventListener(type, fn) {
      if (!listeners._doc) listeners._doc = [];
      listeners._doc.push({ type, fn });
    },
    body: { dataset:{} },
    hidden: false,
  };

  const win = {
    addEventListener(type, fn) {
      if (!listeners._win) listeners._win = [];
      listeners._win.push({ type, fn });
    },
    removeEventListener() {},
    matchMedia() {
      return { matches:false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} };
    },
    AbortController: globalThis.AbortController,
  };

  return { doc, win, elements, listeners };
}

// ---- Execute and collect results ----
const { doc: document, win: window, elements, listeners } = createMockDOM();

globalThis.document = document;
globalThis.window = window;
globalThis.__mocks__ = { audio:mockAudio, gameCore:mockGameCore, input:mockInput, persistence:mockPersistence, scene:mockScene };
globalThis.requestAnimationFrame = (cb) => { globalThis._rafCb = cb; return 1; };
globalThis.cancelAnimationFrame = () => {};

const mainSource = readFileSync(resolve(SRC, 'main.mjs'), 'utf8');
const mainMod = new SourceTextModule(mainSource);
await mainMod.link(link);
await mainMod.evaluate();

// ---- Fire helpers ----
let _rafTs = 0;
function fire(elId, type) {
  const ls = listeners[elId] || [];
  for (const l of ls) { if (l.type === type) l.fn(); }
}
function fireDoc(type) {
  const ls = listeners._doc || [];
  for (const l of ls) { if (l.type === type) l.fn(); }
}
function fireWin(type) {
  const ls = listeners._win || [];
  for (const l of ls) { if (l.type === type) l.fn(); }
}
function fireRaf() {
  _rafTs += 16;
  if (globalThis._rafCb) {
    const cb = globalThis._rafCb;
    globalThis._rafCb = undefined;
    cb(_rafTs);
  }
}
function fireRafN(n) {
  for (let i = 0; i < n; i++) fireRaf();
}

function getSoundState() {
  return {
    ariaPressed: elements['sound-button']._attrs['aria-pressed'],
    ariaLabel: elements['sound-button']._attrs['aria-label'],
    iconText: elements['sound-icon'].textContent,
    disabled: elements['sound-button'].disabled,
  };
}

function resetLogs() {
  engineLog.length = 0; cueLog.length = 0; disposeLog.length = 0;
  setEnabledLog.length = 0; announceLog.length = 0;
  persistenceRecordLog.length = 0;
  persistenceGetterLog.length = 0;
  _setAttrCallCount = 0; _unavailableAttrSets = 0;
}

// ---- Patch applySoundUI tracking (post-bootstrap) ----
// We wrap the soundButton.setAttribute to count unavailable renders.
// This runs after bootstrap, so initial bootstrap render is not counted.
let _origSetAttr = elements['sound-button'].setAttribute;
elements['sound-button'].setAttribute = function(name, value) {
  _setAttrCallCount++;
  if (name === 'aria-label' && value === 'Sound unavailable') _unavailableAttrSets++;
  return _origSetAttr.call(this, name, value);
};

const result = {
  case: CASE,
  engineLog: [...engineLog], cueLog: [...cueLog], disposeLog: [...disposeLog],
  setEnabledLog: [...setEnabledLog], soundState: getSoundState(),
  announceLog: [...announceLog],
  persistenceRecordLog: [...persistenceRecordLog],
  persistenceGetterLog: [...persistenceGetterLog],
};

try {
  switch (CASE) {

    // (a) enable via click → click cue; enter racing → start cue + positive engine;
    //     pause → engine 0; resume → positive engine
    case 'enable_race_pause_resume': {
      resetLogs();
      // Start muted (mockIsEnabled=false). Toggle to enable.
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      result.afterEnable = { cueLog: [...cueLog], setEnabledLog: [...setEnabledLog], soundState: getSoundState() };

      // Start race
      resetLogs();
      fire('start-button', 'click');
      fireRafN(30); // advance through countdown into racing
      result.afterRaceStart = {
        engineLog: [...engineLog], cueLog: [...cueLog], soundState: getSoundState(),
        hasPositive: engineLog.some(v => v > 0),
      };

      // Pause
      resetLogs();
      fire('pause-button', 'click');
      result.afterPause = { engineLog: [...engineLog], soundState: getSoundState() };

      // Resume
      resetLogs();
      _rafTs = 0;
      fire('pause-button', 'click');
      fireRafN(2);
      result.afterResume = { engineLog: [...engineLog], soundState: getSoundState() };
      break;
    }

    // (b) blur while racing → engine 0, stays enabled; hidden → engine 0, stays enabled
    case 'blur_and_hidden': {
      // Enable sound first
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));

      // Blur test: start race, advance to racing, then blur
      fire('start-button', 'click');
      fireRafN(30);
      result.soundAfterRacing = getSoundState();
      resetLogs();
      fireWin('blur');
      result.afterBlur = { engineLog: [...engineLog], soundState: getSoundState() };

      // Hidden test: resume from blur-paused, then trigger hidden while racing
      // Resume (click pause while paused toggles back to racing)
      fire('pause-button', 'click');
      // Advance frames to re-enter racing properly
      _rafTs = 0;
      fireRafN(30);
      resetLogs();
      document.hidden = true;
      fireDoc('visibilitychange');
      result.afterHidden = { engineLog: [...engineLog], soundState: getSoundState() };
      break;
    }

    // (c) finish → finish cue + engine 0 + result UI; lap → lap cue
    case 'finish_and_lap': {
      // Enable sound
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      resetLogs();

      // Start race, run to finish (~1500ms simulated, ~90 frames each 16ms ≈ 1440ms)
      fire('start-button', 'click');
      // Run enough frames to reach finish (elapsed >= 1500ms)
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        cueLog: [...cueLog], engineLog: [...engineLog],
        soundState: getSoundState(),
        hasLapCue: cueLog.includes('lap'),
        hasFinishCue: cueLog.includes('finish'),
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
        resultPanelHidden: elements['result-panel'].hidden,
      };
      break;
    }

    // (d) default-muted: start/lap/finish makes no cue graph calls,
    //     sound button available, aria-pressed false, Unmute label
    case 'default_muted': {
      resetLogs();
      // Sound starts disabled (mockIsEnabled=false)
      result.initialSound = getSoundState();

      // Start race muted
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterMutedRace = {
        cueLog: [...cueLog], soundState: getSoundState(),
      };
      break;
    }

    // (e1) engine throw with isEnabled still true → fails closed, disposes, unavailable UI
    case 'engine_throw_keep_enabled': {
      // Enable sound
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      fire('start-button', 'click');
      fireRafN(30);
      resetLogs();
      _rafTs = 0;

      engineThrow = true;
      engineThrowKeepEnabled = true;
      fireRafN(5);
      result.afterThrow = { engineLog: [...engineLog], disposeLog: [...disposeLog], soundState: getSoundState() };
      break;
    }

    // (e2) engine nonthrow internal flip false → fails closed (no engineThrow flag)
    case 'engine_internal_flip': {
      // Enable sound
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      fire('start-button', 'click');
      fireRafN(30);
      resetLogs();
      _rafTs = 0;

      // engineFlipAfterCall flips mockIsEnabled=false after each engine call (nonthrow)
      engineFlipAfterCall = true;
      fireRafN(5);
      result.afterFlip = {
        engineLog: [...engineLog], engineFlipCount,
        disposeLog: [...disposeLog], soundState: getSoundState(),
      };
      break;
    }

    // (f1) cue throw with isEnabled kept true before throw → fails closed, prethrow snapshot preserved
    case 'cue_throw': {
      // Enable sound first so mockIsEnabled is true
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      // Toggle back to disabled so next click enables again
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      resetLogs();

      // cueThrowKeepEnabled=true: mockIsEnabled stays true before/through throw
      cueThrow = true;
      cueThrowKeepEnabled = true;
      // Toggle to enable → setEnabled(true) → safePlayCue('click') throws
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      result.afterCueThrow = {
        cueLog: [...cueLog], disposeLog: [...disposeLog], soundState: getSoundState(),
        cueThrowSawEnabled,
      };
      break;
    }

    // (f2) cue nonthrow internal flip false → fails closed (separate from throw path)
    case 'cue_internal_flip': {
      // Start muted. Set flip so playCue flips isEnabled to false.
      flipEnabledAfterCue = true;
      // Toggle to enable → setEnabled(true) → safePlayCue('click')
      // playCue returns true but flips mockIsEnabled to false
      // safePlayCue checks isEnabled → false → markAudioUnavailable
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      result.afterCueFlip = { cueLog: [...cueLog], soundState: getSoundState(), disposeLog: [...disposeLog] };
      break;
    }

    // (g) isEnabled throw while expected enabled → fails closed
    case 'isEnabled_throw': {
      // Enable sound
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      fire('start-button', 'click');
      fireRafN(30);
      resetLogs();
      _rafTs = 0;

      isEnabledThrow = true;
      // Next RAF calls safeSetEngineSpeed → _rawSetEngineSpeed ok → reconcileSoundUI
      // reconcileSoundUI calls audio.isEnabled() → throws → soundEnabled is true → markAudioUnavailable
      fireRafN(5);
      result.afterIsEnabledThrow = { soundState: getSoundState(), disposeLog: [...disposeLog] };
      break;
    }

    // (h) playCue false while actual true → stays enabled/available
    case 'false_cue_cap': {
      // Enable sound
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      resetLogs();

      mockPlayCueResult = false;
      // Start race → race-start event → safePlayCue('start') returns false
      // actual isEnabled stays true → stays enabled
      fire('start-button', 'click');
      fireRafN(30);
      result.afterFalseCue = { cueLog: [...cueLog], soundState: getSoundState() };
      break;
    }

    // (i) rapid serialized clicks from muted: setEnabled log [true,false,true], final enabled, no unavailable
    case 'rapid_toggle': {
      resetLogs();
      // Start muted (mockIsEnabled=false)
      // Click 1: toggle to true
      // Click 2: toggle to false
      // Click 3: toggle to true
      fire('sound-button', 'click');
      fire('sound-button', 'click');
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 100));
      result.afterRapid = {
        setEnabledLog: [...setEnabledLog], soundState: getSoundState(),
      };
      break;
    }

    // (j1) deferred setEnabled + context loss before resolve → after resolve: UI unavailable, dispose, no click cue
    case 'deferred_context_loss': {
      deferredSetEnabled = true;
      // Click to enable → setEnabled(true) starts but doesn't resolve
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 10));
      result.beforeResolve = { setEnabledLog: [...setEnabledLog] };

      const graphCreateBeforeCtxLoss = mockGraphCreateCount;

      // Context loss while deferred pending
      resetLogs();
      if (onContextLost) onContextLost();
      result.afterCtxLoss = {
        soundState: getSoundState(), disposeLog: [...disposeLog],
        engineLog: [...engineLog],
        graphCreateBeforeCtxLoss,
      };

      // Now resolve the deferred setEnabled
      if (resolveDeferred) resolveDeferred(true);
      await new Promise(r => setTimeout(r, 50));
      result.afterResolve = {
        soundState: getSoundState(), cueLog: [...cueLog],
        mockIsEnabled, mockDisposed, mockGraphAlive,
        mockGraphCreateCount,
      };
      break;
    }

    // (j2) deferred context restoration: context restored before deferred resolves → unavailable stays
    case 'deferred_context_restoration': {
      deferredSetEnabled = true;
      fire('sound-button', 'click');
      // Wait enough microtasks for setEnabled(true) to start and capture resolveDeferred
      await new Promise(r => setTimeout(r, 50));
      result.beforeResolve = {
        setEnabledLog: [...setEnabledLog],
        hasResolve: resolveDeferred !== null,
      };

      const graphCreateBeforeRestore = mockGraphCreateCount;

      // Reset logs/counters before context restoration
      resetLogs();
      // Invoke context restored BEFORE resolving deferred
      if (onContextRestored) onContextRestored();
      result.afterRestore = {
        engineLog: [...engineLog], disposeLog: [...disposeLog],
        soundState: getSoundState(),
        graphCreateBeforeRestore,
      };

      // Now resolve the deferred
      if (resolveDeferred) resolveDeferred(true);
      await new Promise(r => setTimeout(r, 50));
      result.afterResolve = {
        soundState: getSoundState(), cueLog: [...cueLog],
        mockIsEnabled, mockDisposed, mockGraphAlive,
        mockGraphCreateCount,
      };
      break;
    }

    // (j3) context restoration terminal case
    case 'context_restored': {
      // Enable sound
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      fire('start-button', 'click');
      fireRafN(30);
      resetLogs();

      if (onContextRestored) onContextRestored();
      result.afterRestore = { soundState: getSoundState(), disposeLog: [...disposeLog], engineLog: [...engineLog] };
      break;
    }

    // (k) repeated post-failure reconciliation: idempotent mark unavailable, exact UI mutation counts
    case 'repeated_fail_close': {
      // Enable sound
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      fire('start-button', 'click');
      fireRafN(30);
      resetLogs();

      // Cause first failure
      engineThrow = true;
      fireRafN(5);
      // Count "Sound unavailable" announcements and dispose calls after first failure
      const unavailAfterFirst = announceLog.filter(m => m === 'Sound unavailable').length;
      const afterFirst = {
        disposeLog: [...disposeLog], engineLog: [...engineLog],
        soundState: getSoundState(), unavailAnnounceCount: unavailAfterFirst,
        setAttrCallCount: _setAttrCallCount,
        unavailableAttrSets: _unavailableAttrSets,
      };

      // Trigger more RAFs without resetting _rafTs — should not repeat unavailable marks
      fireRafN(15);
      const unavailTotal = announceLog.filter(m => m === 'Sound unavailable').length;
      const afterRepeat = {
        disposeLog: [...disposeLog], engineLog: [...engineLog],
        soundState: getSoundState(), unavailAnnounceCount: unavailTotal,
        setAttrCallCount: _setAttrCallCount,
        unavailableAttrSets: _unavailableAttrSets,
      };

      result.afterFirst = afterFirst;
      result.afterRepeat = afterRepeat;
      break;
    }

    // (l) pagehide disposes
    case 'pagehide': {
      // Enable sound
      fire('sound-button', 'click');
      await new Promise(r => setTimeout(r, 50));
      fire('start-button', 'click');
      fireRafN(30);
      resetLogs();

      fireWin('pagehide');
      result.afterPagehide = { disposeLog: [...disposeLog], soundState: getSoundState() };
      break;
    }

    // (m1) expected-muted: engine operation throws while mock actual remains false and expected false
    case 'expected_muted_engine_throw': {
      resetLogs();
      // Stay muted (mockIsEnabled=false, soundEnabled defaults false from bootstrap)
      engineThrow = true;
      engineThrowKeepEnabled = true; // mockIsEnabled stays false through throw
      fire('start-button', 'click');
      fireRafN(30); // advance into racing, safeSetEngineSpeed calls _rawSetEngineSpeed → throws
      result.afterFrames = {
        engineLog: [...engineLog], cueLog: [...cueLog],
        soundState: getSoundState(), disposeLog: [...disposeLog],
        announceLog: [...announceLog],
      };
      break;
    }

    // (m2) expected-muted: isEnabled throws while expected false after successful engine operation
    case 'expected_muted_isEnabled_throw': {
      resetLogs();
      // Stay muted; start race, advance a few frames with normal (non-throwing) engine
      fire('start-button', 'click');
      fireRafN(10); // enter racing, engine works
      resetLogs();
      isEnabledThrow = true;
      fireRafN(10); // isEnabled throws in reconcileSoundUI while soundEnabled=false
      result.afterFrames = {
        engineLog: [...engineLog],
        soundState: getSoundState(), disposeLog: [...disposeLog],
        announceLog: [...announceLog],
      };
      break;
    }

    // (m3) expected-muted: expected false but mock actual externally set true → fail-close
    case 'expected_muted_actual_true_mismatch': {
      resetLogs();
      // Stay muted; start race, advance frames normally
      fire('start-button', 'click');
      fireRafN(10);
      resetLogs();
      // Externally flip mockIsEnabled to true before next reconciliation
      mockIsEnabled = true;
      fireRafN(10);
      result.afterFrames = {
        engineLog: [...engineLog],
        soundState: getSoundState(), disposeLog: [...disposeLog],
        announceLog: [...announceLog],
      };
      break;
    }

    // (n) persistence long: >24h RangeError from record, finish remains complete
    case 'persistence_long': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        resultTitle: elements['result-title'].textContent,
        resultDetail: elements['result-detail'].textContent,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
        cueLog: [...cueLog],
        restartDisabled: elements['restart-button'].disabled,
      };
      break;
    }

    // (o) persistence throw: in-range generic Error, preexisting best 1234 preserved
    case 'persistence_throw': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        resultTitle: elements['result-title'].textContent,
        resultDetail: elements['result-detail'].textContent,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
        bestValue: elements['best-value'].textContent,
        restartDisabled: elements['restart-button'].disabled,
      };
      // Trigger restart to prove store/game remains usable
      resetLogs();
      fire('restart-button', 'click');
      fireRafN(5);
      result.afterRestart = {
        bodyPhase: document.body.dataset.phase,
        resultPanelHidden: elements['result-panel'].hidden,
        fallbackHidden: elements['webgl-fallback'].hidden,
      };
      break;
    }

    // (p) persistence updated getter throw: best getter logs/returns 999, updated getter logs/throws
    case 'persistence_updated_getter_throw': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        bestValue: elements['best-value'].textContent,
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
      };
      break;
    }

    // (q) persistence best getter throw: best getter logs/throws, updated never read
    case 'persistence_best_getter_throw': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        bestValue: elements['best-value'].textContent,
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
      };
      break;
    }

    // (r) persistence missing best: no bestTimeMs, updated=true, no mutation
    case 'persistence_missing_best': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        bestValue: elements['best-value'].textContent,
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
      };
      break;
    }

    // (s) persistence invalid best: best=-5, updated=true, no commit
    case 'persistence_invalid_best': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        bestValue: elements['best-value'].textContent,
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
      };
      break;
    }

    // (t) persistence null result: no object, no getter logs, no mutation
    case 'persistence_null_result': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        bestValue: elements['best-value'].textContent,
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
      };
      break;
    }

    // (u) persistence primitive result: no object, no getter logs, no mutation
    case 'persistence_primitive_result': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        bestValue: elements['best-value'].textContent,
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
      };
      break;
    }

    // (v) persistence valid success: best=1513, updated=true, both getters once
    case 'persistence_valid_success': {
      resetLogs();
      fire('start-button', 'click');
      for (let i = 0; i < 120; i++) fireRaf();
      result.afterFinish = {
        persistenceRecordLog: [...persistenceRecordLog],
        persistenceGetterLog: [...persistenceGetterLog],
        resultPanelHidden: elements['result-panel'].hidden,
        resultTitle: elements['result-title'].textContent,
        bodyPhase: document.body.dataset.phase,
        fallbackHidden: elements['webgl-fallback'].hidden,
        fallbackText: elements['webgl-fallback'].textContent,
        announceLog: [...announceLog],
        bestValue: elements['best-value'].textContent,
        engineLogNonEmpty: engineLog.length > 0,
        lastEngineCall: engineLog.length > 0 ? engineLog[engineLog.length - 1] : null,
      };
      break;
    }

    default:
      result.error = 'Unknown case: ' + CASE;
  }
} catch (e) {
  result.error = e.message + ' | ' + (e.stack || '').slice(0, 300);
}

process.stdout.write(JSON.stringify(result) + '\\n');
`;
}

function runCase(caseName) {
  const script = buildHarness(caseName);
  try {
    const out = execFileSync('node',
      ['--experimental-vm-modules', '--input-type=module'],
      {
        input: script,
        encoding: 'utf8',
        timeout: 20000,
        cwd: ROOT,
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    );
    const lines = out.trim().split('\n');
    const lastLine = lines[lines.length - 1].trim();
    if (!lastLine) throw new Error('Empty output from child process');
    const parsed = JSON.parse(lastLine);
    if (parsed.error) throw new Error(parsed.error);
    return parsed;
  } catch (e) {
    if (e.stderr) {
      let detail = '';
      try { detail = e.stderr.toString().slice(-400); } catch {}
      throw new Error('Child failed for case ' + caseName + ': ' + detail);
    }
    throw e;
  }
}

// ============================================================================
// Tests
// ============================================================================

describe('main.mjs audio lifecycle truth', () => {

  // (a) enable → click cue; racing → start cue + positive engine; pause 0; resume positive
  it('(a) enable logs click cue, racing logs start and positive speed, pause 0, resume positive', async () => {
    const r = runCase('enable_race_pause_resume');

    // After enable: click cue logged
    assert.ok(r.afterEnable.cueLog.includes('click'), 'enable should log click cue');
    assert.deepStrictEqual(r.afterEnable.setEnabledLog, [true], 'setEnabled should be called with true');
    assert.strictEqual(r.afterEnable.soundState.ariaPressed, 'true', 'enabled state aria-pressed true');
    assert.strictEqual(r.afterEnable.soundState.disabled, false, 'sound button not disabled');

    // After race start: start cue + positive engine
    assert.ok(r.afterRaceStart.cueLog.includes('start'), 'race start should log start cue');
    assert.ok(r.afterRaceStart.hasPositive, 'racing should emit positive engine speed');
    assert.ok(r.afterRaceStart.engineLog.length > 0, 'racing should emit engine calls');

    // Pause: engine 0
    assert.ok(r.afterPause.engineLog.length > 0, 'pause should emit engine calls');
    assert.ok(r.afterPause.engineLog.every(v => v === 0), 'pause should emit only engine 0');
    assert.strictEqual(r.afterPause.soundState.disabled, false, 'enabled after pause');

    // Resume: positive engine
    assert.ok(r.afterResume.engineLog.length > 0, 'resume should emit engine calls');
    assert.ok(r.afterResume.engineLog.some(v => v > 0), 'resume should emit positive engine speed');
  });

  // (b) blur → 0 + enabled; hidden → 0 + enabled
  it('(b) blur while racing emits 0 and stays enabled; hidden emits 0 and stays enabled', () => {
    const r = runCase('blur_and_hidden');

    assert.strictEqual(r.soundAfterRacing.ariaPressed, 'true', 'enabled before blur');

    // Blur
    assert.ok(r.afterBlur.engineLog.length > 0, 'blur should emit engine calls');
    assert.ok(r.afterBlur.engineLog.every(v => v === 0), 'blur engine calls should be 0');
    assert.strictEqual(r.afterBlur.soundState.ariaPressed, 'true', 'stays enabled after blur');
    assert.strictEqual(r.afterBlur.soundState.disabled, false, 'not disabled after blur');

    // Hidden
    assert.ok(r.afterHidden.engineLog.length > 0, 'hidden should emit engine calls');
    assert.ok(r.afterHidden.engineLog.every(v => v === 0), 'hidden engine calls should be 0');
    assert.strictEqual(r.afterHidden.soundState.ariaPressed, 'true', 'stays enabled after hidden');
    assert.strictEqual(r.afterHidden.soundState.disabled, false, 'not disabled after hidden');
  });

  // (c) finish cue + engine 0 + result UI; lap cue; last engine call exactly 0
  it('(c) finish logs finish cue, last engine call exactly 0, lap logs lap cue, result/UI reached', () => {
    const r = runCase('finish_and_lap');

    assert.ok(r.afterFinish.hasLapCue, 'should log lap cue');
    assert.ok(r.afterFinish.hasFinishCue, 'should log finish cue');
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call is exactly 0 after finish');
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel should be visible');
  });

  // (d) default muted: no cue graph calls, button available/Unmute
  it('(d) default-muted start/lap/finish makes no cue calls, button available with Unmute', () => {
    const r = runCase('default_muted');

    // Initial state
    assert.strictEqual(r.initialSound.ariaPressed, 'false', 'initial aria-pressed false');
    assert.strictEqual(r.initialSound.ariaLabel, 'Unmute sound', 'initial aria-label Unmute');
    assert.strictEqual(r.initialSound.disabled, false, 'button not disabled');
    assert.strictEqual(r.initialSound.iconText, '\uD83D\uDD07', 'icon is muted');

    // After mute race: no cue calls
    assert.strictEqual(r.afterMutedRace.cueLog.length, 0, 'no cue calls when muted');
    assert.strictEqual(r.afterMutedRace.soundState.disabled, false, 'still available after muted race');
    assert.strictEqual(r.afterMutedRace.soundState.ariaPressed, 'false', 'still aria-pressed false');
  });

  // (e1) engine throw while isEnabled true → fails closed, disposes, unavailable UI
  it('(e1) engine throw with isEnabled still true fails closed, disposes, unavailable', () => {
    const r = runCase('engine_throw_keep_enabled');

    assert.strictEqual(r.afterThrow.soundState.disabled, true, 'sound button disabled');
    assert.ok(r.afterThrow.soundState.ariaLabel === 'Sound unavailable', 'aria-label should be unavailable');
    assert.ok(r.afterThrow.disposeLog.includes('dispose'), 'dispose should be called');
  });

  // (e2) engine nonthrow internal flip false → fails closed, independent from throw, flip count >0
  it('(e2) engine nonthrow internal flip false fails closed, flip counted, no throw flag', () => {
    const r = runCase('engine_internal_flip');

    assert.ok(r.afterFlip.engineLog.length > 0, 'engine operations attempted');
    assert.ok(r.afterFlip.engineFlipCount > 0, 'engine flip count positive');
    assert.strictEqual(r.afterFlip.soundState.disabled, true, 'sound disabled after engine internal flip');
    assert.ok(r.afterFlip.soundState.ariaLabel === 'Sound unavailable', 'unavailable label');
    assert.ok(r.afterFlip.disposeLog.includes('dispose'), 'dispose called');
  });

  // (f1) cue throw with isEnabled kept true before throw → fails closed, prethrow snapshot true
  it('(f1) cue throw with kept enabled fails closed, prethrow snapshot true', () => {
    const r = runCase('cue_throw');

    assert.strictEqual(r.afterCueThrow.cueThrowSawEnabled, true, 'prethrow snapshot saw enabled true');
    assert.strictEqual(r.afterCueThrow.soundState.disabled, true, 'sound disabled after cue throw');
    assert.strictEqual(r.afterCueThrow.soundState.ariaLabel, 'Sound unavailable', 'unavailable after cue throw');
    assert.ok(r.afterCueThrow.disposeLog.includes('dispose'), 'dispose called on cue throw');
  });

  // (f2) cue nonthrow internal flip false → fails closed (separate from throw path)
  it('(f2) cue nonthrow internal flip false fails closed, independent from cue throw', () => {
    const r = runCase('cue_internal_flip');

    assert.strictEqual(r.afterCueFlip.soundState.disabled, true, 'sound disabled after cue internal flip');
    assert.ok(r.afterCueFlip.soundState.ariaLabel === 'Sound unavailable', 'unavailable after cue flip');
    assert.ok(r.afterCueFlip.disposeLog.includes('dispose'), 'dispose called on cue flip');
  });

  // (g) isEnabled throw while expected enabled → fails closed
  it('(g) isEnabled throw while expected enabled fails closed', () => {
    const r = runCase('isEnabled_throw');

    assert.strictEqual(r.afterIsEnabledThrow.soundState.disabled, true, 'disabled after isEnabled throw');
    assert.ok(r.afterIsEnabledThrow.soundState.ariaLabel === 'Sound unavailable', 'unavailable label');
    assert.ok(r.afterIsEnabledThrow.disposeLog.includes('dispose'), 'dispose called');
  });

  // (h) playCue false while actual true → stays enabled/available
  it('(h) playCue false while actual true stays enabled/available', () => {
    const r = runCase('false_cue_cap');

    assert.strictEqual(r.afterFalseCue.soundState.disabled, false, 'sound not disabled on false cue cap');
    assert.strictEqual(r.afterFalseCue.soundState.ariaPressed, 'true', 'stays enabled');
    assert.ok(r.afterFalseCue.cueLog.includes('start'), 'start cue attempted');
  });

  // (i) rapid serialized clicks: setEnabled [true,false,true], final enabled, no unavailable
  it('(i) rapid serialized clicks produce setEnabled log [true,false,true], final enabled, no unavailable', () => {
    const r = runCase('rapid_toggle');

    assert.deepStrictEqual(r.afterRapid.setEnabledLog, [true, false, true], 'serialized toggle setEnabled log');
    assert.strictEqual(r.afterRapid.soundState.ariaPressed, 'true', 'final state enabled');
    assert.strictEqual(r.afterRapid.soundState.disabled, false, 'not unavailable');
    assert.notStrictEqual(r.afterRapid.soundState.ariaLabel, 'Sound unavailable', 'not marked unavailable');
  });

  // (j1) deferred setEnabled + context loss → unavailable after resolve, engine 0
  it('(j1) deferred setEnabled with context loss before resolve stays unavailable, engine 0, dispose, no click cue', () => {
    const r = runCase('deferred_context_loss');

    assert.ok(r.beforeResolve.setEnabledLog.includes(true), 'setEnabled(true) attempted');

    // After context loss: engine 0, unavailable, disposed
    assert.ok(r.afterCtxLoss.engineLog.length > 0, 'engine log nonempty after context loss');
    assert.ok(r.afterCtxLoss.engineLog.every(v => v === 0), 'engine 0 after context loss');
    assert.strictEqual(r.afterCtxLoss.soundState.disabled, true, 'unavailable after context loss');
    assert.ok(r.afterCtxLoss.soundState.ariaLabel === 'Sound unavailable', 'unavailable label');
    assert.ok(r.afterCtxLoss.disposeLog.includes('dispose'), 'dispose on context loss');

    // After deferred resolve: terminal state, no graph resurrection
    assert.strictEqual(r.afterResolve.soundState.disabled, true, 'still unavailable after deferred resolve');
    assert.strictEqual(r.afterResolve.cueLog.length, 0, 'no click cue after deferred resolve');
    assert.strictEqual(r.afterResolve.mockIsEnabled, false, 'actual enabled false after terminal resolve');
    assert.strictEqual(r.afterResolve.mockDisposed, true, 'disposed true after terminal resolve');
    assert.strictEqual(r.afterResolve.mockGraphAlive, false, 'graph not alive after terminal resolve');
    assert.strictEqual(r.afterResolve.mockGraphCreateCount, r.afterCtxLoss.graphCreateBeforeCtxLoss,
      'no graph creation from stale resolution');
  });

  // (j2) deferred context restoration: context restored before deferred resolves → unavailable stays
  it('(j2) deferred context restoration before resolve stays unavailable, engine 0, no cue after resolve', () => {
    const r = runCase('deferred_context_restoration');

    assert.ok(r.beforeResolve.setEnabledLog.includes(true), 'setEnabled(true) started');
    assert.strictEqual(r.beforeResolve.hasResolve, true, 'resolveDeferred captured');

    // After context restore (before deferred resolves): engine 0, dispose, unavailable
    assert.ok(r.afterRestore.engineLog.length > 0, 'engine log nonempty after restore');
    assert.ok(r.afterRestore.engineLog.every(v => v === 0), 'all engine calls 0 after restore');
    assert.ok(r.afterRestore.disposeLog.includes('dispose'), 'dispose on restore');
    assert.strictEqual(r.afterRestore.soundState.disabled, true, 'unavailable after restore');
    assert.strictEqual(r.afterRestore.soundState.ariaLabel, 'Sound unavailable', 'unavailable label');

    // After deferred resolve: terminal state, no graph resurrection
    assert.strictEqual(r.afterResolve.soundState.disabled, true, 'still unavailable after deferred resolve');
    assert.strictEqual(r.afterResolve.cueLog.length, 0, 'no click cue after deferred resolve');
    assert.strictEqual(r.afterResolve.mockIsEnabled, false, 'actual enabled false after terminal resolve');
    assert.strictEqual(r.afterResolve.mockDisposed, true, 'disposed true after terminal resolve');
    assert.strictEqual(r.afterResolve.mockGraphAlive, false, 'graph not alive after terminal resolve');
    assert.strictEqual(r.afterResolve.mockGraphCreateCount, r.afterRestore.graphCreateBeforeRestore,
      'no graph creation from stale resolution');
  });

  // (j3) context restoration terminal case
  it('(j3) context restoration disposes, engine 0, unavailable UI', () => {
    const r = runCase('context_restored');

    assert.ok(r.afterRestore.disposeLog.includes('dispose'), 'dispose on restore');
    assert.ok(r.afterRestore.engineLog.length > 0 && r.afterRestore.engineLog.every(v => v === 0),
      'context restore emits engine 0');
    assert.strictEqual(r.afterRestore.soundState.disabled, true, 'unavailable after restore');
    assert.strictEqual(r.afterRestore.soundState.ariaLabel, 'Sound unavailable', 'unavailable label');
  });

  // (k) repeated post-failure reconciliation: exact UI mutation counts, idempotent
  it('(k) repeated post-failure reconciliation idempotent: exact first counts, no extra', () => {
    const r = runCase('repeated_fail_close');

    // First failure: exactly two setAttribute (aria-pressed + aria-label), one unavailable render, one announce, one dispose
    assert.strictEqual(r.afterFirst.setAttrCallCount, 2, 'exactly two setAttribute writes on first failure');
    assert.strictEqual(r.afterFirst.unavailableAttrSets, 1, 'exactly one unavailable aria-label render on first failure');
    assert.strictEqual(r.afterFirst.unavailAnnounceCount, 1, 'exactly one Sound unavailable announcement');
    assert.strictEqual(r.afterFirst.disposeLog.length, 1, 'exactly one dispose on first failure');
    assert.strictEqual(r.afterFirst.soundState.disabled, true, 'unavailable after first');

    // After repeat: no extra writes, no extra announce, no extra dispose
    assert.strictEqual(r.afterRepeat.setAttrCallCount, 2, 'no extra setAttribute on repeat');
    assert.strictEqual(r.afterRepeat.unavailableAttrSets, 1, 'no extra unavailable aria-label on repeat');
    assert.strictEqual(r.afterRepeat.unavailAnnounceCount, 1, 'no extra Sound unavailable announcement on repeat');
    assert.strictEqual(r.afterRepeat.disposeLog.length, 1, 'no extra dispose on repeat');
    assert.strictEqual(r.afterRepeat.soundState.disabled, true, 'still unavailable after repeat');
  });

  // (l) pagehide disposes
  it('(l) pagehide disposes audio', () => {
    const r = runCase('pagehide');

    assert.ok(r.afterPagehide.disposeLog.includes('dispose'), 'dispose on pagehide');
  });

  // (m1) expected-muted engine throw: operation attempted, stays muted, no dispose, no unavailable
  it('(m1) expected-muted engine throw: operation attempted, stays muted/available, no dispose/unavailable', () => {
    const r = runCase('expected_muted_engine_throw');

    assert.ok(r.afterFrames.engineLog.length > 0, 'engine operation attempted');
    assert.strictEqual(r.afterFrames.soundState.disabled, false, 'button not disabled');
    assert.strictEqual(r.afterFrames.soundState.ariaPressed, 'false', 'aria-pressed false (muted)');
    assert.strictEqual(r.afterFrames.soundState.ariaLabel, 'Unmute sound', 'aria-label Unmute');
    assert.strictEqual(r.afterFrames.disposeLog.length, 0, 'zero dispose');
    const unavailCount = r.afterFrames.announceLog.filter(m => m === 'Sound unavailable').length;
    assert.strictEqual(unavailCount, 0, 'zero Sound unavailable announcements');
  });

  // (m2) expected-muted isEnabled throw: stays normal muted, no dispose/unavailable
  it('(m2) expected-muted isEnabled throw after success stays muted, no dispose/unavailable', () => {
    const r = runCase('expected_muted_isEnabled_throw');

    assert.ok(r.afterFrames.engineLog.length > 0, 'engine operation attempted');
    assert.strictEqual(r.afterFrames.soundState.disabled, false, 'button not disabled');
    assert.strictEqual(r.afterFrames.soundState.ariaPressed, 'false', 'aria-pressed false (muted)');
    assert.strictEqual(r.afterFrames.soundState.ariaLabel, 'Unmute sound', 'aria-label Unmute');
    assert.strictEqual(r.afterFrames.disposeLog.length, 0, 'zero dispose');
    const unavailCount = r.afterFrames.announceLog.filter(m => m === 'Sound unavailable').length;
    assert.strictEqual(unavailCount, 0, 'zero Sound unavailable announcements');
  });

  // (m3) expected-muted actual-true mismatch: fail-close with dispose/unavailable
  it('(m3) expected-muted actual-true mismatch fails closed with dispose and unavailable', () => {
    const r = runCase('expected_muted_actual_true_mismatch');

    assert.ok(r.afterFrames.engineLog.length > 0, 'engine operation attempted');
    assert.strictEqual(r.afterFrames.soundState.disabled, true, 'button disabled on mismatch');
    assert.strictEqual(r.afterFrames.soundState.ariaLabel, 'Sound unavailable', 'unavailable label on mismatch');
    assert.ok(r.afterFrames.disposeLog.includes('dispose'), 'dispose on mismatch');
    const unavailCount = r.afterFrames.announceLog.filter(m => m === 'Sound unavailable').length;
    assert.ok(unavailCount > 0, 'Sound unavailable announced on mismatch');
  });

  // Direct real-adapter: terminal dispose prevents graph resurrection
  it('terminal: dispose before resume resolves prevents graph creation, close once, idempotent', async () => {
    let closeCount = 0;
    let createGainCount = 0;
    let createOscCount = 0;
    let oscStartCount = 0;
    let connectCount = 0;
    let resumeResolver = null;

    function makeFakeOsc() {
      return {
        connect() { connectCount++; },
        start() { oscStartCount++; },
        stop() {},
        disconnect() {},
        addEventListener() {},
        frequency: { value: 0, linearRampToValueAtTime() {} },
      };
    }

    function makeFakeGain() {
      return {
        gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {} },
        connect() { connectCount++; },
        disconnect() {},
      };
    }

    const fakeContext = {
      state: 'suspended',
      currentTime: 0,
      destination: {},
      resume() {
        return new Promise((resolve) => {
          resumeResolver = resolve;
        });
      },
      close() {
        closeCount++;
        return Promise.resolve();
      },
      createGain() {
        createGainCount++;
        return makeFakeGain();
      },
      createOscillator() {
        createOscCount++;
        return makeFakeOsc();
      },
    };

    const audio = createGameAudio({
      contextFactory: () => fakeContext,
    });

    const pending = audio.setEnabled(true);
    assert.ok(resumeResolver !== null, 'resume resolver captured synchronously');

    audio.dispose();

    resumeResolver();

    const result = await pending;
    assert.strictEqual(result, false, 'setEnabled result false after terminal dispose');
    assert.strictEqual(audio.isEnabled(), false, 'isEnabled false after terminal dispose');
    assert.strictEqual(closeCount, 1, 'close count exactly 1');
    assert.strictEqual(createGainCount, 0, 'no Gains created');
    assert.strictEqual(createOscCount, 0, 'no Oscillators created');
    assert.strictEqual(oscStartCount, 0, 'no oscillator starts');
    assert.strictEqual(connectCount, 0, 'no connects');

    audio.dispose();
    assert.strictEqual(closeCount, 1, 'close count still 1 after second dispose');
  });

  // (n) persistence long: >24h RangeError from record, finish remains complete
  it('(n) persistence RangeError >24h: finish stays complete, result visible, no fatal fallback', () => {
    const r = runCase('persistence_long');

    // record called exactly once with 86400001
    assert.deepStrictEqual(r.afterFinish.persistenceRecordLog, [86400001],
      'record called once with 86400001');

    // finish UI
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.resultTitle, 'Race Complete', 'result title');
    assert.ok(r.afterFinish.resultDetail.includes('1440:00.001'), 'detail includes long formatted time 1440:00.001');
    assert.ok(r.afterFinish.resultDetail.includes('1 of 6'), 'detail includes position');

    // body phase
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');

    // fallback remains hidden, no runtime error
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error in fallback');

    // announcement
    const finishAnnounce = r.afterFinish.announceLog.filter(m => m.startsWith('Race finished'));
    assert.ok(finishAnnounce.length > 0, 'race-finished announcement exists');
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 0, 'no New best announcement for failed persistence');

    // engine
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call is 0');

    // page remains interactive (restart enabled, result panel complete)
    assert.strictEqual(r.afterFinish.restartDisabled, false, 'restart button enabled');
  });

  // (o) persistence throw: in-range generic Error, preexisting best 1234 preserved
  it('(o) persistence generic Error: finish normal, cached best preserved, no fatal fallback', () => {
    const r = runCase('persistence_throw');

    // record called once with exact 1513
    assert.deepStrictEqual(r.afterFinish.persistenceRecordLog, [1513],
      'record called once with 1513');

    // no fatal fallback
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error in fallback');

    // finish UI normal
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.resultTitle, 'Race Complete', 'result title');

    // no New best announcement
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 0, 'no New best announcement for failed persistence');

    // body phase finished
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');

    // engine stopped
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call 0');

    // best HUD shows preexisting best 1234 (0:01.234), proving cached best unchanged
    assert.strictEqual(r.afterFinish.bestValue, '0:01.234', 'best HUD remains 0:01.234');

    // restart proves game still usable
    assert.strictEqual(r.afterRestart.bodyPhase, 'racing', 'body phase racing after restart');
    assert.strictEqual(r.afterRestart.resultPanelHidden, true, 'result panel hidden after restart');
    assert.strictEqual(r.afterRestart.fallbackHidden, true, 'fallback still hidden after restart');
  });

  // (p) persistence updated getter throw: best logs/returns 999, updated logs/throws, no mutation
  it('(p) persistence updated getter throw: no mutation, best HUD 0:01.234, no New best', () => {
    const r = runCase('persistence_updated_getter_throw');

    assert.deepStrictEqual(r.afterFinish.persistenceGetterLog, ['bestTimeMs', 'updated'],
      'both getters called exactly once');
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error');
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 0, 'no New best announcement');
    assert.strictEqual(r.afterFinish.bestValue, '0:01.234', 'best HUD remains 0:01.234');
    assert.strictEqual(r.afterFinish.persistenceRecordLog.length, 1, 'record called once');
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call 0');
  });

  // (q) persistence best getter throw: best logs/throws, updated never read
  it('(q) persistence best getter throw: best logs/throws, updated never read, no mutation', () => {
    const r = runCase('persistence_best_getter_throw');

    assert.deepStrictEqual(r.afterFinish.persistenceGetterLog, ['bestTimeMs'],
      'only best getter called, updated never read');
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error');
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 0, 'no New best announcement');
    assert.strictEqual(r.afterFinish.bestValue, '0:01.234', 'best HUD remains 0:01.234');
    assert.strictEqual(r.afterFinish.persistenceRecordLog.length, 1, 'record called once');
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call 0');
  });

  // (r) persistence missing best: no bestTimeMs property, updated=true, no mutation
  it('(r) persistence missing best: no best field, no cache change, no New best', () => {
    const r = runCase('persistence_missing_best');

    assert.deepStrictEqual(r.afterFinish.persistenceGetterLog, ['updated'],
      'only updated getter called');
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error');
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 0, 'no New best announcement');
    assert.strictEqual(r.afterFinish.bestValue, '0:01.234', 'best HUD remains 0:01.234');
    assert.strictEqual(r.afterFinish.persistenceRecordLog.length, 1, 'record called once');
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call 0');
  });

  // (s) persistence invalid best: best=-5, updated=true, no commit
  it('(s) persistence invalid best (-5): no commit, no New best, best HUD 0:01.234', () => {
    const r = runCase('persistence_invalid_best');

    assert.deepStrictEqual(r.afterFinish.persistenceGetterLog, ['bestTimeMs', 'updated'],
      'both getters called exactly once');
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error');
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 0, 'no New best announcement');
    assert.strictEqual(r.afterFinish.bestValue, '0:01.234', 'best HUD remains 0:01.234');
    assert.strictEqual(r.afterFinish.persistenceRecordLog.length, 1, 'record called once');
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call 0');
  });

  // (t) persistence null result: no object, no getter logs, no mutation
  it('(t) persistence null result: no getter logs, no mutation, best HUD 0:01.234', () => {
    const r = runCase('persistence_null_result');

    assert.deepStrictEqual(r.afterFinish.persistenceGetterLog, [],
      'no getter calls for null result');
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error');
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 0, 'no New best announcement');
    assert.strictEqual(r.afterFinish.bestValue, '0:01.234', 'best HUD remains 0:01.234');
    assert.strictEqual(r.afterFinish.persistenceRecordLog.length, 1, 'record called once');
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call 0');
  });

  // (u) persistence primitive result: number, no getter logs, no mutation
  it('(u) persistence primitive result (number): no getter logs, no mutation, best HUD 0:01.234', () => {
    const r = runCase('persistence_primitive_result');

    assert.deepStrictEqual(r.afterFinish.persistenceGetterLog, [],
      'no getter calls for primitive result');
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error');
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 0, 'no New best announcement');
    assert.strictEqual(r.afterFinish.bestValue, '0:01.234', 'best HUD remains 0:01.234');
    assert.strictEqual(r.afterFinish.persistenceRecordLog.length, 1, 'record called once');
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call 0');
  });

  // (v) persistence valid success: best=1513, updated=true, both getters once
  it('(v) persistence valid success: record [1513], getters once each, best HUD 0:01.513, New best', () => {
    const r = runCase('persistence_valid_success');

    assert.deepStrictEqual(r.afterFinish.persistenceRecordLog, [1513],
      'record called once with 1513');
    assert.deepStrictEqual(r.afterFinish.persistenceGetterLog, ['bestTimeMs', 'updated'],
      'both getters called exactly once');
    assert.strictEqual(r.afterFinish.resultPanelHidden, false, 'result panel visible');
    assert.strictEqual(r.afterFinish.resultTitle, 'Race Complete', 'result title');
    assert.strictEqual(r.afterFinish.bodyPhase, 'finished', 'body phase finished');
    assert.strictEqual(r.afterFinish.fallbackHidden, true, 'fallback hidden');
    assert.ok(!r.afterFinish.fallbackText.includes('Runtime error'), 'no Runtime error');
    const finishAnnounce = r.afterFinish.announceLog.filter(m => m.startsWith('Race finished'));
    assert.ok(finishAnnounce.length > 0, 'race-finished announcement exists');
    const newBestAnnounce = r.afterFinish.announceLog.filter(m => m.includes('New best'));
    assert.strictEqual(newBestAnnounce.length, 1, 'exactly one New best announcement');
    assert.strictEqual(r.afterFinish.bestValue, '0:01.513', 'best HUD shows 0:01.513');
    assert.ok(r.afterFinish.engineLogNonEmpty, 'engine log nonempty');
    assert.strictEqual(r.afterFinish.lastEngineCall, 0, 'last engine call 0');
  });
});

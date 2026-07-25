// main.mjs — browser go-kart game runtime shell
// Wire approved modules and shell into complete playable accessible browser race lifecycle.
import { createRaceState, startRace, stepRace, togglePause, resetRace, formatRaceTime } from './game-core.mjs';
import { createInputController } from './input.mjs';
import { createBestTimeStore } from './persistence.mjs';
import { createGameAudio } from './audio.mjs';
import { createGameScene } from './scene.mjs';

// ——— DOM cache (query once, all-or-nothing) ———
const app = document.getElementById('app');
const body = document.body;
const stage = document.getElementById('game-stage');
const canvas = document.getElementById('game-canvas');
const fallback = document.getElementById('webgl-fallback');
const phaseValue = document.getElementById('phase-value');
const lapValue = document.getElementById('lap-value');
const positionValue = document.getElementById('position-value');
const speedValue = document.getElementById('speed-value');
const timeValue = document.getElementById('time-value');
const bestValue = document.getElementById('best-value');
const startScreen = document.getElementById('start-screen');
const resultPanel = document.getElementById('result-panel');
const resultTitle = document.getElementById('result-title');
const resultDetail = document.getElementById('result-detail');
const startButton = document.getElementById('start-button');
const restartButton = document.getElementById('restart-button');
const pauseButton = document.getElementById('pause-button');
const soundButton = document.getElementById('sound-button');
const soundIcon = document.getElementById('sound-icon');
const touchLeft = document.getElementById('touch-left');
const touchRight = document.getElementById('touch-right');
const touchAccelerate = document.getElementById('touch-accelerate');
const touchBrake = document.getElementById('touch-brake');
const announcer = document.getElementById('announcer');

const DOM_NODES = [
  app, body, stage, canvas, fallback, phaseValue, lapValue, positionValue,
  speedValue, timeValue, bestValue, startScreen, resultPanel, resultTitle,
  resultDetail, startButton, restartButton, pauseButton, soundButton, soundIcon,
  touchLeft, touchRight, touchAccelerate, touchBrake, announcer,
];

// ——— Module-level mutable state ———
let state = null;
let store = null;
let audio = null;
let scene = null;
let inputCtrl = null;
let contextBlocked = false;
let disposed = false;
let finalRecorded = false;
let audioGeneration = 0;
let audioUnavailable = false;
let soundEnabled = false;
let _lastRenderedEnabled = undefined;
let _lastRenderedUnavailable = undefined;
let audioQueue = Promise.resolve();
let ownAc = null;
let motionQuery = null;
let handleMotionChangeRef = null;
let cachedBestTimeMs = null;

// ——— HUD cache (change-only updates) ———
let lastHudPhase = '';
let lastHudLap = '';
let lastHudPosition = '';
let lastHudSpeed = '';
let lastHudTime = '';
let lastHudBest = '';

// ——— RAF ———
const FIXED_DT = 1 / 60;
const MAX_FRAME_GAP = 0.1;
const MAX_CATCHUP = 6;
let rafId = null;
let lastTimestamp = 0;
let accumulator = 0;
let running = false;

// ——— Helpers ———
// Synchronous announcement — no RAF/timer; announcer is sole live channel.
function announce(message) {
  if (!announcer) return;
  announcer.textContent = message;
}

function revealFatalFallback(msg) {
  if (fallback) {
    fallback.hidden = false;
    fallback.textContent = msg;
  }
  announce(msg);
}

// Low-level engine helper — sole direct setEngineSpeed call site in the module
function _rawSetEngineSpeed(audioRef, value) {
  if (!audioRef) return false;
  try {
    audioRef.setEngineSpeed(value);
    return true;
  } catch {
    return false;
  }
}

function applySoundUI(enabled, unavailable) {
  // Change-only: skip DOM mutation when unchanged; initial call must render
  if (_lastRenderedEnabled === enabled && _lastRenderedUnavailable === unavailable) return;
  _lastRenderedEnabled = enabled;
  _lastRenderedUnavailable = unavailable;

  if (unavailable) {
    soundButton.disabled = true;
    soundButton.setAttribute('aria-pressed', 'false');
    soundButton.setAttribute('aria-label', 'Sound unavailable');
    soundIcon.textContent = '\uD83D\uDD07';
  } else {
    soundButton.disabled = false;
    soundButton.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    soundButton.setAttribute('aria-label', enabled ? 'Mute sound' : 'Unmute sound');
    soundIcon.textContent = enabled ? '\uD83D\uDD0A' : '\uD83D\uDD07';
  }
}

function markAudioUnavailable(announceFlag = true) {
  // Idempotent: repeated calls must not re-announce/re-render/re-dispose/re-increment
  if (audioUnavailable) return;
  audioUnavailable = true;
  soundEnabled = false;
  audioGeneration++;

  // Synchronously attempt engine 0 via low-level helper
  _rawSetEngineSpeed(audio, 0);

  // Dispose current audio so any still-live graph stops
  if (audio) {
    try { audio.dispose(); } catch {}
  }

  applySoundUI(false, true);

  if (announceFlag) {
    announce('Sound unavailable');
  }
}

function reconcileSoundUI(audioRef, operationSuccess) {
  if (!audioRef || audioRef !== audio || disposed) return;
  const gen = audioGeneration;

  let actual;
  try {
    actual = audioRef.isEnabled();
  } catch {
    if (soundEnabled) {
      markAudioUnavailable();
    } else {
      applySoundUI(false, false);
    }
    return;
  }

  // Stale check after async-capable read
  if (gen !== audioGeneration || audioRef !== audio || disposed) return;

  if (soundEnabled) {
    // Expected enabled
    if (operationSuccess === false || !actual) {
      markAudioUnavailable();
      return;
    }
    applySoundUI(true, false);
  } else {
    // Expected false — remain available and truthfully muted
    if (actual) {
      // Mismatch: expected false but actual true → fail-close
      markAudioUnavailable();
      return;
    }
    applySoundUI(false, false);
  }
}

function safeSetEngineSpeed(value) {
  if (!audio || audioUnavailable) return;
  const ok = _rawSetEngineSpeed(audio, value);
  reconcileSoundUI(audio, ok);
}

function safePlayCue(type) {
  if (!audio || audioUnavailable) return false;
  if (!soundEnabled) return false;

  let result;
  try {
    result = audio.playCue(type);
  } catch {
    markAudioUnavailable();
    return false;
  }

  let actual;
  try {
    actual = audio.isEnabled();
  } catch {
    markAudioUnavailable();
    return false;
  }

  if (!actual) {
    markAudioUnavailable();
    return false;
  }

  // false result with actual true remains enabled (normal cue cap)
  return result;
}

function audioShutdown() {
  audioGeneration++;
  soundEnabled = false;

  // Synchronously engine 0 through low-level helper
  _rawSetEngineSpeed(audio, 0);

  // Idempotent dispose
  if (audio) {
    try { audio.dispose(); } catch {}
  }

  audioUnavailable = true;
  applySoundUI(false, true);
}

function setGameplayControlsDisabled(disabled) {
  startButton.disabled = disabled;
  pauseButton.disabled = disabled;
  restartButton.disabled = disabled;
  if (touchLeft) touchLeft.disabled = disabled;
  if (touchRight) touchRight.disabled = disabled;
  if (touchAccelerate) touchAccelerate.disabled = disabled;
  if (touchBrake) touchBrake.disabled = disabled;
}

function updateHUD() {
  if (!state || !phaseValue) return;

  let phaseText;
  switch (state.phase) {
    case 'ready': phaseText = 'READY'; break;
    case 'countdown': {
      const sec = Math.ceil(state.countdownRemainingMs / 1000);
      phaseText = String(sec > 0 ? sec : 1);
      break;
    }
    case 'racing': phaseText = 'RACE'; break;
    case 'paused': phaseText = 'PAUSED'; break;
    case 'finished': phaseText = 'FINISH'; break;
    default: phaseText = state.phase.toUpperCase();
  }
  if (phaseText !== lastHudPhase) {
    phaseValue.textContent = phaseText;
    lastHudPhase = phaseText;
  }

  const player = state.racers.find(r => r.id === state.playerId);
  if (!player) return;

  const displayLap = Math.min(player.lap + 1, state.targetLaps);
  const lapText = String(displayLap);
  if (lapText !== lastHudLap) {
    lapValue.textContent = lapText;
    lastHudLap = lapText;
  }

  const pos = state.rankings.indexOf(state.playerId) + 1;
  const posText = String(pos);
  if (posText !== lastHudPosition) {
    positionValue.textContent = posText;
    lastHudPosition = posText;
  }

  const speedText = String(Math.round(Math.abs(player.speed) * 3.6));
  if (speedText !== lastHudSpeed) {
    speedValue.textContent = speedText;
    lastHudSpeed = speedText;
  }

  const timeText = formatRaceTime(Math.round(state.elapsedMs));
  if (timeText !== lastHudTime) {
    timeValue.textContent = timeText;
    lastHudTime = timeText;
  }

  const bestText = cachedBestTimeMs !== null ? formatRaceTime(cachedBestTimeMs) : '--:--.---';
  if (bestText !== lastHudBest) {
    bestValue.textContent = bestText;
    lastHudBest = bestText;
  }
}

function showResult() {
  if (!state || !state.result || !resultPanel) return;
  const timeText = formatRaceTime(state.result.timeMs);
  const posText = `${state.result.position} of ${state.result.totalRacers}`;
  resultTitle.textContent = 'Race Complete';
  resultDetail.textContent = `Time: ${timeText} \u2014 ${posText}`;
  resultPanel.hidden = false;
  startScreen.hidden = true;
  pauseButton.disabled = true;
  pauseButton.textContent = 'Pause';
  pauseButton.setAttribute('aria-pressed', 'false');

  let newBest = false;
  if (store) {
    try {
      const result = store.record(Math.round(state.result.timeMs));
      if (result && typeof result === 'object') {
        const best = result.bestTimeMs;
        const updated = result.updated;
        if (typeof best === 'number' && Number.isFinite(best) && Number.isInteger(best) && best > 0 &&
            typeof updated === 'boolean') {
          cachedBestTimeMs = best;
          newBest = updated;
          if (newBest) {
            lastHudBest = '';
          }
        }
      }
    } catch {
      // Persistence failure — leave cachedBestTimeMs, newBest unchanged
    }
  }

  // Combined one finish + new-best announcement (no overwrite); updated only controls combined text
  if (newBest) {
    announce(`Race finished! ${posText}. Time: ${timeText}. New best time!`);
  } else {
    announce(`Race finished! ${posText}. Time: ${timeText}`);
  }
  body.dataset.phase = state.phase;
  updateHUD();
}

function processEvents(events) {
  for (const evt of events) {
    switch (evt.type) {
      case 'race-start':
        safePlayCue('start');
        announce('Go! Go! Go!');
        break;
      case 'lap':
        if (evt.racerId === state.playerId) {
          safePlayCue('lap');
          announce(`Lap ${evt.lap}`);
        }
        break;
      case 'finish':
        if (evt.racerId === state.playerId && !finalRecorded) {
          finalRecorded = true;
          safePlayCue('finish');
          showResult();
        }
        break;
    }
  }
}

function handleAction(action) {
  if (contextBlocked || disposed) return;

  if (action === 'start') {
    if (state.phase === 'ready' || state.phase === 'finished') {
      if (state.phase === 'finished') {
        state = resetRace(state);
      }
      state = startRace(state);
      finalRecorded = false;
      if (inputCtrl) inputCtrl.clear();
      lastTimestamp = 0;
      accumulator = 0;
      startScreen.hidden = true;
      resultPanel.hidden = true;
      pauseButton.disabled = false;
      pauseButton.textContent = 'Pause';
      pauseButton.setAttribute('aria-pressed', 'false');
      try { canvas.focus({ preventScroll: true }); } catch { canvas.focus(); }
      announce('Get ready!');
      updateHUD();
      body.dataset.phase = state.phase;
      startRAFLoop();
    }
    return;
  }

  if (action === 'restart') {
    state = resetRace(state);
    state = startRace(state);
    finalRecorded = false;
    if (inputCtrl) inputCtrl.clear();
    lastTimestamp = 0;
    accumulator = 0;
    startScreen.hidden = true;
    resultPanel.hidden = true;
    pauseButton.disabled = false;
    pauseButton.textContent = 'Pause';
    pauseButton.setAttribute('aria-pressed', 'false');
    announce('Restarting!');
    updateHUD();
    body.dataset.phase = state.phase;
    startRAFLoop();
    return;
  }

  if (action === 'pause') {
    if (state.phase === 'countdown' || state.phase === 'racing' || state.phase === 'paused') {
      state = togglePause(state);
      if (inputCtrl) inputCtrl.clear();
      lastTimestamp = 0;
      accumulator = 0;
      if (state.phase === 'paused') {
        stopRAF();
        safeSetEngineSpeed(0);
        pauseButton.textContent = 'Resume';
        pauseButton.setAttribute('aria-pressed', 'true');
        announce('Paused');
      } else {
        pauseButton.textContent = 'Pause';
        pauseButton.setAttribute('aria-pressed', 'false');
        announce(state.phase === 'countdown' ? 'Resuming countdown' : 'Resumed');
        startRAFLoop();
      }
      updateHUD();
      body.dataset.phase = state.phase;
    }
    return;
  }
}

async function performToggle(audioRef, gen) {
  if (disposed || audioGeneration !== gen || audio !== audioRef) return;

  let actual;
  try {
    actual = audioRef.isEnabled();
  } catch {
    markAudioUnavailable();
    return;
  }

  if (disposed || audioGeneration !== gen || audio !== audioRef) return;

  const desired = !actual;

  let ok;
  try {
    ok = await audioRef.setEnabled(desired);
  } catch {
    ok = false;
  }

  if (disposed || audioGeneration !== gen || audio !== audioRef) return;

  if (!ok) {
    markAudioUnavailable();
    return;
  }

  try {
    actual = audioRef.isEnabled();
  } catch {
    markAudioUnavailable();
    return;
  }

  if (disposed || audioGeneration !== gen || audio !== audioRef) return;

  if (actual !== desired) {
    markAudioUnavailable();
    return;
  }

  // Assign soundEnabled BEFORE rendering
  soundEnabled = actual;
  applySoundUI(actual, false);

  if (actual) {
    safePlayCue('click');
  }
}

function toggleSound() {
  const audioRef = audio;
  const gen = audioGeneration;
  if (!audioRef || disposed || audioUnavailable) return;

  audioQueue = audioQueue.then(() => performToggle(audioRef, gen)).catch(() => {
    if (disposed || audioGeneration !== gen || audio !== audioRef) return;
    try { markAudioUnavailable(); } catch {}
  });
}

// ------ RAF scheduler ------
// Exactly one requestAnimationFrame call site in the entire module — in scheduleNextFrame.

function scheduleNextFrame() {
  rafId = requestAnimationFrame(rafCallback);
}

function startRAFLoop() {
  if (running) return;
  if (contextBlocked || disposed) return;
  if (state.phase !== 'countdown' && state.phase !== 'racing') return;
  running = true;
  scheduleNextFrame();
}

// Nonthrowing stopRAF: detach id before try cancel, running=false first
function stopRAF() {
  running = false;
  const id = rafId;
  rafId = null;
  if (id !== null) {
    try { cancelAnimationFrame(id); } catch {}
  }
}

// Camera: simulation +Z is world-forward. Chase camera views from behind;
// screen-left direction corresponds to simulation-right, screen-right to simulation-left.
// Swap left/right once on the disposable copy before feeding stepRace.
function getSwappedInput() {
  const raw = inputCtrl.getState();
  return {
    accelerate: raw.accelerate,
    brake: raw.brake,
    left: raw.right,
    right: raw.left,
  };
}

function rafCallback(timestamp) {
  rafId = null;
  if (!running || disposed || contextBlocked) {
    running = false;
    return;
  }

  if (state.phase !== 'countdown' && state.phase !== 'racing') {
    running = false;
    return;
  }

  try {
    let delta = 0;
    if (lastTimestamp > 0) {
      delta = (timestamp - lastTimestamp) / 1000;
      if (!Number.isFinite(delta) || delta < 0) delta = 0;
      if (delta > MAX_FRAME_GAP) delta = MAX_FRAME_GAP;
    }
    lastTimestamp = timestamp;

    accumulator += delta;
    if (accumulator > MAX_CATCHUP * FIXED_DT) {
      accumulator = MAX_CATCHUP * FIXED_DT;
    }

    if (state.phase === 'countdown' || state.phase === 'racing') {
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < MAX_CATCHUP) {
        state = stepRace(state, FIXED_DT, getSwappedInput());
        processEvents(state.events);
        accumulator -= FIXED_DT;
        steps++;
        // Break immediately after any fixed step leaves active phase
        if (state.phase !== 'countdown' && state.phase !== 'racing') {
          accumulator = 0;
          break;
        }
      }
      if (accumulator > FIXED_DT) {
        accumulator = 0;
      }
    } else {
      accumulator = 0;
    }

    if (state.phase === 'finished' && !finalRecorded) {
      finalRecorded = true;
      safePlayCue('finish');
      showResult();
    }

    updateHUD();

    if (scene) {
      scene.resize();
      const visualDt = state.phase === 'racing' ? delta : 0;
      scene.update(state.racers, visualDt);
      scene.render();
    }

    if (state.phase === 'racing') {
      const player = state.racers.find(r => r.id === state.playerId);
      if (player) {
        safeSetEngineSpeed(Math.abs(player.speed));
      }
    } else {
      safeSetEngineSpeed(0);
    }

    if (body.dataset.phase !== state.phase) {
      body.dataset.phase = state.phase;
    }
  } catch (err) {
    revealFatalFallback('Runtime error. Please reload the page.');
    cleanup();
    return;
  }

  // Recheck before scheduling successor — no successor when inactive/blocked/disposed
  if (running && !disposed && !contextBlocked && (state.phase === 'countdown' || state.phase === 'racing')) {
    scheduleNextFrame();
  } else {
    running = false;
  }
}

// ------ Cleanup ------
// Guard first; set disposed, running, increment audioGeneration.
// Each resource disposed independently try-caught; all attempted. No cancel throw cascade.

function cleanup() {
  if (disposed) return;
  disposed = true;
  running = false;
  audioGeneration++;
  soundEnabled = false;

  // Independent try blocks — each runs regardless of prior failures
  try { stopRAF(); } catch {}

  if (ownAc) {
    try { ownAc.abort(); } catch {}
  }

  if (motionQuery && handleMotionChangeRef) {
    try {
      if (typeof motionQuery.removeEventListener === 'function') {
        motionQuery.removeEventListener('change', handleMotionChangeRef);
      } else if (typeof motionQuery.removeListener === 'function') {
        motionQuery.removeListener(handleMotionChangeRef);
      }
    } catch {}
  }

  if (inputCtrl) { try { inputCtrl.dispose(); } catch {} }
  if (audio) { try { audio.dispose(); } catch {} }
  if (scene) { try { scene.dispose(); } catch {} }
}

// ------ Motion listener (defined before bootstrap for hoisting) ------

function handleMotionChange() {
  if (disposed) return;
  const reduced = motionQuery.matches;
  body.dataset.reducedMotion = reduced ? 'true' : 'false';
  if (scene) {
    scene.setReducedMotion(reduced);
  }
}

// ------ Context handlers ------

function contextLostHandler() {
  if (contextBlocked || disposed) return;
  contextBlocked = true;
  stopRAF();
  audioShutdown();
  if (state.phase === 'countdown' || state.phase === 'racing') {
    state = togglePause(state);
  }
  if (inputCtrl) inputCtrl.clear();
  lastTimestamp = 0;
  accumulator = 0;
  setGameplayControlsDisabled(true);
  fallback.hidden = false;
  fallback.textContent = 'WebGL context lost. Please reload the page to restart.';
  announce('WebGL context lost. Please reload the page to restart.');
  updateHUD();
  body.dataset.phase = state.phase;
}

function contextRestoredHandler() {
  if (disposed) return;
  // Block/stop/disable even if no prior loss
  if (!contextBlocked) {
    contextBlocked = true;
    stopRAF();
    setGameplayControlsDisabled(true);
  }
  // Sound fail-close (no announce)
  audioShutdown();
  // ALWAYS show fallback
  fallback.hidden = false;
  fallback.textContent = 'WebGL context restored but scene remains stopped. Please reload the page to restart.';
  announce('WebGL context restored but scene remains stopped. Please reload the page to restart.');
}

// ——— Bootstrap (synchronous transaction; one outer try/catch) ———
(function bootstrap() {
  // Phase 1: DOM check — missing DOM => reveal fallback, no resources, no throw
  if (DOM_NODES.some(n => n === null)) {
    if (fallback) {
      fallback.hidden = false;
      fallback.textContent = 'Interface error. Please reload the page.';
    }
    if (announcer) {
      announcer.textContent = 'Interface error. Please reload the page.';
    }
    disposed = true;
    return;
  }

  // Phase 2–8 in one outer try/catch
  try {
    // createState included in outer try
    state = createRaceState();

    // Store (nested nonfatal degradation)
    try {
      store = createBestTimeStore();
      cachedBestTimeMs = store.read();
    } catch {
      store = null;
      cachedBestTimeMs = null;
    }

    // Audio (nested nonfatal degradation)
    try {
      audio = createGameAudio();
    } catch {
      audio = null;
    }
    if (!audio) {
      markAudioUnavailable(false);
    } else {
      try {
        const enabled = audio.isEnabled();
        soundEnabled = enabled;
        applySoundUI(enabled, false);
      } catch {
        markAudioUnavailable(false);
      }
    }

    // Scene — if contextBlocked after construction, throw sentinel
    scene = createGameScene({
      canvas,
      racers: state.racers,
      onContextLost: contextLostHandler,
      onContextRestored: contextRestoredHandler,
    });
    if (contextBlocked) {
      throw new Error('SENTINEL_CONTEXT_BLOCKED');
    }

    // Input
    inputCtrl = createInputController({
      root: window,
      documentRef: document,
      buttons: {
        accelerate: touchAccelerate,
        brake: touchBrake,
        left: touchLeft,
        right: touchRight,
      },
      onAction: handleAction,
      isGameplayActive() {
        return state.phase === 'racing';
      },
    });

    // AbortController and every listener
    ownAc = new AbortController();
    startButton.addEventListener('click', () => handleAction('start'), { signal: ownAc.signal });
    restartButton.addEventListener('click', () => handleAction('restart'), { signal: ownAc.signal });
    pauseButton.addEventListener('click', () => handleAction('pause'), { signal: ownAc.signal });
    soundButton.addEventListener('click', toggleSound, { signal: ownAc.signal });

    window.addEventListener('blur', () => {
      if (contextBlocked || disposed) return;
      if (inputCtrl) inputCtrl.clear();
      lastTimestamp = 0;
      accumulator = 0;
      let didPause = false;
      if (state.phase === 'countdown' || state.phase === 'racing') {
        stopRAF();
        state = togglePause(state);
        didPause = true;
        pauseButton.textContent = state.phase === 'paused' ? 'Resume' : 'Pause';
        pauseButton.setAttribute('aria-pressed', state.phase === 'paused' ? 'true' : 'false');
        updateHUD();
        body.dataset.phase = state.phase;
      }
      if (didPause) {
        safeSetEngineSpeed(0);
        announce('Paused \u2014 window lost focus');
      }
    }, { signal: ownAc.signal });

    document.addEventListener('visibilitychange', () => {
      if (contextBlocked || disposed) return;
      if (document.hidden) {
        if (inputCtrl) inputCtrl.clear();
        lastTimestamp = 0;
        accumulator = 0;
        let didPause = false;
        if (state.phase === 'countdown' || state.phase === 'racing') {
          stopRAF();
          state = togglePause(state);
          didPause = true;
          pauseButton.textContent = state.phase === 'paused' ? 'Resume' : 'Pause';
          pauseButton.setAttribute('aria-pressed', state.phase === 'paused' ? 'true' : 'false');
          updateHUD();
          body.dataset.phase = state.phase;
        }
        if (didPause) {
          safeSetEngineSpeed(0);
          announce('Paused \u2014 window hidden');
        }
      }
    }, { signal: ownAc.signal });

    window.addEventListener('pagehide', () => cleanup(), { signal: ownAc.signal });

    // MatchMedia + handler + add
    motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    handleMotionChangeRef = handleMotionChange;
    handleMotionChange();

    if (typeof motionQuery.addEventListener === 'function') {
      motionQuery.addEventListener('change', handleMotionChange);
    } else {
      motionQuery.addListener(handleMotionChange);
    }

    // Initial resize/update/render/HUD/body
    if (scene && !contextBlocked) {
      scene.resize();
      scene.update(state.racers, 0);
      scene.render();
    }
    updateHUD();
    body.dataset.phase = state.phase;

  } catch (err) {
    // Non-store/audio throw => disable controls, fallback+announce unless context already did
    if (!contextBlocked) {
      setGameplayControlsDisabled(true);
      markAudioUnavailable(false);
      revealFatalFallback('Initialization error. Please reload the page.');
    }
    // Common cleanup — no manual phase rollback, no top-level rejection
    cleanup();
    return;
  }
})();

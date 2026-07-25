// scene.mjs — A08-scene atom
// Compose approved visuals into responsive Three renderer/chase-camera lifecycle adapter.
// Single export: createGameScene(options)

import * as THREE from 'three';
import { createTrackVisuals } from './track-visuals.mjs';
import { createKartFleet } from './kart-visuals.mjs';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// main factory
// ---------------------------------------------------------------------------

export function createGameScene(options) {
  // ======== 1. Validate options ============================================
  if (!options || typeof options !== 'object') {
    throw new TypeError('options must be a non-null object');
  }

  const { canvas, racers, onContextLost, onContextRestored } = options;

  // canvas
  if (!canvas || typeof canvas !== 'object') {
    throw new TypeError('options.canvas must be a non-null object');
  }
  if (typeof canvas.addEventListener !== 'function') {
    throw new TypeError('options.canvas must have addEventListener method');
  }
  if (typeof canvas.removeEventListener !== 'function') {
    throw new TypeError('options.canvas must have removeEventListener method');
  }
  if (typeof canvas.clientWidth !== 'number' || !Number.isFinite(canvas.clientWidth) ||
      canvas.clientWidth < 0) {
    throw new TypeError('options.canvas.clientWidth must be a finite non-negative number');
  }
  if (typeof canvas.clientHeight !== 'number' || !Number.isFinite(canvas.clientHeight) ||
      canvas.clientHeight < 0) {
    throw new TypeError('options.canvas.clientHeight must be a finite non-negative number');
  }

  // onContextLost / onContextRestored
  if (onContextLost !== undefined && typeof onContextLost !== 'function') {
    throw new TypeError('onContextLost must be a function or undefined');
  }
  if (onContextRestored !== undefined && typeof onContextRestored !== 'function') {
    throw new TypeError('onContextRestored must be a function or undefined');
  }

  // racers — validated by createKartFleet; only presence check here
  if (!Array.isArray(racers)) {
    throw new TypeError('options.racers must be an array');
  }

  // ======== 2. Transactional construction ===================================
  let renderer = null;
  let scene = null;
  let camera = null;
  let dirLight = null;
  let trackVisuals = null;
  let fleet = null;
  // ======== 3. Lifecycle state (hoisted before handlers to avoid TDZ) ========
  let _disposed = false;
  let _lost = false;
  let _reducedMotion = false;
  let _firstUpdate = true;
  let _cameraDt = 0;
  let _lastPw = -1;
  let _lastPh = -1;
  let _lastAspect = -1;

  // Context event handlers (lifetime-tied to canvas listeners)
  const onLost = (event) => {
    event.preventDefault();
    _lost = true;
    if (onContextLost) {
      onContextLost({ reason: 'webglcontextlost', guidance: 'Render pipeline lost. The scene will stop rendering.' });
    }
  };

  const onRestored = () => {
    // keep lost true — never falsely resume
    if (onContextRestored) {
      onContextRestored({ reason: 'webglcontextrestored', guidance: 'WebGL context restored but scene remains stopped. Please reload the page to restart.' });
    }
  };

  try {
    // --- renderer ---
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(1);

    // --- scene ---
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1a2e);
    scene.fog = new THREE.Fog(0x1a1a2e, 60, 350);

    // --- camera ---
    camera = new THREE.PerspectiveCamera(60, 1, 0.3, 600);

    // --- lights ---
    const hemiLight = new THREE.HemisphereLight(0x87ceeb, 0x3a7d2c, 0.55);
    scene.add(hemiLight);

    dirLight = new THREE.DirectionalLight(0xfff5e6, 1.1);
    dirLight.position.set(40, 60, 10);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    dirLight.shadow.camera.near = 0.5;
    dirLight.shadow.camera.far = 250;
    dirLight.shadow.camera.left = -110;
    dirLight.shadow.camera.right = 110;
    dirLight.shadow.camera.top = 110;
    dirLight.shadow.camera.bottom = -110;
    dirLight.shadow.bias = -0.0003;
    dirLight.target.position.set(0, 0, 0);
    scene.add(dirLight);
    scene.add(dirLight.target);

    // --- track visuals ---
    trackVisuals = createTrackVisuals();
    scene.add(trackVisuals.group);

    // --- kart fleet ---
    fleet = createKartFleet(racers);
    scene.add(fleet.group);

    // --- context listeners ---
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    // --- initial resize ---
    _resizeImpl();

  } catch (err) {
    // Best-effort cleanup of already-created subsystems
    try { canvas.removeEventListener('webglcontextlost', onLost); } catch (_) { /* ignore */ }
    try { canvas.removeEventListener('webglcontextrestored', onRestored); } catch (_) { /* ignore */ }
    if (fleet) { try { fleet.dispose(); } catch (_) { /* ignore */ } }
    if (trackVisuals) { try { trackVisuals.dispose(); } catch (_) { /* ignore */ } }
    if (dirLight) { try { dirLight.dispose(); } catch (_) { /* ignore */ } }
    if (renderer) {
      try { renderer.renderLists.dispose(); } catch (_) { /* ignore */ }
      try { renderer.dispose(); } catch (_) { /* ignore */ }
    }
    throw err;
  }

  // --- preallocated scratch vectors (no per-frame Three allocations) ---
  const _forward = new THREE.Vector3();
  const _camPos = new THREE.Vector3();
  const _camLook = new THREE.Vector3();
  const _desiredPos = new THREE.Vector3();
  const _desiredLook = new THREE.Vector3();
  const _playerPos = new THREE.Vector3();

  // Camera chase constants
  const BEHIND_DIST = 9;
  const ELEVATION = 5;
  const DAMPING_RATE = 6;
  const FOV_BASE = 60;
  const FOV_RANGE = 12;
  const FOV_MAX_SPEED = 38;
  const LOOKAHEAD_FACTOR = 0.15;
  const MAX_LOOKAHEAD = 8;
  const CAMERA_MAX_DT = 0.1;

  // ======== 4. update =======================================================
  function update(nextRacers, frameSeconds) {
    if (_disposed) return;

    // Validate frameSeconds
    if (typeof frameSeconds !== 'number' || !Number.isFinite(frameSeconds)) {
      throw new TypeError('frameSeconds must be a finite number');
    }

    // --- Find player (exactly one) before fleet call ---
    let playerRacer = null;
    for (let i = 0; i < nextRacers.length; i++) {
      const r = nextRacers[i];
      if (r && r.isPlayer === true) {
        if (playerRacer !== null) {
          throw new Error('Multiple player racers found — expected exactly one');
        }
        playerRacer = r;
      }
    }
    if (playerRacer === null) {
      throw new Error('No player racer found — expected exactly one');
    }

    // --- Clamp dt for fleet (reduced motion passes 0 after validating original) ---
    const fleetDt = _reducedMotion ? 0 : Math.min(Math.max(frameSeconds, 0), CAMERA_MAX_DT);

    // Fleet update (fully validates before pose updates)
    fleet.update(nextRacers, fleetDt);

    // --- Camera chase ---
    // Clamp camera dt 0..0.1
    _cameraDt = frameSeconds < 0 ? 0 : (frameSeconds > CAMERA_MAX_DT ? CAMERA_MAX_DT : frameSeconds);

    // Forward from yaw
    _forward.set(Math.sin(playerRacer.yaw), 0, Math.cos(playerRacer.yaw));

    // Player world position
    _playerPos.set(playerRacer.x, 0, playerRacer.z);

    // Desired camera position (behind player, elevated)
    _desiredPos.set(
      _playerPos.x - _forward.x * BEHIND_DIST,
      ELEVATION,
      _playerPos.z - _forward.z * BEHIND_DIST,
    );

    // Desired look target (player position + speed-bounded lookahead)
    const lookahead = clamp(Math.abs(playerRacer.speed) * LOOKAHEAD_FACTOR, 0, MAX_LOOKAHEAD);
    _desiredLook.set(
      _playerPos.x + _forward.x * lookahead,
      0.8,
      _playerPos.z + _forward.z * lookahead,
    );

    // Frame-independent damping or direct snap
    const damping = (_firstUpdate || _reducedMotion)
      ? 1
      : (1 - Math.exp(-DAMPING_RATE * _cameraDt));

    if (_firstUpdate) {
      _camPos.copy(_desiredPos);
      _camLook.copy(_desiredLook);
      _firstUpdate = false;
    } else {
      _camPos.lerp(_desiredPos, damping);
      _camLook.lerp(_desiredLook, damping);
    }

    // --- FOV bounding (speed-based, damped) ---
    const targetFov = FOV_BASE + clamp(Math.abs(playerRacer.speed) / FOV_MAX_SPEED * FOV_RANGE, 0, FOV_RANGE);
    const fovDamp = (_reducedMotion) ? 1 : damping;
    const newFov = camera.fov + (targetFov - camera.fov) * fovDamp;
    if (Math.abs(newFov - camera.fov) > 0.005) {
      camera.fov = newFov;
      camera.updateProjectionMatrix();
    }

    // Apply camera
    camera.position.copy(_camPos);
    camera.lookAt(_camLook);
  }

  // ======== 5. setReducedMotion =============================================
  function setReducedMotion(value) {
    if (_disposed) return;
    if (typeof value !== 'boolean') {
      throw new TypeError('setReducedMotion requires a boolean argument');
    }
    _reducedMotion = value;
  }

  // ======== 6. resize =======================================================
  function _resizeImpl() {
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;

    // Validate before ANY mutation
    if (typeof cw !== 'number' || !Number.isFinite(cw) || cw < 0) {
      throw new TypeError('canvas.clientWidth must be a finite non-negative number');
    }
    if (typeof ch !== 'number' || !Number.isFinite(ch) || ch < 0) {
      throw new TypeError('canvas.clientHeight must be a finite non-negative number');
    }

    // Zero dimensions — no render target
    if (cw === 0 || ch === 0) return false;

    const MAX_PRODUCT = 2560 * 1440;

    // Robust finite positive aspect without raw under/overflow
    let aspect;
    if (cw >= ch) {
      let ratio = cw / ch;
      if (!Number.isFinite(ratio) || ratio > MAX_PRODUCT) {
        ratio = MAX_PRODUCT;
      }
      if (ratio < 1) {
        ratio = 1;
      }
      aspect = ratio;
    } else {
      let inverse = ch / cw;
      if (!Number.isFinite(inverse) || inverse > MAX_PRODUCT) {
        inverse = MAX_PRODUCT;
      }
      if (inverse < 1) {
        inverse = 1;
      }
      aspect = 1 / inverse;
    }

    let changed = false;

    if (aspect !== _lastAspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      _lastAspect = aspect;
      changed = true;
    }

    // Device pixel ratio
    let dpr = 1;
    try {
      const gdpr = globalThis.devicePixelRatio;
      if (typeof gdpr === 'number' && Number.isFinite(gdpr) && gdpr > 0) {
        dpr = Math.min(gdpr, 2);
      }
    } catch (_) { /* use fallback 1 */ }

    // Safe desired dimensions O(1)
    const _safeDim = (css) => {
      if (css >= MAX_PRODUCT / dpr) return MAX_PRODUCT;
      return Math.max(1, Math.min(MAX_PRODUCT, Math.round(css * dpr)));
    };
    const desiredW = _safeDim(cw);
    const desiredH = _safeDim(ch);

    let pw, ph;

    if (desiredW * desiredH <= MAX_PRODUCT) {
      pw = desiredW;
      ph = desiredH;
    } else {
      if (aspect >= 1) {
        ph = Math.max(1, Math.min(desiredH, Math.floor(Math.sqrt(MAX_PRODUCT / aspect))));
        const candidateW = ph * aspect;
        pw = Math.max(1, Math.min(
          desiredW,
          Math.floor(MAX_PRODUCT / ph),
          Number.isFinite(Math.round(candidateW)) ? Math.round(candidateW) : MAX_PRODUCT
        ));
      } else {
        pw = Math.max(1, Math.min(desiredW, Math.floor(Math.sqrt(MAX_PRODUCT * aspect))));
        const candidateH = pw / aspect;
        ph = Math.max(1, Math.min(
          desiredH,
          Math.floor(MAX_PRODUCT / pw),
          Number.isFinite(Math.round(candidateH)) ? Math.round(candidateH) : MAX_PRODUCT
        ));
      }
    }

    // Constant-time final invariant check
    if (!Number.isInteger(pw) || !Number.isFinite(pw) || pw < 1 ||
        !Number.isInteger(ph) || !Number.isFinite(ph) || ph < 1 ||
        pw * ph > MAX_PRODUCT) {
      throw new Error('Internal resize invariant violation');
    }

    // Call setSize only when physical dimensions change
    if (pw !== _lastPw || ph !== _lastPh) {
      renderer.setSize(pw, ph, false);
      _lastPw = pw;
      _lastPh = ph;
      changed = true;
    }

    return changed;
  }

  function resize() {
    if (_disposed) return false;
    if (_lost) return false;
    return _resizeImpl();
  }

  // ======== 7. render =======================================================
  function render() {
    if (_disposed || _lost) return;
    renderer.render(scene, camera);
  }

  // ======== 8. dispose ======================================================
  function dispose() {
    if (_disposed) return; // idempotent
    _disposed = true;
    _lost = true;

    // Remove canvas listeners exactly once
    try { canvas.removeEventListener('webglcontextlost', onLost); } catch (_) { /* ignore */ }
    try { canvas.removeEventListener('webglcontextrestored', onRestored); } catch (_) { /* ignore */ }

    // Dispose subsystems — each narrow-safe so later cleanup still runs
    try { fleet.dispose(); } catch (_) { /* ignore */ }
    try { trackVisuals.dispose(); } catch (_) { /* ignore */ }
    try { dirLight.dispose(); } catch (_) { /* ignore */ }
    try { if (renderer && renderer.renderLists) { renderer.renderLists.dispose(); } } catch (_) { /* ignore */ }
    try { if (renderer) { renderer.dispose(); } } catch (_) { /* ignore */ }
  }

  // ======== 9. Return exact own keys ========================================
  return Object.freeze({
    update,
    resize,
    render,
    setReducedMotion,
    dispose,
  });
}

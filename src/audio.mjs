export function createGameAudio({contextFactory} = {}) {
  let factory;
  if (contextFactory === undefined) {
    factory = () => {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      return AC ? new AC() : null;
    };
  } else if (typeof contextFactory === 'function') {
    factory = contextFactory;
  } else {
    throw new TypeError('contextFactory must be a function or undefined');
  }

  let context = null;
  let masterGain = null;
  let engineOsc = null;
  let engineGain = null;
  const activeCues = new Set();
  let enabled = false;
  let disposed = false;
  let available = true;

  const cueMeta = Object.freeze(Object.assign(Object.create(null), {
    start:  Object.freeze({ freq: 440, duration: 0.3, gain: 0.12 }),
    lap:    Object.freeze({ freq: 660, duration: 0.15, gain: 0.1 }),
    finish: Object.freeze({ freq: 880, duration: 0.5, gain: 0.15 }),
    click:  Object.freeze({ freq: 330, duration: 0.08, gain: 0.08 })
  }));

  function failGraph(cueRef) {
    if (cueRef) {
      if (cueRef.osc) {
        try { cueRef.osc.stop(); } catch (e) {}
        try { cueRef.osc.disconnect(); } catch (e) {}
      }
      if (cueRef.gain) {
        try { cueRef.gain.disconnect(); } catch (e) {}
      }
    }

    for (const cue of activeCues) {
      try { cue.osc.stop(); } catch (e) {}
      try { cue.osc.disconnect(); } catch (e) {}
      try { cue.gain.disconnect(); } catch (e) {}
    }
    activeCues.clear();

    if (engineOsc) {
      try { engineOsc.stop(); } catch (e) {}
      try { engineOsc.disconnect(); } catch (e) {}
      engineOsc = null;
    }
    if (engineGain) {
      try { engineGain.disconnect(); } catch (e) {}
      engineGain = null;
    }
    if (masterGain) {
      try { masterGain.disconnect(); } catch (e) {}
      masterGain = null;
    }

    enabled = false;
    available = false;

    if (context) {
      const c = context;
      context = null;
      let result;
      try {
        result = c.close();
      } catch (_) {
        result = undefined;
      }
      Promise.resolve(result).catch(() => {});
    }
  }

  function isEnabled() {
    return enabled;
  }

  async function setEnabled(val) {
    if (disposed || !available) return false;
    if (val === enabled) return true;

    if (val) {
      try {
        if (!context) {
          context = factory();
          if (!context) return false;
          if (context.state === 'suspended') {
            await context.resume();
          }

          masterGain = context.createGain();
          masterGain.gain.value = 0;
          masterGain.connect(context.destination);

          engineOsc = context.createOscillator();
          engineGain = context.createGain();
          engineGain.gain.value = 0;
          engineOsc.connect(engineGain);
          engineGain.connect(masterGain);
          engineOsc.start();
        } else if (context.state === 'suspended') {
          await context.resume();
        }

        masterGain.gain.linearRampToValueAtTime(0.18, context.currentTime + 0.05);
        enabled = true;
        return true;
      } catch (e) {
        failGraph(null);
        return false;
      }
    } else {
      try {
        if (masterGain) {
          masterGain.gain.linearRampToValueAtTime(0, context.currentTime + 0.05);
        }
        if (engineGain) {
          engineGain.gain.linearRampToValueAtTime(0, context.currentTime + 0.05);
        }
      } catch (e) {
        failGraph(null);
        return false;
      }
      enabled = false;
      return true;
    }
  }

  function setEngineSpeed(val) {
    if (disposed || !enabled || !context || !engineOsc || !engineGain) return;
    let speed = Number.isFinite(val) ? val : 0;
    speed = Math.max(0, Math.min(45, speed));
    const freq = 55 + (speed / 45) * 125;
    const gain = 0.015 + (speed / 45) * 0.055;
    try {
      engineOsc.frequency.linearRampToValueAtTime(freq, context.currentTime + 0.1);
      engineGain.gain.linearRampToValueAtTime(gain, context.currentTime + 0.1);
    } catch (e) {
      failGraph(null);
    }
  }

  function playCue(type) {
    if (disposed || !enabled || !context || !masterGain) return false;
    if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(cueMeta, type)) return false;

    const def = cueMeta[type];
    if (activeCues.size >= 8) return false;

    let osc = null;
    let gainNode = null;

    try {
      osc = context.createOscillator();
      gainNode = context.createGain();
      gainNode.gain.value = 0;
      osc.frequency.value = def.freq;
      osc.connect(gainNode);
      gainNode.connect(masterGain);

      const now = context.currentTime;
      const attackEnd = now + Math.min(0.02, def.duration * 0.1);
      gainNode.gain.setValueAtTime(0, now);
      gainNode.gain.linearRampToValueAtTime(def.gain, attackEnd);
      gainNode.gain.linearRampToValueAtTime(0, now + def.duration);

      osc.start(now);
      osc.stop(now + def.duration);

      const entry = { osc, gain: gainNode };
      activeCues.add(entry);

      osc.addEventListener('ended', () => {
        try { osc.disconnect(); } catch (e) {}
        try { gainNode.disconnect(); } catch (e) {}
        activeCues.delete(entry);
      });

      return true;
    } catch (e) {
      failGraph({osc, gain: gainNode});
      return false;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    failGraph(null);
  }

  return { setEnabled, isEnabled, setEngineSpeed, playCue, dispose };
}

const BEST_TIME_KEY = 'gokart-3d.best-time-ms.v1';
Object.freeze(BEST_TIME_KEY);

const MAX_VALID_TIME_MS = 86400000;

function parseStored(value) {
  if (typeof value !== 'string') return null;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (String(parsed) !== value) return null;
  if (!Number.isFinite(parsed)) return null;
  if (!Number.isInteger(parsed)) return null;
  if (parsed <= 0) return null;
  if (parsed > MAX_VALID_TIME_MS) return null;
  return parsed;
}

function validateTimeMs(timeMs) {
  if (
    typeof timeMs !== 'number' ||
    !Number.isFinite(timeMs) ||
    !Number.isInteger(timeMs) ||
    timeMs <= 0 ||
    timeMs > MAX_VALID_TIME_MS
  ) {
    throw new RangeError('Invalid timeMs. Must be a positive integer <= 86400000.');
  }
}

function createBestTimeStore(storage) {
  let storageAvailable = true;
  let effectiveStorage = null;

  if (arguments.length === 0) {
    try {
      effectiveStorage = globalThis.localStorage;
      if (effectiveStorage == null) {
        storageAvailable = false;
      }
    } catch {
      storageAvailable = false;
    }
  } else if (storage === null) {
    storageAvailable = false;
  } else {
    if (
      typeof storage.getItem !== 'function' ||
      typeof storage.setItem !== 'function' ||
      typeof storage.removeItem !== 'function'
    ) {
      throw new TypeError(
        'Storage must implement getItem, setItem, and removeItem methods.'
      );
    }
    effectiveStorage = storage;
  }

  let memoryBest = null;

  if (storageAvailable && effectiveStorage) {
    try {
      const raw = effectiveStorage.getItem(BEST_TIME_KEY);
      const parsed = parseStored(raw);
      if (parsed !== null) {
        memoryBest = parsed;
      }
    } catch {
      storageAvailable = false;
    }
  }

  function read() {
    if (storageAvailable && effectiveStorage) {
      try {
        const raw = effectiveStorage.getItem(BEST_TIME_KEY);
        const parsed = parseStored(raw);
        if (parsed !== null) {
          if (memoryBest === null || parsed < memoryBest) {
            memoryBest = parsed;
          }
        }
      } catch {
        storageAvailable = false;
      }
    }
    return memoryBest;
  }

  function record(timeMs) {
    validateTimeMs(timeMs);

    if (!storageAvailable || !effectiveStorage) {
      const updated = memoryBest === null || timeMs < memoryBest;
      memoryBest = memoryBest === null ? timeMs : Math.min(timeMs, memoryBest);
      return { bestTimeMs: memoryBest, updated, persisted: false };
    }

    let storedBest = null;
    try {
      const raw = effectiveStorage.getItem(BEST_TIME_KEY);
      storedBest = parseStored(raw);
    } catch {
      storageAvailable = false;
      const updated = memoryBest === null || timeMs < memoryBest;
      memoryBest = memoryBest === null ? timeMs : Math.min(timeMs, memoryBest);
      return { bestTimeMs: memoryBest, updated, persisted: false };
    }

    const candidates = [timeMs];
    if (memoryBest !== null) candidates.push(memoryBest);
    if (storedBest !== null) candidates.push(storedBest);
    const newBest = Math.min(...candidates);

    const updated =
      timeMs === newBest &&
      (memoryBest === null || timeMs < memoryBest) &&
      (storedBest === null || timeMs < storedBest);

    let persisted = false;

    if (storedBest !== null && newBest >= storedBest) {
      persisted = true;
    } else {
      try {
        effectiveStorage.setItem(BEST_TIME_KEY, String(newBest));
        persisted = true;
      } catch {
        storageAvailable = false;
        persisted = false;
      }
    }

    memoryBest = newBest;
    return { bestTimeMs: memoryBest, updated, persisted };
  }

  function clear() {
    memoryBest = null;
    if (storageAvailable && effectiveStorage) {
      try {
        effectiveStorage.removeItem(BEST_TIME_KEY);
        return true;
      } catch {
        storageAvailable = false;
        return false;
      }
    }
    return false;
  }

  return Object.freeze({ read, record, clear });
}

export { BEST_TIME_KEY, createBestTimeStore };

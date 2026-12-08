export const IDLE_LIMIT = 15 * 60_000;
export const SESSION_LIMIT = 8 * 60 * 60_000;
export const SESSION_WARNING = 60_000;

export function createBrowserSession(projectUrl: string) {
  const authKey = `sb-${new URL(projectUrl).hostname.split('.')[0]}-auth-token`;
  const timingKey = `${authKey}-timing`;
  const storage = window.sessionStorage;
  let expired = false;
  for (const key of [authKey, `${authKey}-code-verifier`, `${authKey}-user`]) {
    window.localStorage.removeItem(key);
  }

  function readTiming() {
    try {
      const value = JSON.parse(storage.getItem(timingKey) || 'null');
      return Number.isFinite(value?.startedAt) && Number.isFinite(value?.lastActivityAt) ? value : null;
    } catch {
      return null;
    }
  }

  function clear() {
    storage.removeItem(authKey);
    storage.removeItem(`${authKey}-user`);
    storage.removeItem(timingKey);
  }

  function remaining(now = Date.now()) {
    const timing = readTiming();
    if (!timing) return 0;
    return Math.max(0, Math.min(timing.startedAt + SESSION_LIMIT, timing.lastActivityAt + IDLE_LIMIT) - now);
  }

  return {
    authKey,
    expire() {
      expired = true;
      clear();
    },
    allowLogin() {
      expired = false;
    },
    remaining,
    touch(now = Date.now()) {
      const timing = readTiming();
      if (!timing || !remaining(now)) return false;
      if (now - timing.lastActivityAt >= 1000) {
        storage.setItem(timingKey, JSON.stringify({ ...timing, lastActivityAt: now }));
      }
      return true;
    },
    storage: {
      getItem(key: string) {
        if (key === authKey && (expired || !remaining())) {
          if (storage.getItem(authKey)) expired = true;
          clear();
          return null;
        }
        return storage.getItem(key);
      },
      setItem(key: string, value: string) {
        if (key === authKey && !readTiming()) {
          if (expired) return;
          const now = Date.now();
          storage.setItem(timingKey, JSON.stringify({ startedAt: now, lastActivityAt: now }));
        }
        storage.setItem(key, value);
      },
      removeItem(key: string) {
        if (key === authKey) clear();
        else storage.removeItem(key);
      },
    },
  };
}

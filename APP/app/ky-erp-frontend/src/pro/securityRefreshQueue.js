// Read-only refresh queue: one active pass, one coalesced follow-up if a wake arrives
// during that pass. Callers await the drain, including the follow-up after a decision.
export function createSecurityRefreshQueue(run) {
  let active = null;
  let requested = false;
  async function drain() {
    try {
      do {
        requested = false;
        await run();
      } while (requested);
    } finally {
      active = null;
      requested = false;
    }
  }
  return {
    request() {
      if (active) {
        requested = true;
        return active;
      }
      active = Promise.resolve().then(drain);
      return active;
    },
    isRunning() {
      return active !== null;
    },
  };
}

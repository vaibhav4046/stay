/**
 * The standard voice's agent answers on its own, so its reply can arrive before the server has read what was said. While a check
 * is out, everything of the reply (sound, words, button presses) waits. If the check finds risk it is thrown away; if not, or if
 * the check takes longer than maxMs, it plays in the order it came.
 */
const PART_OF_A_REPLY = /^(reply\.|transcript\.agent$|tool\.call$|word\.boundaries$)/;

export function createReplyHold(maxMs = 2000) {
  let waiting = 0;
  let held: Array<{ type: string; run: () => void }> = [];
  return {
    /** True when this message is kept for later; `run` will deliver it again. */
    offer(type: string, run: () => void): boolean {
      // they started talking again: what has not been heard yet is stale
      if (type === 'input.speech.started') held = held.filter((h) => h.type !== 'reply.audio');
      if (!waiting || !PART_OF_A_REPLY.test(type)) return false;
      held.push({ type, run });
      return true;
    },
    wait(check: Promise<boolean>): void {
      waiting += 1;
      let open = true;
      const done = (risk: boolean) => {
        if (!open) return;
        open = false;
        clearTimeout(timer);
        waiting -= 1;
        if (risk) held = [];
        else if (!waiting) held.splice(0).forEach((h) => h.run());
      };
      const timer = setTimeout(() => done(false), maxMs);
      void check.then(done, () => done(false));
    },
  };
}

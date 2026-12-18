/** In-memory wake-ups for pending `wait` calls, keyed by item id. Lost on restart, when no call is pending. */
export class Waiters {
  #byId = new Map<string, Set<() => void>>();

  /** Registers `wake` for `id`; returns a function that unregisters it. */
  add(id: string, wake: () => void): () => void {
    let set = this.#byId.get(id);
    if (!set) {
      set = new Set();
      this.#byId.set(id, set);
    }
    set.add(wake);
    return () => {
      const current = this.#byId.get(id);
      current?.delete(wake);
      if (current?.size === 0) this.#byId.delete(id);
    };
  }

  notify(id: string): void {
    const set = this.#byId.get(id);
    if (!set) return;
    this.#byId.delete(id);
    for (const wake of set) wake();
  }

  /** Resolves after `ms` or when `id` is notified, whichever is first, and leaves no timer or entry behind. */
  until(id: string, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        off();
        resolve();
      };
      const timer = setTimeout(finish, ms);
      const off = this.add(id, finish);
    });
  }
}

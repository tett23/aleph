// ALEPH ADR 0137: Only the current window's handshake may move the view.
export const createLibraryHandoff = <State,>(hooks: { didDetach: () => void; didReturn: (state: State) => void }) => {
  let current: { token: string; state: State; mounted: boolean } | null = null;
  return {
    get active() { return current?.token ?? null; },
    get detached() { return current?.mounted ?? false; },
    begin(token: string, state: State) {
      if (current) return false;
      current = { token, state, mounted: false };
      return true;
    },
    mounted(token: string) {
      if (!current || current.token !== token || current.mounted) return false;
      current.mounted = true;
      hooks.didDetach();
      return true;
    },
    update(token: string, state: State) {
      if (!current || current.token !== token || !current.mounted) return false;
      current.state = state;
      return true;
    },
    abort(token: string) {
      if (!current || current.token !== token || current.mounted) return false;
      current = null;
      return true;
    },
    closed(token: string) {
      if (!current || current.token !== token) return false;
      const prior = current;
      current = null;
      if (prior.mounted) hooks.didReturn(prior.state);
      return true;
    },
  };
};

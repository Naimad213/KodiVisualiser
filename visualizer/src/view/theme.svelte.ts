/**
 * The color theme: follow the system, or stay light or dark. The choice is kept
 * in this browser. The page sets `data-theme` on <html> to "light" or "dark";
 * `index.html` does it before the first paint so the page never flashes.
 */
export type ThemeMode = "system" | "light" | "dark";
export const THEME_KEY = "kodi_theme";
export const MODES: readonly ThemeMode[] = ["system", "light", "dark"];

/** A stored value that is one of the modes, or "system". */
export function readMode(stored: string | null): ThemeMode {
  return MODES.includes(stored as ThemeMode) ? (stored as ThemeMode) : "system";
}

/** The mode after this one in the cycle. */
export const nextMode = (mode: ThemeMode): ThemeMode =>
  MODES[(MODES.indexOf(mode) + 1) % MODES.length];

export const resolve = (mode: ThemeMode, systemDark: boolean): "light" | "dark" =>
  mode === "system" ? (systemDark ? "dark" : "light") : mode;

class Theme {
  mode = $state<ThemeMode>("system");
  systemDark = $state(false);
  resolved = $derived(resolve(this.mode, this.systemDark));

  /** Read the saved choice and follow the system from now on. Returns a function that stops following. */
  start(): () => void {
    try {
      this.mode = readMode(localStorage.getItem(THEME_KEY));
    } catch {
      this.mode = "system";
    }
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    this.systemDark = query.matches;
    const changed = (event: MediaQueryListEvent) => {
      this.systemDark = event.matches;
      this.#apply();
    };
    query.addEventListener("change", changed);
    this.#apply();
    return () => query.removeEventListener("change", changed);
  }

  cycle(): void {
    this.set(nextMode(this.mode));
  }

  set(mode: ThemeMode): void {
    this.mode = mode;
    try {
      if (mode === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, mode);
    } catch {
      // Private windows can refuse storage; the choice then lasts until the page closes.
    }
    this.#apply();
  }

  #apply(): void {
    document.documentElement.dataset.theme = this.resolved;
  }
}

export const theme = new Theme();

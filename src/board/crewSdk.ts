// The Crew SDK, feature-detected. The page bundle leaves both SDK modules external, so the host's own
// copies run. Names are read off namespace imports, because a NAMED import of an export the host does not
// have fails the whole bundle when it loads. Everything here falls back to the page's own rendering.
import * as React from "react";
import * as sdk from "@kirocrew/app-sdk";
import * as sdkUi from "@kirocrew/app-sdk/ui";

/** The lowest App Kit level whose hooks and components this page uses. */
export const MIN_SDK_LEVEL = 1;

/** Reads one export. A missing export gives undefined, and so does a module that throws on access. */
function read<T>(get: () => T): T | undefined {
  try {
    return get();
  } catch {
    return undefined;
  }
}

/** The host's APP_SDK_LEVEL, or undefined when it has none. */
export function sdkLevel(): number | undefined {
  const level = read(() => sdk.APP_SDK_LEVEL);
  return typeof level === "number" ? level : undefined;
}

/** True when the host reports an App Kit level this page can use. */
export function sdkEnabled(): boolean {
  const level = sdkLevel();
  return level !== undefined && level >= MIN_SDK_LEVEL;
}

/** "auto" means: follow the browser's colour scheme. */
export type ThemeMode = "dark" | "light" | "auto";

/** Maps the host's theme to a mode. Anything but "dark" or "light" is "auto". */
export function modeFrom(theme: unknown): ThemeMode {
  const mode = typeof theme === "object" && theme !== null ? (theme as { mode?: unknown }).mode : undefined;
  return mode === "dark" || mode === "light" ? mode : "auto";
}

/** Crew's colour mode when the host has useTheme, else "auto". */
export function useThemeMode(): ThemeMode {
  const useTheme = sdkEnabled() ? read(() => sdk.useTheme) : undefined;
  if (typeof useTheme !== "function") return "auto";
  return modeFrom(useTheme());
}

/** Shows `count` on this app's sidebar item when the host has useNavBadge. Does nothing otherwise. */
export function useNavBadgeCount(count: number): void {
  const useNavBadge = sdkEnabled() ? read(() => sdk.useNavBadge) : undefined;
  const setBadge = typeof useNavBadge === "function" ? useNavBadge() : undefined;
  React.useEffect(() => {
    // The badge stays when the page unmounts, so the count is still visible from other pages.
    if (setBadge !== undefined) setBadge(count);
    // The setter may change identity on every render. Only a new count needs to be sent.
  }, [count]);
}

type Part<K extends "StatCard" | "Badge" | "EmptyState"> = NonNullable<(typeof sdkUi)[K]>;

export interface SdkUi {
  StatCard: Part<"StatCard"> | undefined;
  Badge: Part<"Badge"> | undefined;
  EmptyState: Part<"EmptyState"> | undefined;
}

function component<T>(value: T | undefined): T | undefined {
  return typeof value === "function" || (typeof value === "object" && value !== null) ? value : undefined;
}

/** The host's StatCard, Badge and EmptyState, or undefined when the host is below MIN_SDK_LEVEL. */
export function sdkUiParts(): SdkUi | undefined {
  if (!sdkEnabled()) return undefined;
  return {
    StatCard: component(read(() => sdkUi.StatCard)),
    Badge: component(read(() => sdkUi.Badge)),
    EmptyState: component(read(() => sdkUi.EmptyState)),
  };
}

interface DocumentLike {
  getElementById(id: string): { scrollIntoView(options?: { behavior?: string; block?: string }): void; focus(options?: { preventScroll?: boolean }): void } | null;
}
interface GlobalLike {
  document?: DocumentLike;
  matchMedia?: (query: string) => { matches: boolean };
}

/** Scrolls to the element with this id, smoothly unless the viewer prefers reduced motion. Returns false when there is none. */
export function scrollToId(id: string): boolean {
  const g = globalThis as unknown as GlobalLike;
  const target = g.document?.getElementById(id) ?? null;
  if (target === null) return false;
  const reduce = g.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  target.focus({ preventScroll: true });
  return true;
}
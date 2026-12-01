// Local type shim for the exports of `@kirocrew/app-sdk` that the Board_Page uses. The host
// provides the real module at runtime, and the bundle marks it external. Only `get` is declared
// on the client, so the page cannot call another HTTP method without a type error.
//
// Everything beyond `useAppApi` is read off a namespace import and feature-detected, so each is
// typed `| undefined`: an older host's module may not export it.
declare module "@kirocrew/app-sdk" {
  export interface AppApiClient {
    get<T = unknown>(path: string): Promise<T>;
  }
  export function useAppApi(): AppApiClient;
  /** App Kit level of the host. Missing on a level 0 host. */
  export const APP_SDK_LEVEL: number | undefined;
  /** The theme of the Crew dashboard. Only `mode` is read. */
  export interface CrewTheme {
    mode?: string;
  }
  export const useTheme: (() => CrewTheme) | undefined;
  /** Returns a function that sets the count shown on the sidebar item of this app. */
  export const useNavBadge: (() => (count: number) => void) | undefined;
}
declare module "@kirocrew/app-sdk/ui" {
  import type { ComponentType, ReactNode } from "react";
  type Loose = { className?: string; children?: ReactNode; [prop: string]: unknown };
  export const StatCard: ComponentType<{ label: ReactNode; value: ReactNode; accent?: boolean } & Loose> | undefined;
  export const Badge: ComponentType<Loose> | undefined;
  export const EmptyState: ComponentType<{ icon: ReactNode; title: string; subtitle?: string } & Loose> | undefined;
}
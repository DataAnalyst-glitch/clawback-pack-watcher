// Local type shim for the one export of `@kirocrew/app-sdk` that the Board_Page uses. The host
// provides the real module at runtime, and the bundle marks it external. Only `get` is declared,
// so the page cannot call another HTTP method without a type error.
declare module "@kirocrew/app-sdk" {
  export interface AppApiClient {
    get<T = unknown>(path: string): Promise<T>;
  }
  export function useAppApi(): AppApiClient;
}

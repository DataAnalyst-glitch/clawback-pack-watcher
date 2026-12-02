// Stub of `@kirocrew/app-sdk` for the preview outside Kiro Crew. It serves the two GET paths the page
// requests from the report data that scripts/buildPreview.ts embeds. Any other path is refused.
const data = __PREVIEW_DATA__;
const ROUTES = {
  "/apps/clawback-pack-watcher/api/board": data.board,
  "/apps/clawback-pack-watcher/api/board/history": data.history,
};
export function useAppApi() {
  return {
    get(path) {
      return Object.prototype.hasOwnProperty.call(ROUTES, path)
        ? Promise.resolve(ROUTES[path])
        : Promise.reject(new Error(`preview host: no such path ${path}`));
    },
  };
}
// A level 0 host: the page falls back to its own rendering.
export const APP_SDK_LEVEL = undefined;
export const useTheme = undefined;
export const useNavBadge = undefined;
export const StatCard = undefined;
export const Badge = undefined;
export const EmptyState = undefined;

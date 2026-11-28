import { useAppApi } from "@kirocrew/app-sdk";
import * as React from "react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BoardView } from "./boardView";
import type { BoardData } from "./types";

export { BoardView, NO_REPORT_MESSAGE, ERROR_HEADING, REPORT_PATH, STATUS_COLOURS, PAGE_COLOURS, statusStyle } from "./boardView";

/** The only path the page requests, with GET only. */
export const BOARD_API_PATH = "/apps/clawback-pack-watcher/api/board";

export type BoardPageProps = Record<string, unknown>;

/** The host may give back parsed JSON or a response object. Both are accepted. */
async function toBoardData(value: unknown): Promise<BoardData> {
  const maybe = value as { json?: unknown } | null;
  if (maybe !== null && typeof maybe === "object" && typeof maybe.json === "function") {
    return (await (maybe.json as () => Promise<unknown>).call(maybe)) as BoardData;
  }
  return value as BoardData;
}

export default function BoardPage(_props: BoardPageProps = {}) {
  const api = useAppApi();
  const [data, setData] = useState<BoardData | null>(null);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    api
      .get<unknown>(BOARD_API_PATH)
      .then(toBoardData)
      .then((board) => {
        if (!cancelled) setData(board);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
    // The client object may change on every render, and one request per mount is enough.
  }, []);

  return <BoardView data={data} loadError={loadError} />;
}

/** The container the host passes to `mount`. Typed loosely because this project has no DOM types. */
export type MountContainer = Parameters<typeof createRoot>[0];

/** Hedge for a host that calls a `mount` function instead of the default component. */
export function mount(container: MountContainer, props: BoardPageProps = {}): void {
  createRoot(container).render(<BoardPage {...props} />);
}

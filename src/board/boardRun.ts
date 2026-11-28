import type http from "node:http";
import { createBoardServer, type BoardServerOptions } from "./boardServer";

/** Parses the PORT value: an integer from 1 to 65535, or null. */
export function parsePort(value: string | undefined): number | null {
  if (value === undefined || !/^\d{1,5}$/.test(value)) return null;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : null;
}

export type RunResult =
  | { ok: true; server: http.Server }
  | { ok: false; message: string };

/**
 * Validates the environment and starts the server on the loopback address only. Home directory,
 * secret, clock and replay capacity can be injected for tests.
 */
export function runBoard(
  env: NodeJS.ProcessEnv,
  overrides: Partial<BoardServerOptions> = {},
  onListening?: () => void,
): RunResult {
  const port = parsePort(env.PORT);
  if (port === null) {
    return { ok: false, message: "board: PORT is missing or is not an integer from 1 to 65535" };
  }
  const server = createBoardServer({ secret: env.KIROCREW_PROXY_SECRET, ...overrides });
  server.listen(port, "127.0.0.1", onListening);
  return { ok: true, server };
}

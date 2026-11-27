import { spawn as nodeSpawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";

/** Maximum time for the whole MCP exchange (Requirement 9.10). */
export const MCP_TIMEOUT_MS = 60_000;

export const MCP_COMMAND = "node";
export const MCP_ARGS = ["--import", "tsx", "mcp/pack-validator/src/server.ts"];

/** The only tool this client ever calls (Requirement 5.2). */
const TOOL_NAME = "check_deadlines";

export type McpResult =
  /** Tool returned a successful result; `text` is the Tool_Output (may be empty). */
  | { kind: "ok"; text: string }
  /** Tool returned isError, or the call timed out (text is "timeout"). */
  | { kind: "tool-error"; text: string; timedOut: boolean }
  /** Server failed to start or exited before returning a result (Requirement 4.5, 9.1). */
  | { kind: "tool-unavailable"; detail: string };

/** Minimal child-process surface used by the client, so tests can supply a fake. */
export interface McpProcess {
  stdin: Writable;
  stdout: Readable;
  stderr?: Readable | null;
  on(event: "error", listener: (err: Error) => void): unknown;
  on(event: "exit" | "close", listener: (code: number | null, signal: string | null) => void): unknown;
  kill(): unknown;
}

export type McpSpawn = (command: string, args: string[], options: { cwd: string }) => McpProcess;

export interface CallCheckDeadlinesOptions {
  /** Checkout_Path. Windows drive letters and backslashes are passed through unchanged. */
  checkoutPath: string;
  /** Run_Date, YYYY-MM-DD. */
  runDate: string;
  /** `country` input of the tool. Defaults to "IN". */
  country?: string;
  timeoutMs?: number;
  spawn?: McpSpawn;
}

const defaultSpawn: McpSpawn = (command, args, options) =>
  nodeSpawn(command, args, {
    cwd: options.cwd,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  }) as unknown as McpProcess;

interface JsonRpcMessage {
  id?: number | string;
  result?: unknown;
  error?: { message?: string };
}

function extractText(result: unknown): { text: string; isError: boolean } {
  const r = (result ?? {}) as { content?: unknown; isError?: unknown };
  const parts: string[] = [];
  if (Array.isArray(r.content)) {
    for (const item of r.content) {
      const c = item as { type?: unknown; text?: unknown };
      if (c && c.type === "text" && typeof c.text === "string") parts.push(c.text);
    }
  }
  return { text: parts.join("\n"), isError: r.isError === true };
}

/**
 * Starts the MCP server in the Checkout_Path, calls `check_deadlines` once with
 * `{"country":"IN","today":runDate}`, and returns the outcome. Never throws.
 *
 * The 60 s limit covers the whole exchange (handshake plus the call); expiry is
 * reported as Tool_Error "timeout". A start failure or an exit before the result
 * is reported as "tool-unavailable".
 */
export function callCheckDeadlines(options: CallCheckDeadlinesOptions): Promise<McpResult> {
  const { checkoutPath, runDate } = options;
  const country = options.country ?? "IN";
  const timeoutMs = options.timeoutMs ?? MCP_TIMEOUT_MS;
  const spawnFn = options.spawn ?? defaultSpawn;

  return new Promise<McpResult>((resolve) => {
    let settled = false;
    let proc: McpProcess | undefined;
    let timer: NodeJS.Timeout | undefined;

    const finish = (result: McpResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        proc?.stdin.end();
      } catch {
        /* ignore */
      }
      try {
        proc?.kill();
      } catch {
        /* ignore */
      }
      resolve(result);
    };

    try {
      proc = spawnFn(MCP_COMMAND, MCP_ARGS, { cwd: checkoutPath });
    } catch (err) {
      finish({ kind: "tool-unavailable", detail: errMessage(err) });
      return;
    }

    timer = setTimeout(() => finish({ kind: "tool-error", text: "timeout", timedOut: true }), timeoutMs);

    const send = (message: object): void => {
      proc!.stdin.write(JSON.stringify(message) + "\n");
    };

    proc.stdin.on("error", () => {
      /* a broken pipe is reported through exit/error handling */
    });
    proc.on("error", (err) => finish({ kind: "tool-unavailable", detail: errMessage(err) }));
    proc.on("exit", (code, signal) =>
      finish({
        kind: "tool-unavailable",
        detail: `MCP server exited before returning a result (code ${code ?? "none"}, signal ${signal ?? "none"})`,
      }),
    );

    let buffer = "";
    proc.stdout.setEncoding?.("utf8");
    proc.stdout.on("data", (chunk: string | Buffer) => {
      buffer += chunk.toString();
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) handleLine(line);
      }
    });
    proc.stdout.on("end", () => {
      // Stream closed without a result: treated like an early exit.
      finish({ kind: "tool-unavailable", detail: "MCP server closed its output before returning a result" });
    });

    function handleLine(line: string): void {
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(line) as JsonRpcMessage;
      } catch {
        return; // not JSON-RPC; ignore
      }
      if (msg.id === 1) {
        if (msg.error) {
          finish({ kind: "tool-unavailable", detail: `initialize failed: ${msg.error.message ?? "unknown error"}` });
          return;
        }
        send({ jsonrpc: "2.0", method: "notifications/initialized" });
        send({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: TOOL_NAME, arguments: { country, today: runDate } },
        });
      } else if (msg.id === 2) {
        if (msg.error) {
          finish({ kind: "tool-error", text: msg.error.message ?? "unknown error", timedOut: false });
          return;
        }
        const { text, isError } = extractText(msg.result);
        finish(isError ? { kind: "tool-error", text, timedOut: false } : { kind: "ok", text });
      }
    }

    try {
      send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "pack-watcher", version: "0.1.0" },
        },
      });
    } catch (err) {
      finish({ kind: "tool-unavailable", detail: errMessage(err) });
    }
  });
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

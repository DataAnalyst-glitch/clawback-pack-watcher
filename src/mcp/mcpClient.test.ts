import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { callCheckDeadlines, MCP_ARGS, MCP_COMMAND, type McpProcess, type McpSpawn } from "./mcpClient";

type Handler = (msg: any, reply: (m: object) => void, proc: FakeProc) => void;

class FakeProc extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  received: any[] = [];
  kill() {
    this.killed = true;
    return true;
  }
}

function fakeSpawn(handler: Handler): { spawn: McpSpawn; proc: FakeProc; calls: any[] } {
  const proc = new FakeProc();
  const calls: any[] = [];
  let buf = "";
  proc.stdin.on("data", (d) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const msg = JSON.parse(line);
      proc.received.push(msg);
      handler(msg, (m) => proc.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n"), proc);
    }
  });
  const spawn: McpSpawn = (command, args, options) => {
    calls.push({ command, args, options });
    return proc as unknown as McpProcess;
  };
  return { spawn, proc, calls };
}

const serverReturning =
  (result: object): Handler =>
  (msg, reply) => {
    if (msg.method === "initialize") reply({ id: msg.id, result: { capabilities: {} } });
    if (msg.method === "tools/call") reply({ id: msg.id, result });
  };

describe("callCheckDeadlines", () => {
  it("starts the server in the checkout path (Windows path) and calls check_deadlines once", async () => {
    const { spawn, proc, calls } = fakeSpawn(
      serverReturning({ content: [{ type: "text", text: "check_deadlines: IN as of 2026-01-05" }] }),
    );
    const checkoutPath = "C:\\Users\\ADMIN\\Documents\\clawback-hour";
    const res = await callCheckDeadlines({ checkoutPath, runDate: "2026-01-05", spawn });

    expect(res).toEqual({ kind: "ok", text: "check_deadlines: IN as of 2026-01-05" });
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe(MCP_COMMAND);
    expect(calls[0].args).toEqual(["--import", "tsx", "mcp/pack-validator/src/server.ts"]);
    expect(MCP_ARGS).toEqual(calls[0].args);
    expect(calls[0].options.cwd).toBe(checkoutPath);

    const toolCalls = proc.received.filter((m) => m.method === "tools/call");
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].params).toEqual({
      name: "check_deadlines",
      arguments: { country: "IN", today: "2026-01-05" },
    });
    expect(proc.killed).toBe(true);
  });

  it("returns a Tool_Error with the text when the tool reports isError", async () => {
    const text = "check_deadlines: E-PACK-INVALID bad pack";
    const { spawn } = fakeSpawn(serverReturning({ isError: true, content: [{ type: "text", text }] }));
    const res = await callCheckDeadlines({ checkoutPath: "/x", runDate: "2026-01-05", spawn });
    expect(res).toEqual({ kind: "tool-error", text, timedOut: false });
  });

  it("returns empty text as ok with an empty string", async () => {
    const { spawn } = fakeSpawn(serverReturning({ content: [] }));
    const res = await callCheckDeadlines({ checkoutPath: "/x", runDate: "2026-01-05", spawn });
    expect(res).toEqual({ kind: "ok", text: "" });
  });

  it("treats no answer within the time limit as Tool_Error 'timeout'", async () => {
    vi.useFakeTimers();
    try {
      const { spawn, proc } = fakeSpawn((msg, reply) => {
        if (msg.method === "initialize") reply({ id: msg.id, result: {} });
        // never answers tools/call
      });
      const p = callCheckDeadlines({ checkoutPath: "/x", runDate: "2026-01-05", spawn });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await p).toEqual({ kind: "tool-error", text: "timeout", timedOut: true });
      expect(proc.killed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("maps a spawn error event to tool unavailable", async () => {
    const { spawn, proc } = fakeSpawn(() => {});
    const p = callCheckDeadlines({ checkoutPath: "/x", runDate: "2026-01-05", spawn });
    proc.emit("error", new Error("spawn node ENOENT"));
    const res = await p;
    expect(res.kind).toBe("tool-unavailable");
    expect(res.kind === "tool-unavailable" && res.detail).toContain("ENOENT");
  });

  it("maps a synchronous spawn throw to tool unavailable", async () => {
    const spawn: McpSpawn = () => {
      throw new Error("cannot start");
    };
    const res = await callCheckDeadlines({ checkoutPath: "/x", runDate: "2026-01-05", spawn });
    expect(res).toEqual({ kind: "tool-unavailable", detail: "cannot start" });
  });

  it("maps an exit before the result to tool unavailable", async () => {
    const { spawn, proc } = fakeSpawn((msg, _reply, p) => {
      if (msg.method === "initialize") p.emit("exit", 1, null);
    });
    const res = await callCheckDeadlines({ checkoutPath: "/x", runDate: "2026-01-05", spawn });
    expect(res.kind).toBe("tool-unavailable");
    expect(proc.received.some((m) => m.method === "tools/call")).toBe(false);
  });
});

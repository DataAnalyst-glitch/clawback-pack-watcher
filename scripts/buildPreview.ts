import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { boardDataFor } from "../src/board/boardServer";
import { summariseReport } from "../src/board/reportHistory";
import type { BoardData, HistoryData } from "../src/board/types";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT_NAME = "2026-11-28-pack-watch.md";

/** Sends both SDK imports of ui/page.mjs to the stub host. */
const stubSdk: Plugin = {
  name: "stub-sdk",
  setup(b) {
    b.onResolve({ filter: /^@kirocrew\/app-sdk(\/ui)?$/ }, () => ({ path: path.join(root, "preview", "appSdkStub.mjs") }));
  },
};

/**
 * Builds the static preview site into `outDir`: index.html and main.js. main.js mounts the committed
 * ui/page.mjs, with a stub host that serves the real report in reports/. Nothing is fetched at run time.
 */
export async function buildPreview(outDir: string): Promise<void> {
  const text = (await readFile(path.join(root, "reports", REPORT_NAME), "utf8")).replace(/\r\n/g, "\n");
  const board: BoardData = boardDataFor({ kind: "found", fileName: REPORT_NAME, text });
  const history: HistoryData = { state: "ok", reports: [summariseReport(REPORT_NAME, text)] };
  await mkdir(outDir, { recursive: true });
  await build({
    absWorkingDir: root,
    entryPoints: [path.join(root, "preview", "main.mjs")],
    outfile: path.join(outDir, "main.js"),
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2020",
    legalComments: "none",
    logLevel: "warning",
    plugins: [stubSdk],
    define: {
      "process.env.NODE_ENV": '"production"',
      __PREVIEW_DATA__: JSON.stringify({ board, history }),
    },
  });
  await copyFile(path.join(root, "preview", "index.html"), path.join(outDir, "index.html"));
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await buildPreview(path.join(root, "preview-dist"));

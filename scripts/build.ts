import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const CREATE_REQUIRE_BANNER =
  'import { createRequire as __pwCreateRequire } from "node:module"; const require = __pwCreateRequire(import.meta.url);';

/**
 * Bundles scripts/run.ts into one self-contained Node ESM file (all dependencies inlined),
 * so the installed app runs without node_modules or a particular working directory.
 * The output is deterministic: no timestamps, no absolute paths, no hashes.
 */
export async function buildRun(outfile: string): Promise<void> {
  await build({
    absWorkingDir: root,
    entryPoints: ["scripts/run.ts"],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    legalComments: "none",
    logLevel: "warning",
    banner: { js: CREATE_REQUIRE_BANNER },
  });
}

/** Bundles the read-only Board_Backend into one Node ESM file that imports only Node built-ins. */
export async function buildBoard(outfile: string): Promise<void> {
  await build({
    absWorkingDir: root,
    entryPoints: ["src/board/boardEntry.ts"],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    legalComments: "none",
    logLevel: "warning",
    banner: { js: CREATE_REQUIRE_BANNER },
  });
}

/** Names the host provides to the Board_Page. They are never bundled. */
export const PAGE_EXTERNALS = ["react", "react-dom", "react-dom/client", "@kirocrew/app-sdk", "@kirocrew/app-sdk/ui"];

/** Bundles the Board_Page as an ESM file for the browser (written to ui/page.mjs, which Crew serves at /apps/<name>/ui/page.mjs), with the host-provided modules left external. */
export async function buildPage(outfile: string): Promise<void> {
  await build({
    absWorkingDir: root,
    entryPoints: ["src/board/BoardPage.tsx"],
    outfile,
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2020",
    legalComments: "none",
    logLevel: "warning",
    external: PAGE_EXTERNALS,
    // The classic transform keeps the bundle to the four host modules. The automatic transform would
    // also import `react/jsx-runtime`, and nothing confirms that the host provides that module.
    jsx: "transform",
    jsxFactory: "React.createElement",
    jsxFragment: "React.Fragment",
    // tsconfig.json sets "react-jsx" for the type check and for Vitest, and esbuild would follow it.
    tsconfigRaw: { compilerOptions: { jsx: "react" } },
  });
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await buildRun(path.join(root, "dist", "run.mjs"));
  await buildBoard(path.join(root, "dist", "board.mjs"));
  await buildPage(path.join(root, "ui", "page.mjs"));
}

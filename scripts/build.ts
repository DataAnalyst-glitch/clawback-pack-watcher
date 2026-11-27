import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
    banner: {
      js: 'import { createRequire as __pwCreateRequire } from "node:module"; const require = __pwCreateRequire(import.meta.url);',
    },
  });
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await buildRun(path.join(root, "dist", "run.mjs"));
}

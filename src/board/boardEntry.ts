import { runBoard } from "./boardRun";

// Process entry point of dist/board.mjs. Crew starts it as `node dist/board.mjs` with PORT set.
const result = runBoard(process.env);
if (!result.ok) {
  process.stderr.write(`${result.message}\n`);
  process.exitCode = 1;
} else {
  result.server.on("error", (error: Error) => {
    process.stderr.write(`board: server error: ${error.message}\n`);
    process.exit(1);
  });
}

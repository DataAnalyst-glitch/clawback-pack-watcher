import type { LinkResult } from "./types";

/** Maximum number of characters of a Location value shown in a Report (Requirement 19.14). */
export const LOCATION_DISPLAY_LIMIT = 200;

const NO_LOCATION_HEADER = "(no Location header)";
const EMPTY_LOCATION_HEADER = "(empty Location header)";

/** C0 controls, DEL, and C1 controls. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/gu;

/**
 * Builds the Location column text for one row (Requirements 19.9 to 19.16).
 *
 * This is display text only. It never resolves, normalizes, or requests the value.
 * Length counts Unicode code points, so a truncation never splits a character.
 * Values are shown as received. Only the display is changed: `|` becomes `\|`,
 * backticks become apostrophes, and control characters become `?`.
 *
 * @param result The Link_Result of the row. Any result other than REDIRECT gives "-".
 * @param locationHeaderValues Every Location header received, in order. Only the first is shown.
 */
export function locationDisplay(result: LinkResult, locationHeaderValues?: string[]): string {
  if (result !== "REDIRECT") return "-";
  const first = locationHeaderValues?.[0];
  if (first === undefined) return NO_LOCATION_HEADER;
  if (first.trim() === "") return EMPTY_LOCATION_HEADER;

  const codePoints = Array.from(first);
  const total = codePoints.length;
  const shown =
    total > LOCATION_DISPLAY_LIMIT
      ? `${codePoints.slice(0, LOCATION_DISPLAY_LIMIT).join("")} ... (truncated, ${total} characters)`
      : first;

  const escaped = shown
    .replace(/`/g, "'")
    .replace(CONTROL_CHARACTERS, "?")
    .replace(/\|/g, "\\|");
  return `\`${escaped}\``;
}

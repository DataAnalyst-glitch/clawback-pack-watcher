import type { LinkCheckOutcome } from "../links/types";
import { displayReportPath } from "../report/reportWriter";
import type { ReportRow } from "../parser/types";

export const NOTIFICATION_MAX_LENGTH = 499;

export interface NotificationInput {
  runDate: string;
  reportFileName: string;
  /** Freshness rows, empty when the Freshness section did not parse. */
  rows: ReportRow[];
  freshnessStatus: string;
  links: LinkCheckOutcome;
}

/**
 * Builds the Run_Notification text, or undefined when the run needs no attention.
 * One line, under 500 characters, with no URL, Location value, secret or token.
 */
export function buildNotification(input: NotificationInput): string | undefined {
  const stale = input.rows.filter((r) => r.status === "STALE").length;
  const { BROKEN, UNREACHABLE, REDIRECT } = input.links.counts;
  const freshnessFailed = input.freshnessStatus.startsWith("failed:");
  const linksFailed = input.links.status.startsWith("failed:");

  if (stale === 0 && BROKEN === 0 && UNREACHABLE === 0 && REDIRECT === 0 && !freshnessFailed && !linksFailed) {
    return undefined;
  }

  let text = `Pack Watcher ${input.runDate}: ${stale} STALE, ${BROKEN} BROKEN, ${UNREACHABLE} UNREACHABLE, ${REDIRECT} REDIRECT. Report: ${displayReportPath(input.reportFileName)}`;
  if (freshnessFailed) text += ` Failed: Freshness ${input.freshnessStatus}.`;
  if (linksFailed) text += ` Failed: Links ${input.links.status}.`;

  const oneLine = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, " ");
  return oneLine.length > NOTIFICATION_MAX_LENGTH ? oneLine.slice(0, NOTIFICATION_MAX_LENGTH) : oneLine;
}

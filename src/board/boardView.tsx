// The page bundle uses the classic JSX transform, so React must be in scope.
import * as React from "react";
import type { BoardData, BoardFreshnessRow, BoardLinkRow, FreshnessSection, LinksSection } from "./types";

/** The Gateway path of the report text, as the Board_Page links to it. */
export const REPORT_PATH = "/apps/clawback-pack-watcher/api/board/report";

export const NO_REPORT_MESSAGE = "No report yet. The first run is Monday 09:00, this computer's local time.";
export const ERROR_HEADING = "Latest report could not be read";

export interface StatusStyle {
  /** The text label shown on the row. Colour is never the only signal. */
  label: string;
  color: string;
  background: string;
}

const GREEN = { color: "#14532d", background: "#dcfce7" };
const RED = { color: "#7f1d1d", background: "#fee2e2" };
const AMBER = { color: "#78350f", background: "#fef3c7" };
const NEUTRAL = { color: "#1f2937", background: "#e5e7eb" };

/** Colour for each Status_Label: green fresh/OK, red STALE/BROKEN/UNREACHABLE, amber REDIRECT, neutral NOT FETCHED. */
export const STATUS_COLOURS: Record<string, { color: string; background: string }> = {
  fresh: GREEN,
  OK: GREEN,
  STALE: RED,
  BROKEN: RED,
  UNREACHABLE: RED,
  REDIRECT: AMBER,
  "NOT FETCHED": NEUTRAL,
};

/** The text and colours for a status label. An unknown label keeps its text and gets the neutral colour. */
export function statusStyle(label: string): StatusStyle {
  const colours = Object.prototype.hasOwnProperty.call(STATUS_COLOURS, label) ? (STATUS_COLOURS[label] as typeof NEUTRAL) : NEUTRAL;
  return { label, ...colours };
}

/** Page text and background. */
export const PAGE_COLOURS = { color: "#111827", background: "#ffffff" };

function StatusLabel({ label }: { label: string }) {
  const style = statusStyle(label);
  return (
    <span
      data-status={style.label}
      style={{ color: style.color, background: style.background, padding: "0 6px", borderRadius: 4, fontWeight: 600 }}
    >
      {style.label}
    </span>
  );
}

const CELL = { textAlign: "left" as const, padding: "2px 8px", borderBottom: "1px solid #d1d5db", verticalAlign: "top" as const };

function FreshnessBlock({ section }: { section: FreshnessSection }) {
  if (section.status !== "ok" || !("rows" in section)) {
    return <SectionProblem title="Freshness" status={section.status} message={"message" in section ? section.message : ""} />;
  }
  return (
    <section>
      <h2>Freshness</h2>
      <p>
        {section.staleCount} of {section.totalCount} sources are STALE
      </p>
      <p>
        Data as of {section.asOfDate}, country {section.country}
      </p>
      <table>
        <thead>
          <tr>
            <th style={CELL}>kind</th>
            <th style={CELL}>id</th>
            <th style={CELL}>asOf</th>
            <th style={CELL}>days old</th>
            <th style={CELL}>status</th>
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row: BoardFreshnessRow, index: number) => (
            <tr key={index}>
              <td style={CELL}>{row.kind}</td>
              <td style={CELL}>{row.id}</td>
              <td style={CELL}>{row.asOf}</td>
              <td style={CELL}>{row.daysOld === null ? "n/a" : String(row.daysOld)}</td>
              <td style={CELL}>
                <StatusLabel label={row.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function LinksBlock({ section }: { section: LinksSection }) {
  if (section.status !== "ok" || !("rows" in section)) {
    return <SectionProblem title="Links" status={section.status} message={"message" in section ? section.message : ""} />;
  }
  const { counts } = section;
  return (
    <section>
      <h2>Links</h2>
      <p>
        {counts.OK} OK, {counts.REDIRECT} REDIRECT, {counts.BROKEN} BROKEN, {counts.UNREACHABLE} UNREACHABLE,{" "}
        {counts.NOT_FETCHED} NOT FETCHED, {counts.noOfficialPage} no official page
      </p>
      <table>
        <thead>
          <tr>
            <th style={CELL}>URL</th>
            <th style={CELL}>HTTP status</th>
            <th style={CELL}>result</th>
            <th style={CELL}>Location</th>
            <th style={CELL}>used by</th>
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row: BoardLinkRow, index: number) => (
            <tr key={index}>
              {/* URLs and Location values are plain text on purpose. They are never links. */}
              <td style={CELL}>{row.url}</td>
              <td style={CELL}>{row.httpStatus}</td>
              <td style={CELL}>
                <StatusLabel label={row.result} />
              </td>
              <td style={CELL}>{row.locationDisplay ?? "-"}</td>
              <td style={CELL}>{row.usedBy.join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>No official page</h3>
      {section.noOfficialPageIds.length === 0 ? (
        <p>None.</p>
      ) : (
        <ul>
          {section.noOfficialPageIds.map((id: string, index: number) => (
            <li key={index}>{id}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SectionProblem({ title, status, message }: { title: string; status: string; message: string }) {
  return (
    <section>
      <h2>{title}</h2>
      <p>
        <strong>{status}</strong>
      </p>
      <p style={{ whiteSpace: "pre-wrap" }}>{message}</p>
    </section>
  );
}

export interface BoardViewProps {
  /** null while the first request is running. */
  data: BoardData | null;
  /** Set when the request itself failed. */
  loadError?: string | undefined;
}

/** Renders Board_Data. Every Report-derived value is text. There is no form, button or write control. */
export function BoardView({ data, loadError }: BoardViewProps) {
  return (
    <main style={{ ...PAGE_COLOURS, padding: 16, fontFamily: "sans-serif" }}>
      <h1>Freshness board</h1>
      <BoardBody data={data} loadError={loadError} />
    </main>
  );
}

function BoardBody({ data, loadError }: BoardViewProps) {
  if (loadError !== undefined) return <p>Board data could not be loaded: {loadError}</p>;
  if (data === null) return <p>Loading</p>;
  if (data.state === "no-report") return <p>{NO_REPORT_MESSAGE}</p>;
  if (data.state === "error") {
    return (
      <section>
        <h2>{ERROR_HEADING}</h2>
        {data.fileName === undefined ? null : <p>File: {data.fileName}</p>}
        {data.reportDirectory === undefined ? null : <p>Directory: {data.reportDirectory}</p>}
        <p style={{ whiteSpace: "pre-wrap" }}>{data.message}</p>
      </section>
    );
  }
  return (
    <>
      <p>Run date: {data.runDate}</p>
      <p>Generated: {data.generatedAt}</p>
      <p>
        Report: <a href={REPORT_PATH}>{data.fileName}</a>
      </p>
      <FreshnessBlock section={data.freshness} />
      <LinksBlock section={data.links} />
    </>
  );
}

// src/board/BoardPage.tsx
import { useAppApi } from "@kirocrew/app-sdk";
import * as React2 from "react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

// src/board/boardView.tsx
import * as React from "react";
var REPORT_PATH = "/apps/clawback-pack-watcher/api/board/report";
var NO_REPORT_MESSAGE = "No report yet. The first run is Monday 09:00, this computer's local time.";
var ERROR_HEADING = "Latest report could not be read";
var GREEN = { color: "#14532d", background: "#dcfce7" };
var RED = { color: "#7f1d1d", background: "#fee2e2" };
var AMBER = { color: "#78350f", background: "#fef3c7" };
var NEUTRAL = { color: "#1f2937", background: "#e5e7eb" };
var STATUS_COLOURS = {
  fresh: GREEN,
  OK: GREEN,
  STALE: RED,
  BROKEN: RED,
  UNREACHABLE: RED,
  REDIRECT: AMBER,
  "NOT FETCHED": NEUTRAL
};
function statusStyle(label) {
  const colours = Object.prototype.hasOwnProperty.call(STATUS_COLOURS, label) ? STATUS_COLOURS[label] : NEUTRAL;
  return { label, ...colours };
}
var PAGE_COLOURS = { color: "#111827", background: "#ffffff" };
function StatusLabel({ label }) {
  const style = statusStyle(label);
  return /* @__PURE__ */ React.createElement(
    "span",
    {
      "data-status": style.label,
      style: { color: style.color, background: style.background, padding: "0 6px", borderRadius: 4, fontWeight: 600 }
    },
    style.label
  );
}
var CELL = { textAlign: "left", padding: "2px 8px", borderBottom: "1px solid #d1d5db", verticalAlign: "top" };
function FreshnessBlock({ section }) {
  if (section.status !== "ok" || !("rows" in section)) {
    return /* @__PURE__ */ React.createElement(SectionProblem, { title: "Freshness", status: section.status, message: "message" in section ? section.message : "" });
  }
  return /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("h2", null, "Freshness"), /* @__PURE__ */ React.createElement("p", null, section.staleCount, " of ", section.totalCount, " sources are STALE"), /* @__PURE__ */ React.createElement("p", null, "Data as of ", section.asOfDate, ", country ", section.country), /* @__PURE__ */ React.createElement("table", null, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { style: CELL }, "kind"), /* @__PURE__ */ React.createElement("th", { style: CELL }, "id"), /* @__PURE__ */ React.createElement("th", { style: CELL }, "asOf"), /* @__PURE__ */ React.createElement("th", { style: CELL }, "days old"), /* @__PURE__ */ React.createElement("th", { style: CELL }, "status"))), /* @__PURE__ */ React.createElement("tbody", null, section.rows.map((row, index) => /* @__PURE__ */ React.createElement("tr", { key: index }, /* @__PURE__ */ React.createElement("td", { style: CELL }, row.kind), /* @__PURE__ */ React.createElement("td", { style: CELL }, row.id), /* @__PURE__ */ React.createElement("td", { style: CELL }, row.asOf), /* @__PURE__ */ React.createElement("td", { style: CELL }, row.daysOld === null ? "n/a" : String(row.daysOld)), /* @__PURE__ */ React.createElement("td", { style: CELL }, /* @__PURE__ */ React.createElement(StatusLabel, { label: row.status })))))));
}
function LinksBlock({ section }) {
  if (section.status !== "ok" || !("rows" in section)) {
    return /* @__PURE__ */ React.createElement(SectionProblem, { title: "Links", status: section.status, message: "message" in section ? section.message : "" });
  }
  const { counts } = section;
  return /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("h2", null, "Links"), /* @__PURE__ */ React.createElement("p", null, counts.OK, " OK, ", counts.REDIRECT, " REDIRECT, ", counts.BROKEN, " BROKEN, ", counts.UNREACHABLE, " UNREACHABLE,", " ", counts.NOT_FETCHED, " NOT FETCHED, ", counts.noOfficialPage, " no official page"), /* @__PURE__ */ React.createElement("table", null, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { style: CELL }, "URL"), /* @__PURE__ */ React.createElement("th", { style: CELL }, "HTTP status"), /* @__PURE__ */ React.createElement("th", { style: CELL }, "result"), /* @__PURE__ */ React.createElement("th", { style: CELL }, "Location"), /* @__PURE__ */ React.createElement("th", { style: CELL }, "used by"))), /* @__PURE__ */ React.createElement("tbody", null, section.rows.map((row, index) => /* @__PURE__ */ React.createElement("tr", { key: index }, /* @__PURE__ */ React.createElement("td", { style: CELL }, row.url), /* @__PURE__ */ React.createElement("td", { style: CELL }, row.httpStatus), /* @__PURE__ */ React.createElement("td", { style: CELL }, /* @__PURE__ */ React.createElement(StatusLabel, { label: row.result })), /* @__PURE__ */ React.createElement("td", { style: CELL }, row.locationDisplay ?? "-"), /* @__PURE__ */ React.createElement("td", { style: CELL }, row.usedBy.join(", ")))))), /* @__PURE__ */ React.createElement("h3", null, "No official page"), section.noOfficialPageIds.length === 0 ? /* @__PURE__ */ React.createElement("p", null, "None.") : /* @__PURE__ */ React.createElement("ul", null, section.noOfficialPageIds.map((id, index) => /* @__PURE__ */ React.createElement("li", { key: index }, id))));
}
function SectionProblem({ title, status, message }) {
  return /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("h2", null, title), /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("strong", null, status)), /* @__PURE__ */ React.createElement("p", { style: { whiteSpace: "pre-wrap" } }, message));
}
function BoardView({ data, loadError }) {
  return /* @__PURE__ */ React.createElement("main", { style: { ...PAGE_COLOURS, padding: 16, fontFamily: "sans-serif" } }, /* @__PURE__ */ React.createElement("h1", null, "Freshness board"), /* @__PURE__ */ React.createElement(BoardBody, { data, loadError }));
}
function BoardBody({ data, loadError }) {
  if (loadError !== void 0) return /* @__PURE__ */ React.createElement("p", null, "Board data could not be loaded: ", loadError);
  if (data === null) return /* @__PURE__ */ React.createElement("p", null, "Loading");
  if (data.state === "no-report") return /* @__PURE__ */ React.createElement("p", null, NO_REPORT_MESSAGE);
  if (data.state === "error") {
    return /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("h2", null, ERROR_HEADING), data.fileName === void 0 ? null : /* @__PURE__ */ React.createElement("p", null, "File: ", data.fileName), data.reportDirectory === void 0 ? null : /* @__PURE__ */ React.createElement("p", null, "Directory: ", data.reportDirectory), /* @__PURE__ */ React.createElement("p", { style: { whiteSpace: "pre-wrap" } }, data.message));
  }
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, "Run date: ", data.runDate), /* @__PURE__ */ React.createElement("p", null, "Generated: ", data.generatedAt), /* @__PURE__ */ React.createElement("p", null, "Report: ", /* @__PURE__ */ React.createElement("a", { href: REPORT_PATH }, data.fileName)), /* @__PURE__ */ React.createElement(FreshnessBlock, { section: data.freshness }), /* @__PURE__ */ React.createElement(LinksBlock, { section: data.links }));
}

// src/board/BoardPage.tsx
var BOARD_API_PATH = "/apps/clawback-pack-watcher/api/board";
async function toBoardData(value) {
  const maybe = value;
  if (maybe !== null && typeof maybe === "object" && typeof maybe.json === "function") {
    return await maybe.json.call(maybe);
  }
  return value;
}
function BoardPage(_props = {}) {
  const api = useAppApi();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(void 0);
  useEffect(() => {
    let cancelled = false;
    api.get(BOARD_API_PATH).then(toBoardData).then((board) => {
      if (!cancelled) setData(board);
    }).catch((error) => {
      if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return /* @__PURE__ */ React2.createElement(BoardView, { data, loadError });
}
function mount(container, props = {}) {
  createRoot(container).render(/* @__PURE__ */ React2.createElement(BoardPage, { ...props }));
}
export {
  BOARD_API_PATH,
  BoardView,
  ERROR_HEADING,
  NO_REPORT_MESSAGE,
  PAGE_COLOURS,
  REPORT_PATH,
  STATUS_COLOURS,
  BoardPage as default,
  mount,
  statusStyle
};

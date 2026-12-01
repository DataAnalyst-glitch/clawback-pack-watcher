// src/board/BoardPage.tsx
import { useAppApi } from "@kirocrew/app-sdk";
import * as React3 from "react";
import { useEffect as useEffect2, useState } from "react";
import { createRoot } from "react-dom/client";

// src/board/boardView.tsx
import * as React2 from "react";

// src/board/crewSdk.ts
import * as React from "react";
import * as sdk from "@kirocrew/app-sdk";
import * as sdkUi from "@kirocrew/app-sdk/ui";
var MIN_SDK_LEVEL = 1;
function read(get) {
  try {
    return get();
  } catch {
    return void 0;
  }
}
function sdkLevel() {
  const level = read(() => sdk.APP_SDK_LEVEL);
  return typeof level === "number" ? level : void 0;
}
function sdkEnabled() {
  const level = sdkLevel();
  return level !== void 0 && level >= MIN_SDK_LEVEL;
}
function modeFrom(theme) {
  const mode = typeof theme === "object" && theme !== null ? theme.mode : void 0;
  return mode === "dark" || mode === "light" ? mode : "auto";
}
function useThemeMode() {
  const useTheme2 = sdkEnabled() ? read(() => sdk.useTheme) : void 0;
  if (typeof useTheme2 !== "function") return "auto";
  return modeFrom(useTheme2());
}
function useNavBadgeCount(count) {
  const useNavBadge2 = sdkEnabled() ? read(() => sdk.useNavBadge) : void 0;
  const setBadge = typeof useNavBadge2 === "function" ? useNavBadge2() : void 0;
  React.useEffect(() => {
    if (setBadge !== void 0) setBadge(count);
  }, [count]);
}
function component(value) {
  return typeof value === "function" || typeof value === "object" && value !== null ? value : void 0;
}
function sdkUiParts() {
  if (!sdkEnabled()) return void 0;
  return {
    StatCard: component(read(() => sdkUi.StatCard)),
    Badge: component(read(() => sdkUi.Badge)),
    EmptyState: component(read(() => sdkUi.EmptyState))
  };
}
function scrollToId(id) {
  const g = globalThis;
  const target = g.document?.getElementById(id) ?? null;
  if (target === null) return false;
  const reduce = g.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  target.focus({ preventScroll: true });
  return true;
}

// src/board/boardView.tsx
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
var DARK_PAGE_COLOURS = { color: "#f3e8ff", background: "#130b1f" };
var GREEN_DARK = { color: "#bbf7d0", background: "#14532d" };
var RED_DARK = { color: "#fecaca", background: "#7f1d1d" };
var AMBER_DARK = { color: "#fde68a", background: "#78350f" };
var NEUTRAL_DARK = { color: "#e5e7eb", background: "#374151" };
var BAR_SCALE_DAYS = 90;
function statusClass(label) {
  switch (label) {
    case "fresh":
    case "OK":
      return "st-green";
    case "STALE":
    case "BROKEN":
    case "UNREACHABLE":
      return "st-red";
    case "REDIRECT":
      return "st-amber";
    default:
      return "st-neutral";
  }
}
function lanternState(result) {
  if (result === "OK") return "lit";
  if (result === "REDIRECT") return "flicker";
  if (result === "UNREACHABLE" || result === "BROKEN") return "out";
  return void 0;
}
var LANTERN_WORDS = { lit: "lit", flicker: "flickering", out: "out" };
function barPercent(daysOld) {
  if (!Number.isFinite(daysOld) || daysOld <= 0) return 0;
  return Math.min(100, Math.round(daysOld / BAR_SCALE_DAYS * 100));
}
function swatch(selector, pair) {
  return `${selector}{color:${pair.color};background:${pair.background}}`;
}
var MAX_CONTENT_WIDTH = 1100;
var DARK_VARS = `--bg:${DARK_PAGE_COLOURS.background};--fg:${DARK_PAGE_COLOURS.color};--card:#22143a;--line:#4c3570;--muted:#cdbfe3;--accent:#c4b5fd;--track:#3b2a55;--barfill:#a78bfa;--barstale:#f87171;--flick:#fb923c;--snip:#170d29;--lit-dot:#fbbf24`;
function buildCss() {
  const names = ["green", "red", "amber", "neutral"];
  const light = [GREEN, RED, AMBER, NEUTRAL];
  const dark = [GREEN_DARK, RED_DARK, AMBER_DARK, NEUTRAL_DARK];
  const both = (prefix) => [
    ...names.map((n, i) => swatch(`.fb ${prefix}${n}`, light[i])),
    ...names.map((n, i) => swatch(`.fb[data-theme=dark] ${prefix}${n}`, dark[i])),
    `@media (prefers-color-scheme: dark){${names.map((n, i) => swatch(`.fb[data-theme=auto] ${prefix}${n}`, dark[i])).join("")}}`
  ];
  const motion = "@media (prefers-reduced-motion: no-preference){.fb .lan-flicker .lt-flame,.fb .lan-flicker .lt-glow{animation:fb-flicker 1.7s infinite}.fb .lantern svg{animation:fb-sway 6s ease-in-out infinite;transform-origin:50% 0}.fb .lantern:nth-child(2n) svg{animation-duration:7.5s}.fb .star{animation:fb-twinkle 4s ease-in-out infinite}}";
  return [
    `.fb{--bg:${PAGE_COLOURS.background};--fg:${PAGE_COLOURS.color};--card:#f5f3ff;--line:#c4b5d9;--muted:#4b5563;--accent:#6d28d9;--track:#e5e7eb;--barfill:#6d28d9;--barstale:#b91c1c;--flick:#c2410c;--snip:#ede9fe;--lit-dot:#d97706;`,
    `color:var(--fg);background:var(--bg);padding:16px;font-family:system-ui,sans-serif;line-height:1.45}`,
    `.fb[data-theme=dark]{${DARK_VARS}}`,
    `@media (prefers-color-scheme: dark){.fb[data-theme=auto]{${DARK_VARS}}}`,
    ...both("st-"),
    ...both("c-"),
    `.fb .wrap{max-width:${MAX_CONTENT_WIDTH}px;margin:0 auto}`,
    `.fb h2{margin:0 0 8px;font-size:1.15rem}`,
    `.fb h3{margin:16px 0 8px;font-size:1rem}`,
    `.fb a{color:var(--accent)}`,
    `.fb .st{padding:0 6px;border-radius:4px;font-weight:600;white-space:nowrap}`,
    `.fb .hero{--hfg:#f3e8ff;--muted:#d8c9ee;--body:#2a1b44;--line:#8b6fc0;--lit:#fbbf24;--flick:#fb923c;--track:#3b2a55;--string:#a78bfa;position:relative;overflow:hidden;border-radius:14px;padding:22px 20px 18px;margin:0 0 16px;color:var(--hfg);background:linear-gradient(180deg,#0b0618 0%,#1d0f3a 60%,#3a1a5c 100%)}`,
    `.fb .sky{position:absolute;left:0;top:0;width:100%;height:100%}`,
    `.fb .star{fill:#f3e8ff}`,
    `.fb .moon{fill:#fde68a}`,
    `.fb .moon-cut{fill:#150a2b}`,
    `.fb .hero-text{position:relative}`,
    `.fb .hero h1{margin:0;font-size:2rem;letter-spacing:.02em}`,
    `.fb .hero .tag{margin:2px 0 16px;color:var(--muted)}`,
    `.fb .lanterns{position:relative;display:flex;justify-content:safe center;flex-wrap:nowrap;overflow-x:auto;gap:18px;list-style:none;margin:0;padding:0 4px 8px;border-top:3px solid var(--string)}`,
    `.fb .lantern{flex:none;display:flex;flex-direction:column;align-items:center;width:124px;text-align:center;font-size:.85rem}`,
    `.fb .cord{display:block;width:2px;height:20px;background:var(--string)}`,
    `.fb .lantern svg{display:block;margin:0 auto;width:80px;height:107px}`,
    `.fb .lan-lit svg{filter:drop-shadow(0 0 12px var(--lit))}`,
    `.fb .lan-flicker svg{filter:drop-shadow(0 0 7px var(--flick))}`,
    `.fb .lantern .word{font-weight:700;margin-top:4px}`,
    `.fb .lantern .host{display:block;color:var(--muted);word-break:break-all}`,
    `.fb .hero a{color:var(--hfg)}`,
    `.fb .lan-go{display:block;color:inherit;text-decoration:none;border-radius:10px}`,
    `.fb .lan-go:hover,.fb .lan-go:focus-visible{outline:2px solid var(--string);outline-offset:2px}`,
    `.fb .nl-card:focus,.fb tr:focus{outline:2px solid var(--accent);outline-offset:2px}`,
    `.fb .sdk-card{align-items:center}`,
    `.fb .lt-frame{fill:none;stroke:var(--line);stroke-width:2;stroke-linecap:round}`,
    `.fb .lt-metal{fill:var(--line)}`,
    `.fb .lt-body{fill:var(--body);stroke:var(--line);stroke-width:2}`,
    `.fb .lt-glow{fill:var(--lit);opacity:.3}`,
    `.fb .lt-halo{fill:var(--lit);opacity:.14}`,
    `.fb .lt-flame{fill:var(--lit)}`,
    `.fb .lan-flicker .lt-glow,.fb .lan-flicker .lt-halo,.fb .lan-flicker .lt-flame{fill:var(--flick)}`,
    `.fb .lan-flicker .lt-flame{opacity:.65}`,
    `.fb .lan-out .lt-body{fill:var(--track)}`,
    `.fb .lt-x{fill:none;stroke:var(--muted);stroke-width:3;stroke-linecap:round}`,
    motion,
    `@keyframes fb-flicker{0%{opacity:1}12%{opacity:.35}27%{opacity:.9}41%{opacity:.25}58%{opacity:.8}76%{opacity:.4}100%{opacity:1}}`,
    `@keyframes fb-sway{0%{transform:rotate(-2deg)}50%{transform:rotate(2deg)}100%{transform:rotate(-2deg)}}`,
    `@keyframes fb-twinkle{0%{opacity:1}50%{opacity:.35}100%{opacity:1}}`,
    `.fb .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:0 0 20px}`,
    `.fb .card{display:flex;align-items:center;gap:12px;border-radius:10px;padding:12px 14px}`,
    `.fb .ico{flex:none;width:34px;height:34px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}`,
    `.fb .card .num{font-size:1.9rem;font-weight:700;line-height:1.1}`,
    `.fb .card .cap{font-size:.9rem}`,
    `.fb .panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:0 0 20px}`,
    `.fb .needs{margin:0}`,
    `.fb .nl-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin-top:8px}`,
    `.fb .nl-card{background:var(--bg);border:1px solid var(--line);border-left-width:6px;border-radius:10px;padding:10px 12px;min-width:0}`,
    `.fb .nl-flicker{border-left-color:var(--flick)}`,
    `.fb .nl-out{border-left-color:var(--barstale)}`,
    `.fb .nl-url{margin:6px 0 0;word-break:break-all;font-weight:600}`,
    `.fb .nl-note{margin:6px 0 0}`,
    `.fb .fix{margin-top:10px;border:1px dashed var(--accent);border-radius:8px;padding:8px 10px}`,
    `.fb .fix h4{margin:0 0 6px;font-size:.95rem}`,
    `.fb .fix code{word-break:break-all}`,
    `.fb .fix .row{margin:4px 0}`,
    `.fb .snippet{margin:6px 0;padding:8px 10px;border-radius:6px;background:var(--snip);border:1px solid var(--line);overflow-x:auto;user-select:all;font-size:.82rem;white-space:pre}`,
    `.fb .owner{margin:6px 0 0;font-weight:600;color:var(--accent)}`,
    `.fb .meta{margin:0 0 20px;color:var(--muted)}`,
    `.fb .timeline{list-style:none;margin:8px 0 0;padding:0 0 0 14px;border-left:3px solid var(--line)}`,
    `.fb .tl-item{position:relative;margin:0 0 12px;padding:0 0 0 14px}`,
    `.fb .tl-dot{position:absolute;left:-23px;top:5px;width:13px;height:13px;border-radius:50%;background:var(--accent);border:2px solid var(--bg)}`,
    `.fb .tl-item-latest .tl-dot{background:var(--lit-dot)}`,
    `.fb .tl-date{font-weight:700}`,
    `.fb .tl-file{margin-left:8px;color:var(--muted);font-size:.85rem;word-break:break-all}`,
    `.fb .tl-counts{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;font-size:.85rem}`,
    `.fb .tl-counts span{border:1px solid var(--line);border-radius:999px;padding:0 10px;background:var(--bg)}`,
    `.fb .tl-note{margin:4px 0 0;color:var(--muted);font-size:.85rem}`,
    `.fb .built{margin:24px 0 0;border-radius:12px;padding:12px 16px;border:1px solid var(--line);background:var(--card)}`,
    `.fb .built h2{margin:0 0 8px;font-size:1rem}`,
    `.fb .built ul{display:flex;flex-wrap:wrap;gap:8px;list-style:none;margin:0;padding:0}`,
    `.fb .built li a{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:2px 12px;background:var(--bg);text-decoration:none;font-size:.9rem}`,
    `.fb .built li a:hover,.fb .built li a:focus{text-decoration:underline;border-color:var(--accent)}`,
    `.fb .scroll{overflow-x:auto}`,
    `.fb table{border-collapse:collapse;width:100%}`,
    `.fb th,.fb td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}`,
    `.fb th{font-size:.85rem;color:var(--muted)}`,
    `.fb td.url{word-break:break-all}`,
    `.fb .bar{display:inline-block;vertical-align:middle;width:96px;height:8px;margin-left:8px;border-radius:4px;background:var(--track);overflow:hidden}`,
    `.fb .bar-fill{display:block;height:100%;background:var(--barfill)}`,
    `.fb .bar-stale{background:var(--barstale)}`,
    `.fb .chips{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px;list-style:none;margin:0;padding:0}`,
    `.fb .chip{border:1px solid var(--line);border-radius:999px;padding:2px 12px;background:var(--bg);word-break:break-all;font-size:.85rem}`,
    `.fb .chip-note{margin:0 0 8px;color:var(--muted)}`
  ].join("\n");
}
var BOARD_CSS = buildCss();
function StatusLabel({ label }) {
  const style = statusStyle(label);
  return /* @__PURE__ */ React2.createElement("span", { "data-status": style.label, className: `st ${statusClass(style.label)}` }, style.label);
}
function hostOf(url) {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url);
  return match !== null && match[1] !== void 0 && match[1] !== "" ? match[1] : url;
}
function originOf(url) {
  const match = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)/i.exec(url);
  return match === null ? void 0 : match[1];
}
function draftRedirectFix(row) {
  const base = { oldUrl: row.url, usedBy: row.usedBy };
  const raw = (row.locationDisplay ?? "").trim().replace(/^`([\s\S]*)`$/, "$1").replace(/\\\|/g, "|");
  const origin = originOf(row.url);
  let newUrl;
  if (raw === "" || raw === "-" || raw.startsWith("(") || /\s/.test(raw)) newUrl = void 0;
  else if (/^https?:\/\/[^/?#\s]+/i.test(raw)) newUrl = raw;
  else if (raw.startsWith("//")) newUrl = origin === void 0 ? void 0 : `${origin.slice(0, origin.indexOf(":") + 1)}${raw}`;
  else if (raw.startsWith("/")) newUrl = origin === void 0 ? void 0 : `${origin}${raw}`;
  if (newUrl === void 0) return { ...base, newUrl, snippet: void 0 };
  const snippet = JSON.stringify({ replace: { from: row.url, to: newUrl }, fields: row.usedBy }, null, 2);
  return { ...base, newUrl, snippet };
}
var OWNER_DECIDES_TEXT = "Owner decides \xB7 this board never edits the pack";
var CHECK_BY_HAND_TEXT = "Check by hand, keep the old link until confirmed";
function isLinkable(url) {
  return /^https?:\/\/[^\s/?#]+[^\s]*$/i.test(url);
}
function UrlLink({ url, text, className }) {
  const shown = text ?? url;
  if (!isLinkable(url)) return className === void 0 ? /* @__PURE__ */ React2.createElement(React2.Fragment, null, shown) : /* @__PURE__ */ React2.createElement("span", { className }, shown);
  return /* @__PURE__ */ React2.createElement("a", { ...className === void 0 ? {} : { className }, href: url, target: "_blank", rel: "noopener noreferrer" }, shown);
}
function rowDomId(index) {
  return `pw-link-${index}`;
}
function needDomId(index) {
  return `pw-need-${index}`;
}
function Lantern({ url, result, index }) {
  const state = lanternState(result);
  if (state === void 0) return null;
  const word = LANTERN_WORDS[state];
  const text = `${result}, lantern ${word}: ${url}`;
  const target = state === "lit" ? rowDomId(index) : needDomId(index);
  return /* @__PURE__ */ React2.createElement("li", { className: `lantern lan-${state}`, "data-lantern": state }, /* @__PURE__ */ React2.createElement("span", { className: "cord", "aria-hidden": "true" }), /* @__PURE__ */ React2.createElement(
    "a",
    {
      className: "lan-go",
      href: `#${target}`,
      title: "Show details",
      onClick: (event) => {
        if (scrollToId(target)) event.preventDefault();
      }
    },
    /* @__PURE__ */ React2.createElement("div", { role: "img", "aria-label": text }, /* @__PURE__ */ React2.createElement("svg", { viewBox: "0 0 48 64", focusable: "false", "aria-hidden": "true" }, state === "out" ? null : /* @__PURE__ */ React2.createElement("circle", { className: "lt-halo", cx: "24", cy: "32", r: "30" }), state === "out" ? null : /* @__PURE__ */ React2.createElement("circle", { className: "lt-glow", cx: "24", cy: "32", r: "22" }), /* @__PURE__ */ React2.createElement("path", { className: "lt-frame", d: "M16 13 C16 1 32 1 32 13" }), /* @__PURE__ */ React2.createElement("rect", { className: "lt-metal", x: "13", y: "12", width: "22", height: "5", rx: "2" }), /* @__PURE__ */ React2.createElement("rect", { className: "lt-body", x: "12", y: "17", width: "24", height: "30", rx: "6" }), state === "out" ? /* @__PURE__ */ React2.createElement("path", { className: "lt-x", d: "M19 27 L29 37 M29 27 L19 37" }) : /* @__PURE__ */ React2.createElement("path", { className: "lt-flame", d: "M24 23 C31 31 31 38 24 42 C17 38 17 31 24 23 Z" }), /* @__PURE__ */ React2.createElement("rect", { className: "lt-metal", x: "15", y: "47", width: "18", height: "5", rx: "2" })), /* @__PURE__ */ React2.createElement("div", { className: "word" }, result))
  ), /* @__PURE__ */ React2.createElement(UrlLink, { url, text: hostOf(url), className: "host" }));
}
function Lanterns({ links }) {
  if (links.status !== "ok" || !("rows" in links)) return null;
  const lit = links.rows.map((row, index) => ({ row, index })).filter(({ row }) => lanternState(row.result) !== void 0);
  if (lit.length === 0) return null;
  return /* @__PURE__ */ React2.createElement("ul", { className: "lanterns", "aria-label": "One lantern per checked link, hung from one string" }, lit.map(({ row, index }) => /* @__PURE__ */ React2.createElement(Lantern, { key: index, url: row.url, result: row.result, index })));
}
var STARS = [
  [40, 30, 1.6],
  [120, 80, 1.2],
  [210, 28, 1.8],
  [300, 70, 1.2],
  [390, 36, 1.4],
  [470, 90, 1.2],
  [560, 24, 1.8],
  [640, 66, 1.2],
  [730, 34, 1.6],
  [820, 84, 1.2],
  [900, 26, 1.8],
  [980, 62, 1.2],
  [1050, 40, 1.6],
  [180, 140, 1.2],
  [520, 150, 1.4],
  [760, 140, 1.2],
  [1010, 130, 1.4]
];
function Sky() {
  return /* @__PURE__ */ React2.createElement("svg", { className: "sky", viewBox: "0 0 1100 200", preserveAspectRatio: "xMidYMid slice", focusable: "false", "aria-hidden": "true" }, STARS.map(([x, y, r], index) => /* @__PURE__ */ React2.createElement("circle", { key: index, className: "star", cx: x, cy: y, r, style: { animationDelay: `${index % 5 * 0.7}s` } })), /* @__PURE__ */ React2.createElement("circle", { className: "moon", cx: "1000", cy: "60", r: "26" }), /* @__PURE__ */ React2.createElement("circle", { className: "moon-cut", cx: "1012", cy: "52", r: "23" }));
}
function Icon({ kind }) {
  return /* @__PURE__ */ React2.createElement("svg", { className: "ico", viewBox: "0 0 24 24", focusable: "false", "aria-hidden": "true" }, kind === "fresh" ? /* @__PURE__ */ React2.createElement("path", { d: "M12 21 V11 M12 13 C12 8 8 7 4 8 C4 12 8 14 12 13 M12 15 C12 11 15 9 20 10 C20 14 16 16 12 15" }) : kind === "ok" ? /* @__PURE__ */ React2.createElement(React2.Fragment, null, /* @__PURE__ */ React2.createElement("circle", { cx: "12", cy: "12", r: "9" }), /* @__PURE__ */ React2.createElement("path", { d: "M7.5 12.5 L10.5 15.5 L16.5 9" })) : kind === "redirect" ? /* @__PURE__ */ React2.createElement("path", { d: "M4 12 H19 M14 6 L20 12 L14 18" }) : /* @__PURE__ */ React2.createElement(React2.Fragment, null, /* @__PURE__ */ React2.createElement("circle", { cx: "12", cy: "12", r: "9" }), /* @__PURE__ */ React2.createElement("path", { d: "M8.5 8.5 L15.5 15.5 M15.5 8.5 L8.5 15.5" })));
}
function Card({
  value,
  caption,
  tone,
  icon,
  note
}) {
  const StatCard2 = sdkUiParts()?.StatCard;
  if (StatCard2 !== void 0) {
    return /* @__PURE__ */ React2.createElement("div", { className: `card sdk-card c-${tone}`, "data-sdk": "StatCard" }, /* @__PURE__ */ React2.createElement(Icon, { kind: icon }), /* @__PURE__ */ React2.createElement(StatCard2, { label: caption, value, accent: tone !== "green" }), note === void 0 ? null : /* @__PURE__ */ React2.createElement("div", { className: "cap" }, note));
  }
  return /* @__PURE__ */ React2.createElement("div", { className: `card c-${tone}` }, /* @__PURE__ */ React2.createElement(Icon, { kind: icon }), /* @__PURE__ */ React2.createElement("div", null, /* @__PURE__ */ React2.createElement("div", { className: "num" }, value), /* @__PURE__ */ React2.createElement("div", { className: "cap" }, caption), note === void 0 ? null : /* @__PURE__ */ React2.createElement("div", { className: "cap" }, note)));
}
function SummaryCards({ freshness, links }) {
  const fresh = freshness.status === "ok" && "rows" in freshness ? `${freshness.totalCount - freshness.staleCount}/${freshness.totalCount}` : "n/a";
  const counts = links.status === "ok" && "rows" in links ? links.counts : void 0;
  const num = (n) => n === void 0 ? "n/a" : String(n);
  return /* @__PURE__ */ React2.createElement("div", { className: "cards" }, /* @__PURE__ */ React2.createElement(Card, { value: fresh, caption: "sources fresh", tone: "green", icon: "fresh" }), /* @__PURE__ */ React2.createElement(Card, { value: num(counts?.OK), caption: "links OK", tone: "green", icon: "ok" }), /* @__PURE__ */ React2.createElement(Card, { value: num(counts?.REDIRECT), caption: "redirect", tone: "amber", icon: "redirect" }), /* @__PURE__ */ React2.createElement(
    Card,
    {
      value: num(counts?.UNREACHABLE),
      caption: "unreachable",
      tone: "red",
      icon: "unreachable",
      note: counts !== void 0 && counts.BROKEN > 0 ? `plus ${counts.BROKEN} broken` : void 0
    }
  ));
}
function RedirectFix({ row }) {
  const fix = draftRedirectFix(row);
  return /* @__PURE__ */ React2.createElement("div", { className: "fix" }, /* @__PURE__ */ React2.createElement("h4", null, "Drafted fix"), /* @__PURE__ */ React2.createElement("p", { className: "row" }, /* @__PURE__ */ React2.createElement("code", null, /* @__PURE__ */ React2.createElement(UrlLink, { url: fix.oldUrl })), " ", "\u2192", " ", fix.newUrl === void 0 ? /* @__PURE__ */ React2.createElement("em", null, "no new URL drafted") : /* @__PURE__ */ React2.createElement("code", null, /* @__PURE__ */ React2.createElement(UrlLink, { url: fix.newUrl }))), fix.newUrl === void 0 ? /* @__PURE__ */ React2.createElement("p", { className: "row" }, "The Location value (", row.locationDisplay ?? "-", ") cannot be turned into a URL, so check it by hand.") : null, /* @__PURE__ */ React2.createElement("p", { className: "row" }, "Used by: ", fix.usedBy.length === 0 ? "none listed" : fix.usedBy.join(", ")), fix.snippet === void 0 ? null : /* @__PURE__ */ React2.createElement("pre", { className: "snippet", tabIndex: 0, "aria-label": "Drafted fix as JSON, select to copy" }, fix.snippet), /* @__PURE__ */ React2.createElement("p", { className: "owner" }, OWNER_DECIDES_TEXT));
}
function NeedsCard({ row, index }) {
  const state = lanternState(row.result);
  const tone = state === "flicker" ? "amber" : state === "out" ? "red" : "neutral";
  return /* @__PURE__ */ React2.createElement("article", { id: needDomId(index), tabIndex: -1, className: `nl-card${state === void 0 ? "" : ` nl-${state}`}`, "data-needs": row.result }, /* @__PURE__ */ React2.createElement("span", { className: `st c-${tone}` }, row.result), " HTTP ", row.httpStatus, /* @__PURE__ */ React2.createElement("p", { className: "nl-url" }, /* @__PURE__ */ React2.createElement(UrlLink, { url: row.url })), row.result === "REDIRECT" ? /* @__PURE__ */ React2.createElement(RedirectFix, { row }) : null, state === "out" ? /* @__PURE__ */ React2.createElement("p", { className: "nl-note" }, CHECK_BY_HAND_TEXT) : null);
}
function nonOkCount(data) {
  if (data === null || data.state !== "ok") return 0;
  const links = data.links;
  if (links.status !== "ok" || !("rows" in links)) return 0;
  return links.rows.filter((row) => row.result !== "OK").length;
}
function NeedsALook({ links }) {
  if (links.status !== "ok" || !("rows" in links)) {
    return /* @__PURE__ */ React2.createElement("section", { className: "panel" }, /* @__PURE__ */ React2.createElement("h2", null, "Needs a look"), /* @__PURE__ */ React2.createElement("p", { className: "needs" }, "Needs a look: link results are not available."));
  }
  const bad = links.rows.map((row, index) => ({ row, index })).filter(({ row }) => row.result !== "OK");
  if (bad.length === 0) {
    const EmptyState2 = sdkUiParts()?.EmptyState;
    return /* @__PURE__ */ React2.createElement("section", { className: "panel" }, /* @__PURE__ */ React2.createElement("h2", null, "Needs a look"), EmptyState2 === void 0 ? /* @__PURE__ */ React2.createElement("p", { className: "needs" }, "Needs a look: nothing, every checked link is OK.") : /* @__PURE__ */ React2.createElement(EmptyState2, { icon: /* @__PURE__ */ React2.createElement(Icon, { kind: "ok" }), title: "Nothing needs a look", subtitle: "Every checked link is OK." }));
  }
  return /* @__PURE__ */ React2.createElement("section", { className: "panel" }, /* @__PURE__ */ React2.createElement("h2", null, "Needs a look"), /* @__PURE__ */ React2.createElement("div", { className: "nl-list" }, bad.map(({ row, index }) => /* @__PURE__ */ React2.createElement(NeedsCard, { key: index, row, index }))));
}
function DaysOld({ days, status }) {
  return /* @__PURE__ */ React2.createElement(React2.Fragment, null, String(days), /* @__PURE__ */ React2.createElement("span", { className: "bar", "aria-hidden": "true", "data-bar": barPercent(days) }, /* @__PURE__ */ React2.createElement("span", { className: `bar-fill${status === "STALE" ? " bar-stale" : ""}`, style: { width: `${barPercent(days)}%` } })));
}
function FreshnessBlock({ section }) {
  if (section.status !== "ok" || !("rows" in section)) {
    return /* @__PURE__ */ React2.createElement(SectionProblem, { title: "Freshness", status: section.status, message: "message" in section ? section.message : "" });
  }
  return /* @__PURE__ */ React2.createElement("section", { className: "panel" }, /* @__PURE__ */ React2.createElement("h2", null, "Freshness"), /* @__PURE__ */ React2.createElement("p", null, section.staleCount, " of ", section.totalCount, " sources are STALE"), /* @__PURE__ */ React2.createElement("p", null, "Data as of ", section.asOfDate, ", country ", section.country), /* @__PURE__ */ React2.createElement("div", { className: "scroll" }, /* @__PURE__ */ React2.createElement("table", null, /* @__PURE__ */ React2.createElement("thead", null, /* @__PURE__ */ React2.createElement("tr", null, /* @__PURE__ */ React2.createElement("th", null, "kind"), /* @__PURE__ */ React2.createElement("th", null, "id"), /* @__PURE__ */ React2.createElement("th", null, "asOf"), /* @__PURE__ */ React2.createElement("th", null, "days old"), /* @__PURE__ */ React2.createElement("th", null, "status"))), /* @__PURE__ */ React2.createElement("tbody", null, section.rows.map((row, index) => /* @__PURE__ */ React2.createElement("tr", { key: index }, /* @__PURE__ */ React2.createElement("td", null, row.kind), /* @__PURE__ */ React2.createElement("td", null, row.id), /* @__PURE__ */ React2.createElement("td", null, row.asOf), /* @__PURE__ */ React2.createElement("td", null, row.daysOld === null ? "n/a" : /* @__PURE__ */ React2.createElement(DaysOld, { days: row.daysOld, status: row.status })), /* @__PURE__ */ React2.createElement("td", null, /* @__PURE__ */ React2.createElement(StatusLabel, { label: row.status }))))))));
}
function LinksBlock({ section }) {
  if (section.status !== "ok" || !("rows" in section)) {
    return /* @__PURE__ */ React2.createElement(SectionProblem, { title: "Links", status: section.status, message: "message" in section ? section.message : "" });
  }
  const { counts } = section;
  return /* @__PURE__ */ React2.createElement("section", { className: "panel" }, /* @__PURE__ */ React2.createElement("h2", null, "Links"), /* @__PURE__ */ React2.createElement("p", null, counts.OK, " OK, ", counts.REDIRECT, " REDIRECT, ", counts.BROKEN, " BROKEN, ", counts.UNREACHABLE, " UNREACHABLE,", " ", counts.NOT_FETCHED, " NOT FETCHED, ", counts.noOfficialPage, " no official page"), /* @__PURE__ */ React2.createElement("div", { className: "scroll" }, /* @__PURE__ */ React2.createElement("table", null, /* @__PURE__ */ React2.createElement("thead", null, /* @__PURE__ */ React2.createElement("tr", null, /* @__PURE__ */ React2.createElement("th", null, "URL"), /* @__PURE__ */ React2.createElement("th", null, "HTTP status"), /* @__PURE__ */ React2.createElement("th", null, "result"), /* @__PURE__ */ React2.createElement("th", null, "Location"), /* @__PURE__ */ React2.createElement("th", null, "used by"))), /* @__PURE__ */ React2.createElement("tbody", null, section.rows.map((row, index) => /* @__PURE__ */ React2.createElement("tr", { key: index, id: rowDomId(index), tabIndex: -1 }, /* @__PURE__ */ React2.createElement("td", { className: "url" }, /* @__PURE__ */ React2.createElement(UrlLink, { url: row.url })), /* @__PURE__ */ React2.createElement("td", null, row.httpStatus), /* @__PURE__ */ React2.createElement("td", null, /* @__PURE__ */ React2.createElement(StatusLabel, { label: row.result })), /* @__PURE__ */ React2.createElement("td", null, row.locationDisplay ?? "-"), /* @__PURE__ */ React2.createElement("td", null, row.usedBy.join(", "))))))), /* @__PURE__ */ React2.createElement("h3", null, "No official page"), section.noOfficialPageIds.length === 0 ? /* @__PURE__ */ React2.createElement("p", null, "None.") : /* @__PURE__ */ React2.createElement("ul", { className: "chips" }, section.noOfficialPageIds.map((id, index) => /* @__PURE__ */ React2.createElement("li", { className: "chip", key: index }, id))));
}
function SectionProblem({ title, status, message }) {
  return /* @__PURE__ */ React2.createElement("section", { className: "panel" }, /* @__PURE__ */ React2.createElement("h2", null, title), /* @__PURE__ */ React2.createElement("p", null, /* @__PURE__ */ React2.createElement("strong", null, status)), /* @__PURE__ */ React2.createElement("p", { style: { whiteSpace: "pre-wrap" } }, message));
}
var GITHUB_BASE = "https://github.com/DataAnalyst-glitch/clawback-pack-watcher";
var CREW_STRIP = [
  { label: "agent", text: "pack-watcher-agent", path: "agents/pack-watcher-agent.json", kind: "blob" },
  { label: "skill", text: "pack-watcher-run", path: "skills/pack-watcher-run/SKILL.md", kind: "blob" },
  { label: "cron", text: "Mon 09:00 IST", path: "app.json", kind: "blob" },
  { label: "backend", text: "boardServer", path: "src/board/boardServer.ts", kind: "blob" },
  { label: "this page", text: "BoardPage", path: "src/board/BoardPage.tsx", kind: "blob" },
  { label: "spec", text: "freshness-board", path: ".kiro/specs/freshness-board", kind: "tree" }
];
function stripHref(item) {
  return `${GITHUB_BASE}/${item.kind}/main/${item.path}`;
}
function CrewStrip() {
  return /* @__PURE__ */ React2.createElement("footer", { className: "built" }, /* @__PURE__ */ React2.createElement("h2", null, "Built on Kiro Crew"), /* @__PURE__ */ React2.createElement("ul", null, CREW_STRIP.map((item) => /* @__PURE__ */ React2.createElement("li", { key: item.path }, /* @__PURE__ */ React2.createElement("a", { href: stripHref(item), target: "_blank", rel: "noopener noreferrer" }, item.label, " \xB7 ", item.text)))));
}
var NO_HISTORY_MESSAGE = "No runs yet. The first run is Monday 09:00, this computer's local time.";
function Chip({ children }) {
  const Badge2 = sdkUiParts()?.Badge;
  return Badge2 === void 0 ? /* @__PURE__ */ React2.createElement("span", null, children) : /* @__PURE__ */ React2.createElement(Badge2, null, children);
}
function HistoryItem({ entry, latest, openable }) {
  return /* @__PURE__ */ React2.createElement("li", { className: `tl-item${latest ? " tl-item-latest" : ""}`, "data-history": entry.state }, /* @__PURE__ */ React2.createElement("span", { className: "tl-dot", "aria-hidden": "true" }), /* @__PURE__ */ React2.createElement("span", { className: "tl-date" }, entry.runDate), openable ? /* @__PURE__ */ React2.createElement("a", { className: "tl-file", href: REPORT_PATH, target: "_blank", rel: "noopener noreferrer" }, entry.fileName) : /* @__PURE__ */ React2.createElement("span", { className: "tl-file", title: OLDER_REPORT_TITLE }, entry.fileName), entry.state === "ok" ? /* @__PURE__ */ React2.createElement("div", { className: "tl-counts" }, /* @__PURE__ */ React2.createElement(Chip, null, entry.staleCount === null ? "stale n/a" : `${entry.staleCount} stale`), entry.counts === null ? /* @__PURE__ */ React2.createElement(Chip, null, "links n/a") : /* @__PURE__ */ React2.createElement(React2.Fragment, null, /* @__PURE__ */ React2.createElement(Chip, null, "OK ", entry.counts.OK), /* @__PURE__ */ React2.createElement(Chip, null, "REDIRECT ", entry.counts.REDIRECT), /* @__PURE__ */ React2.createElement(Chip, null, "BROKEN ", entry.counts.BROKEN), /* @__PURE__ */ React2.createElement(Chip, null, "UNREACHABLE ", entry.counts.UNREACHABLE))) : /* @__PURE__ */ React2.createElement("p", { className: "tl-note" }, "Could not be read: ", entry.note ?? "unknown reason"));
}
var OLDER_REPORT_TITLE = "The board serves only the latest report, so this one cannot be opened here";
function HistoryPanel({
  history,
  historyError,
  latestFile
}) {
  const EmptyState2 = sdkUiParts()?.EmptyState;
  let body;
  if (historyError !== void 0) body = /* @__PURE__ */ React2.createElement("p", null, "Run history could not be loaded: ", historyError);
  else if (history === null || history === void 0) body = /* @__PURE__ */ React2.createElement("p", null, "Loading run history");
  else if (history.state === "error") body = /* @__PURE__ */ React2.createElement("p", null, "Run history could not be loaded: ", history.message);
  else if (history.reports.length === 0)
    body = EmptyState2 === void 0 ? /* @__PURE__ */ React2.createElement("p", null, NO_HISTORY_MESSAGE) : /* @__PURE__ */ React2.createElement(EmptyState2, { icon: /* @__PURE__ */ React2.createElement(Icon, { kind: "redirect" }), title: "No runs yet", subtitle: "The first run is Monday 09:00, this computer's local time." });
  else
    body = /* @__PURE__ */ React2.createElement("ol", { className: "timeline", "aria-label": "Run history, newest first" }, history.reports.map((entry, index) => /* @__PURE__ */ React2.createElement(HistoryItem, { key: index, entry, latest: index === 0, openable: latestFile !== void 0 && entry.fileName === latestFile })));
  return /* @__PURE__ */ React2.createElement("section", { className: "panel" }, /* @__PURE__ */ React2.createElement("h2", null, "Run history"), body);
}
var HERO_SUBTITLE = "Pack Watcher \xB7 India pack \xB7 read-only";
function BoardView({ data, loadError, history, historyError }) {
  const mode = useThemeMode();
  useNavBadgeCount(nonOkCount(data));
  return /* @__PURE__ */ React2.createElement("main", { className: "fb", "data-theme": mode }, /* @__PURE__ */ React2.createElement("style", null, BOARD_CSS), /* @__PURE__ */ React2.createElement("div", { className: "wrap" }, /* @__PURE__ */ React2.createElement("header", { className: "hero" }, /* @__PURE__ */ React2.createElement(Sky, null), /* @__PURE__ */ React2.createElement("div", { className: "hero-text" }, /* @__PURE__ */ React2.createElement("h1", null, "Freshness board"), /* @__PURE__ */ React2.createElement("p", { className: "tag" }, HERO_SUBTITLE)), data !== null && data.state === "ok" && loadError === void 0 ? /* @__PURE__ */ React2.createElement(Lanterns, { links: data.links }) : null), /* @__PURE__ */ React2.createElement(BoardBody, { data, loadError, history, historyError }), /* @__PURE__ */ React2.createElement(CrewStrip, null)));
}
var NEXT_RUN_TEXT = "Mon 09:00 IST (from app.json cron)";
function BoardBody({ data, loadError, history, historyError }) {
  if (loadError !== void 0) return /* @__PURE__ */ React2.createElement("p", null, "Board data could not be loaded: ", loadError);
  if (data === null) return /* @__PURE__ */ React2.createElement("p", null, "Loading");
  if (data.state === "no-report") {
    return /* @__PURE__ */ React2.createElement(React2.Fragment, null, /* @__PURE__ */ React2.createElement("p", null, NO_REPORT_MESSAGE), /* @__PURE__ */ React2.createElement(HistoryPanel, { history, historyError, latestFile: void 0 }));
  }
  if (data.state === "error") {
    return /* @__PURE__ */ React2.createElement("section", { className: "panel" }, /* @__PURE__ */ React2.createElement("h2", null, ERROR_HEADING), data.fileName === void 0 ? null : /* @__PURE__ */ React2.createElement("p", null, "File: ", data.fileName), data.reportDirectory === void 0 ? null : /* @__PURE__ */ React2.createElement("p", null, "Directory: ", data.reportDirectory), /* @__PURE__ */ React2.createElement("p", { style: { whiteSpace: "pre-wrap" } }, data.message));
  }
  return /* @__PURE__ */ React2.createElement(React2.Fragment, null, /* @__PURE__ */ React2.createElement(SummaryCards, { freshness: data.freshness, links: data.links }), /* @__PURE__ */ React2.createElement(HistoryPanel, { history, historyError, latestFile: data.fileName }), /* @__PURE__ */ React2.createElement(NeedsALook, { links: data.links }), /* @__PURE__ */ React2.createElement("p", { className: "meta" }, "Last run ", data.runDate, " \xB7 next run ", NEXT_RUN_TEXT, " \xB7 read-only"), /* @__PURE__ */ React2.createElement("p", { className: "meta" }, "Generated: ", data.generatedAt, " \xB7 Report: ", /* @__PURE__ */ React2.createElement("a", { href: REPORT_PATH }, data.fileName)), /* @__PURE__ */ React2.createElement(FreshnessBlock, { section: data.freshness }), /* @__PURE__ */ React2.createElement(LinksBlock, { section: data.links }));
}

// src/board/BoardPage.tsx
var BOARD_API_PATH = "/apps/clawback-pack-watcher/api/board";
var HISTORY_API_PATH = "/apps/clawback-pack-watcher/api/board/history";
async function toJson(value) {
  const maybe = value;
  if (maybe !== null && typeof maybe === "object" && typeof maybe.json === "function") {
    return await maybe.json.call(maybe);
  }
  return value;
}
function BoardPage(_props = {}) {
  const api = useAppApi();
  const [data, setData] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState(void 0);
  const [loadError, setLoadError] = useState(void 0);
  useEffect2(() => {
    let cancelled = false;
    api.get(BOARD_API_PATH).then((value) => toJson(value)).then((board) => {
      if (!cancelled) setData(board);
    }).catch((error) => {
      if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
    });
    api.get(HISTORY_API_PATH).then((value) => toJson(value)).then((list) => {
      if (!cancelled) setHistory(list);
    }).catch((error) => {
      if (!cancelled) setHistoryError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return /* @__PURE__ */ React3.createElement(BoardView, { data, loadError, history, historyError });
}
function mount(container, props = {}) {
  createRoot(container).render(/* @__PURE__ */ React3.createElement(BoardPage, { ...props }));
}
export {
  BOARD_API_PATH,
  BoardView,
  CREW_STRIP,
  ERROR_HEADING,
  HISTORY_API_PATH,
  NO_HISTORY_MESSAGE,
  NO_REPORT_MESSAGE,
  PAGE_COLOURS,
  REPORT_PATH,
  STATUS_COLOURS,
  BoardPage as default,
  mount,
  statusStyle
};

// The page bundle uses the classic JSX transform, so React must be in scope.
import * as React from "react";
import { scrollToId, sdkUiParts, useNavBadgeCount, useThemeMode, type ThemeMode } from "./crewSdk";
import type { BoardData, BoardFreshnessRow, BoardLinkRow, FreshnessSection, HistoryData, HistoryEntry, LinksSection } from "./types";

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

/** Page text and background (light theme). */
export const PAGE_COLOURS = { color: "#111827", background: "#ffffff" };
/** Page text and background when the viewer prefers a dark colour scheme. */
export const DARK_PAGE_COLOURS = { color: "#f3e8ff", background: "#130b1f" };

const GREEN_DARK = { color: "#bbf7d0", background: "#14532d" };
const RED_DARK = { color: "#fecaca", background: "#7f1d1d" };
const AMBER_DARK = { color: "#fde68a", background: "#78350f" };
const NEUTRAL_DARK = { color: "#e5e7eb", background: "#374151" };
/** Dark-theme pairs for the same labels as STATUS_COLOURS. */
export const DARK_STATUS_COLOURS: Record<string, { color: string; background: string }> = {
  fresh: GREEN_DARK,
  OK: GREEN_DARK,
  STALE: RED_DARK,
  BROKEN: RED_DARK,
  UNREACHABLE: RED_DARK,
  REDIRECT: AMBER_DARK,
  "NOT FETCHED": NEUTRAL_DARK,
};

/** The days-old bar runs from 0 to this many days. It is a drawing scale only. Fresh or STALE is copied from the Report. */
export const BAR_SCALE_DAYS = 90;

/** CSS class for a status label. */
function statusClass(label: string): string {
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

/** Lantern state for a link result, or undefined when the link was not checked. */
export function lanternState(result: string): "lit" | "flicker" | "out" | undefined {
  if (result === "OK") return "lit";
  if (result === "REDIRECT") return "flicker";
  if (result === "UNREACHABLE" || result === "BROKEN") return "out";
  return undefined;
}

const LANTERN_WORDS = { lit: "lit", flicker: "flickering", out: "out" } as const;

/** Bar width in percent for a days-old value, 0 to 100. */
export function barPercent(daysOld: number): number {
  if (!Number.isFinite(daysOld) || daysOld <= 0) return 0;
  return Math.min(100, Math.round((daysOld / BAR_SCALE_DAYS) * 100));
}

function swatch(selector: string, pair: { color: string; background: string }): string {
  return `${selector}{color:${pair.color};background:${pair.background}}`;
}

/** Widest the page content gets, in pixels. */
export const MAX_CONTENT_WIDTH = 1100;

/** The colours that change in dark mode. */
const DARK_VARS =
  `--bg:${DARK_PAGE_COLOURS.background};--fg:${DARK_PAGE_COLOURS.color};--card:#22143a;--line:#4c3570;--muted:#cdbfe3;--accent:#c4b5fd;--track:#3b2a55;--barfill:#a78bfa;--barstale:#f87171;--flick:#fb923c;--snip:#170d29;--lit-dot:#fbbf24`;

function buildCss(): string {
  const names = ["green", "red", "amber", "neutral"];
  const light = [GREEN, RED, AMBER, NEUTRAL];
  const dark = [GREEN_DARK, RED_DARK, AMBER_DARK, NEUTRAL_DARK];
  // data-theme is "dark" or "light" when Crew says so, and "auto" when the page follows the browser.
  const both = (prefix: string): string[] => [
    ...names.map((n, i) => swatch(`.fb ${prefix}${n}`, light[i] as typeof GREEN)),
    ...names.map((n, i) => swatch(`.fb[data-theme=dark] ${prefix}${n}`, dark[i] as typeof GREEN)),
    `@media (prefers-color-scheme: dark){${names.map((n, i) => swatch(`.fb[data-theme=auto] ${prefix}${n}`, dark[i] as typeof GREEN)).join("")}}`,
  ];  // Motion lives on one line, so a test can check that nothing animates outside this media query.
  const motion =
    "@media (prefers-reduced-motion: no-preference){.fb .lan-flicker .lt-flame,.fb .lan-flicker .lt-glow{animation:fb-flicker 1.7s infinite}.fb .lantern svg{animation:fb-sway 6s ease-in-out infinite;transform-origin:50% 0}.fb .lantern:nth-child(2n) svg{animation-duration:7.5s}.fb .star{animation:fb-twinkle 4s ease-in-out infinite}}";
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
    `.fb .chip-note{margin:0 0 8px;color:var(--muted)}`,
  ].join("\n");
}

/** The page's own CSS. It sets colours for light and dark, and runs motion only when motion is allowed. */
export const BOARD_CSS = buildCss();

function StatusLabel({ label }: { label: string }) {
  const style = statusStyle(label);
  return (
    <span data-status={style.label} className={`st ${statusClass(style.label)}`}>
      {style.label}
    </span>
  );
}

function hostOf(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url);
  return match !== null && match[1] !== undefined && match[1] !== "" ? match[1] : url;
}

function originOf(url: string): string | undefined {
  // Only http and https have an origin worth drafting from. A javascript:, data: or other scheme gives none.
  const match = /^(https?:\/\/[^/?#\s]+)/i.exec(url);
  return match === null ? undefined : match[1];
}

/** A drafted replacement for a redirected link. It is text for the owner to read. Nothing here edits the pack. */
export interface DraftedFix {
  oldUrl: string;
  /** Origin of the old URL plus the Location value, or undefined when the Location cannot be turned into a URL. */
  newUrl: string | undefined;
  usedBy: string[];
  /** Pretty-printed JSON, or undefined when there is no new URL. */
  snippet: string | undefined;
}

/**
 * Builds the drafted fix for a REDIRECT row. The new URL is the old URL's origin plus the Location value,
 * or the Location value itself when it is already absolute. A placeholder, truncated or relative-path
 * Location gives no new URL.
 */
export function draftRedirectFix(row: BoardLinkRow): DraftedFix {
  const base = { oldUrl: row.url, usedBy: row.usedBy };
  const raw = (row.locationDisplay ?? "").trim().replace(/^`([\s\S]*)`$/, "$1").replace(/\\\|/g, "|");
  const origin = originOf(row.url);
  let newUrl: string | undefined;
  if (raw === "" || raw === "-" || raw.startsWith("(") || /\s/.test(raw)) newUrl = undefined;
  else if (/^https?:\/\/[^/?#\s]+/i.test(raw)) newUrl = raw;
  else if (/^\/\/[^/?#\s]+/.test(raw)) newUrl = origin === undefined ? undefined : `${origin.slice(0, origin.indexOf(":") + 1)}${raw}`;
  else if (raw.startsWith("/")) newUrl = origin === undefined ? undefined : `${origin}${raw}`;
  if (newUrl === undefined) return { ...base, newUrl, snippet: undefined };
  const snippet = JSON.stringify({ replace: { from: row.url, to: newUrl }, fields: row.usedBy }, null, 2);
  return { ...base, newUrl, snippet };
}

/** Shown on every drafted fix. */
export const OWNER_DECIDES_TEXT = "Owner decides · this board never edits the pack";
/** Shown on every UNREACHABLE or BROKEN card. */
export const CHECK_BY_HAND_TEXT = "Check by hand, keep the old link until confirmed";

/** True for a URL that is safe to put in an href: http or https only. Anything else stays plain text. */
export function isLinkable(url: string): boolean {
  return /^https?:\/\/[^\s/?#]+[^\s]*$/i.test(url);
}

/** A report URL as a link that opens in a new tab. A value that is not an http or https URL is shown as text. */
function UrlLink({ url, text, className }: { url: string; text?: string | undefined; className?: string | undefined }) {
  const shown = text ?? url;
  if (!isLinkable(url)) return className === undefined ? <>{shown}</> : <span className={className}>{shown}</span>;
  return (
    <a {...(className === undefined ? {} : { className })} href={url} target="_blank" rel="noopener noreferrer">
      {shown}
    </a>
  );
}

/** The id of the Links table row for the link at this index of the report. */
export function rowDomId(index: number): string {
  return `pw-link-${index}`;
}
/** The id of the Needs a look card for the link at this index of the report. */
export function needDomId(index: number): string {
  return `pw-need-${index}`;
}

function Lantern({ url, result, index }: { url: string; result: string; index: number }) {
  const state = lanternState(result);
  if (state === undefined) return null;
  const word = LANTERN_WORDS[state];
  const text = `${result}, lantern ${word}: ${url}`;
  // A lit lantern goes to its table row. A flickering or dark one goes to its Needs a look card.
  const target = state === "lit" ? rowDomId(index) : needDomId(index);
  return (
    <li className={`lantern lan-${state}`} data-lantern={state}>
      <span className="cord" aria-hidden="true" />
      <a
        className="lan-go"
        href={`#${target}`}
        title="Show details"
        onClick={(event: { preventDefault(): void }) => {
          if (scrollToId(target)) event.preventDefault();
        }}
      >
        <div role="img" aria-label={text}>
          <svg viewBox="0 0 48 64" focusable="false" aria-hidden="true">
            {state === "out" ? null : <circle className="lt-halo" cx="24" cy="32" r="30" />}
            {state === "out" ? null : <circle className="lt-glow" cx="24" cy="32" r="22" />}
            <path className="lt-frame" d="M16 13 C16 1 32 1 32 13" />
            <rect className="lt-metal" x="13" y="12" width="22" height="5" rx="2" />
            <rect className="lt-body" x="12" y="17" width="24" height="30" rx="6" />
            {state === "out" ? (
              <path className="lt-x" d="M19 27 L29 37 M29 27 L19 37" />
            ) : (
              <path className="lt-flame" d="M24 23 C31 31 31 38 24 42 C17 38 17 31 24 23 Z" />
            )}
            <rect className="lt-metal" x="15" y="47" width="18" height="5" rx="2" />
          </svg>
          <div className="word">{result}</div>
        </div>
      </a>
      <UrlLink url={url} text={hostOf(url)} className="host" />
    </li>
  );
}
function Lanterns({ links }: { links: LinksSection }) {
  if (links.status !== "ok" || !("rows" in links)) return null;
  const lit = links.rows.map((row, index) => ({ row, index })).filter(({ row }) => lanternState(row.result) !== undefined);
  if (lit.length === 0) return null;
  return (
    <ul className="lanterns" aria-label="One lantern per checked link, hung from one string">
      {lit.map(({ row, index }) => (
        <Lantern key={index} url={row.url} result={row.result} index={index} />
      ))}
    </ul>
  );
}

/** Fixed star positions for the night sky: x, y, radius. */
const STARS: [number, number, number][] = [
  [40, 30, 1.6], [120, 80, 1.2], [210, 28, 1.8], [300, 70, 1.2], [390, 36, 1.4], [470, 90, 1.2], [560, 24, 1.8],
  [640, 66, 1.2], [730, 34, 1.6], [820, 84, 1.2], [900, 26, 1.8], [980, 62, 1.2], [1050, 40, 1.6], [180, 140, 1.2],
  [520, 150, 1.4], [760, 140, 1.2], [1010, 130, 1.4],
];

function Sky() {
  return (
    <svg className="sky" viewBox="0 0 1100 200" preserveAspectRatio="xMidYMid slice" focusable="false" aria-hidden="true">
      {STARS.map(([x, y, r], index) => (
        <circle key={index} className="star" cx={x} cy={y} r={r} style={{ animationDelay: `${(index % 5) * 0.7}s` }} />
      ))}
      <circle className="moon" cx="1000" cy="60" r="26" />
      <circle className="moon-cut" cx="1012" cy="52" r="23" />
    </svg>
  );
}

type IconKind = "fresh" | "ok" | "redirect" | "unreachable";

function Icon({ kind }: { kind: IconKind }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" focusable="false" aria-hidden="true">
      {kind === "fresh" ? (
        <path d="M12 21 V11 M12 13 C12 8 8 7 4 8 C4 12 8 14 12 13 M12 15 C12 11 15 9 20 10 C20 14 16 16 12 15" />
      ) : kind === "ok" ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M7.5 12.5 L10.5 15.5 L16.5 9" />
        </>
      ) : kind === "redirect" ? (
        <path d="M4 12 H19 M14 6 L20 12 L14 18" />
      ) : (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 8.5 L15.5 15.5 M15.5 8.5 L8.5 15.5" />
        </>
      )}
    </svg>
  );
}

function Card({
  value,
  caption,
  tone,
  icon,
  note,
}: {
  value: string;
  caption: string;
  tone: "green" | "amber" | "red";
  icon: IconKind;
  note?: string | undefined;
}) {
  const StatCard = sdkUiParts()?.StatCard;
  if (StatCard !== undefined) {
    // The host's StatCard draws the number and caption. The colour and icon stay from this page.
    return (
      <div className={`card sdk-card c-${tone}`} data-sdk="StatCard">
        <Icon kind={icon} />
        <StatCard label={caption} value={value} accent={tone !== "green"} />
        {note === undefined ? null : <div className="cap">{note}</div>}
      </div>
    );
  }
  return (
    <div className={`card c-${tone}`}>
      <Icon kind={icon} />
      <div>
        <div className="num">{value}</div>
        <div className="cap">{caption}</div>
        {note === undefined ? null : <div className="cap">{note}</div>}
      </div>
    </div>
  );
}
function SummaryCards({ freshness, links }: { freshness: FreshnessSection; links: LinksSection }) {
  const fresh =
    freshness.status === "ok" && "rows" in freshness ? `${freshness.totalCount - freshness.staleCount}/${freshness.totalCount}` : "n/a";
  const counts = links.status === "ok" && "rows" in links ? links.counts : undefined;
  const num = (n: number | undefined): string => (n === undefined ? "n/a" : String(n));
  return (
    <div className="cards">
      <Card value={fresh} caption="sources fresh" tone="green" icon="fresh" />
      <Card value={num(counts?.OK)} caption="links OK" tone="green" icon="ok" />
      <Card value={num(counts?.REDIRECT)} caption="redirect" tone="amber" icon="redirect" />
      <Card
        value={num(counts?.UNREACHABLE)}
        caption="unreachable"
        tone="red"
        icon="unreachable"
        note={counts !== undefined && counts.BROKEN > 0 ? `plus ${counts.BROKEN} broken` : undefined}
      />
    </div>
  );
}

function RedirectFix({ row }: { row: BoardLinkRow }) {
  const fix = draftRedirectFix(row);
  return (
    <div className="fix">
      <h4>Drafted fix</h4>
      <p className="row">
        <code>
          <UrlLink url={fix.oldUrl} />
        </code>{" "}
        →{" "}
        {fix.newUrl === undefined ? (
          <em>no new URL drafted</em>
        ) : (
          <code>
            <UrlLink url={fix.newUrl} />
          </code>
        )}
      </p>
      {fix.newUrl === undefined ? (
        <p className="row">The Location value ({row.locationDisplay ?? "-"}) cannot be turned into a URL, so check it by hand.</p>
      ) : null}
      <p className="row">Used by: {fix.usedBy.length === 0 ? "none listed" : fix.usedBy.join(", ")}</p>
      {fix.snippet === undefined ? null : (
        <pre className="snippet" tabIndex={0} aria-label="Drafted fix as JSON, select to copy">
          {fix.snippet}
        </pre>
      )}
      <p className="owner">{OWNER_DECIDES_TEXT}</p>
    </div>
  );
}

function NeedsCard({ row, index }: { row: BoardLinkRow; index: number }) {
  const state = lanternState(row.result);
  const tone = state === "flicker" ? "amber" : state === "out" ? "red" : "neutral";
  return (
    <article id={needDomId(index)} tabIndex={-1} className={`nl-card${state === undefined ? "" : ` nl-${state}`}`} data-needs={row.result}>
      <span className={`st c-${tone}`}>{row.result}</span> HTTP {row.httpStatus}
      <p className="nl-url">
        <UrlLink url={row.url} />
      </p>
      {row.result === "REDIRECT" ? <RedirectFix row={row} /> : null}
      {state === "out" ? <p className="nl-note">{CHECK_BY_HAND_TEXT}</p> : null}
    </article>
  );
}

/** How many checked links are not OK. This is the number on the sidebar item. */
export function nonOkCount(data: BoardData | null): number {
  if (data === null || data.state !== "ok") return 0;
  const links = data.links;
  if (links.status !== "ok" || !("rows" in links)) return 0;
  return links.rows.filter((row) => row.result !== "OK").length;
}

function NeedsALook({ links }: { links: LinksSection }) {
  if (links.status !== "ok" || !("rows" in links)) {
    return (
      <section className="panel">
        <h2>Needs a look</h2>
        <p className="needs">Needs a look: link results are not available.</p>
      </section>
    );
  }
  const bad = links.rows.map((row, index) => ({ row, index })).filter(({ row }) => row.result !== "OK");
  if (bad.length === 0) {
    const EmptyState = sdkUiParts()?.EmptyState;
    return (
      <section className="panel">
        <h2>Needs a look</h2>
        {EmptyState === undefined ? (
          <p className="needs">Needs a look: nothing, every checked link is OK.</p>
        ) : (
          <EmptyState icon={<Icon kind="ok" />} title="Nothing needs a look" subtitle="Every checked link is OK." />
        )}
      </section>
    );
  }
  return (
    <section className="panel">
      <h2>Needs a look</h2>
      <div className="nl-list">
        {bad.map(({ row, index }) => (
          <NeedsCard key={index} row={row} index={index} />
        ))}
      </div>
    </section>
  );
}
function DaysOld({ days, status }: { days: number; status: string }) {
  return (
    <>
      {String(days)}
      <span className="bar" aria-hidden="true" data-bar={barPercent(days)}>
        <span className={`bar-fill${status === "STALE" ? " bar-stale" : ""}`} style={{ width: `${barPercent(days)}%` }} />
      </span>
    </>
  );
}

function FreshnessBlock({ section }: { section: FreshnessSection }) {
  if (section.status !== "ok" || !("rows" in section)) {
    return <SectionProblem title="Freshness" status={section.status} message={"message" in section ? section.message : ""} />;
  }
  return (
    <section className="panel">
      <h2>Freshness</h2>
      <p>
        {section.staleCount} of {section.totalCount} sources are STALE
      </p>
      <p>
        Data as of {section.asOfDate}, country {section.country}
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>kind</th>
              <th>id</th>
              <th>asOf</th>
              <th>days old</th>
              <th>status</th>
            </tr>
          </thead>
          <tbody>
            {section.rows.map((row: BoardFreshnessRow, index: number) => (
              <tr key={index}>
                <td>{row.kind}</td>
                <td>{row.id}</td>
                <td>{row.asOf}</td>
                <td>{row.daysOld === null ? "n/a" : <DaysOld days={row.daysOld} status={row.status} />}</td>
                <td>
                  <StatusLabel label={row.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LinksBlock({ section }: { section: LinksSection }) {
  if (section.status !== "ok" || !("rows" in section)) {
    return <SectionProblem title="Links" status={section.status} message={"message" in section ? section.message : ""} />;
  }
  const { counts } = section;
  return (
    <section className="panel">
      <h2>Links</h2>
      <p>
        {counts.OK} OK, {counts.REDIRECT} REDIRECT, {counts.BROKEN} BROKEN, {counts.UNREACHABLE} UNREACHABLE,{" "}
        {counts.NOT_FETCHED} NOT FETCHED, {counts.noOfficialPage} no official page
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>URL</th>
              <th>HTTP status</th>
              <th>result</th>
              <th>Location</th>
              <th>used by</th>
            </tr>
          </thead>
          <tbody>
            {section.rows.map((row: BoardLinkRow, index: number) => (
              <tr key={index} id={rowDomId(index)} tabIndex={-1}>
                {/* A URL is a link only when it is http or https. A Location value stays plain text. */}
                <td className="url">
                  <UrlLink url={row.url} />
                </td>
                <td>{row.httpStatus}</td>
                <td>
                  <StatusLabel label={row.result} />
                </td>
                <td>{row.locationDisplay ?? "-"}</td>
                <td>{row.usedBy.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>No official page</h3>
      {section.noOfficialPageIds.length === 0 ? (
        <p>None.</p>
      ) : (
        <ul className="chips">
          {section.noOfficialPageIds.map((id: string, index: number) => (
            <li className="chip" key={index}>
              {id}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SectionProblem({ title, status, message }: { title: string; status: string; message: string }) {
  return (
    <section className="panel">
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
  /** The run history. null or undefined while it loads. */
  history?: HistoryData | null | undefined;
  /** Set when the history request itself failed. */
  historyError?: string | undefined;
}

/** Where the project lives. The footer strip links to files here. These are links to click, never requests the page makes. */
export const GITHUB_BASE = "https://github.com/DataAnalyst-glitch/clawback-pack-watcher";

export interface StripItem {
  label: string;
  text: string;
  /** Path inside the repository. */
  path: string;
  /** "blob" for a file, "tree" for a folder. */
  kind: "blob" | "tree";
}

/** The "Built on Kiro Crew" strip: each part of the app and the file behind it. */
export const CREW_STRIP: StripItem[] = [
  { label: "agent", text: "pack-watcher-agent", path: "agents/pack-watcher-agent.json", kind: "blob" },
  { label: "skill", text: "pack-watcher-run", path: "skills/pack-watcher-run/SKILL.md", kind: "blob" },
  { label: "cron", text: "Mon 09:00 IST", path: "app.json", kind: "blob" },
  { label: "backend", text: "boardServer", path: "src/board/boardServer.ts", kind: "blob" },
  { label: "this page", text: "BoardPage", path: "src/board/BoardPage.tsx", kind: "blob" },
  { label: "spec", text: "freshness-board", path: ".kiro/specs/freshness-board", kind: "tree" },
];

/** The address of one strip item on GitHub. */
export function stripHref(item: StripItem): string {
  return `${GITHUB_BASE}/${item.kind}/main/${item.path}`;
}

function CrewStrip() {
  return (
    <footer className="built">
      <h2>Built on Kiro Crew</h2>
      <ul>
        {CREW_STRIP.map((item) => (
          <li key={item.path}>
            <a href={stripHref(item)} target="_blank" rel="noopener noreferrer">
              {item.label} · {item.text}
            </a>
          </li>
        ))}
      </ul>
    </footer>
  );
}

/** Shown when the report folder holds no report. */
export const NO_HISTORY_MESSAGE = "No runs yet. The first run is Monday 09:00, this computer's local time.";

function Chip({ children }: { children: React.ReactNode }) {
  const Badge = sdkUiParts()?.Badge;
  return Badge === undefined ? <span>{children}</span> : <Badge>{children}</Badge>;
}

function HistoryItem({ entry, latest, openable }: { entry: HistoryEntry; latest: boolean; openable: boolean }) {
  return (
    <li className={`tl-item${latest ? " tl-item-latest" : ""}`} data-history={entry.state}>
      <span className="tl-dot" aria-hidden="true" />
      <span className="tl-date">{entry.runDate}</span>
      {openable ? (
        <a className="tl-file" href={REPORT_PATH} target="_blank" rel="noopener noreferrer">
          {entry.fileName}
        </a>
      ) : (
        <span className="tl-file" title={OLDER_REPORT_TITLE}>
          {entry.fileName}
        </span>
      )}
      {entry.state === "ok" ? (
        <div className="tl-counts">
          <Chip>{entry.staleCount === null ? "stale n/a" : `${entry.staleCount} stale`}</Chip>
          {entry.counts === null ? (
            <Chip>links n/a</Chip>
          ) : (
            <>
              <Chip>OK {entry.counts.OK}</Chip>
              <Chip>REDIRECT {entry.counts.REDIRECT}</Chip>
              <Chip>BROKEN {entry.counts.BROKEN}</Chip>
              <Chip>UNREACHABLE {entry.counts.UNREACHABLE}</Chip>
            </>
          )}
        </div>
      ) : (
        <p className="tl-note">Could not be read: {entry.note ?? "unknown reason"}</p>
      )}
    </li>
  );
}

/** The board serves one report text, the latest. An older entry cannot be opened from here. */
export const OLDER_REPORT_TITLE = "The board serves only the latest report, so this one cannot be opened here";

function HistoryPanel({
  history,
  historyError,
  latestFile,
}: {
  history: HistoryData | null | undefined;
  historyError: string | undefined;
  latestFile: string | undefined;
}) {
  const EmptyState = sdkUiParts()?.EmptyState;
  let body: React.ReactNode;
  if (historyError !== undefined) body = <p>Run history could not be loaded: {historyError}</p>;
  else if (history === null || history === undefined) body = <p>Loading run history</p>;
  else if (history.state === "error") body = <p>Run history could not be loaded: {history.message}</p>;
  else if (history.reports.length === 0)
    body =
      EmptyState === undefined ? (
        <p>{NO_HISTORY_MESSAGE}</p>
      ) : (
        <EmptyState icon={<Icon kind="redirect" />} title="No runs yet" subtitle="The first run is Monday 09:00, this computer's local time." />
      );
  else
    body = (
      <ol className="timeline" aria-label="Run history, newest first">
        {history.reports.map((entry: HistoryEntry, index: number) => (
          <HistoryItem key={index} entry={entry} latest={index === 0} openable={latestFile !== undefined && entry.fileName === latestFile} />
        ))}
      </ol>
    );
  return (
    <section className="panel">
      <h2>Run history</h2>
      {body}
    </section>
  );
}
/** The subtitle under the title. */
export const HERO_SUBTITLE = "Pack Watcher · India pack · read-only";

/** Renders Board_Data. Every Report-derived value is text. There is no form, button or write control. */
export function BoardView({ data, loadError, history, historyError }: BoardViewProps) {
  const mode: ThemeMode = useThemeMode();
  useNavBadgeCount(nonOkCount(data));
  return (
    <main className="fb" data-theme={mode}>
      <style>{BOARD_CSS}</style>
      <div className="wrap">
        <header className="hero">
          <Sky />
          <div className="hero-text">
            <h1>Freshness board</h1>
            <p className="tag">{HERO_SUBTITLE}</p>
          </div>
          {data !== null && data.state === "ok" && loadError === undefined ? <Lanterns links={data.links} /> : null}
        </header>
        <BoardBody data={data} loadError={loadError} history={history} historyError={historyError} />
        <CrewStrip />
      </div>
    </main>
  );
}

/** The schedule text. It mirrors the cron in app.json, "0 9 * * 1". */
export const NEXT_RUN_TEXT = "Mon 09:00 IST (from app.json cron)";

function BoardBody({ data, loadError, history, historyError }: BoardViewProps) {
  if (loadError !== undefined) return <p>Board data could not be loaded: {loadError}</p>;
  if (data === null) return <p>Loading</p>;
  if (data.state === "no-report") {
    return (
      <>
        <p>{NO_REPORT_MESSAGE}</p>
        <HistoryPanel history={history} historyError={historyError} latestFile={undefined} />
      </>
    );
  }
  if (data.state === "error") {
    return (
      <section className="panel">
        <h2>{ERROR_HEADING}</h2>
        {data.fileName === undefined ? null : <p>File: {data.fileName}</p>}
        {data.reportDirectory === undefined ? null : <p>Directory: {data.reportDirectory}</p>}
        <p style={{ whiteSpace: "pre-wrap" }}>{data.message}</p>
      </section>
    );
  }
  return (
    <>
      <SummaryCards freshness={data.freshness} links={data.links} />
      <HistoryPanel history={history} historyError={historyError} latestFile={data.fileName} />
      <NeedsALook links={data.links} />
      <p className="meta">
        Last run {data.runDate} · next run {NEXT_RUN_TEXT} · read-only
      </p>
      <p className="meta">
        Generated: {data.generatedAt} · Report: <a href={REPORT_PATH}>{data.fileName}</a>
      </p>
      <FreshnessBlock section={data.freshness} />
      <LinksBlock section={data.links} />
    </>
  );
}

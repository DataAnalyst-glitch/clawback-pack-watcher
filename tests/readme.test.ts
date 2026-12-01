import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Validates the readme-standard spec, Requirements 1, 2 and 3. The text is read with LF or CRLF.
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");

const TEMPLATE_ORDER = [
  "What it is",
  "The problem it solves",
  "Top 3 use cases",
  "Real cases",
  "Watch it",
  "Install",
  "First run",
  "How to use it",
  "Settings & data",
  "Troubleshooting",
  "Development",
  "License",
];

const IMAGE_SLOTS = [
  "docs/media/hero-light.png",
  "docs/media/hero-dark.png",
  "docs/media/use-1.png",
  "docs/media/use-2.png",
  "docs/media/use-3.png",
  "docs/media/walkthrough.gif",
];

/** Level-2 headings outside code fences. */
function headings(text: string): string[] {
  let fenced = false;
  const found: string[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) found.push(line.slice(3).trim());
  }
  return found;
}

describe("README template", () => {
  it("has the title, then the CI badge, then the hero picture, before the first section", () => {
    const first = readme.indexOf("\n## ");
    const head = readme.slice(0, first);
    expect(head.startsWith("# Clawback Pack Watcher\n")).toBe(true);
    expect(head).toContain("https://github.com/DataAnalyst-glitch/clawback-pack-watcher/actions/workflows/ci.yml/badge.svg");
    expect(head.indexOf("badge.svg")).toBeLessThan(head.indexOf("hero-dark.png"));
  });

  it("has the 12 sections in the template order and no other level-2 heading", () => {
    expect(headings(readme)).toEqual(TEMPLATE_ORDER);
  });

  it("ends the What it is paragraph with Get started: and follows it with a numbered list", () => {
    const section = /## What it is\n\n([\s\S]*?)\n## /.exec(readme)?.[1] ?? "";
    const [paragraph = "", list = ""] = section.trim().split("\n\n");
    expect(paragraph.endsWith("Get started:")).toBe(true);
    expect(list.startsWith("1. ")).toBe(true);
    expect(list).toContain("\n2. ");
  });

  it("references every image slot with alt text, and the hero as a light and dark pair", () => {
    for (const slot of IMAGE_SLOTS) expect({ slot, found: readme.includes(slot) }).toEqual({ slot, found: true });
    for (const match of readme.matchAll(/!\[([^\]]*)\]\(docs\/media\/[^)]+\)/g)) expect((match[1] ?? "").length).toBeGreaterThan(0);
    expect(readme).toMatch(/<source media="\(prefers-color-scheme: dark\)" srcset="docs\/media\/hero-dark\.png">/);
    expect(readme).toMatch(/<img src="docs\/media\/hero-light\.png" alt="[^"]+">/);
  });

  it("states what was verified, and names the page at ui/page.mjs", () => {
    expect(readme).toContain("Windows verified on Crew v0.13.1");
    expect(readme).toContain("ui/page.mjs");
    expect(readme).not.toContain("dist/page.mjs");
  });

  it("carries the real cases of the first run on 28 Nov 2026", () => {
    expect(readme).toContain("28 Nov 2026");
    expect(readme).toContain("pib.gov.in");
    expect(readme).toContain("telemanas.mohfw.gov.in");
  });
});
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Personal data in source ends up in git history, which is the one place it
// cannot be taken back from -- a friend's address sat in src/config.ts for
// weeks, was deleted, and still had to be scrubbed with a history rewrite.
// This catches the next one before it is ever committed.
const SKIP = new Set(["node_modules", ".git", "dist", ".wrangler", "coverage"]);
const EXT = new Set([".ts", ".md", ".json", ".jsonc", ".sql", ".yml", ".yaml", ".html"]);

// Addresses at example.com / example.org are reserved for documentation
// (RFC 2606) and are the correct placeholder. Anything else that looks like a
// real mailbox is a finding.
const ALLOWED = /@(example\.(com|org|net)|send\.ryanxu\.dev|anthropic\.com|users\.noreply\.github\.com)/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (EXT.has(p.slice(p.lastIndexOf(".")))) out.push(p);
  }
  return out;
}

describe("no personal data in the repository", () => {
  it("contains no real-looking email addresses", () => {
    const findings: string[] = [];
    for (const file of walk(".")) {
      if (file.endsWith("noPii.test.ts")) continue;
      const text = readFileSync(file, "utf-8");
      for (const match of text.match(EMAIL) ?? []) {
        if (!ALLOWED.test(match)) findings.push(`${file}: ${match}`);
      }
    }
    expect(findings).toEqual([]);
  });
});

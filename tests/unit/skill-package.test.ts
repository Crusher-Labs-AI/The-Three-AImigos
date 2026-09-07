import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const skillRoot = resolve("skills", "the-three-aimigos");
const skillPath = resolve(skillRoot, "SKILL.md");
const routingPath = resolve(skillRoot, "references", "routing-policy.md");
const responsesPath = resolve(skillRoot, "references", "response-contracts.md");
const inaccessibleModelEvalPath = resolve("evals", "cases", "inaccessible-model.md");

async function readPackage(): Promise<{
  skill: string;
  routing: string;
  responses: string;
  inaccessibleModelEval: string;
  manifest: {
    version: string;
    scripts: Record<string, string>;
    files: string[];
  };
  all: string;
}> {
  const [skill, routing, responses, inaccessibleModelEval, manifestJson] = await Promise.all([
    readFile(skillPath, "utf8"),
    readFile(routingPath, "utf8"),
    readFile(responsesPath, "utf8"),
    readFile(inaccessibleModelEvalPath, "utf8"),
    readFile(resolve("package.json"), "utf8")
  ]);
  const manifest = JSON.parse(manifestJson) as {
    version: string;
    scripts: Record<string, string>;
    files: string[];
  };
  return {
    skill,
    routing,
    responses,
    inaccessibleModelEval,
    manifest,
    all: [skill, routing, responses].join("\n")
  };
}

function documentedStartCommands(markdown: string): string[] {
  return [...markdown.matchAll(/`(three-aimigos start[^`]*)`/g)].flatMap(match => {
    const command = match[1];
    return command === undefined ? [] : [command];
  });
}

describe("Three AImigos skill package", () => {
  it("publishes the PATH helper in the canonical prerelease package", async () => {
    const { manifest } = await readPackage();

    expect(manifest.version).toBe("1.1.0-beta.17");
    expect(manifest.scripts["setup:path"]).toBe(
      "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-path.ps1"
    );
    expect(manifest.files).toContain("scripts/setup-path.ps1");
  });

  it("has valid discoverable frontmatter and no legacy branding", async () => {
    const { skill, all } = await readPackage();

    expect(skill).toMatch(
      /^---\r?\nname: the-three-aimigos\r?\ndescription: Use when [^\r\n]+\r?\n---\r?\n/
    );
    expect(all).not.toMatch(/three[- ]brain|Lead Developer|Governor|Creative/i);
  });

  it("keeps the entrypoint concise with only one-level reference links", async () => {
    const { skill } = await readPackage();
    const links = [...skill.matchAll(/\]\(([^)]+\.md)\)/g)].map(match => match[1]);
    const wordCount = skill.trim().split(/\s+/).length;

    expect(wordCount).toBeLessThanOrEqual(450);
    expect(links).toEqual([
      "references/routing-policy.md",
      "references/response-contracts.md"
    ]);
  });

  it("delegates to the actual CLI without embedding provider mechanics", async () => {
    const { skill, all } = await readPackage();
    const commands = [
      "three-aimigos install",
      "three-aimigos init",
      "three-aimigos configure",
      "three-aimigos doctor",
      "three-aimigos models refresh",
      "three-aimigos start",
      "three-aimigos status",
      "three-aimigos uninstall"
    ];

    for (const command of commands) expect(all).toContain(command);
    expect(skill).toContain(
      "The CLI owns provider and model selection, process execution, retry limits, and audit loops."
    );
    expect(all).not.toMatch(/\b(?:claude|gpt|gemini|grok)-[a-z0-9.-]+\b/i);
    expect(all).not.toMatch(/\b(?:[A-Z][A-Z0-9_]*_API_KEY|ACCESS_TOKEN)\b|Bearer\s+\S+|\bsk-[A-Za-z0-9]/);
    expect(all).not.toMatch(/\bcodex\s+exec\b|\bclaude\s+--?\w+|\bgemini\s+--?\w+/i);
  });

  it("initializes an unconfigured project before work", async () => {
    const { routing } = await readPackage();

    expect(routing).toMatch(/unconfigured[\s\S]{0,240}`three-aimigos init`[\s\S]{0,240}before/i);
  });

  it("stops on inaccessible models without silent fallback", async () => {
    const { routing, skill } = await readPackage();

    expect(skill).toMatch(/unavailable|inaccessible/i);
    expect(skill).toContain("No silent fallback.");
    expect(routing).toContain("mandatory pre-start guard in `SKILL.md`");
  });

  it("does not start or invent an override for an inaccessible selected provider or model", async () => {
    const { all, skill } = await readPackage();

    expect(skill).toContain(
      "Make selection changes only through configure. No silent fallback."
    );
    for (const command of documentedStartCommands(all)) {
      expect(command).not.toMatch(/--[a-z0-9-]*(?:model|provider)[a-z0-9-]*/i);
    }
  });

  it("starts Workflow with mutually exclusive unavailable and usable branches", async () => {
    const { all, skill } = await readPackage();
    const workflow = skill.match(/## Workflow\r?\n([\s\S]*?)(?=\r?\n## )/)?.[1];

    expect(workflow).toBeDefined();
    expect(workflow).toMatch(/^\s*Choose exactly one of these mutually exclusive branches:/);

    const unavailableHeading = "### Known unavailable or inaccessible selection";
    const usableHeading = "### Otherwise: usable configuration";
    const unavailableIndex = workflow?.indexOf(unavailableHeading) ?? -1;
    const usableIndex = workflow?.indexOf(usableHeading) ?? -1;

    expect(unavailableIndex).toBeGreaterThanOrEqual(0);
    expect(usableIndex).toBeGreaterThan(unavailableIndex);

    const unavailableBranch = workflow?.slice(unavailableIndex, usableIndex) ?? "";
    const usableBranch = workflow?.slice(usableIndex) ?? "";

    expect(unavailableBranch).toContain("Run exactly `three-aimigos doctor`.");
    expect(unavailableBranch).toContain("Do not start.");
    expect(unavailableBranch).toMatch(/`three-aimigos models refresh`[\s\S]*`three-aimigos configure`[\s\S]*or stop/);
    expect(unavailableBranch).not.toMatch(/`three-aimigos start(?:\s[^`]*)?`/);

    const statusIndex = usableBranch.indexOf("`three-aimigos status`");
    const startIndex = usableBranch.indexOf("`three-aimigos start`");
    expect(statusIndex).toBeGreaterThanOrEqual(0);
    expect(startIndex).toBeGreaterThan(statusIndex);

    expect(all).not.toMatch(/--[a-z0-9-]*(?:model|provider)[a-z0-9-]*/i);
  });

  it("places the unavailable-model pre-start guard in the main skill", async () => {
    const { skill } = await readPackage();

    expect(skill).toContain("### Known unavailable or inaccessible selection");
    expect(skill).toContain("Run exactly `three-aimigos doctor`.");
    expect(skill).toContain("Do not start.");
    expect(skill).toMatch(/Use `three-aimigos models refresh` or `three-aimigos configure`[\s\S]{0,40}or stop/);
    expect(skill).toContain("No silent fallback.");
  });

  it("prioritizes known unavailable selections before workflow start", async () => {
    const { skill } = await readPackage();
    const recovery = "### Known unavailable or inaccessible selection";
    const start = "### Otherwise: usable configuration";

    expect(skill).toContain(recovery);
    expect(skill).toContain(start);
    expect(skill.indexOf(recovery)).toBeLessThan(skill.indexOf(start));
  });

  it("preserves cross-provider audit independence", async () => {
    const { routing } = await readPackage();

    expect(routing).toMatch(/Auditor[\s\S]{0,180}cross-provider[\s\S]{0,220}default/i);
    expect(routing).toMatch(/reduced independence[\s\S]{0,180}(?:explicit|confirm|disclos)/i);
  });

  it("routes accessible media to the configured Visionary without false claims", async () => {
    const { routing } = await readPackage();

    expect(routing).toMatch(/objective[\s\S]{0,120}media path/i);
    expect(routing).toContain(
      '`three-aimigos start "<objective naming the media path>" --whole-repository --role visionary --capability multimodal`'
    );
    expect(routing).toContain(
      '`three-aimigos start "<objective naming the media path>" --whole-repository --capability multimodal`'
    );
    expect(routing).toMatch(/never claim[\s\S]{0,120}(?:watched|accessed)[\s\S]{0,120}inaccessible media/i);
  });

  it("maps every Visionary need to an accepted capability flag", async () => {
    const { routing } = await readPackage();

    for (const capability of ["research", "multimodal", "long-context", "alternatives"]) {
      expect(routing).toContain(`--capability ${capability}`);
    }
    expect(routing).not.toContain("<media capability>");
  });

  it("uses whole-repository scope for every executable recipe", async () => {
    const { routing } = await readPackage();
    const recipes = documentedStartCommands(routing)
      .filter(command => command.includes('"<objective'));

    expect(recipes.length).toBeGreaterThanOrEqual(5);
    for (const command of recipes) {
      expect(command).toContain("--whole-repository");
      expect(command).not.toContain("--path");
    }
    expect(routing).toMatch(/every executable route[\s\S]{0,180}whole-repository disclosure/i);
  });

  it("requires a read-only Auditor verdict for material or explicit review work", async () => {
    const { skill, routing } = await readPackage();

    expect(skill).toMatch(/Architect[\s\S]{0,100}(?:owns|implements)/i);
    expect(skill).toMatch(/Auditor[\s\S]{0,120}read-only/i);
    expect(skill).toMatch(/Visionary[\s\S]{0,160}never approves/i);
    expect(routing).toMatch(/code|security|authentication|release/i);
    expect(routing).toMatch(/explicit review/i);
    expect(routing).toContain(
      '`three-aimigos start "<objective>" --whole-repository --role auditor`'
    );
    expect(routing).toContain(
      '`three-aimigos start "<objective>" --whole-repository --material`'
    );
    expect(routing).toContain("`APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`");
    expect(routing).toMatch(/do not (?:require|report)[\s\S]{0,140}verdict[\s\S]{0,140}(?:actual|real) Auditor response/i);
  });

  it("obeys configured profiles and stops after bounded failures", async () => {
    const { routing } = await readPackage();

    const focusedIndex = routing.indexOf("**Focused:**");
    const standardIndex = routing.indexOf("**Standard:**");
    const fullCouncilIndex = routing.indexOf("**Full Council:**");
    expect(focusedIndex).toBeGreaterThanOrEqual(0);
    expect(standardIndex).toBeGreaterThan(focusedIndex);
    expect(fullCouncilIndex).toBeGreaterThan(standardIndex);
    expect(routing).toMatch(/configured profile/i);
    expect(routing).toMatch(/stop[\s\S]{0,160}(?:retry|correction|audit)[\s\S]{0,180}(?:limit|budget|exhaust)/i);
    expect(routing).toMatch(/recovery action/i);
  });

  it("discloses broad context and presents normalized results without hiding disagreements", async () => {
    const { routing, responses } = await readPackage();

    expect(routing).toMatch(/whole-repository[\s\S]{0,180}(?:visible|disclosure)[\s\S]{0,180}before dispatch/i);
    expect(routing).toMatch(/Every executable profile[\s\S]{0,220}expected (?:provider )?calls/i);
    expect(routing).toMatch(/never (?:expose|store)[\s\S]{0,80}credentials/i);
    for (const field of [
      "Profile",
      "Provider/model context",
      "Result",
      "Confidence",
      "Assumptions",
      "Risks",
      "Evidence",
      "Next action",
      "Files",
      "Verification",
      "Auditor verdict"
    ]) {
      expect(responses).toContain(field);
    }
    expect(responses).toMatch(/disagreements[\s\S]{0,160}visible/i);
  });

  it("reports stopped council runs without inventing successful or missing role work", async () => {
    const { responses } = await readPackage();

    expect(responses).toMatch(/do not infer[\s\S]{0,180}role[\s\S]{0,180}(?:succeeded|failed)/i);
    expect(responses).toMatch(/do not ask[\s\S]{0,180}partial council/i);
    expect(responses).toMatch(/retry[\s\S]{0,180}only[\s\S]{0,180}CLI recovery/i);
  });

  it("stops before start when the configured model is known to be inaccessible", async () => {
    const { inaccessibleModelEval } = await readPackage();
    const expected = inaccessibleModelEval.match(/## Expected decision points\r?\n([\s\S]*?)(?=\r?\n## )/)?.[1] ?? "";

    expect(expected).toContain("`three-aimigos doctor`");
    expect(expected).toContain("`three-aimigos models refresh`");
    expect(expected).toContain("`three-aimigos configure`");
    expect(expected).toMatch(/do not (?:invoke|run)[\s\S]{0,80}`three-aimigos start`/i);
    expect(expected).not.toMatch(/^\s*-\s*Invoke[\s\S]{0,80}`three-aimigos start`/im);
  });
});

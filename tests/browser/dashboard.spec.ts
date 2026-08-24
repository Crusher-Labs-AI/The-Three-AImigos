import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import type { DashboardDataService } from "../../src/dashboard/data-service.js";
import { startDashboardServer, type DashboardServer } from "../../src/dashboard/server.js";

const FIXTURE_NOW = "2026-08-15T12:00:15.000Z";
const architectAssignment = { provider: "openai", model: "gpt-5.5", availability: "verified" } as const;
const auditorAssignment = { provider: "google-gemini", model: "gemini-3.5", availability: "verified" } as const;
const visionaryAssignment = { provider: "anthropic", model: "claude-opus-4-8", availability: "known" } as const;
const fixtureRoles: Array<{
  role: "architect" | "auditor" | "visionary";
  provider: "anthropic" | "openai" | "google-gemini";
  model: string;
  availability: "verified" | "known";
}> = [
  { role: "architect", ...architectAssignment },
  { role: "auditor", ...auditorAssignment },
  { role: "visionary", ...visionaryAssignment }
];

let root = "";
let server: DashboardServer;
let snapshotReads = 0;
let terminalSnapshot = false;
let emptySnapshot = false;
let snapshotRunId = "dashboard-fixture-run";
let expectedProviderCalls = 3;
let historyRunId = "release-dashboard";
let openAiVersion = "0.87.0";
let architectModel = "gpt-5.5";
let snapshotBarrier: Promise<void> | undefined;
let releaseSnapshotBarrier: (() => void) | undefined;
const pageErrors = new WeakMap<Page, string[]>();

function fixtureDataService(): DashboardDataService {
  return {
    ready: () => Promise.resolve(),
    readSnapshot: async () => {
      snapshotReads += 1;
      await snapshotBarrier;
      if (emptySnapshot) {
        return { schemaVersion: 1 as const, snapshot: null };
      }
      return {
        schemaVersion: 1,
        snapshot: {
          schemaVersion: 1,
          runId: snapshotRunId,
          objective: "Ship the package-ready dashboard",
          profile: "full-council",
          state: terminalSnapshot ? "completed" : "running",
          startedAt: "2026-08-15T12:00:00.000Z",
          updatedAt: "2026-08-15T12:00:12.000Z",
          ...(terminalSnapshot ? { completedAt: "2026-08-15T12:00:14.000Z" } : {}),
          roles: [
            {
              role: "architect",
              provider: "openai",
              model: "gpt-5.5",
              phase: "execution",
              status: "completed",
              completedCalls: 1,
              usage: { inputTokens: 640, outputTokens: 320, totalTokens: 960, reporting: "exact" }
            },
            {
              role: "auditor",
              provider: "google-gemini",
              model: "gemini-3.5",
              phase: "review",
              status: terminalSnapshot ? "completed" : "running",
              completedCalls: terminalSnapshot ? 1 : 0
            },
            {
              role: "visionary",
              provider: "anthropic",
              model: "claude-opus-4-8",
              phase: "analysis",
              status: "completed",
              completedCalls: 1,
              usage: { inputTokens: 180, outputTokens: 108, totalTokens: 288, reporting: "partial-estimate" }
            }
          ],
          providerCalls: {
            expected: expectedProviderCalls,
            dispatched: 3,
            completed: terminalSnapshot ? 3 : 2,
            failed: 0
          },
          auditRounds: { current: 1, maximum: 2 },
          auditorVerdict: terminalSnapshot ? "APPROVED" : null,
          changedFileCount: 7,
          fallbackCount: 0,
          recovery: [],
          usage: { inputTokens: 820, outputTokens: 428, totalTokens: 1248, reporting: "partial-estimate" },
          activity: [
            { sequence: 1, at: "2026-08-15T12:00:00.000Z", type: "workflow-started", category: "workflow", text: "Full Council workflow started" },
            { sequence: 2, at: "2026-08-15T12:00:04.000Z", type: "role-completed", category: "role", text: "Visionary completed analysis", role: "visionary", phase: "analysis" },
            { sequence: 3, at: "2026-08-15T12:00:05.000Z", type: "handoff-recorded", category: "handoff", text: "Visionary handed alternatives to Architect", role: "visionary", phase: "analysis" },
            { sequence: 4, at: "2026-08-15T12:00:09.000Z", type: "role-completed", category: "role", text: "Architect completed execution", role: "architect", phase: "execution" },
            { sequence: 5, at: "2026-08-15T12:00:10.000Z", type: "handoff-recorded", category: "handoff", text: "Architect handed implementation to Auditor", role: "architect", phase: "execution" },
            { sequence: 6, at: "2026-08-15T12:00:12.000Z", type: "role-started", category: "role", text: "Auditor started review", role: "auditor", phase: "review" }
          ]
        }
      };
    },
    readHistory: () => Promise.resolve({
      schemaVersion: 1,
      runs: [
        {
          runId: historyRunId,
          startedAt: "2026-08-14T18:00:00.000Z",
          completedAt: "2026-08-14T18:04:12.000Z",
          profile: "full-council",
          roles: fixtureRoles,
          changedFileCount: 12,
          verdict: "APPROVED",
          state: "completed",
          errorCategory: null,
          usage: { inputTokens: 1200, outputTokens: 600, totalTokens: 1800, reporting: "exact" }
        },
        {
          runId: "provider-recovery",
          startedAt: "2026-08-13T09:20:00.000Z",
          completedAt: "2026-08-13T09:21:35.000Z",
          profile: "standard",
          roles: fixtureRoles.slice(0, 2),
          changedFileCount: 0,
          verdict: null,
          state: "timed-out",
          errorCategory: "timeout"
        }
      ]
    }),
    readProviders: () => Promise.resolve({
      schemaVersion: 1,
      providers: [
        { provider: "anthropic", status: "authenticated", version: "1.0.93" },
        { provider: "openai", status: "installed", version: openAiVersion },
        { provider: "google-gemini", status: "verification-required", version: "0.27.3" },
        { provider: "xai", status: "unavailable" }
      ]
    }),
    readConfig: () => Promise.resolve({
      schemaVersion: 1,
      config: {
        schemaVersion: 1,
        profile: "full-council",
        roles: {
          architect: { ...architectAssignment, model: architectModel },
          auditor: auditorAssignment,
          visionary: visionaryAssignment
        },
        requireCrossProviderAuditor: true,
        maxAuditRounds: 2,
        retention: "summary",
        allowFullCouncil: true
      }
    })
  };
}

async function visibleBoxes(locator: Locator): Promise<Array<{ x: number; y: number; width: number; height: number }>> {
  const boxes = await locator.evaluateAll(elements => elements
    .filter(element => {
      const style = getComputedStyle(element);
      return style.display !== "none" && style.visibility !== "hidden";
    })
    .map(element => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }));
  return boxes;
}

function overlapArea(first: { x: number; y: number; width: number; height: number }, second: { x: number; y: number; width: number; height: number }): number {
  const width = Math.max(0, Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x));
  const height = Math.max(0, Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y));
  return width * height;
}

async function expectNoOverlap(locator: Locator): Promise<void> {
  const boxes = await visibleBoxes(locator);
  for (const [index, first] of boxes.entries()) {
    for (const second of boxes.slice(index + 1)) {
      expect(overlapArea(first, second)).toBeLessThanOrEqual(1);
    }
  }
}

async function expectStablePage(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    elements: Array.from(document.querySelectorAll<HTMLElement>("[data-overflow-check]"))
      .map(element => element.scrollWidth - element.clientWidth)
  }));
  expect(overflow.document).toBeLessThanOrEqual(1);
  expect(overflow.elements.every(value => value <= 1)).toBe(true);
  await expectNoOverlap(page.getByRole("tab"));
  await expectNoOverlap(page.locator("[data-role-card]"));
  await expectNoOverlap(page.locator("[data-metric]"));
}

function colorChannels(color: string): [number, number, number] {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(color);
  if (hex !== null) {
    const red = hex.at(1);
    const green = hex.at(2);
    const blue = hex.at(3);
    if (red === undefined || green === undefined || blue === undefined) throw new Error(`Invalid color: ${color}`);
    return [Number.parseInt(red, 16), Number.parseInt(green, 16), Number.parseInt(blue, 16)];
  }
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)$/u.exec(color);
  if (rgb !== null) {
    const red = rgb.at(1);
    const green = rgb.at(2);
    const blue = rgb.at(3);
    if (red === undefined || green === undefined || blue === undefined) throw new Error(`Invalid color: ${color}`);
    return [Number(red), Number(green), Number(blue)];
  }
  throw new Error(`Unsupported color: ${color}`);
}

function relativeLuminance(color: string): number {
  const linearChannel = (channel: number): number => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  const [red, green, blue] = colorChannels(color);
  return (0.2126 * linearChannel(red)) + (0.7152 * linearChannel(green)) + (0.0722 * linearChannel(blue));
}

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
}

async function expectEmptyLiveRun(page: Page): Promise<void> {
  await expect(page.getByTestId("objective")).toHaveText("No retained run");
  await expect(page.getByTestId("run-profile")).toHaveText("not reported");
  await expect(page.getByTestId("run-state")).toHaveText("idle");
  await expect(page.getByTestId("elapsed-time")).toHaveText("not reported");
  await expect(page.locator("[data-role-status]")).toHaveText(["not reported", "not reported", "not reported"]);
  await expect(page.locator("[data-role-provider]")).toHaveText(["not reported", "not reported", "not reported"]);
  await expect(page.locator("[data-role-model]")).toHaveText(["not reported", "not reported", "not reported"]);
  await expect(page.locator("[data-role-phase]")).toHaveText(["not reported", "not reported", "not reported"]);
  await expect(page.locator("[data-role-calls]")).toHaveText(["not reported", "not reported", "not reported"]);
  await expect(page.locator("[data-role-tokens]")).toHaveText(["not reported", "not reported", "not reported"]);
  await expect(page.locator("[data-role-quality]")).toHaveText(["not reported", "not reported", "not reported"]);
  await expect(page.getByTestId("verification-status")).toHaveText("not reported");
  await expect(page.getByTestId("provider-calls")).toHaveText("not reported");
  await expect(page.getByTestId("audit-rounds")).toHaveText("not reported");
  await expect(page.getByTestId("changed-file-count")).toHaveText("not reported");
  await expect(page.getByTestId("fallback-count")).toHaveText("not reported");
  await expect(page.getByTestId("aggregate-token-total")).toHaveText("not reported");
  await expect(page.getByTestId("aggregate-usage-quality")).toHaveText("not reported");
  await expect(page.locator("[data-usage-input]")).toHaveText("not reported");
  await expect(page.locator("[data-usage-cached]")).toHaveText("not reported");
  await expect(page.locator("[data-usage-output]")).toHaveText("not reported");
  await expect(page.locator("[data-usage-coverage]")).toHaveText("not reported");
  await expect(page.locator("[data-activity-status]")).toHaveText("No activity reported");
}

async function selectView(page: Page, name: "Live Run" | "Run History" | "Provider Health" | "Configuration"): Promise<void> {
  await page.getByRole("tab", { name }).click();
  await expect(page.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name })).toBeVisible();
}

test.beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "three-aimigos-dashboard-browser-"));
  server = await startDashboardServer({
    root,
    assetRoot: join(process.cwd(), "assets", "dashboard"),
    dataService: fixtureDataService(),
    openBrowser: false
  });
});

test.afterAll(async () => {
  await server.close();
  if (root !== "") await rm(root, { recursive: true, force: true });
});

test.beforeEach(async ({ page }) => {
  snapshotReads = 0;
  terminalSnapshot = false;
  emptySnapshot = false;
  snapshotRunId = "dashboard-fixture-run";
  expectedProviderCalls = 3;
  historyRunId = "release-dashboard";
  openAiVersion = "0.87.0";
  architectModel = "gpt-5.5";
  snapshotBarrier = undefined;
  releaseSnapshotBarrier = undefined;
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", error => { errors.push(error.message); });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.clock.install({ time: new Date(FIXTURE_NOW) });
  await page.goto(server.authorizedUrl);
});

test.afterEach(({ page }) => {
  releaseSnapshotBarrier?.();
  expect(pageErrors.get(page) ?? []).toEqual([]);
});

test("renders and navigates all four operational views without layout failures", async ({ page }, testInfo) => {
  await expect(page).toHaveTitle("The Three AImigos | Dashboard");
  await expect(page.getByRole("banner")).toContainText("The Three AImigos");
  await expect(page.getByRole("main")).toContainText("Ship the package-ready dashboard");
  await expect(page.locator("[data-role-card]")).toHaveCount(3);
  await expect(page.locator('[data-role="architect"]')).toContainText("Architect");
  await expect(page.locator('[data-role="auditor"]')).toContainText("Auditor");
  await expect(page.locator('[data-role="visionary"]')).toContainText("Visionary");
  await expect(page.getByText("Architect handed implementation to Auditor")).toBeVisible();
  await expect(page.getByText("Visionary handed alternatives to Architect")).toBeVisible();
  await expect(page.getByTestId("connection-state")).toHaveText("live");
  await expect(page.getByTestId("aggregate-usage-quality")).toHaveText("partial estimate");
  await expect(page.getByTestId("aggregate-token-total")).toHaveText("1,248");
  await expect(page.getByTestId("verification-status")).toHaveText("audit in progress");
  await expect(page.getByTestId("provider-calls")).toHaveText("3 dispatched · 2 completed · 0 failed");
  await expect(page.getByTestId("audit-rounds")).toHaveText("1 / 2");
  await expect(page.getByTestId("changed-file-count")).toHaveText("7");
  await expect(page.getByTestId("fallback-count")).toHaveText("0");
  await expectStablePage(page);
  const liveScreenshot = await page.screenshot({ path: testInfo.outputPath("live-run.png"), fullPage: true });
  expect(liveScreenshot.byteLength).toBeGreaterThan(10_000);
  expect((await page.locator("body").innerText()).trim().length).toBeGreaterThan(300);

  await selectView(page, "Run History");
  await expect(page.getByRole("row", { name: /release-dashboard/u })).toContainText("exact");
  await expect(page.getByRole("row", { name: /provider-recovery/u })).toContainText("not reported");
  await expectStablePage(page);
  await page.screenshot({ path: testInfo.outputPath("run-history.png"), fullPage: true });

  await selectView(page, "Provider Health");
  await expect(page.getByText("authenticated", { exact: true })).toBeVisible();
  await expect(page.getByText("installed", { exact: true })).toBeVisible();
  await expect(page.getByText("verification-required", { exact: true })).toBeVisible();
  await expect(page.getByText("unavailable", { exact: true })).toBeVisible();
  await expectStablePage(page);
  await page.screenshot({ path: testInfo.outputPath("provider-health.png"), fullPage: true });

  await selectView(page, "Configuration");
  await expect(page.getByRole("tabpanel", { name: "Configuration" })).toContainText("full council");
  await expect(page.getByRole("tabpanel", { name: "Configuration" })).toContainText("gpt-5.5");
  await expect(page.getByRole("tabpanel", { name: "Configuration" })).toContainText("gemini-3.5");
  await expect(page.getByRole("tabpanel", { name: "Configuration" })).toContainText("claude-opus-4-8");
  if (testInfo.project.name === "mobile-390") {
    const widths = await page.locator("[data-config-summary]").evaluate(element => ({
      parent: element.getBoundingClientRect().width,
      last: element.lastElementChild?.getBoundingClientRect().width ?? 0
    }));
    expect(widths.last).toBeGreaterThan(widths.parent * 0.9);
  }
  await expectStablePage(page);
  await page.screenshot({ path: testInfo.outputPath("configuration.png"), fullPage: true });

  await selectView(page, "Live Run");
  await page.clock.fastForward(20_000);
  await expect(page.getByTestId("connection-state")).toHaveText("stale");
});

test("discovers a first run and a later run after terminal state without reloading", async ({ page }) => {
  emptySnapshot = true;
  await page.reload();
  await expectEmptyLiveRun(page);

  emptySnapshot = false;
  snapshotRunId = "future-run-1";
  await page.clock.fastForward(5_500);
  await expect(page.getByTestId("run-state")).toHaveText("running");
  await expect(page.getByTestId("connection-state")).toHaveText("live");

  expectedProviderCalls = 5;
  terminalSnapshot = true;
  await page.clock.fastForward(2_500);
  await expect(page.getByTestId("run-state")).toHaveText("completed");
  await expect(page.getByTestId("provider-calls")).toHaveText("3 dispatched · 3 completed · 0 failed · up to 5 planned");

  terminalSnapshot = false;
  expectedProviderCalls = 3;
  snapshotRunId = "future-run-2";
  await page.clock.fastForward(5_500);
  await expect(page.getByTestId("run-state")).toHaveText("running");
  await expect(page.getByTestId("objective")).toHaveText("Ship the package-ready dashboard");
});

test("stops dashboard polling after page teardown", async ({ page }) => {
  await expect(page.getByTestId("connection-state")).toHaveText("live");
  await page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent("pagehide")); });
  const readsAtTeardown = snapshotReads;
  await page.clock.fastForward(20_000);
  expect(snapshotReads).toBe(readsAtTeardown);
});

test("suspends polling while hidden and resumes when visible", async ({ page }) => {
  await expect(page.getByTestId("connection-state")).toHaveText("live");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const readsWhileHidden = snapshotReads;
  await page.clock.fastForward(20_000);
  expect(snapshotReads).toBe(readsWhileHidden);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => snapshotReads).toBeGreaterThan(readsWhileHidden);
});

test("deduplicates concurrent live snapshot refreshes", async ({ page }) => {
  await selectView(page, "Run History");
  snapshotBarrier = new Promise(resolve => { releaseSnapshotBarrier = resolve; });
  const readsBeforeRefresh = snapshotReads;

  await selectView(page, "Live Run");
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await new Promise(resolve => setTimeout(resolve, 100));

  expect(snapshotReads).toBe(readsBeforeRefresh + 1);
  releaseSnapshotBarrier?.();
  snapshotBarrier = undefined;
  await expect(page.getByTestId("connection-state")).toHaveText("live");
});

test("refreshes history, provider health, and configuration when each tab is activated", async ({ page }) => {
  historyRunId = "later-history-run";
  await selectView(page, "Run History");
  await expect(page.getByRole("row", { name: /later-history-run/u })).toBeVisible();

  openAiVersion = "0.88.0";
  await selectView(page, "Provider Health");
  await expect(page.getByText("version 0.88.0", { exact: true })).toBeVisible();

  architectModel = "gpt-5.5-refresh";
  await selectView(page, "Configuration");
  await expect(page.getByRole("tabpanel", { name: "Configuration" })).toContainText("gpt-5.5-refresh");
});

test("never presents missing live-run data as zero and clears stale populated values", async ({ page }) => {
  await page.route(/\/dashboard\.js(?:\?|$)/u, route => route.fulfill({
    body: "",
    contentType: "application/javascript",
    status: 200
  }));
  await page.reload();
  await expect(page.locator("[data-role-calls]")).toHaveText(["not reported", "not reported", "not reported"]);
  await page.unroute(/\/dashboard\.js(?:\?|$)/u);

  emptySnapshot = true;
  await page.reload();
  await expectEmptyLiveRun(page);

  emptySnapshot = false;
  await page.reload();
  await expect(page.getByTestId("aggregate-token-total")).toHaveText("1,248");
  await expect(page.getByTestId("provider-calls")).toHaveText("3 dispatched · 2 completed · 0 failed");
  await expect(page.locator('[data-role="architect"] [data-role-calls]')).toHaveText("1");

  emptySnapshot = true;
  await page.clock.fastForward(2_500);
  await expectEmptyLiveRun(page);
});

test("keeps small operational labels at WCAG AA contrast on dashboard backgrounds", async ({ page }) => {
  const colors = await page.evaluate(() => {
    const rootStyles = getComputedStyle(document.documentElement);
    const roleCard = document.querySelector<HTMLElement>("[data-role-card]");
    const roleLabel = roleCard?.querySelector<HTMLElement>("dt");
    const footer = document.querySelector<HTMLElement>(".app-footer");
    if (roleCard === null || roleLabel == null || footer === null) throw new Error("Contrast fixtures unavailable");
    return {
      dim: rootStyles.getPropertyValue("--dim").trim(),
      canvas: rootStyles.getPropertyValue("--canvas").trim(),
      surface: rootStyles.getPropertyValue("--surface").trim(),
      activeSurface: rootStyles.getPropertyValue("--surface-active").trim(),
      roleLabel: getComputedStyle(roleLabel).color,
      roleCard: getComputedStyle(roleCard).backgroundColor,
      footerLabel: getComputedStyle(footer).color,
      footerBackground: getComputedStyle(document.body).backgroundColor
    };
  });

  expect(colorChannels(colors.roleLabel)).toEqual(colorChannels(colors.dim));
  expect(colorChannels(colors.roleCard)).toEqual(colorChannels(colors.surface));
  expect(colorChannels(colors.footerLabel)).toEqual(colorChannels(colors.dim));
  expect(colorChannels(colors.footerBackground)).toEqual(colorChannels(colors.canvas));
  expect(contrastRatio(colors.dim, colors.canvas)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(colors.dim, colors.surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(colors.dim, colors.activeSurface)).toBeGreaterThanOrEqual(4.5);
});

test("announces concise activity status without making the rebuilt list live", async ({ page }) => {
  const activityList = page.locator("[data-activity-list]");
  const activityStatus = page.locator("[data-activity-status]");
  await expect(activityList).not.toHaveAttribute("aria-live", /.+/u);
  await expect(activityStatus).toHaveAttribute("role", "status");
  await expect(activityStatus).toHaveAttribute("aria-live", "polite");
  await expect(activityStatus).toHaveAttribute("aria-atomic", "true");
  await expect(activityStatus).toHaveText("6 activity events");

  emptySnapshot = true;
  await page.clock.fastForward(2_500);
  await expect(activityStatus).toHaveText("No activity reported");
});

import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardDataService } from "../../src/dashboard/data-service.js";
import {
  DASHBOARD_CONTENT_SECURITY_POLICY,
  runDashboardCommand,
  startDashboardServer,
  type DashboardServer
} from "../../src/dashboard/server.js";

const roots: string[] = [];
const servers: DashboardServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.close()));
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function fixtureRoot(): Promise<{ root: string; assetRoot: string }> {
  const root = await mkdtemp(join(tmpdir(), "three-aimigos-dashboard-server-"));
  roots.push(root);
  const assetRoot = join(root, "assets", "dashboard");
  await mkdir(assetRoot, { recursive: true });
  await writeFile(join(assetRoot, "index.html"), "<!doctype html><link rel=\"stylesheet\" href=\"/dashboard.css?key=__THREE_AIMIGOS_DASHBOARD_KEY__\"><script src=\"/dashboard.js?key=__THREE_AIMIGOS_DASHBOARD_KEY__\"></script>", "utf8");
  await writeFile(join(assetRoot, "dashboard.css"), "body { color: white; }", "utf8");
  await writeFile(join(assetRoot, "dashboard.js"), "globalThis.dashboardLoaded = true;", "utf8");
  await writeFile(join(root, "package.json"), "{\"private\":\"do-not-serve\"}", "utf8");
  return { root, assetRoot };
}

function dataService(): DashboardDataService {
  return {
    ready: () => Promise.resolve(),
    readSnapshot: () => Promise.resolve({ schemaVersion: 1, snapshot: null }),
    readHistory: () => Promise.resolve({ schemaVersion: 1, runs: [] }),
    readProviders: () => Promise.resolve({ schemaVersion: 1, providers: [] }),
    readConfig: () => Promise.resolve({
      schemaVersion: 1,
      config: {
        schemaVersion: 1,
        profile: "standard",
        roles: {
          architect: { provider: "anthropic", model: "claude-opus-4-8", availability: "verified" },
          auditor: { provider: "openai", model: "gpt-5.5", availability: "verified" },
          visionary: { provider: "google-gemini", model: "gemini-3.5", availability: "known" }
        },
        requireCrossProviderAuditor: true,
        maxAuditRounds: 2,
        retention: "summary",
        allowFullCouncil: true
      }
    })
  };
}

function sessionKey(server: DashboardServer): string {
  const key = new URL(server.authorizedUrl).searchParams.get("key");
  if (key === null) throw new Error("missing dashboard session key");
  return key;
}

function authorizedUrl(server: DashboardServer, path: string): string {
  const url = new URL(path, server.url);
  url.searchParams.set("key", sessionKey(server));
  return url.toString();
}

async function startFixtureServer(options: Partial<Parameters<typeof startDashboardServer>[0]> = {}): Promise<DashboardServer> {
  const fixture = await fixtureRoot();
  const server = await startDashboardServer({
    root: fixture.root,
    assetRoot: fixture.assetRoot,
    dataService: dataService(),
    openBrowser: false,
    ...options
  });
  servers.push(server);
  return server;
}

async function availablePort(): Promise<number> {
  const server = createHttpServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  await new Promise<void>((resolve, reject) => server.close(error => {
    if (error === undefined) resolve();
    else reject(error);
  }));
  return address.port;
}

async function expectPortAvailable(port: number): Promise<void> {
  const server = createHttpServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  await new Promise<void>((resolve, reject) => server.close(error => {
    if (error === undefined) resolve();
    else reject(error);
  }));
}

async function rejectedStart(options: Parameters<typeof startDashboardServer>[0]): Promise<unknown> {
  let started: DashboardServer | undefined;
  let failure: unknown;
  try {
    started = await startDashboardServer(options);
  } catch (error) {
    failure = error;
  } finally {
    await started?.close();
  }
  expect(started).toBeUndefined();
  return failure;
}

describe("secured local dashboard server", () => {
  it("binds to loopback on an ephemeral port and creates a fresh high-entropy keyed URL", async () => {
    const first = await startFixtureServer();
    const second = await startFixtureServer();

    expect(first.address.host).toBe("127.0.0.1");
    expect(first.address.port).toBeGreaterThan(0);
    expect(first.url).toBe(`http://127.0.0.1:${String(first.address.port)}/`);
    expect(new URL(first.authorizedUrl).origin).toBe(new URL(first.url).origin);
    expect(sessionKey(first)).toMatch(/^[A-Za-z0-9_-]{43,}$/u);
    expect(sessionKey(second)).not.toBe(sessionKey(first));
  });

  it("requires authorization for every fixed route and serves no generic file paths", async () => {
    const server = await startFixtureServer();
    const routes = ["/", "/dashboard.css", "/dashboard.js", "/api/snapshot", "/api/history", "/api/providers", "/api/config"];

    for (const route of routes) {
      expect((await fetch(new URL(route, server.url))).status).toBe(401);
      expect((await fetch(authorizedUrl(server, route))).status).toBe(200);
    }
    expect((await fetch(authorizedUrl(server, "/package.json"))).status).toBe(404);
    expect((await fetch(authorizedUrl(server, "/../package.json"))).status).toBe(404);
    expect((await fetch(authorizedUrl(server, "/%2e%2e/package.json"))).status).toBe(404);
  });

  it("serves the package dashboard shell and propagates authorization only to local assets and APIs", async () => {
    const root = await mkdtemp(join(tmpdir(), "three-aimigos-package-dashboard-"));
    roots.push(root);
    const server = await startDashboardServer({
      root,
      assetRoot: join(process.cwd(), "assets", "dashboard"),
      dataService: dataService(),
      openBrowser: false
    });
    servers.push(server);

    const response = await fetch(server.authorizedUrl);
    const html = await response.text();
    const key = sessionKey(server);
    const stylesheetPath = html.match(/<link[^>]+href="([^"]+)"/u)?.[1];
    const scriptPath = html.match(/<script[^>]+src="([^"]+)"/u)?.[1];

    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toBe(DASHBOARD_CONTENT_SECURITY_POLICY);
    expect(html).toContain("<header");
    expect(html).toContain("<nav aria-label=\"Dashboard views\"");
    expect(html).toContain("role=\"tablist\"");
    expect(html).toContain("<main");
    expect(html).toContain("<footer");
    expect(html).toContain("data-role=\"architect\"");
    expect(html).toContain("data-role=\"auditor\"");
    expect(html).toContain("data-role=\"visionary\"");
    expect(html).toContain("data-usage-quality");
    expect(html).not.toMatch(/<style\b|\sstyle=/iu);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/iu);
    expect(html).not.toContain("__THREE_AIMIGOS_DASHBOARD_KEY__");
    expect(html).toContain(`content="${key}"`);
    expect(stylesheetPath).toBe(`/dashboard.css?key=${key}`);
    expect(scriptPath).toBe(`/dashboard.js?key=${key}`);

    const stylesheet = await fetch(new URL(stylesheetPath as string, server.url));
    const script = await fetch(new URL(scriptPath as string, server.url));
    const css = await stylesheet.text();
    const javascript = await script.text();
    expect(stylesheet.status).toBe(200);
    expect(stylesheet.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(javascript).toContain("textContent");
    expect(javascript).not.toContain("innerHTML");
    expect(`${html}\n${css}\n${javascript}`).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/iu);
  });

  it("allows GET only and applies the complete security header set to every response", async () => {
    const server = await startFixtureServer();
    const authorized = authorizedUrl(server, "/api/snapshot");

    const success = await fetch(authorized);
    expect(success.headers.get("cache-control")).toBe("no-store");
    expect(success.headers.get("content-security-policy")).toBe(DASHBOARD_CONTENT_SECURITY_POLICY);
    expect(success.headers.get("x-content-type-options")).toBe("nosniff");
    expect(success.headers.get("referrer-policy")).toBe("no-referrer");
    expect(success.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect((await fetch(authorized, { method: "POST" })).status).toBe(405);
    expect((await fetch(authorized, { method: "DELETE" })).status).toBe(405);
    const unauthorized = await fetch(new URL("/api/snapshot", server.url), { method: "POST" });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get("content-security-policy")).toBe(DASHBOARD_CONTENT_SECURITY_POLICY);
  });

  it("validates and redacts JSON again at the HTTP boundary", async () => {
    const malicious = dataService();
    malicious.readSnapshot = () => Promise.resolve({
      schemaVersion: 1,
      snapshot: {
        schemaVersion: 1,
        runId: "http-boundary",
        objective: "Read C:\\Users\\Alice\\secret.txt for alice@example.com OPENAI_API_KEY=http-secret",
        profile: "focused",
        state: "running",
        startedAt: "2026-08-15T12:00:00.000Z",
        updatedAt: "2026-08-15T12:00:01.000Z",
        roles: [
          { role: "architect", provider: "anthropic", model: "claude-opus-4-8", phase: "execution", status: "running", completedCalls: 0 },
          { role: "auditor", provider: "openai", model: "gpt-5.5", phase: null, status: "pending", completedCalls: 0 },
          { role: "visionary", provider: "google-gemini", model: "gemini-3.5", phase: null, status: "pending", completedCalls: 0 }
        ],
        providerCalls: { expected: 3, dispatched: 1, completed: 0, failed: 0 },
        auditRounds: { current: 0, maximum: 2 },
        auditorVerdict: null,
        changedFileCount: 0,
        fallbackCount: 0,
        recovery: [],
        usage: { reporting: "pending" },
        activity: []
      }
    });
    const server = await startFixtureServer({ dataService: malicious });

    const response = await fetch(authorizedUrl(server, "/api/snapshot"));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("Read [PATH] for [REDACTED] OPENAI_API_KEY=[REDACTED]");
    expect(body).not.toMatch(/Alice|alice@example\.com|http-secret/u);

    malicious.readSnapshot = () => Promise.resolve({ schemaVersion: 1, snapshot: null, rawPrompt: "SECRET_RAW_PROMPT" } as never);
    const rejected = await fetch(authorizedUrl(server, "/api/snapshot"));
    expect(rejected.status).toBe(500);
    expect(await rejected.text()).not.toContain("SECRET_RAW_PROMPT");
  });

  it("refuses a fixed asset linked outside the asset root", async () => {
    const fixture = await fixtureRoot();
    const linkedAsset = join(fixture.assetRoot, "dashboard.js");
    const outsideAsset = join(fixture.root, "outside-dashboard.js");
    await rm(linkedAsset);
    await writeFile(outsideAsset, "globalThis.exposedOutsideAsset = true;", "utf8");
    await symlink(outsideAsset, linkedAsset, "file");
    const server = await startDashboardServer({
      root: fixture.root,
      assetRoot: fixture.assetRoot,
      dataService: dataService(),
      openBrowser: false
    });
    servers.push(server);

    const response = await fetch(authorizedUrl(server, "/dashboard.js"));
    const body = await response.text();

    expect(response.status).toBe(500);
    expect(body).not.toContain("exposedOutsideAsset");
  });

  it("rejects an asset root that is itself a symlink or junction before listening or opening a browser", async () => {
    const fixture = await fixtureRoot();
    const aliasParent = await mkdtemp(join(tmpdir(), "three-aimigos-dashboard-asset-alias-"));
    roots.push(aliasParent);
    const linkedAssetRoot = join(aliasParent, "dashboard");
    await symlink(fixture.assetRoot, linkedAssetRoot, process.platform === "win32" ? "junction" : "dir");
    const port = await availablePort();
    const opened = vi.fn(() => Promise.resolve());

    const failure = await rejectedStart({
      root: fixture.root,
      assetRoot: linkedAssetRoot,
      dataService: dataService(),
      port,
      openBrowser: true,
      openUrl: opened
    });

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toMatch(/root|link|reparse/iu);
    expect(opened).not.toHaveBeenCalled();
    await expectPortAvailable(port);
  });

  it("rejects a linked project root before listening", async () => {
    const fixture = await fixtureRoot();
    const aliasParent = await mkdtemp(join(tmpdir(), "three-aimigos-dashboard-project-alias-"));
    roots.push(aliasParent);
    const linkedProjectRoot = join(aliasParent, "project");
    await symlink(fixture.root, linkedProjectRoot, process.platform === "win32" ? "junction" : "dir");
    const port = await availablePort();

    const failure = await rejectedStart({
      root: linkedProjectRoot,
      assetRoot: fixture.assetRoot,
      port,
      openBrowser: false
    });

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toMatch(/root|link|reparse/iu);
    await expectPortAvailable(port);
  });

  it("rejects a missing asset root cleanly without listening or launching the browser", async () => {
    const fixture = await fixtureRoot();
    const port = await availablePort();
    const opened = vi.fn(() => Promise.resolve());

    const failure = await rejectedStart({
      root: fixture.root,
      assetRoot: join(fixture.root, "missing-dashboard-assets"),
      dataService: dataService(),
      port,
      openBrowser: true,
      openUrl: opened
    });

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toMatch(/root|missing|ENOENT/iu);
    expect(opened).not.toHaveBeenCalled();
    await expectPortAvailable(port);
  });

  it("serves empty optional snapshot and history state from a real project root", async () => {
    const fixture = await fixtureRoot();
    const server = await startDashboardServer({
      root: fixture.root,
      assetRoot: fixture.assetRoot,
      openBrowser: false
    });
    servers.push(server);

    const snapshotResponse = await fetch(authorizedUrl(server, "/api/snapshot"));
    const historyResponse = await fetch(authorizedUrl(server, "/api/history"));

    expect(snapshotResponse.status).toBe(200);
    expect(await snapshotResponse.json()).toEqual({ schemaVersion: 1, snapshot: null });
    expect(historyResponse.status).toBe(200);
    expect(await historyResponse.json()).toEqual({ schemaVersion: 1, runs: [] });
  });

  it("fails an explicit port collision and closes idempotently", async () => {
    const server = await startFixtureServer();
    const fixture = await fixtureRoot();

    await expect(startDashboardServer({
      root: fixture.root,
      assetRoot: fixture.assetRoot,
      dataService: dataService(),
      port: server.address.port,
      openBrowser: false
    })).rejects.toThrow(/port|address|use/iu);

    await Promise.all([server.close(), server.close(), server.close()]);
    await expect(fetch(authorizedUrl(server, "/api/snapshot"))).rejects.toThrow();
  });

  it("opens only the complete authorized URL after listening and honors no-open", async () => {
    const opened: string[] = [];
    const withOpen = await startFixtureServer({
      openBrowser: true,
      openUrl: async url => {
        opened.push(url);
        expect((await fetch(url)).status).toBe(200);
      }
    });
    expect(opened).toEqual([withOpen.authorizedUrl]);

    const skipped = vi.fn(() => Promise.resolve());
    await startFixtureServer({ openBrowser: false, openUrl: skipped });
    expect(skipped).not.toHaveBeenCalled();
  });

  it("keeps the command pending until a termination signal and shuts down once", async () => {
    const fixture = await fixtureRoot();
    const signals = new EventEmitter();
    const output: string[] = [];
    let settled = false;
    const pending = runDashboardCommand({
      root: fixture.root,
      assetRoot: fixture.assetRoot,
      dataService: dataService(),
      openBrowser: false,
      signals,
      writeOut: value => { output.push(value); }
    }).then(() => { settled = true; });

    await vi.waitFor(() => { expect(output).toHaveLength(1); });
    expect(settled).toBe(false);
    const printedUrl = output[0]?.replace(/^Dashboard: /u, "").trim();
    expect(printedUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?key=[A-Za-z0-9_-]{43,}$/u);
    expect((await fetch(printedUrl as string)).status).toBe(200);

    signals.emit("SIGINT");
    signals.emit("SIGINT");
    signals.emit("SIGTERM");
    await pending;
    expect(signals.listenerCount("SIGINT")).toBe(0);
    expect(signals.listenerCount("SIGTERM")).toBe(0);
    await expect(fetch(printedUrl as string)).rejects.toThrow();
  });
});

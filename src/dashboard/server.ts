import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server as HttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { z } from "zod";

import type { ProviderRegistry } from "../providers/registry.js";
import type { ProviderContext } from "../providers/types.js";
import {
  DashboardConfigResponseSchema,
  DashboardHistoryResponseSchema,
  DashboardProvidersResponseSchema,
  DashboardSnapshotResponseSchema,
  createDashboardDataService,
  validateDashboardResponse,
  type DashboardDataService,
  type DashboardFileSystem
} from "./data-service.js";
import { createContainedFileAccess } from "./file-access.js";

const LOOPBACK_HOST = "127.0.0.1" as const;
const SESSION_KEY_BYTES = 32;
const SESSION_KEY_PLACEHOLDER = "__THREE_AIMIGOS_DASHBOARD_KEY__";
const MAX_ASSET_BYTES = 1_048_576;

export const DASHBOARD_CONTENT_SECURITY_POLICY = "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const securityHeaders = Object.freeze({
  "Cache-Control": "no-store",
  "Content-Security-Policy": DASHBOARD_CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
});

const assetRoutes: ReadonlyMap<string, { name: string; contentType: string }> = new Map([
  ["/", { name: "index.html", contentType: "text/html; charset=utf-8" }],
  ["/dashboard.css", { name: "dashboard.css", contentType: "text/css; charset=utf-8" }],
  ["/dashboard.js", { name: "dashboard.js", contentType: "text/javascript; charset=utf-8" }]
]);

const apiRoutes = new Set(["/api/snapshot", "/api/history", "/api/providers", "/api/config"]);
const ErrorResponseSchema = z.object({ error: z.literal("dashboard data unavailable") }).strict();

export interface DashboardAddress {
  host: typeof LOOPBACK_HOST;
  port: number;
}

export interface DashboardServer {
  address: DashboardAddress;
  url: string;
  authorizedUrl: string;
  browserOpened: boolean;
  close(): Promise<void>;
}

export interface DashboardSignalSource {
  once(event: "SIGINT" | "SIGTERM", listener: () => void): unknown;
  removeListener(event: "SIGINT" | "SIGTERM", listener: () => void): unknown;
}

export interface StartDashboardServerOptions {
  root: string;
  assetRoot: string;
  port?: number;
  openBrowser?: boolean;
  openUrl?: (url: string) => Promise<void>;
  dataService?: DashboardDataService;
  registry?: ProviderRegistry;
  context?: ProviderContext;
  fileSystem?: DashboardFileSystem;
}

export interface RunDashboardCommandOptions extends StartDashboardServerOptions {
  writeOut(value: string): void;
  signals?: DashboardSignalSource;
}

function validPort(port: number | undefined): number {
  if (port === undefined) return 0;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("Dashboard port must be between 1 and 65535");
  return port;
}

function suppliedKey(url: URL): string | undefined {
  const values = url.searchParams.getAll("key");
  return values.length === 1 ? values[0] : undefined;
}

function authorized(expected: string, candidate: string | undefined): boolean {
  if (candidate === undefined) return false;
  const expectedBytes = Buffer.from(expected, "utf8");
  const candidateBytes = Buffer.from(candidate, "utf8");
  return expectedBytes.length === candidateBytes.length && timingSafeEqual(expectedBytes, candidateBytes);
}

function send(response: ServerResponse, status: number, body: string | Buffer, contentType: string, additionalHeaders: Record<string, string> = {}): void {
  response.writeHead(status, {
    ...securityHeaders,
    ...additionalHeaders,
    "Content-Type": contentType,
    "Content-Length": String(Buffer.byteLength(body))
  });
  response.end(body);
}

function sendText(response: ServerResponse, status: number, text: string, additionalHeaders: Record<string, string> = {}): void {
  send(response, status, `${text}\n`, "text/plain; charset=utf-8", additionalHeaders);
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  send(response, status, `${JSON.stringify(value)}\n`, "application/json; charset=utf-8");
}

async function apiPayload(pathname: string, service: DashboardDataService): Promise<unknown> {
  switch (pathname) {
    case "/api/snapshot":
      return validateDashboardResponse(DashboardSnapshotResponseSchema, await service.readSnapshot());
    case "/api/history":
      return validateDashboardResponse(DashboardHistoryResponseSchema, await service.readHistory());
    case "/api/providers":
      return validateDashboardResponse(DashboardProvidersResponseSchema, await service.readProviders());
    case "/api/config":
      return validateDashboardResponse(DashboardConfigResponseSchema, await service.readConfig());
    default:
      throw new Error("Unknown dashboard API route");
  }
}

function platformBrowserCommand(url: string): { command: string; arguments_: string[] } {
  switch (process.platform) {
    case "win32": return { command: "explorer.exe", arguments_: [url] };
    case "darwin": return { command: "open", arguments_: [url] };
    default: return { command: "xdg-open", arguments_: [url] };
  }
}

async function openDashboardUrl(url: string): Promise<void> {
  const launch = platformBrowserCommand(url);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(launch.command, launch.arguments_, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      shell: false
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function listen(server: HttpServer, port: number): Promise<AddressInfo> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => { reject(error); };
    server.once("error", onError);
    server.listen(port, LOOPBACK_HOST, () => {
      server.removeListener("error", onError);
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("Dashboard server did not provide a TCP address"));
        return;
      }
      resolve(address);
    });
  });
}

function closeServer(server: HttpServer): () => Promise<void> {
  let closePromise: Promise<void> | undefined;
  return () => {
    closePromise ??= new Promise<void>((resolve, reject) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(error => {
        if (error === undefined) resolve();
        else reject(error);
      });
      server.closeIdleConnections();
    });
    return closePromise;
  };
}

export async function startDashboardServer(options: StartDashboardServerOptions): Promise<DashboardServer> {
  const sessionKey = randomBytes(SESSION_KEY_BYTES).toString("base64url");
  const assetAccess = createContainedFileAccess(options.assetRoot, options.fileSystem);
  const service = options.dataService ?? createDashboardDataService({
    root: options.root,
    ...(options.registry === undefined ? {} : { registry: options.registry }),
    ...(options.context === undefined ? {} : { context: options.context }),
    ...(options.fileSystem === undefined ? {} : { fileSystem: options.fileSystem })
  });
  await assetAccess.ready();
  await service.ready();
  const server = createServer((request, response) => {
    void (async () => {
      let requestUrl: URL;
      try {
        requestUrl = new URL(request.url ?? "/", `http://${LOOPBACK_HOST}`);
      } catch {
        sendText(response, 401, "Unauthorized");
        return;
      }

      if (!authorized(sessionKey, suppliedKey(requestUrl))) {
        sendText(response, 401, "Unauthorized");
        return;
      }

      const asset = assetRoutes.get(requestUrl.pathname);
      const isApi = apiRoutes.has(requestUrl.pathname);
      if (asset === undefined && !isApi) {
        sendText(response, 404, "Not found");
        return;
      }
      if (request.method !== "GET") {
        sendText(response, 405, "Method not allowed", { Allow: "GET" });
        return;
      }

      try {
        if (asset !== undefined) {
          let contents = await assetAccess.readBuffer(join(options.assetRoot, asset.name), MAX_ASSET_BYTES);
          if (asset.name === "index.html") {
            contents = Buffer.from(contents.toString("utf8").replaceAll(SESSION_KEY_PLACEHOLDER, encodeURIComponent(sessionKey)), "utf8");
          }
          send(response, 200, contents, asset.contentType);
          return;
        }
        sendJson(response, 200, await apiPayload(requestUrl.pathname, service));
      } catch {
        sendJson(response, 500, ErrorResponseSchema.parse({ error: "dashboard data unavailable" }));
      }
    })().catch(() => {
      if (!response.headersSent) sendJson(response, 500, ErrorResponseSchema.parse({ error: "dashboard data unavailable" }));
      else response.destroy();
    });
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 1_000;
  server.maxHeadersCount = 32;

  const close = closeServer(server);
  const address = await listen(server, validPort(options.port));
  const url = `http://${LOOPBACK_HOST}:${String(address.port)}/`;
  const authorizedUrl = `${url}?key=${encodeURIComponent(sessionKey)}`;
  let browserOpened = false;
  if (options.openBrowser !== false) {
    try {
      await (options.openUrl ?? openDashboardUrl)(authorizedUrl);
      browserOpened = true;
    } catch {
      browserOpened = false;
    }
  }
  return {
    address: { host: LOOPBACK_HOST, port: address.port },
    url,
    authorizedUrl,
    browserOpened,
    close
  };
}

function waitForTermination(server: DashboardServer, signals: DashboardSignalSource): Promise<void> {
  return new Promise((resolve, reject) => {
    let shuttingDown = false;
    const cleanup = (): void => {
      signals.removeListener("SIGINT", shutdown);
      signals.removeListener("SIGTERM", shutdown);
    };
    const shutdown = (): void => {
      if (shuttingDown) return;
      shuttingDown = true;
      cleanup();
      void server.close().then(resolve, reject);
    };
    signals.once("SIGINT", shutdown);
    signals.once("SIGTERM", shutdown);
  });
}

export async function runDashboardCommand(options: RunDashboardCommandOptions): Promise<void> {
  const server = await startDashboardServer(options);
  try {
    options.writeOut(`Dashboard: ${server.authorizedUrl}\n`);
    await waitForTermination(server, options.signals ?? process);
  } finally {
    await server.close();
  }
}

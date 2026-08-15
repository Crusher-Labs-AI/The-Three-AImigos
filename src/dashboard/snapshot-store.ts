import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { dashboardCurrentPath } from "../config/paths.js";
import type { RoleId } from "../config/schema.js";
import { WorkflowRequestSchema, type WorkflowRequest } from "../orchestration/contracts.js";
import {
  aggregateProviderTokenUsage,
  type ProviderTokenUsage
} from "../providers/token-usage.js";
import { redactSensitiveText } from "../runtime/redact.js";
import {
  DashboardEventSchema,
  DashboardSnapshotSchema,
  type DashboardActivity,
  type DashboardEvent,
  type DashboardObserver,
  type DashboardRoleState,
  type DashboardSnapshot
} from "./contracts.js";

const roleNames: Record<RoleId, string> = {
  architect: "Architect",
  auditor: "Auditor",
  visionary: "Visionary"
};

function isPathTokenCharacter(character: string): boolean {
  return /[\p{L}\p{N}_.~+\-/\\]/u.test(character);
}

function isPathStartBoundary(value: string, index: number): boolean {
  if (index === 0) return true;
  return !/[\p{L}\p{N}_]/u.test(value[index - 1] ?? "");
}

function isPortableAbsolutePathStart(value: string, index: number): boolean {
  if (!isPathStartBoundary(value, index)) return false;
  const current = value[index];
  const next = value[index + 1];
  const afterNext = value[index + 2];
  if (current !== undefined && /[A-Za-z]/u.test(current) && next === ":") {
    return afterNext === "\\" || afterNext === "/";
  }
  if (current === "\\" && next === "\\") {
    return afterNext !== undefined && !/[\s\\]/u.test(afterNext);
  }
  return current === "/"
    && next !== undefined
    && next !== "/"
    && !/[\s,;!?\])}'"`}>|]/u.test(next);
}

function isPathTerminator(character: string): boolean {
  return !/\s/u.test(character) && !isPathTokenCharacter(character);
}

function pathTokenEnd(value: string, start: number): number {
  const drivePath = /[A-Za-z]/u.test(value[start] ?? "") && value[start + 1] === ":";
  const uncPath = value[start] === "\\" && value[start + 1] === "\\";
  let cursor = start + (drivePath ? 3 : uncPath ? 2 : 1);
  while (cursor < value.length) {
    const character = value[cursor] ?? "";
    if (isPathTerminator(character)) return cursor;
    if (!/\s/u.test(character)) {
      cursor += 1;
      continue;
    }

    const whitespaceStart = cursor;
    while (cursor < value.length && /\s/u.test(value[cursor] ?? "")) cursor += 1;
    if (cursor >= value.length || isPathTerminator(value[cursor] ?? "")) return whitespaceStart;
    let segmentEnd = cursor;
    while (
      segmentEnd < value.length
      && !/\s/u.test(value[segmentEnd] ?? "")
      && !isPathTerminator(value[segmentEnd] ?? "")
    ) {
      segmentEnd += 1;
    }
    const nextSegment = value.slice(cursor, segmentEnd);
    if (!/[\\/]/u.test(nextSegment) && !/\.[A-Za-z0-9][A-Za-z0-9._-]{0,15}$/u.test(nextSegment)) {
      return whitespaceStart;
    }
    cursor = segmentEnd;
  }
  return cursor;
}

function redactPortableAbsolutePaths(value: string): string {
  let redacted = "";
  let cursor = 0;
  while (cursor < value.length) {
    if (!isPortableAbsolutePathStart(value, cursor)) {
      redacted += value[cursor] ?? "";
      cursor += 1;
      continue;
    }
    redacted += "[PATH]";
    cursor = pathTokenEnd(value, cursor);
  }
  return redacted;
}

export function sanitizeDashboardDisplayText(value: string, maximum: number = 512): string {
  const withoutLineBreaks = value.replace(/[\r\n\u2028\u2029]/gu, "");
  const withoutControls = Array.from(withoutLineBreaks, character => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 0x1F || (codePoint >= 0x7F && codePoint <= 0x9F))
      ? ""
      : character;
  }).join("").replace(/\p{Cf}/gu, "");
  const redacted = redactSensitiveText(redactPortableAbsolutePaths(withoutControls))
    .replace(/\s+/gu, " ")
    .trim();
  return (redacted || "Unavailable").slice(0, maximum);
}

const safeDisplayText = sanitizeDashboardDisplayText;

function activityFor(event: DashboardEvent, sequence: number, at: string): DashboardActivity {
  switch (event.type) {
    case "workflow-started":
      return { sequence, at, type: event.type, category: "workflow", text: "Workflow started" };
    case "role-started":
      return {
        sequence,
        at,
        type: event.type,
        category: "role",
        text: `${roleNames[event.role]} started ${event.phase}`,
        role: event.role,
        phase: event.phase
      };
    case "provider-call-started":
      return {
        sequence,
        at,
        type: event.type,
        category: "provider",
        text: `${roleNames[event.role]} provider call dispatched`,
        role: event.role,
        phase: event.phase
      };
    case "provider-call-completed":
      return {
        sequence,
        at,
        type: event.type,
        category: "provider",
        text: `${roleNames[event.role]} provider call completed`,
        role: event.role,
        phase: event.phase
      };
    case "provider-call-failed":
      return {
        sequence,
        at,
        type: event.type,
        category: "provider",
        text: `${roleNames[event.role]} provider call failed`,
        role: event.role,
        phase: event.phase
      };
    case "role-completed":
      return {
        sequence,
        at,
        type: event.type,
        category: "role",
        text: `${roleNames[event.role]} completed ${event.phase}`,
        role: event.role,
        phase: event.phase
      };
    case "role-failed":
      return {
        sequence,
        at,
        type: event.type,
        category: "role",
        text: `${roleNames[event.role]} failed during ${event.phase}`,
        role: event.role,
        phase: event.phase
      };
    case "handoff-recorded":
      return {
        sequence,
        at,
        type: event.type,
        category: "handoff",
        text: event.source === "auditor" ? "Auditor handoff recorded" : "Full Council handoff recorded"
      };
    case "audit-verdict":
      return {
        sequence,
        at,
        type: event.type,
        category: "audit",
        text: `Auditor verdict: ${event.verdict}`,
        verdict: event.verdict
      };
    case "correction-started":
      return {
        sequence,
        at,
        type: event.type,
        category: "audit",
        text: `Correction round ${String(event.round)} started`
      };
    case "workflow-completed":
      return { sequence, at, type: event.type, category: "workflow", text: "Workflow completed" };
    case "workflow-failed":
      return { sequence, at, type: event.type, category: "workflow", text: `Workflow ended: ${event.state}` };
  }
}

function initialSnapshot(request: WorkflowRequest, at: string): DashboardSnapshot {
  const roles = (["architect", "auditor", "visionary"] as const).map(role => ({
    role,
    provider: request.config.roles[role].provider,
    model: safeDisplayText(request.config.roles[role].model, 512),
    phase: null,
    status: "pending" as const,
    completedCalls: 0
  }));
  return DashboardSnapshotSchema.parse({
    schemaVersion: 1,
    runId: request.runId,
    objective: safeDisplayText(request.objective, 240),
    profile: request.config.profile,
    state: "running",
    startedAt: at,
    updatedAt: at,
    roles,
    providerCalls: { expected: 0, dispatched: 0, completed: 0, failed: 0 },
    auditRounds: { current: 0, maximum: request.config.maxAuditRounds },
    auditorVerdict: null,
    changedFileCount: 0,
    fallbackCount: 0,
    recovery: [],
    usage: { reporting: "pending" },
    activity: []
  });
}

function combineUsage(
  current: ProviderTokenUsage | { reporting: "pending" } | undefined,
  next: ProviderTokenUsage | undefined
): ProviderTokenUsage {
  const values: ProviderTokenUsage[] = [];
  if (current !== undefined && current.reporting !== "pending") values.push(current);
  values.push(next ?? { reporting: "not-reported" });
  return aggregateProviderTokenUsage(values);
}

function updateRole(
  roles: readonly DashboardRoleState[],
  role: RoleId,
  update: (current: DashboardRoleState) => DashboardRoleState
): DashboardRoleState[] {
  return roles.map(current => current.role === role ? update(current) : current);
}

function terminalRoles(roles: readonly DashboardRoleState[], failed: boolean): DashboardRoleState[] {
  return roles.map(role => ({
    ...role,
    status: role.status === "pending"
      ? "skipped"
      : failed && role.status === "running" ? "failed" : role.status
  }));
}

function applyEvent(
  current: DashboardSnapshot,
  event: DashboardEvent,
  at: string
): DashboardSnapshot {
  if (event.runId !== current.runId) throw new Error("Dashboard event run does not match the active snapshot");
  const sequence = (current.activity.at(-1)?.sequence ?? 0) + 1;
  const activity = [...current.activity, activityFor(event, sequence, at)].slice(-100);
  let next: DashboardSnapshot = { ...current, updatedAt: at, activity };

  switch (event.type) {
    case "workflow-started":
      next = {
        ...next,
        providerCalls: { ...next.providerCalls, expected: event.expectedProviderCalls },
        auditRounds: { ...next.auditRounds, maximum: event.maxAuditRounds }
      };
      break;
    case "role-started":
      next = {
        ...next,
        roles: updateRole(next.roles, event.role, role => ({
          ...role,
          provider: event.provider,
          model: safeDisplayText(event.model, 512),
          phase: event.phase,
          status: "running"
        }))
      };
      break;
    case "provider-call-started":
      next = {
        ...next,
        providerCalls: { ...next.providerCalls, dispatched: next.providerCalls.dispatched + 1 }
      };
      break;
    case "provider-call-completed":
      next = {
        ...next,
        providerCalls: { ...next.providerCalls, completed: next.providerCalls.completed + 1 }
      };
      break;
    case "provider-call-failed":
      next = {
        ...next,
        providerCalls: { ...next.providerCalls, failed: next.providerCalls.failed + 1 }
      };
      break;
    case "role-completed": {
      const usage = event.usage ?? { reporting: "not-reported" as const };
      next = {
        ...next,
        roles: updateRole(next.roles, event.role, role => ({
          ...role,
          provider: event.provider,
          model: safeDisplayText(event.model, 512),
          phase: event.phase,
          status: "completed",
          completedCalls: role.completedCalls + 1,
          usage: combineUsage(role.usage, usage)
        })),
        changedFileCount: event.changedFileCount,
        usage: combineUsage(next.usage, usage)
      };
      break;
    }
    case "role-failed":
      next = {
        ...next,
        roles: updateRole(next.roles, event.role, role => ({
          ...role,
          provider: event.provider,
          model: safeDisplayText(event.model, 512),
          phase: event.phase,
          status: "failed",
          ...(event.usage === undefined ? {} : { usage: combineUsage(role.usage, event.usage) })
        })),
        ...(event.usage === undefined ? {} : { usage: combineUsage(next.usage, event.usage) })
      };
      break;
    case "handoff-recorded":
      break;
    case "audit-verdict":
      next = {
        ...next,
        auditorVerdict: event.verdict,
        auditRounds: { ...next.auditRounds, current: event.round }
      };
      break;
    case "correction-started":
      next = { ...next, auditRounds: { ...next.auditRounds, current: event.round } };
      break;
    case "workflow-completed":
      next = {
        ...next,
        state: event.state,
        completedAt: at,
        roles: terminalRoles(next.roles, false),
        auditRounds: { ...next.auditRounds, current: event.auditRounds },
        changedFileCount: event.changedFileCount,
        fallbackCount: event.fallbackCount,
        recovery: [...event.recovery],
        usage: next.usage.reporting === "pending" ? { reporting: "not-reported" } : next.usage
      };
      break;
    case "workflow-failed":
      next = {
        ...next,
        state: event.state,
        completedAt: at,
        roles: terminalRoles(next.roles, true),
        auditRounds: { ...next.auditRounds, current: event.auditRounds },
        changedFileCount: event.changedFileCount,
        fallbackCount: event.fallbackCount,
        recovery: [...event.recovery],
        usage: next.usage.reporting === "pending" ? { reporting: "not-reported" } : next.usage
      };
      break;
  }

  return DashboardSnapshotSchema.parse(next);
}

async function writeSnapshotAtomically(path: string, snapshot: DashboardSnapshot): Promise<void> {
  const directory = dirname(path);
  const temporaryPath = join(directory, `.${basename(path)}.${randomUUID()}.tmp`);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(temporaryPath, "", { encoding: "utf8", mode: 0o600, flag: "wx" });
  try {
    await writeFile(temporaryPath, `${JSON.stringify(snapshot, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "w"
    });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export function createDashboardObserver(root: string, input: WorkflowRequest): DashboardObserver {
  const request = WorkflowRequestSchema.parse(input);
  const currentPath = dashboardCurrentPath(root);
  let snapshot: DashboardSnapshot | undefined;
  let tail = Promise.resolve();

  return eventInput => {
    const operation = tail.then(async () => {
      const event = DashboardEventSchema.parse(eventInput);
      const at = new Date().toISOString();
      const next = applyEvent(snapshot ?? initialSnapshot(request, at), event, at);
      await writeSnapshotAtomically(currentPath, next);
      snapshot = next;
    });
    tail = operation.catch(() => undefined);
    return operation;
  };
}

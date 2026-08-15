(() => {
  "use strict";

  const RUNNING_POLL_INTERVAL_MS = 2_000;
  const IDLE_POLL_INTERVAL_MS = 5_000;
  const STALE_AFTER_MS = 12_000;
  const terminalStates = new Set([
    "completed", "user-decision-required", "blocked", "malformed-response", "failed", "timed-out",
    "canceled", "unsupported-command-surface", "permission-denied", "invalid-request"
  ]);
  const roleNames = Object.freeze({ architect: "Architect", auditor: "Auditor", visionary: "Visionary" });
  const providerNames = Object.freeze({
    anthropic: "Claude",
    openai: "Codex",
    "google-antigravity": "Antigravity",
    "google-gemini": "Gemini",
    xai: "Grok"
  });
  const qualityNames = Object.freeze({
    exact: "exact",
    "partial-estimate": "partial estimate",
    pending: "pending",
    "not-reported": "not reported"
  });

  const keyElement = document.querySelector('meta[name="three-aimigos-session-key"]');
  const sessionKey = keyElement instanceof HTMLMetaElement ? keyElement.content : "";
  let liveSnapshot = null;
  let pollTimer;
  let disposed = false;
  let snapshotRefresh;
  let historyRefresh;
  let providerRefresh;
  let configRefresh;

  function query(selector, root = document) {
    const element = root.querySelector(selector);
    if (!(element instanceof HTMLElement)) throw new Error(`Dashboard element unavailable: ${selector}`);
    return element;
  }

  function setText(selector, value, root = document) {
    query(selector, root).textContent = String(value);
  }

  function clear(element) {
    while (element.firstChild !== null) element.removeChild(element.firstChild);
  }

  function create(tag, className, text) {
    const element = document.createElement(tag);
    if (className !== "") element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function apiUrl(path) {
    if (!/^[A-Za-z0-9_-]{43,}$/u.test(sessionKey)) throw new Error("Dashboard session is unavailable");
    const url = new URL(path, window.location.origin);
    url.searchParams.set("key", sessionKey);
    return url;
  }

  async function readApi(path) {
    const response = await fetch(apiUrl(path), {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" }
    });
    if (!response.ok) throw new Error("Dashboard data unavailable");
    const payload = await response.json();
    if (payload === null || typeof payload !== "object" || payload.schemaVersion !== 1) throw new Error("Dashboard data unavailable");
    return payload;
  }

  function words(value) {
    return typeof value === "string" ? value.replaceAll("-", " ") : "not reported";
  }

  function count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? new Intl.NumberFormat("en-US").format(value) : "not reported";
  }

  function quality(usage, pending = false) {
    if (pending) return qualityNames.pending;
    const label = usage && typeof usage === "object" ? qualityNames[usage.reporting] : undefined;
    return label ?? qualityNames["not-reported"];
  }

  function tokenTotal(usage) {
    return usage && typeof usage === "object" ? count(usage.totalTokens) : "not reported";
  }

  function duration(startedAt, completedAt) {
    const start = Date.parse(startedAt);
    const end = completedAt === undefined ? Date.now() : Date.parse(completedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "not reported";
    const seconds = Math.floor((end - start) / 1_000);
    const minutes = Math.floor(seconds / 60);
    return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }

  function clockTime(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return "not reported";
    return new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(date);
  }

  function completedDate(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return "not reported";
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
  }

  function setConnection(state) {
    const element = query('[data-testid="connection-state"]');
    element.dataset.connectionState = state;
    element.textContent = state;
  }

  function refreshConnection() {
    if (liveSnapshot === null) return setConnection("idle");
    if (terminalStates.has(liveSnapshot.state)) return setConnection("complete");
    const updatedAt = Date.parse(liveSnapshot.updatedAt);
    if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > STALE_AFTER_MS) return setConnection("stale");
    setConnection("live");
  }

  function renderRole(role) {
    const card = document.querySelector(`[data-role="${role.role}"]`);
    if (!(card instanceof HTMLElement)) return;
    card.dataset.status = role.status;
    setText("[data-role-status]", words(role.status), card);
    setText("[data-role-provider]", providerNames[role.provider] ?? words(role.provider), card);
    setText("[data-role-model]", role.model, card);
    setText("[data-role-phase]", role.phase === null ? "pending" : words(role.phase), card);
    setText("[data-role-calls]", count(role.completedCalls), card);
    const isPending = role.status === "pending" || role.status === "running";
    setText("[data-role-tokens]", isPending && role.usage === undefined ? "pending" : tokenTotal(role.usage), card);
    setText("[data-role-quality]", quality(role.usage, isPending && role.usage === undefined), card);
  }

  function resetRole(roleId) {
    const card = document.querySelector(`[data-role="${roleId}"]`);
    if (!(card instanceof HTMLElement)) return;
    card.dataset.status = "pending";
    setText("[data-role-status]", "not reported", card);
    setText("[data-role-provider]", "not reported", card);
    setText("[data-role-model]", "not reported", card);
    setText("[data-role-phase]", "not reported", card);
    setText("[data-role-calls]", "not reported", card);
    setText("[data-role-tokens]", "not reported", card);
    setText("[data-role-quality]", "not reported", card);
  }

  function verification(snapshot) {
    if (snapshot.auditorVerdict === "APPROVED") return "approved";
    if (snapshot.auditorVerdict === "CHANGES_REQUIRED") return "changes required";
    if (snapshot.auditorVerdict === "BLOCKED") return "blocked";
    const auditor = snapshot.roles.find(role => role.role === "auditor");
    if (auditor && auditor.status === "running") return "audit in progress";
    return snapshot.state === "running" ? "pending" : "not reported";
  }

  function renderMetrics(snapshot) {
    setText('[data-testid="verification-status"]', verification(snapshot));
    const calls = snapshot.providerCalls;
    const planned = calls.expected > calls.dispatched ? ` · up to ${count(calls.expected)} planned` : "";
    setText('[data-testid="provider-calls"]', `${count(calls.dispatched)} dispatched · ${count(calls.completed)} completed · ${count(calls.failed)} failed${planned}`);
    setText('[data-testid="audit-rounds"]', `${count(snapshot.auditRounds.current)} / ${count(snapshot.auditRounds.maximum)}`);
    setText('[data-testid="changed-file-count"]', count(snapshot.changedFileCount));
    setText('[data-testid="fallback-count"]', count(snapshot.fallbackCount));
  }

  function resetMetrics() {
    setText('[data-testid="verification-status"]', "not reported");
    setText('[data-testid="provider-calls"]', "not reported");
    setText('[data-testid="audit-rounds"]', "not reported");
    setText('[data-testid="changed-file-count"]', "not reported");
    setText('[data-testid="fallback-count"]', "not reported");
  }

  function setActivityStatus(message) {
    const status = query("[data-activity-status]");
    if (status.textContent !== message) status.textContent = message;
  }

  function renderActivity(activity) {
    const list = query("[data-activity-list]");
    clear(list);
    if (!Array.isArray(activity) || activity.length === 0) {
      list.append(create("li", "empty-row", "No activity reported"));
      setActivityStatus("No activity reported");
      return;
    }
    const ordered = [...activity].sort((first, second) => first.sequence - second.sequence);
    for (const item of ordered) {
      const row = create("li", "activity-row");
      row.append(
        create("span", "activity-sequence", `#${String(item.sequence).padStart(2, "0")}`),
        create("span", "activity-category", words(item.category)),
        create("span", "activity-text", item.text),
        create("time", "activity-time", clockTime(item.at))
      );
      list.append(row);
    }
    setActivityStatus(`${count(ordered.length)} activity ${ordered.length === 1 ? "event" : "events"}`);
  }

  function renderUsage(usage) {
    setText('[data-testid="aggregate-token-total"]', tokenTotal(usage));
    setText('[data-testid="aggregate-usage-quality"]', quality(usage, usage?.reporting === "pending"));
    setText("[data-usage-input]", count(usage?.inputTokens));
    setText("[data-usage-cached]", count(usage?.cachedInputTokens));
    setText("[data-usage-output]", count(usage?.outputTokens));
    const coverage = usage?.coverage;
    setText("[data-usage-coverage]", coverage === undefined ? "not reported" : `${count(coverage.completeInvocations)} / ${count(coverage.totalInvocations)}`);
  }

  function renderSnapshot(snapshot) {
    liveSnapshot = snapshot;
    if (snapshot === null) {
      setText('[data-testid="objective"]', "No retained run");
      setText('[data-testid="run-profile"]', "not reported");
      const stateElement = query('[data-testid="run-state"]');
      stateElement.dataset.state = "idle";
      stateElement.textContent = "idle";
      setText('[data-testid="elapsed-time"]', "not reported");
      for (const roleId of Object.keys(roleNames)) resetRole(roleId);
      resetMetrics();
      renderActivity([]);
      renderUsage(undefined);
      refreshConnection();
      return;
    }
    setText('[data-testid="objective"]', snapshot.objective);
    setText('[data-testid="run-profile"]', words(snapshot.profile));
    const stateElement = query('[data-testid="run-state"]');
    stateElement.dataset.state = snapshot.state;
    stateElement.textContent = words(snapshot.state);
    setText('[data-testid="elapsed-time"]', duration(snapshot.startedAt, snapshot.completedAt));
    for (const role of snapshot.roles) renderRole(role);
    renderMetrics(snapshot);
    renderActivity(snapshot.activity);
    renderUsage(snapshot.usage);
    refreshConnection();
  }

  function cell(label, value) {
    const item = create("td", "", value);
    item.dataset.label = label;
    return item;
  }

  function renderHistory(runs) {
    const body = query("[data-history-body]");
    clear(body);
    if (!Array.isArray(runs) || runs.length === 0) {
      const row = create("tr", "");
      const empty = cell("", "No retained runs");
      empty.colSpan = 8;
      row.append(empty);
      body.append(row);
      setText("[data-history-status]", "empty");
      return;
    }
    for (const run of runs) {
      const row = create("tr", "");
      row.append(
        cell("run", run.runId),
        cell("completed", completedDate(run.completedAt)),
        cell("profile", words(run.profile)),
        cell("state", words(run.state)),
        cell("verdict", run.verdict === null ? "not reported" : words(run.verdict).toLowerCase()),
        cell("files", count(run.changedFileCount)),
        cell("tokens", tokenTotal(run.usage)),
        cell("quality", quality(run.usage))
      );
      body.append(row);
    }
    setText("[data-history-status]", `${count(runs.length)} retained`);
  }

  function renderProviders(providers) {
    const list = query("[data-provider-list]");
    clear(list);
    if (!Array.isArray(providers) || providers.length === 0) {
      list.append(create("p", "empty-row", "No providers reported"));
      setText("[data-provider-status]", "empty");
      return;
    }
    for (const provider of providers) {
      const row = create("article", "provider-row");
      row.setAttribute("role", "listitem");
      const health = create("span", "provider-health", provider.status);
      health.dataset.health = provider.status;
      row.append(
        create("span", "provider-name", providerNames[provider.provider] ?? words(provider.provider)),
        create("span", "provider-version", provider.version === undefined ? "version not reported" : `version ${provider.version}`),
        health
      );
      list.append(row);
    }
    setText("[data-provider-status]", `${count(providers.length)} checked`);
  }

  function summaryItem(label, value) {
    const item = create("div", "");
    item.append(create("dt", "", label), create("dd", "", value));
    return item;
  }

  function renderConfig(config) {
    const summary = query("[data-config-summary]");
    clear(summary);
    summary.append(
      summaryItem("profile", words(config.profile)),
      summaryItem("audit rounds", count(config.maxAuditRounds)),
      summaryItem("cross-provider audit", config.requireCrossProviderAuditor ? "required" : "not required"),
      summaryItem("retention", words(config.retention)),
      summaryItem("full council", config.allowFullCouncil ? "enabled" : "disabled")
    );
    const roles = query("[data-config-roles]");
    clear(roles);
    for (const roleId of ["architect", "auditor", "visionary"]) {
      const assignment = config.roles[roleId];
      const row = create("tr", "");
      row.append(
        cell("role", roleNames[roleId]),
        cell("provider", providerNames[assignment.provider] ?? words(assignment.provider)),
        cell("model", assignment.model),
        cell("availability", words(assignment.availability))
      );
      roles.append(row);
    }
    setText("[data-config-status]", "read only");
  }

  function showLoadFailure(statusSelector, bodySelector, message) {
    setText(statusSelector, "disconnected");
    const body = query(bodySelector);
    clear(body);
    body.append(create("p", "empty-row error-row", message));
  }

  function refreshSnapshot() {
    snapshotRefresh ??= readApi("/api/snapshot")
      .then(payload => {
        if (!disposed) renderSnapshot(payload.snapshot ?? null);
      })
      .catch(() => {
        if (!disposed) setConnection("disconnected");
      })
      .finally(() => { snapshotRefresh = undefined; });
    return snapshotRefresh;
  }

  function schedulePoll() {
    window.clearTimeout(pollTimer);
    if (disposed || document.visibilityState !== "visible") return;
    const interval = liveSnapshot?.state === "running" ? RUNNING_POLL_INTERVAL_MS : IDLE_POLL_INTERVAL_MS;
    pollTimer = window.setTimeout(async () => {
      await refreshSnapshot();
      schedulePoll();
    }, interval);
  }

  function refreshHistory() {
    historyRefresh ??= readApi("/api/history")
      .then(payload => { if (!disposed) renderHistory(payload.runs); })
      .catch(() => {
        if (!disposed) showLoadFailure("[data-history-status]", "[data-history-body]", "Run history unavailable");
      })
      .finally(() => { historyRefresh = undefined; });
    return historyRefresh;
  }

  function refreshProviders() {
    providerRefresh ??= readApi("/api/providers")
      .then(payload => { if (!disposed) renderProviders(payload.providers); })
      .catch(() => {
        if (!disposed) showLoadFailure("[data-provider-status]", "[data-provider-list]", "Provider health unavailable");
      })
      .finally(() => { providerRefresh = undefined; });
    return providerRefresh;
  }

  function refreshConfig() {
    configRefresh ??= readApi("/api/config")
      .then(payload => { if (!disposed) renderConfig(payload.config); })
      .catch(() => { if (!disposed) setText("[data-config-status]", "disconnected"); })
      .finally(() => { configRefresh = undefined; });
    return configRefresh;
  }

  async function loadInitialData() {
    await Promise.all([
      refreshSnapshot(),
      refreshHistory(),
      refreshProviders(),
      refreshConfig()
    ]);
    schedulePoll();
  }

  function activateView(selectedTab) {
    const target = selectedTab.dataset.viewTarget;
    for (const tab of document.querySelectorAll('[role="tab"]')) {
      if (!(tab instanceof HTMLButtonElement)) continue;
      const selected = tab === selectedTab;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    for (const panel of document.querySelectorAll("[data-view-panel]")) {
      if (panel instanceof HTMLElement) panel.hidden = panel.dataset.viewPanel !== target;
    }
    if (target === "live") void refreshSnapshot().then(schedulePoll);
    if (target === "history") void refreshHistory();
    if (target === "providers") void refreshProviders();
    if (target === "config") void refreshConfig();
  }

  function configureTabs() {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]')).filter(tab => tab instanceof HTMLButtonElement);
    for (const tab of tabs) {
      tab.addEventListener("click", () => { activateView(tab); });
      tab.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const current = tabs.indexOf(tab);
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        const nextTab = tabs[next];
        if (nextTab !== undefined) {
          activateView(nextTab);
          nextTab.focus();
        }
      });
    }
  }

  document.addEventListener("visibilitychange", () => {
    window.clearTimeout(pollTimer);
    if (!disposed && document.visibilityState === "visible") void refreshSnapshot().then(schedulePoll);
  });

  window.addEventListener("pagehide", () => {
    disposed = true;
    window.clearTimeout(pollTimer);
  }, { once: true });

  configureTabs();
  void loadInitialData();
})();

import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const MAX_FRAME_BYTES = 32 * 1024 * 1024;

function getDefaultSockDir() {
  return process.env.AG_BRIDGE_SOCK_DIR || "/tmp/antigravity-browser-bridge";
}

function encodeFrame(obj) {
  const payload = Buffer.from(JSON.stringify(obj), "utf8");
  if (payload.length > MAX_FRAME_BYTES) {
    throw new Error(`Extension bridge frame length ${payload.length} exceeds 32 MiB`);
  }
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

class FrameReader {
  constructor(onFrame, onError) {
    this.buf = Buffer.alloc(0);
    this.onFrame = onFrame;
    this.onError = onError;
  }

  push(chunk) {
    if (!chunk || chunk.length === 0) return;
    this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32LE(0);
      if (len > MAX_FRAME_BYTES) {
        this.buf = Buffer.alloc(0);
        this.onError?.(new Error(`Extension bridge inbound frame ${len} exceeds 32 MiB`));
        return;
      }
      if (this.buf.length < 4 + len) break;
      const body = this.buf.subarray(4, 4 + len);
      this.buf = this.buf.subarray(4 + len);
      let msg;
      try {
        msg = JSON.parse(body.toString("utf8"));
      } catch (err) {
        this.onError?.(err);
        continue;
      }
      this.onFrame(msg);
    }
  }
}

const MAX_EXPRESSION_CACHE_KEYS = 128;
const MAX_CACHED_EXPRESSION_LENGTH = 32768;
const MAX_TAB_REPLACED_ALIASES = 512;
export const DEFAULT_WORKSPACE_GROUP_COLOR = "green";

/**
 * Persistent Unix Domain Socket Client connected to one running `antigravity-native-host.mjs` instance
 * (corresponding to one live Chromium/Brave/Chrome/Edge/Arc profile with the unpacked MV3 extension).
 */
export class ExtensionSocketClient extends EventEmitter {
  constructor(sockPath) {
    super();
    this.setMaxListeners(0);
    this.sockPath = sockPath;
    this.socket = null;
    this.connected = false;
    this.closed = false;
    this.nextId = 1;
    this.pending = new Map();
    this.info = null;
    this.hostPid = null;
    this.registeredExpressionKeys = new Set();
    this.downloadsById = new Map();
    this.tabReplacedAliases = new Map(); // oldTabId (number) -> newTabId (number)
    this.workspaceGroupsByWindow = new Map(); // windowId (number) -> { windowId, groupId, title, color, ... }
    this.annotationCountByTabId = new Map(); // tabId (number) -> count (number)
    this.lastEventAt = 0;
    this.focusSummary = null;
  }

  async connect(timeoutMs = 1500) {
    if (this.connected && this.socket && !this.socket.destroyed) return this;
    await new Promise((resolve, reject) => {
      const sock = net.createConnection(this.sockPath);
      const timer = setTimeout(() => {
        try {
          sock.destroy();
        } catch {}
        reject(new Error(`Timed out connecting to extension bridge socket ${this.sockPath}`));
      }, timeoutMs);

      const reader = new FrameReader(
        (msg) => this._handleMessage(msg),
        () => {
          try {
            sock.destroy();
          } catch {}
        },
      );

      sock.once("connect", () => {
        clearTimeout(timer);
        this.socket = sock;
        this.connected = true;
        resolve();
      });

      sock.on("data", (chunk) => reader.push(chunk));

      const onDisconnect = (err) => {
        clearTimeout(timer);
        const wasConnected = this.connected;
        this.connected = false;
        if (this.socket === sock) this.socket = null;
        const reason = err instanceof Error ? err : new Error("Extension bridge socket closed");
        for (const [, p] of this.pending.entries()) {
          clearTimeout(p.timer);
          p.reject(reason);
        }
        this.pending.clear();
        if (wasConnected) {
          this.emit("disconnected", reason);
        } else {
          reject(reason);
        }
      };

      sock.once("error", onDisconnect);
      sock.once("close", () => onDisconnect(new Error("Extension bridge socket closed")));
    });

    const info = await this.request("getInfo", {}, Math.min(2000, timeoutMs + 500));
    this.info = info;
    const m = /bridge-(\d+)\.sock$/.exec(path.basename(this.sockPath));
    if (m) this.hostPid = Number(m[1]);
    return this;
  }

  _handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.id !== undefined && msg.id !== null && !msg.method) {
      const entry = this.pending.get(String(msg.id));
      if (!entry) return;
      this.pending.delete(String(msg.id));
      clearTimeout(entry.timer);
      if (msg.error) {
        const err = new Error(msg.error.message || JSON.stringify(msg.error));
        err.code = msg.error.code;
        entry.reject(err);
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }

    if (msg.method === "bridgeHello" && msg.params) {
      this.lastEventAt = Date.now();
      this.info = { ...(this.info || {}), ...msg.params };
      if (msg.params.hostPid) this.hostPid = msg.params.hostPid;
      this.emit("hello", this.info);
      return;
    }

    if (msg.method === "downloadEvent" && msg.params) {
      this.lastEventAt = Date.now();
      this._recordDownloadEvent(msg.params);
      this.emit("downloadEvent", msg.params);
      return;
    }

    if (msg.method === "tabReplaced" && msg.params) {
      this.lastEventAt = Date.now();
      const normalized = this._recordTabReplaced(msg.params);
      if (normalized) {
        this.annotationCountByTabId.delete(normalized.oldTabId);
        this.emit("tabReplaced", normalized);
      }
      return;
    }

    if (msg.method === "annotationsChanged" && msg.params) {
      this.lastEventAt = Date.now();
      const rawTabId = msg.params.tabId;
      const tabId = rawTabId != null ? this.resolveTabId(rawTabId) : null;
      const count = Math.max(0, Number(msg.params.count ?? 0) || 0);
      if (typeof tabId === "number" && Number.isInteger(tabId)) {
        if (count > 0) this.annotationCountByTabId.set(tabId, count);
        else this.annotationCountByTabId.delete(tabId);
      }
      this.emit("annotationsChanged", {
        ...msg.params,
        ...(tabId != null ? { tabId } : {}),
        count,
      });
      return;
    }

    if (msg.method === "workspaceGroupUpdated" && msg.params) {
      this.lastEventAt = Date.now();
      const winId = Number(msg.params.windowId);
      const dissolved = Boolean(msg.params.dissolved || msg.params.groupId == null || Number(msg.params.groupId) < 0);
      const normalized = {
        ...msg.params,
        color: msg.params.color || DEFAULT_WORKSPACE_GROUP_COLOR,
        dissolved,
      };
      if (Number.isInteger(winId)) {
        if (dissolved) this.workspaceGroupsByWindow.delete(winId);
        else this.workspaceGroupsByWindow.set(winId, normalized);
      }
      this.emit("workspaceGroupUpdated", normalized);
      return;
    }

    if (msg.method) {
      this.lastEventAt = Date.now();
      this.emit(msg.method, msg.params || {});
    }
  }

  _recordTabReplaced(ev) {
    const oldTabId = Number(ev?.oldTabId ?? ev?.removedTabId);
    const newTabId = Number(ev?.newTabId ?? ev?.addedTabId);
    if (
      !Number.isInteger(oldTabId) ||
      !Number.isInteger(newTabId) ||
      oldTabId <= 0 ||
      newTabId <= 0 ||
      oldTabId === newTabId
    ) {
      return null;
    }
    // Whenever `newTabId` becomes a live replacement, clear any stale outgoing alias
    // from a prior lifecycle so recycled Chrome tab IDs (e.g. 10 -> 20, later 30 -> 10) never chain to a dead tab.
    this.tabReplacedAliases.delete(newTabId);
    if (this.tabReplacedAliases.has(oldTabId)) {
      this.tabReplacedAliases.delete(oldTabId);
    }
    this.tabReplacedAliases.set(oldTabId, newTabId);
    while (this.tabReplacedAliases.size > MAX_TAB_REPLACED_ALIASES) {
      const oldest = this.tabReplacedAliases.keys().next().value;
      if (oldest === undefined) break;
      this.tabReplacedAliases.delete(oldest);
    }
    return {
      oldTabId,
      newTabId,
      removedTabId: oldTabId,
      addedTabId: newTabId,
    };
  }

  resolveTabId(tabId) {
    if (tabId == null) return tabId;
    const isNum = typeof tabId === "number" && Number.isInteger(tabId);
    const isNumStr = typeof tabId === "string" && /^\d+$/.test(tabId.trim());
    if (!isNum && !isNumStr) return tabId;
    let current = Number(tabId);
    const visited = new Set([current]);
    for (let hops = 0; hops < 16; hops += 1) {
      const next = this.tabReplacedAliases.get(current);
      if (next == null || visited.has(next)) break;
      visited.add(next);
      current = next;
    }
    return current;
  }

  async captureVisibleTab(tabId, opts = {}) {
    const resolvedTabId = tabId != null ? this.resolveTabId(tabId) : undefined;
    const format = opts?.format === "png" ? "png" : "jpeg";
    const quality = opts?.quality != null ? Number(opts.quality) : 70;
    const timeoutMs = opts?.timeoutMs != null ? Number(opts.timeoutMs) : 4000;
    const params = {
      ...(resolvedTabId != null ? { tabId: resolvedTabId } : {}),
      ...(opts?.windowId != null ? { windowId: Number(opts.windowId) } : {}),
      format,
      ...(format === "jpeg" ? { quality } : {}),
    };
    return await this.request("captureVisibleTab", params, timeoutMs);
  }

  _recordDownloadEvent(ev) {
    if (ev.event === "created" && ev.item && ev.item.id != null) {
      this.downloadsById.set(ev.item.id, { ...ev.item });
    } else if (ev.event === "changed" && ev.delta && ev.delta.id != null) {
      const prev = this.downloadsById.get(ev.delta.id) || { id: ev.delta.id };
      const next = { ...prev };
      for (const [k, v] of Object.entries(ev.delta)) {
        if (k === "id") continue;
        if (v && typeof v === "object" && "current" in v) {
          next[k] = v.current;
        }
      }
      this.downloadsById.set(ev.delta.id, next);
    }
  }

  request(method, params = {}, timeoutMs = 15000) {
    if (!this.connected || !this.socket || this.socket.destroyed) {
      return Promise.reject(new Error(`Extension bridge socket disconnected (${this.sockPath})`));
    }
    let effectiveParams = params;
    if (params && typeof params === "object" && params.tabId != null && method !== "tabReplaced") {
      const resolvedTabId = this.resolveTabId(params.tabId);
      if (resolvedTabId !== params.tabId) {
        effectiveParams = { ...params, tabId: resolvedTabId };
      }
    }
    const id = String(this.nextId++);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Extension RPC '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.socket.write(
          encodeFrame({
            jsonrpc: "2.0",
            id,
            method,
            params: effectiveParams,
          }),
        );
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  _rememberCachedExpressionKey(hashKey) {
    if (this.registeredExpressionKeys.has(hashKey)) {
      this.registeredExpressionKeys.delete(hashKey);
    }
    this.registeredExpressionKeys.add(hashKey);
    while (this.registeredExpressionKeys.size > MAX_EXPRESSION_CACHE_KEYS) {
      const oldest = this.registeredExpressionKeys.values().next().value;
      if (oldest === undefined) break;
      this.registeredExpressionKeys.delete(oldest);
    }
  }

  async sendCdpWithCache(
    { tabId, targetId, sessionId, method, params = {}, cache = true },
    timeoutMs = 15000,
  ) {
    const resolvedTabId = tabId != null ? this.resolveTabId(tabId) : tabId;
    const canCache =
      cache !== false &&
      method === "Runtime.evaluate" &&
      typeof params?.expression === "string" &&
      params.expression.length >= 1400 &&
      params.expression.length <= MAX_CACHED_EXPRESSION_LENGTH;

    if (!canCache) {
      return await this.request(
        "sendCdp",
        { tabId: resolvedTabId, targetId, sessionId, method, params },
        timeoutMs,
      );
    }

    const hashKey = `expr_${crypto.createHash("sha1").update(params.expression).digest("hex").slice(0, 20)}`;
    if (!this.registeredExpressionKeys.has(hashKey)) {
      await this.request("registerCachedExpression", { key: hashKey, expression: params.expression }, 5000);
    }
    this._rememberCachedExpressionKey(hashKey);

    const slimParams = { ...params };
    delete slimParams.expression;
    try {
      return await this.request(
        "sendCdp",
        {
          tabId: resolvedTabId,
          targetId,
          sessionId,
          method,
          params: slimParams,
          expressionCacheKey: hashKey,
        },
        timeoutMs,
      );
    } catch (err) {
      if (err?.code === -32004 || /cache miss/i.test(err?.message || "")) {
        this.registeredExpressionKeys.delete(hashKey);
        await this.request("registerCachedExpression", { key: hashKey, expression: params.expression }, 5000);
        this._rememberCachedExpressionKey(hashKey);
        return await this.request(
          "sendCdp",
          {
            tabId: resolvedTabId,
            targetId,
            sessionId,
            method,
            params: slimParams,
            expressionCacheKey: hashKey,
          },
          timeoutMs,
        );
      }
      throw err;
    }
  }

  close() {
    this.closed = true;
    this.connected = false;
    this.tabReplacedAliases.clear();
    this.workspaceGroupsByWindow.clear();
    this.annotationCountByTabId.clear();
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {}
      this.socket = null;
    }
  }
}

/**
 * Drop-in CDP Connection adapter backed by `ExtensionSocketClient` (`chrome.debugger` 1.3).
 * Implements the exact `ensureTargetSession(targetId)` + `send(method, params, sessionId, timeoutMs)`
 * + EventEmitter (`cdpEvent`, `cdpDetached`) contract expected by `CDPTabController`!
 */
export class ExtensionCDPConnection extends EventEmitter {
  /**
   * @param {ExtensionSocketClient} client
   * @param {string} browserId
   */
  constructor(client, browserId) {
    super();
    this.setMaxListeners(0);
    this.client = client;
    this.browserId = browserId;
    this.isExtension = true;
    /** @type {Map<string, string>} targetId ("ext-tab-42") -> sessionId ("ext-session-42") */
    this.targetSessions = new Map();
    /** @type {Map<string, { tabId: number, childTargetId: string }>} childSessionId -> route */
    this.childSessions = new Map();

    this._onCdpEvent = (ev) => {
      const tabId = ev.tabId;
      const rootSessionId = tabId != null ? `ext-session-${tabId}` : null;
      const effectiveSessionId = ev.sessionId || rootSessionId;

      if (ev.method === "Target.attachedToTarget" && ev.params?.sessionId && ev.params?.targetInfo?.targetId) {
        this.childSessions.set(ev.params.sessionId, {
          tabId,
          childTargetId: ev.params.targetInfo.targetId,
        });
      } else if (ev.method === "Target.detachedFromTarget" && ev.params?.sessionId) {
        this.childSessions.delete(ev.params.sessionId);
      }

      if (ev.method === "Page.screencastFrame" && ev.params?.sessionId != null && tabId != null) {
        this.client
          .request("sendCdp", {
            tabId,
            method: "Page.screencastFrameAck",
            params: { sessionId: ev.params.sessionId },
          })
          .catch(() => {});
      }

      this.emit("cdpEvent", {
        tabId,
        targetId: ev.targetId || (tabId != null ? `${this.browserId}:ext-tab-${tabId}` : null),
        sessionId: effectiveSessionId,
        rootSessionId,
        method: ev.method,
        params: ev.params || {},
      });
    };

    this._onCdpDetached = (ev) => {
      if (ev.tabId != null) {
        this.targetSessions.delete(`ext-tab-${ev.tabId}`);
        this.targetSessions.delete(`${this.browserId}:ext-tab-${ev.tabId}`);
        for (const [childSid, route] of Array.from(this.childSessions.entries())) {
          if (route.tabId === ev.tabId) {
            this.childSessions.delete(childSid);
          }
        }
      }
      this.emit("cdpDetached", {
        tabId: ev.tabId ?? null,
        targetId: ev.targetId || (ev.tabId != null ? `${this.browserId}:ext-tab-${ev.tabId}` : null),
        sessionId: ev.tabId != null ? `ext-session-${ev.tabId}` : null,
        reason: ev.reason || "detached",
      });
    };

    this._onTabReplaced = (ev) => {
      const oldTabId = Number(ev?.oldTabId ?? ev?.removedTabId);
      const newTabId = Number(ev?.newTabId ?? ev?.addedTabId);
      if (!Number.isInteger(oldTabId) || !Number.isInteger(newTabId) || oldTabId === newTabId) {
        return;
      }
      const oldSession = `ext-session-${oldTabId}`;
      for (const [key, sid] of Array.from(this.targetSessions.entries())) {
        if (
          key === `ext-tab-${oldTabId}` ||
          key === `${this.browserId}:ext-tab-${oldTabId}` ||
          sid === oldSession
        ) {
          this.targetSessions.delete(key);
        }
      }
      for (const [childSid, route] of Array.from(this.childSessions.entries())) {
        if (route.tabId === oldTabId) {
          this.childSessions.delete(childSid);
        }
      }
      this.emit("tabReplaced", {
        oldTabId,
        newTabId,
        removedTabId: oldTabId,
        addedTabId: newTabId,
        oldTargetId: `${this.browserId}:ext-tab-${oldTabId}`,
        newTargetId: `${this.browserId}:ext-tab-${newTabId}`,
      });
    };

    this._onAnnotationsChanged = (ev) => {
      const tabId = ev?.tabId != null ? this.client.resolveTabId(ev.tabId) : null;
      this.emit("annotationsChanged", {
        ...ev,
        tabId,
        targetId: ev?.targetId || (tabId != null ? `${this.browserId}:ext-tab-${tabId}` : null),
        count: Math.max(0, Number(ev?.count ?? 0) || 0),
      });
    };

    this._onWorkspaceGroupUpdated = (ev) => {
      this.emit("workspaceGroupUpdated", {
        ...ev,
        color: ev?.color || DEFAULT_WORKSPACE_GROUP_COLOR,
      });
    };

    this.client.on("cdpEvent", this._onCdpEvent);
    this.client.on("cdpDetached", this._onCdpDetached);
    this.client.on("tabReplaced", this._onTabReplaced);
    this.client.on("annotationsChanged", this._onAnnotationsChanged);
    this.client.on("workspaceGroupUpdated", this._onWorkspaceGroupUpdated);
  }

  static parseChromeTabId(targetIdOrSessionId) {
    const s = String(targetIdOrSessionId || "").trim();
    const m =
      /^(?:[a-z0-9_.-]+:)?ext-(?:tab|session)-(\d+)$/i.exec(s) || /^ext:(?:[a-z0-9_.-]+:)?(\d+)$/i.exec(s);
    return m ? Number(m[1]) : null;
  }

  resolveTabId(tabIdOrRef) {
    if (tabIdOrRef == null) return tabIdOrRef;
    if (typeof tabIdOrRef === "number" || (typeof tabIdOrRef === "string" && /^\d+$/.test(tabIdOrRef.trim()))) {
      return this.client.resolveTabId(Number(tabIdOrRef));
    }
    const parsed = ExtensionCDPConnection.parseChromeTabId(tabIdOrRef);
    if (parsed != null) {
      return this.client.resolveTabId(parsed);
    }
    return tabIdOrRef;
  }

  async captureVisibleTab(tabId, opts = {}) {
    const numId =
      typeof tabId === "number"
        ? tabId
        : ExtensionCDPConnection.parseChromeTabId(tabId) ??
          (tabId != null && /^\d+$/.test(String(tabId).trim()) ? Number(tabId) : null);
    const resolvedTabId = numId != null ? this.client.resolveTabId(numId) : undefined;
    return await this.client.captureVisibleTab(resolvedTabId, opts);
  }

  async ensureTargetSession(targetId) {
    const existing = this.targetSessions.get(targetId);
    if (existing) return existing;

    const rawTabId = ExtensionCDPConnection.parseChromeTabId(targetId);
    if (rawTabId == null) {
      throw new Error(`Invalid extension targetId: ${targetId}`);
    }
    const chromeTabId = this.client.resolveTabId(rawTabId);

    await this.client.request("attachDebugger", { tabId: chromeTabId }, 8000);
    const sessionId = `ext-session-${chromeTabId}`;
    this.targetSessions.set(targetId, sessionId);
    if (chromeTabId !== rawTabId) {
      this.targetSessions.set(`${this.browserId}:ext-tab-${chromeTabId}`, sessionId);
    }

    // Enable independent core CDP domains + Take Over binding concurrently, then enable OOPIF auto-attach cleanly
    await Promise.all([
      this.client.request("sendCdp", { tabId: chromeTabId, method: "Page.enable", params: {} }).catch(() => {}),
      this.client.request("sendCdp", { tabId: chromeTabId, method: "Runtime.enable", params: {} }).catch(() => {}),
      this.client.request("sendCdp", { tabId: chromeTabId, method: "DOM.enable", params: {} }).catch(() => {}),
      this.client.request("sendCdp", { tabId: chromeTabId, method: "Network.enable", params: {} }).catch(() => {}),
      this.client
        .request("sendCdp", {
          tabId: chromeTabId,
          method: "Runtime.addBinding",
          params: { name: "__agCuaControl" },
        })
        .catch(() => {}),
    ]);
    await this.client
      .request("sendCdp", {
        tabId: chromeTabId,
        method: "Target.setAutoAttach",
        params: {
          autoAttach: true,
          waitForDebuggerOnStart: false,
          flatten: true,
          filter: [{ type: "iframe", exclude: false }],
        },
      })
      .catch(() => {});

    return sessionId;
  }

  async send(method, params = {}, sessionId = undefined, timeoutMs = 15000, sendOptions = {}) {
    const cache = sendOptions?.cache !== false;
    const rootTabId = ExtensionCDPConnection.parseChromeTabId(sessionId);
    if (rootTabId != null) {
      const resolvedTabId = this.client.resolveTabId(rootTabId);
      return await this.client.sendCdpWithCache(
        {
          tabId: resolvedTabId,
          method,
          params,
          cache,
        },
        timeoutMs,
      );
    }

    // Child OOPIF session routing
    if (sessionId && this.childSessions.has(sessionId)) {
      const child = this.childSessions.get(sessionId);
      return await this.client.sendCdpWithCache(
        {
          tabId: this.client.resolveTabId(child.tabId),
          targetId: child.childTargetId,
          sessionId,
          method,
          params,
          cache,
        },
        timeoutMs,
      );
    }

    // Browser-level or explicit targetId call
    if (params?.targetId) {
      const tid = ExtensionCDPConnection.parseChromeTabId(params.targetId);
      if (tid != null) {
        return await this.client.sendCdpWithCache(
          { tabId: this.client.resolveTabId(tid), method, params, cache },
          timeoutMs,
        );
      }
      return await this.client.sendCdpWithCache(
        { targetId: params.targetId, sessionId, method, params, cache },
        timeoutMs,
      );
    }

    throw new Error(`ExtensionCDPConnection cannot route '${method}' without tab sessionId`);
  }

  async detachTab(chromeTabId) {
    const resolvedTabId = this.client.resolveTabId(chromeTabId);
    this.targetSessions.delete(`ext-tab-${chromeTabId}`);
    this.targetSessions.delete(`${this.browserId}:ext-tab-${chromeTabId}`);
    this.targetSessions.delete(`ext-tab-${resolvedTabId}`);
    this.targetSessions.delete(`${this.browserId}:ext-tab-${resolvedTabId}`);
    return await this.client.request("detachDebugger", { tabId: resolvedTabId }, 5000).catch(() => ({ ok: false }));
  }

  close() {
    this.client.off("cdpEvent", this._onCdpEvent);
    this.client.off("cdpDetached", this._onCdpDetached);
    this.client.off("tabReplaced", this._onTabReplaced);
    this.client.off("annotationsChanged", this._onAnnotationsChanged);
    this.client.off("workspaceGroupUpdated", this._onWorkspaceGroupUpdated);
    this.targetSessions.clear();
    this.childSessions.clear();
  }
}

/**
 * Discovers and maintains persistent connections to all live `antigravity-native-host` Unix sockets
 * in `/tmp/antigravity-browser-bridge/*.sock` (supports Chrome, Brave, Edge, Arc, Vivaldi, Opera simultaneously).
 */
export class ExtensionBridgeManager extends EventEmitter {
  constructor({ sockDir } = {}) {
    super();
    this.sockDir = sockDir || getDefaultSockDir();
    /** @type {Map<string, { browserId: string, client: ExtensionSocketClient, cdpConn: ExtensionCDPConnection }>} */
    this.bridgesBySock = new Map();
    /** @type {Map<string, { browserId: string, client: ExtensionSocketClient, cdpConn: ExtensionCDPConnection }>} */
    this.bridgesById = new Map();
  }

  async refresh() {
    let entries = [];
    try {
      entries = fs.readdirSync(this.sockDir);
    } catch {
      return this.getConnectedBrowsers();
    }

    const sockPaths = entries
      .filter((n) => n.endsWith(".sock"))
      .map((n) => path.join(this.sockDir, n));

    await Promise.all(
      sockPaths.map(async (sp) => {
        const existing = this.bridgesBySock.get(sp);
        if (existing && existing.client.connected) return;
        if (existing) {
          this._removeEntry(sp);
        }
        const client = new ExtensionSocketClient(sp);
        try {
          await client.connect(1200);
          const family = String(client.info?.browserFamily || "chrome").toLowerCase();
          const pidSuffix = client.hostPid || path.basename(sp, ".sock").replace(/^bridge-/, "");
          // Clean deterministic browserId: e.g. "ext-brave" (or "ext-brave-<pid>" if multiple profiles of same browser run)
          const baseId = `ext-${family}`;
          const existingSameFamily = this.bridgesById.get(baseId);
          const browserId =
            existingSameFamily && existingSameFamily.client.connected ? `${baseId}-${pidSuffix}` : baseId;

          const cdpConn = new ExtensionCDPConnection(client, browserId);
          const record = { browserId, sockPath: sp, client, cdpConn };
          this.bridgesBySock.set(sp, record);
          this.bridgesById.set(browserId, record);

          client.once("disconnected", () => {
            this._removeEntry(sp);
            this.emit("bridgeDisconnected", { browserId, sockPath: sp });
          });

          this.emit("bridgeConnected", record);
        } catch {
          client.close();
          // Prune dead socket if connect was refused
          try {
            const m = /bridge-(\d+)\.sock$/.exec(path.basename(sp));
            if (m) {
              const pid = Number(m[1]);
              try {
                process.kill(pid, 0);
              } catch (ke) {
                if (ke && ke.code === "ESRCH") fs.unlinkSync(sp);
              }
            }
          } catch {}
        }
      }),
    );

    // Best-effort lightweight metadata refresh so getBridge() ranks live profiles by focus/recency.
    await Promise.all(
      this.getConnectedBrowsers().map(async (rec) => {
        try {
          const res = await rec.client.request("listAllTabs", {}, 1500);
          if (Array.isArray(res?.tabs)) {
            this.updateBridgeFocusMetadata(rec, res.tabs, res);
          }
        } catch {}
      }),
    );

    return this.getConnectedBrowsers();
  }

  _resolveRecord(target) {
    if (!target) return null;
    if (typeof target === "string") {
      return this.bridgesById.get(target) || null;
    }
    if (target.client) return target;
    for (const rec of this.bridgesById.values()) {
      if (rec.client === target) return rec;
    }
    return null;
  }

  /**
   * Store summarized window/tab focus metadata on a connected bridge record
   * so `getBridge()` picks the active/focused profile deterministically.
   */
  updateBridgeFocusMetadata(target, tabs = [], meta = null) {
    const rec = this._resolveRecord(target);
    if (!rec) return null;
    const list = Array.isArray(tabs) ? tabs : [];
    let attachedTabCount = 0;
    let activeTabCount = 0;
    let focusedActiveCount = 0;
    let maxLastAccessed = 0;
    for (const t of list) {
      if (t?.attached === true || t?.ownership === "agent") {
        attachedTabCount += 1;
      }
      if (t?.active === true) {
        activeTabCount += 1;
        if (t?.windowFocused !== false) {
          focusedActiveCount += 1;
        }
      }
      const accessed = Number(t?.lastAccessed || 0);
      if (Number.isFinite(accessed) && accessed > maxLastAccessed) {
        maxLastAccessed = accessed;
      }
    }
    const summary = {
      tabCount: list.length,
      attachedTabCount,
      activeTabCount,
      focusedActiveCount,
      maxLastAccessed,
      hasFocus: Boolean(meta?.focused || meta?.hasFocus || focusedActiveCount > 0),
      lastEventAt: rec.client.lastEventAt || 0,
      updatedAt: Date.now(),
    };
    rec.client.focusSummary = summary;
    return summary;
  }

  _scoreBridgeRecord(rec) {
    const fsSummary = rec.client.focusSummary || {};
    const info = rec.client.info || {};
    const attached = Number(fsSummary.attachedTabCount || 0);
    const hasFocus = fsSummary.hasFocus || info.focused ? 1 : 0;
    const active = Number(fsSummary.activeTabCount || 0);
    const lastAccessed = Number(fsSummary.maxLastAccessed || 0);
    const lastEventAt = Number(rec.client.lastEventAt || fsSummary.lastEventAt || 0);
    const tabCount = Number(fsSummary.tabCount || 0);
    const pid = Number(rec.client.hostPid || 0);
    return [
      attached > 0 ? 1 : 0,
      attached,
      hasFocus,
      active > 0 ? 1 : 0,
      lastAccessed,
      lastEventAt,
      tabCount,
      pid,
    ];
  }

  _compareBridgeRecords(a, b) {
    const sa = this._scoreBridgeRecord(a);
    const sb = this._scoreBridgeRecord(b);
    for (let i = 0; i < sa.length; i += 1) {
      if (sb[i] !== sa[i]) return sb[i] - sa[i];
    }
    return String(a.browserId).localeCompare(String(b.browserId));
  }

  _removeEntry(sockPath) {
    const rec = this.bridgesBySock.get(sockPath);
    if (!rec) return;
    this.bridgesBySock.delete(sockPath);
    if (this.bridgesById.get(rec.browserId) === rec) {
      this.bridgesById.delete(rec.browserId);
    }
    rec.cdpConn.close();
    rec.client.close();
  }

  getConnectedBrowsers() {
    const out = [];
    for (const rec of this.bridgesById.values()) {
      if (!rec.client.connected) continue;
      out.push(rec);
    }
    return out;
  }

  getBridge(browserIdOrQuery) {
    const connected = this.getConnectedBrowsers();
    if (connected.length === 0) return null;

    if (!browserIdOrQuery) {
      const sorted = [...connected].sort((a, b) => this._compareBridgeRecords(a, b));
      return sorted[0] || null;
    }

    const raw = String(browserIdOrQuery).trim();
    const q = raw.toLowerCase();

    // Exact PID-suffixed browserId (`ext-chrome-12345`) wins immediately.
    if (/^ext-[a-z0-9-]+-\d+$/i.test(raw) && this.bridgesById.has(raw)) {
      const exact = this.bridgesById.get(raw);
      if (exact.client.connected) return exact;
    }

    const matches = connected.filter((rec) => {
      const id = rec.browserId.toLowerCase();
      const fam = String(rec.client.info?.browserFamily || "").toLowerCase();
      const bName = String(rec.client.info?.browserName || "").toLowerCase();
      return (
        id === q ||
        (fam && (fam === q || `ext-${fam}` === q || q.includes(fam))) ||
        (bName && bName.includes(q))
      );
    });

    if (matches.length > 0) {
      matches.sort((a, b) => this._compareBridgeRecords(a, b));
      return matches[0];
    }

    if (this.bridgesById.has(raw)) {
      const exact = this.bridgesById.get(raw);
      if (exact.client.connected) return exact;
    }
    return null;
  }

  closeAll() {
    for (const sp of Array.from(this.bridgesBySock.keys())) {
      this._removeEntry(sp);
    }
  }
}

/**
 * Client for Antigravity's documented Connect HTTP+JSON ConversationService API.
 * Never persists credentials to disk; reads ANTIGRAVITY_LS_ADDRESS and
 * ANTIGRAVITY_CSRF_TOKEN strictly from process environment at call time.
 */

export class ConversationApiClient {
  constructor(opts = {}) {
    this.env = opts.env || process.env;
    this.fetchImpl = opts.fetchImpl || globalThis.fetch;
    this.timeoutMs = opts.timeoutMs || 6000;
  }

  getAddress() {
    const addr = this.env.ANTIGRAVITY_LS_ADDRESS;
    return addr && String(addr).trim() ? String(addr).trim() : null;
  }

  getCsrfToken() {
    const tok = this.env.ANTIGRAVITY_CSRF_TOKEN;
    return tok && String(tok).trim() ? String(tok).trim() : null;
  }

  isAvailable() {
    return Boolean(this.getAddress() && this.getCsrfToken() && this.fetchImpl);
  }

  async rpc(method, body = {}) {
    const addr = this.getAddress();
    const token = this.getCsrfToken();
    if (!addr || !token) {
      return {
        ok: false,
        unavailable: true,
        error: "ConversationService environment variables not present in this process",
      };
    }
    const url = `http://${addr}/product.v1.ConversationService/${method}`;
    try {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": token,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { raw: text };
      }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: data?.message || data?.error || `HTTP ${res.status}`,
          data,
        };
      }
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        unavailable: true,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listAllConversations(opts = {}) {
    const includeArchived = opts.includeArchived !== false;
    const maxPages = opts.maxPages || 10;
    const pageSize = Math.min(100, Math.max(1, opts.pageSize || 100));
    const all = [];
    let pageToken = "";
    for (let page = 0; page < maxPages; page++) {
      const body = { pageSize, includeArchived };
      if (pageToken) body.pageToken = pageToken;
      if (opts.projectId) body.projectId = opts.projectId;
      if (typeof opts.parentConversationId === "string") {
        body.parentConversationId = opts.parentConversationId;
      }
      const res = await this.rpc("ListConversations", body);
      if (!res.ok) {
        if (all.length > 0) return { ok: true, conversations: all, partial: true };
        return { ok: false, unavailable: res.unavailable, error: res.error, conversations: [] };
      }
      const batch = Array.isArray(res.data?.conversations) ? res.data.conversations : [];
      all.push(...batch);
      pageToken = res.data?.nextPageToken || "";
      if (!pageToken) break;
    }
    return { ok: true, conversations: all };
  }

  async getConversation(conversationId) {
    return this.rpc("GetConversation", { conversationId });
  }

  async createConversation({ projectId, environmentId, title, tags, model, prompt }) {
    const body = {};
    if (projectId && projectId !== "outside-of-project") body.projectId = projectId;
    if (environmentId && body.projectId) body.environmentId = environmentId;
    if (title) body.title = title;
    if (Array.isArray(tags) && tags.length > 0) body.tags = tags;
    if (model) body.model = model;
    if (Array.isArray(prompt) && prompt.length > 0) body.prompt = prompt;
    const res = await this.rpc("CreateConversation", body);
    if (!res.ok) return res;
    return { ok: true, conversation: res.data?.conversation || res.data };
  }

  async updateConversation(conversationId, annotations) {
    const res = await this.rpc("UpdateConversation", { conversationId, annotations });
    if (!res.ok) return res;
    return { ok: true, conversation: res.data };
  }

  async deleteConversation(conversationId) {
    return this.rpc("DeleteConversation", { conversationId });
  }
}

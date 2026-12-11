import { BranchStore } from "../lib/store.mjs";
import { ConversationApiClient } from "../lib/conversation-api.mjs";

/**
 * Lightweight Antigravity lifecycle hook (SessionStart / PreInvocation / Stop).
 * - Records the currently active conversationId and metadata into PLUGIN_DATA/activity-cache.json.
 * - On SessionStart / Stop, if ConversationService env vars exist in this hook process,
 *   refreshes the non-sensitive conversation metadata cache (titles, parentConversationId,
 *   rootConversationId, annotations) without ever writing tokens to disk.
 * - Always emits strict empty JSON {} on stdout so it never disrupts the agent loop.
 */

async function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
    setTimeout(() => resolve(data), 1500);
  });
}

async function main() {
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const eventName = payload.hookEventName || "";

    // Debounce PreInvocation: only run once per user turn (invocationNum === 0)
    if (eventName === "PreInvocation" && Number(payload.invocationNum) > 0) {
      process.stdout.write("{}\n");
      return;
    }

    const store = new BranchStore(process.env.BRANCH_TREE_DATA_DIR);
    const convId = payload.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID;
    if (convId) {
      store.recordActivity({
        conversationId: convId,
        workspacePaths: payload.workspacePaths,
        cwd: payload.cwd,
        transcriptPath: payload.transcriptPath,
        modelName: payload.modelName,
        lastUserInput: payload.lastUserInput,
        hookEventName: eventName,
      });
    }

    // Opportunistically refresh non-sensitive ConversationService metadata on SessionStart / Stop
    if (eventName === "SessionStart" || eventName === "Stop") {
      const api = new ConversationApiClient({ timeoutMs: 2200 });
      if (api.isAvailable()) {
        const res = await api.listAllConversations({
          includeArchived: true,
          maxPages: 3,
          pageSize: 100,
        });
        if (res.ok && res.conversations.length > 0) {
          store.mergeConversationsCache(res.conversations);
        } else if (convId) {
          const single = await api.getConversation(convId);
          if (single.ok && single.data?.id) {
            store.mergeConversationsCache([single.data]);
          }
        }
      }
    }
  } catch {
    // Always fail open cleanly
  }
  process.stdout.write("{}\n");
}

main();

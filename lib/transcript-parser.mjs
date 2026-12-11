import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function resolveBrainDir(explicitBrainDir) {
  if (explicitBrainDir && explicitBrainDir.trim()) {
    return path.resolve(explicitBrainDir.trim());
  }
  const appData =
    process.env.ANTIGRAVITY_APP_DATA_DIR ||
    path.join(os.homedir(), ".gemini", "antigravity");
  return path.join(appData, "brain");
}

/**
 * Extracts the human user prompt from Antigravity's USER_INPUT wrapper
 * (<USER_REQUEST>...</USER_REQUEST>, stripping metadata/settings tags).
 */
export function extractUserRequestText(rawContent) {
  const s = String(rawContent || "");
  const match = s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  const inner = match ? match[1] : s;
  return inner
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "")
    .trim();
}

export function normalizeForHash(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function hashTurnText(text) {
  const norm = normalizeForHash(text);
  return crypto.createHash("sha256").update(norm, "utf8").digest("hex").slice(0, 16);
}

export function deriveTitleFromText(text, maxLen = 64) {
  const clean = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "Untitled Conversation";
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Parses a transcript.jsonl text buffer into structured turns, token stats,
 * models, tool usage, and timestamps.
 */
export function parseTranscriptContent(conversationId, rawText, fileStats = null) {
  const lines = String(rawText || "").split(/\r?\n/);
  const turns = [];
  let currentTurn = null;
  let totalSteps = 0;
  let firstTimestamp = null;
  let lastTimestamp = null;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalToolCalls = 0;
  const modelCounts = new Map();
  let firstSystemPreview = "";

  for (const line of lines) {
    if (!line || !line.trim()) continue;
    let step;
    try {
      step = JSON.parse(line);
    } catch {
      continue;
    }
    totalSteps++;
    const ts = step.created_at || null;
    if (ts) {
      if (!firstTimestamp) firstTimestamp = ts;
      lastTimestamp = ts;
    }

    if (step.type === "SYSTEM_MESSAGE" && !firstSystemPreview && step.content) {
      firstSystemPreview = String(step.content).replace(/\s+/g, " ").trim().slice(0, 160);
    }

    if (step.type === "USER_INPUT") {
      const userText = extractUserRequestText(step.content);
      currentTurn = {
        turnIndex: turns.length + 1,
        stepIndex: Number.isInteger(step.step_index) ? step.step_index : totalSteps - 1,
        stepIndexEnd: Number.isInteger(step.step_index) ? step.step_index : totalSteps - 1,
        createdAt: ts,
        userText,
        userPreview: deriveTitleFromText(userText, 180),
        userHash: hashTurnText(userText),
        assistantText: "",
        assistantPreview: "",
        models: [],
        toolCalls: {},
        toolCallCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
      };
      turns.push(currentTurn);
      continue;
    }

    if (step.type === "PLANNER_RESPONSE") {
      const inTok = Number(step.input_tokens) || 0;
      const outTok = Number(step.output_tokens) || 0;
      const cacheTok = Number(step.cache_read_tokens) || 0;
      totalInputTokens += inTok;
      totalOutputTokens += outTok;
      totalCacheReadTokens += cacheTok;

      if (step.model) {
        const m = String(step.model);
        modelCounts.set(m, (modelCounts.get(m) || 0) + 1);
      }

      const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
      totalToolCalls += calls.length;

      if (currentTurn) {
        if (Number.isInteger(step.step_index)) {
          currentTurn.stepIndexEnd = step.step_index;
        }
        currentTurn.inputTokens += inTok;
        currentTurn.outputTokens += outTok;
        currentTurn.cacheReadTokens += cacheTok;
        if (step.model && !currentTurn.models.includes(String(step.model))) {
          currentTurn.models.push(String(step.model));
        }
        for (const tc of calls) {
          const name = String(tc?.name || "tool");
          currentTurn.toolCalls[name] = (currentTurn.toolCalls[name] || 0) + 1;
          currentTurn.toolCallCount++;
        }
        if (typeof step.content === "string" && step.content.trim()) {
          currentTurn.assistantText = step.content.trim();
          currentTurn.assistantPreview = deriveTitleFromText(step.content, 240);
        }
      }
      continue;
    }

    if (currentTurn && Number.isInteger(step.step_index)) {
      currentTurn.stepIndexEnd = step.step_index;
    }
  }

  let primaryModel = null;
  let maxModelCount = 0;
  for (const [m, c] of modelCounts.entries()) {
    if (c > maxModelCount) {
      maxModelCount = c;
      primaryModel = m;
    }
  }

  const isSubagent = turns.length === 0 && totalSteps > 0;
  const derivedTitle =
    turns.length > 0
      ? deriveTitleFromText(turns[0].userText, 64)
      : firstSystemPreview
        ? `[Subagent] ${deriveTitleFromText(firstSystemPreview, 52)}`
        : `Conversation ${conversationId.slice(0, 8)}`;

  const fallbackCreated = fileStats?.birthtime ? fileStats.birthtime.toISOString() : null;
  const fallbackUpdated = fileStats?.mtime ? fileStats.mtime.toISOString() : null;

  return {
    id: conversationId,
    turns,
    isSubagent,
    derivedTitle,
    summary: turns[0]?.userPreview || firstSystemPreview || "",
    totalSteps,
    totalTurns: turns.length,
    totalToolCalls,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    primaryModel,
    firstTimestamp: firstTimestamp || fallbackCreated,
    lastTimestamp: lastTimestamp || fallbackUpdated || firstTimestamp || fallbackCreated,
  };
}

export class TranscriptScanner {
  constructor(opts = {}) {
    this.brainDir = resolveBrainDir(opts.brainDir);
    this.cache = new Map();
  }

  getTranscriptPath(conversationId) {
    return path.join(
      this.brainDir,
      conversationId,
      ".system_generated",
      "logs",
      "transcript.jsonl"
    );
  }

  readConversation(conversationId) {
    if (!conversationId || /[\\/]/.test(conversationId)) return null;
    const tp = this.getTranscriptPath(conversationId);
    let st;
    try {
      st = fs.statSync(tp);
    } catch {
      return null;
    }
    const cached = this.cache.get(conversationId);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.parsed;
    }
    try {
      const raw = fs.readFileSync(tp, "utf8");
      const parsed = parseTranscriptContent(conversationId, raw, st);
      this.cache.set(conversationId, {
        mtimeMs: st.mtimeMs,
        size: st.size,
        parsed,
      });
      return parsed;
    } catch {
      return null;
    }
  }

  scanAll() {
    const results = new Map();
    let entries = [];
    try {
      entries = fs.readdirSync(this.brainDir, { withFileTypes: true });
    } catch {
      return results;
    }
    const seenIds = new Set();
    for (const dirent of entries) {
      if (!dirent.isDirectory()) continue;
      const id = dirent.name;
      if (id.startsWith(".")) continue;
      const parsed = this.readConversation(id);
      if (parsed) {
        results.set(id, parsed);
        seenIds.add(id);
      }
    }
    for (const key of this.cache.keys()) {
      if (!seenIds.has(key)) this.cache.delete(key);
    }
    return results;
  }
}

/**
 * Builds a structured prompt carrying context from a parent conversation
 * up to `forkTurnIndex` when creating a new child branch conversation.
 */
export function buildBranchHandoffPrompt(parsedParent, opts = {}) {
  const parentId = opts.parentId || parsedParent?.id || "";
  const parentTitle = opts.parentTitle || parsedParent?.derivedTitle || parentId.slice(0, 8);
  const contextMode = opts.contextMode || "summary";
  const allTurns = Array.isArray(parsedParent?.turns) ? parsedParent.turns : [];
  const forkTurnIndex =
    Number.isInteger(opts.forkTurnIndex) && opts.forkTurnIndex > 0
      ? Math.min(opts.forkTurnIndex, Math.max(allTurns.length, 1))
      : allTurns.length;
  const selectedTurns = allTurns.slice(0, forkTurnIndex);
  const branchGoal = String(opts.newPrompt || "").trim();
  const branchName = String(opts.branchTitle || "").trim();

  const headerLines = [
    `[Conversation Branch Handoff]`,
    `- Parent: ${parentTitle} (conversation://${parentId})`,
    `- Branched from: Turn ${forkTurnIndex}${allTurns.length ? ` of ${allTurns.length}` : ""}`,
  ];
  if (branchName) headerLines.push(`- Branch Label: ${branchName}`);

  if (contextMode === "clean" || selectedTurns.length === 0) {
    const parts = [headerLines.join("\n")];
    if (branchGoal) {
      parts.push(`\n## New Branch Direction\n${branchGoal}`);
    } else {
      parts.push(
        `\nThis conversation branches from [${parentTitle}](conversation://${parentId}) at Turn ${forkTurnIndex}. Please acknowledge readiness to explore this branch.`
      );
    }
    return parts.join("\n");
  }

  const maxChars = contextMode === "verbatim" ? 20000 : 6000;
  const turnBlocks = [];
  let usedChars = 0;

  for (const t of selectedTurns) {
    const userPart =
      contextMode === "verbatim"
        ? t.userText.slice(0, 2500)
        : t.userPreview;
    const assistantPart =
      contextMode === "verbatim"
        ? (t.assistantText || t.assistantPreview || "(No final text response)").slice(0, 3500)
        : t.assistantPreview || "(Tool / action turn)";
    const block = `### Turn ${t.turnIndex}\n**User:** ${userPart}\n**Assistant:** ${assistantPart}`;
    if (usedChars + block.length > maxChars && turnBlocks.length > 0) {
      turnBlocks.push(
        `… (${selectedTurns.length - turnBlocks.length} earlier/additional turn details truncated for budget; full transcript remains in parent conversation://${parentId})`
      );
      break;
    }
    turnBlocks.push(block);
    usedChars += block.length;
  }

  const sections = [
    headerLines.join("\n"),
    `\n## Inherited Context (Turns 1–${forkTurnIndex})\n${turnBlocks.join("\n\n")}`,
  ];

  if (branchGoal) {
    sections.push(`\n## New Branch Task\n${branchGoal}`);
  } else {
    sections.push(
      `\n## Instructions\nContinue from Turn ${forkTurnIndex} above as an independent branch. Summarize your starting understanding in 2–3 bullets and await my next direction.`
    );
  }

  return sections.join("\n");
}

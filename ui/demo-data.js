/**
 * Non-destructive realistic demo conversation branch tree so first-time users
 * can immediately explore multi-level fork trees, path highlights, turn timelines,
 * and branch comparison before creating their first fork.
 */

export function buildDemoPayload(lang = "zh-CN") {
  const zh = lang === "zh-CN";
  const now = Date.now();
  const iso = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();

  const rootId = "demo-root-auth-arch";
  const jwtId = "demo-branch-jwt-pkce";
  const passkeyId = "demo-branch-webauthn";
  const rotationId = "demo-branch-token-rotation";
  const cookieId = "demo-branch-session-cookie";

  const nodes = {
    [rootId]: {
      id: rootId,
      title: zh ? "后端鉴权架构重构讨论" : "Backend Auth Architecture Redesign",
      customLabel: zh ? "主线 · 鉴权架构" : "Main · Auth Architecture",
      displayTitle: zh ? "主线 · 鉴权架构" : "Main · Auth Architecture",
      summary: zh
        ? "梳理当前单体服务向多端微服务迁移时的鉴权痛点与安全边界。"
        : "Auditing auth bottlenecks and security boundaries for multi-client migration.",
      projectId: "demo-workspace",
      runState: "RUN_STATE_IDLE",
      createdAt: iso(240),
      updatedAt: iso(110),
      archived: false,
      pinned: true,
      starred: true,
      tags: ["architecture", "auth"],
      status: "active",
      color: "#38BDF8",
      hasCustomColor: true,
      note: zh
        ? "主干讨论：先确立威胁模型与多端约束，再从第 2 轮和第 3 轮分叉验证不同落地路线。"
        : "Trunk discussion: establish threat model first, then branch from Turn 2 & Turn 3 to test designs.",
      isSubagent: false,
      isCurrent: false,
      turnCount: 4,
      stepCount: 28,
      toolCallCount: 9,
      inputTokens: 42800,
      outputTokens: 6400,
      cacheReadTokens: 21000,
      primaryModel: "gemini-4-neon",
      workspacePaths: [],
      parentId: null,
      rootId,
      depth: 0,
      origin: "root",
      forkTurnIndex: null,
      childIds: [jwtId, cookieId],
      descendantCount: 4,
      forkPoints: { "2": [jwtId], "3": [cookieId] },
      turnsPreview: [],
    },
    [jwtId]: {
      id: jwtId,
      title: zh ? "方案 A：OAuth2 + PKCE 无状态 Token" : "Option A: OAuth2 + PKCE Stateless Tokens",
      customLabel: zh ? "方案 A · OAuth PKCE" : "Option A · OAuth PKCE",
      displayTitle: zh ? "方案 A · OAuth PKCE" : "Option A · OAuth PKCE",
      summary: zh
        ? "探索纯无状态短寿命 JWT + PKCE 在桌面端与移动端的落地细节。"
        : "Exploring short-lived JWT + PKCE across desktop and mobile clients.",
      projectId: "demo-workspace",
      runState: "RUN_STATE_IDLE",
      createdAt: iso(180),
      updatedAt: iso(55),
      archived: false,
      pinned: false,
      starred: true,
      tags: ["branch-tree", "oauth"],
      status: "experiment",
      color: "#34D399",
      hasCustomColor: true,
      note: zh
        ? "验证下来适合移动端与 CLI，进一步分叉出 Refresh Rotation 与 Passkey 扩展。"
        : "Works great for mobile & CLI; forked further for Refresh Rotation and Passkeys.",
      isSubagent: false,
      isCurrent: false,
      turnCount: 4,
      stepCount: 34,
      toolCallCount: 12,
      inputTokens: 51200,
      outputTokens: 8900,
      cacheReadTokens: 32000,
      primaryModel: "gemini-4-neon",
      workspacePaths: [],
      parentId: rootId,
      rootId,
      depth: 1,
      origin: "transcript_fork",
      forkTurnIndex: 2,
      childIds: [rotationId, passkeyId],
      descendantCount: 2,
      forkPoints: { "3": [rotationId], "4": [passkeyId] },
      turnsPreview: [],
    },
    [rotationId]: {
      id: rotationId,
      title: zh ? "Refresh Token 轮换与重放检测" : "Refresh Token Rotation & Replay Detection",
      customLabel: zh ? "已采纳 · Token 轮换" : "Merged · Token Rotation",
      displayTitle: zh ? "已采纳 · Token 轮换" : "Merged · Token Rotation",
      summary: zh
        ? "实现单次使用 Refresh Token 家族吊销机制并补齐并发刷新压测。"
        : "Implemented single-use refresh token family revocation and concurrency tests.",
      projectId: "demo-workspace",
      runState: "RUN_STATE_IDLE",
      createdAt: iso(95),
      updatedAt: iso(20),
      archived: false,
      pinned: false,
      starred: true,
      tags: ["branch-tree", "merged"],
      status: "merged",
      color: "#818CF8",
      hasCustomColor: true,
      note: zh
        ? "最终落地版本，已合并至主仓库 PR #412。"
        : "Final chosen implementation, merged in PR #412.",
      isSubagent: false,
      isCurrent: true,
      turnCount: 5,
      stepCount: 41,
      toolCallCount: 16,
      inputTokens: 63400,
      outputTokens: 11200,
      cacheReadTokens: 44100,
      primaryModel: "gemini-4-neon",
      workspacePaths: [],
      parentId: jwtId,
      rootId,
      depth: 2,
      origin: "plugin_branch",
      forkTurnIndex: 3,
      childIds: [],
      descendantCount: 0,
      forkPoints: {},
      turnsPreview: [],
    },
    [passkeyId]: {
      id: passkeyId,
      title: zh ? "WebAuthn / Passkey 无密码登录预研" : "WebAuthn / Passkey Passwordless Spike",
      customLabel: zh ? "预研 · Passkey 登录" : "Spike · Passkeys",
      displayTitle: zh ? "预研 · Passkey 登录" : "Spike · Passkeys",
      summary: zh
        ? "评估 FIDO2 Passkey 作为二期无密码登录的兼容性与降级策略。"
        : "Evaluating FIDO2 Passkeys for Phase 2 passwordless auth and recovery.",
      projectId: "demo-workspace",
      runState: "RUN_STATE_IDLE",
      createdAt: iso(60),
      updatedAt: iso(12),
      archived: false,
      pinned: false,
      starred: false,
      tags: ["branch-tree"],
      status: "active",
      color: "#F472B6",
      hasCustomColor: true,
      note: zh
        ? "保留为 Q2 探索分支，暂不阻塞一期上线。"
        : "Kept open as a Q2 spike without blocking Phase 1.",
      isSubagent: false,
      isCurrent: false,
      turnCount: 5,
      stepCount: 22,
      toolCallCount: 5,
      inputTokens: 38900,
      outputTokens: 7100,
      cacheReadTokens: 25600,
      primaryModel: "gemini-4-flash",
      workspacePaths: [],
      parentId: jwtId,
      rootId,
      depth: 2,
      origin: "native_api",
      forkTurnIndex: 4,
      childIds: [],
      descendantCount: 0,
      forkPoints: {},
      turnsPreview: [],
    },
    [cookieId]: {
      id: cookieId,
      title: zh ? "方案 B：BFF + HttpOnly Session Cookie" : "Option B: BFF + HttpOnly Session Cookies",
      customLabel: zh ? "方案 B · BFF Cookie" : "Option B · BFF Cookies",
      displayTitle: zh ? "方案 B · BFF Cookie" : "Option B · BFF Cookies",
      summary: zh
        ? "评估服务端 Redis Session + BFF 代理模式，因 CLI 与移动端接入成本高而放弃。"
        : "Evaluated Redis BFF sessions; abandoned due to CLI & mobile friction.",
      projectId: "demo-workspace",
      runState: "RUN_STATE_IDLE",
      createdAt: iso(150),
      updatedAt: iso(125),
      archived: false,
      pinned: false,
      starred: false,
      tags: ["branch-tree"],
      status: "abandoned",
      color: "#FBBF24",
      hasCustomColor: true,
      note: zh
        ? "Web 端体验很好，但 CLI 回调和跨子域 Cookie 维护复杂度过高，最终改选方案 A。"
        : "Clean for Web, but too complex for CLI and cross-domain clients. Chose Option A.",
      isSubagent: false,
      isCurrent: false,
      turnCount: 4,
      stepCount: 19,
      toolCallCount: 4,
      inputTokens: 31500,
      outputTokens: 5300,
      cacheReadTokens: 17000,
      primaryModel: "gemini-4-neon",
      workspacePaths: [],
      parentId: rootId,
      rootId,
      depth: 1,
      origin: "transcript_fork",
      forkTurnIndex: 3,
      childIds: [],
      descendantCount: 0,
      forkPoints: {},
      turnsPreview: [],
    },
  };

  const sharedT1 = {
    turnIndex: 1,
    stepIndex: 0,
    createdAt: iso(240),
    userText: zh
      ? "我们要把现有的单体登录系统重构为同时支持 Web、桌面客户端和 CLI 的统一鉴权架构，帮我列出核心安全边界。"
      : "We are redesigning our monolithic auth to support Web, Desktop, and CLI clients. Outline core security boundaries.",
    userPreview: zh
      ? "把现有单体登录系统重构为支持 Web、桌面客户端和 CLI 的统一鉴权架构…"
      : "Redesigning monolithic auth for Web, Desktop, and CLI clients…",
    assistantText: zh
      ? "核心边界包括：1) 令牌存储隔离（防 XSS 与本地明文泄露）；2) 吊销延迟与无状态校验权衡；3) CLI 设备码/本地回环安全；4) 跨端并发刷新一致性。"
      : "Key boundaries: 1) Token storage isolation; 2) Revocation latency vs stateless validation; 3) CLI loopback/device-code flow; 4) Concurrent refresh safety.",
    assistantPreview: zh
      ? "核心边界包括令牌存储隔离、吊销延迟权衡、CLI 回环安全与并发刷新一致性。"
      : "Key boundaries: storage isolation, revocation latency, CLI loopback flow, concurrent refresh.",
    models: ["gemini-4-neon"],
    toolCalls: { read_file: 3 },
    toolCallCount: 3,
    inputTokens: 11200,
    outputTokens: 1800,
  };

  const sharedT2 = {
    turnIndex: 2,
    stepIndex: 6,
    createdAt: iso(215),
    userText: zh
      ? "先梳理两条候选路线：OAuth2 PKCE 无状态令牌 vs BFF HttpOnly Cookie，列出各自最大风险点。"
      : "Compare two candidate paths: OAuth2 PKCE stateless tokens vs BFF HttpOnly cookies, focusing on top risks.",
    userPreview: zh
      ? "对比两条候选路线：OAuth2 PKCE 无状态令牌 vs BFF HttpOnly Cookie…"
      : "Compare OAuth2 PKCE stateless tokens vs BFF HttpOnly cookies…",
    assistantText: zh
      ? "PKCE 路线的核心风险在 Refresh Token 窃取与重放；BFF Cookie 路线的核心风险在于 CSRF、跨端统一成本及 Redis 单点可用性。"
      : "PKCE's main risk is refresh-token theft/replay; BFF cookies face CSRF, non-browser client friction, and Redis session availability.",
    assistantPreview: zh
      ? "PKCE 风险在 Refresh Token 重放；BFF Cookie 风险在跨端适配与 Redis 依赖。"
      : "PKCE risks refresh replay; BFF risks multi-client friction & Redis dependency.",
    models: ["gemini-4-neon"],
    toolCalls: { search_web: 2 },
    toolCallCount: 2,
    inputTokens: 12400,
    outputTokens: 2100,
  };

  const sharedT3Root = {
    turnIndex: 3,
    stepIndex: 14,
    createdAt: iso(170),
    userText: zh
      ? "假设我们要求 99.95% 可用性并且允许离线 CLI 缓存凭证 7 天，哪种结构更容易运维？"
      : "Assuming 99.95% uptime and 7-day offline CLI credential caching, which is simpler to operate?",
    userPreview: zh
      ? "要求 99.95% 可用性且支持 CLI 离线缓存 7 天，哪种结构更易运维？"
      : "With 99.95% uptime and 7-day CLI caching, which is simpler to operate?",
    assistantText: zh
      ? "结合离线 CLI 约束，短寿命 Access Token (15m) + 可轮换 Refresh Token 明显更易水平扩展。"
      : "With offline CLI needs, short-lived Access Tokens (15m) + rotating Refresh Tokens scale more cleanly.",
    assistantPreview: zh
      ? "短寿命 Access Token + 可轮换 Refresh Token 更契合离线 CLI 与高可用约束。"
      : "Short-lived Access Tokens + rotating Refresh Tokens fit CLI & HA constraints better.",
    models: ["gemini-4-neon"],
    toolCalls: {},
    toolCallCount: 0,
    inputTokens: 9800,
    outputTokens: 1300,
  };

  const detailsById = {
    [rootId]: [
      sharedT1,
      sharedT2,
      sharedT3Root,
      {
        turnIndex: 4,
        stepIndex: 20,
        createdAt: iso(110),
        userText: zh ? "总结各分支对比结论，准备定稿 ADR 文档。" : "Summarize conclusions across branches to finalize the ADR.",
        userPreview: zh ? "总结各分支对比结论，准备定稿 ADR 文档。" : "Summarize branch findings to finalize the ADR.",
        assistantText: zh ? "已汇总方案 A/B 评估结果，推荐采纳「方案 A + Token 轮换」分支作为一期标准。" : "Consolidated Option A/B results; recommending Option A + Token Rotation for Phase 1.",
        assistantPreview: zh ? "已汇总评估结果，推荐采纳「方案 A + Token 轮换」作为一期标准。" : "Consolidated findings; recommending Option A + Token Rotation for Phase 1.",
        models: ["gemini-4-neon"],
        toolCalls: { write_file: 1 },
        toolCallCount: 1,
        inputTokens: 9400,
        outputTokens: 1200,
      },
    ],
    [jwtId]: [
      sharedT1,
      sharedT2,
      {
        turnIndex: 3,
        stepIndex: 12,
        createdAt: iso(165),
        userText: zh ? "设计 OAuth2 PKCE + JWKS 密钥轮换方案的详细时序图。" : "Design the OAuth2 PKCE + JWKS key rotation sequence diagram.",
        userPreview: zh ? "设计 OAuth2 PKCE + JWKS 密钥轮换方案的详细时序图。" : "Design OAuth2 PKCE + JWKS key rotation sequence.",
        assistantText: zh ? "采用 EdDSA (Ed25519) 签名 + 双密钥平滑轮换窗口，网关本地缓存 JWKS 10 分钟，支持 `kid` 快速失败回源。" : "Using Ed25519 + dual-key rollover window with 10m gateway JWKS caching and `kid` miss refresh.",
        assistantPreview: zh ? "采用 Ed25519 签名 + 双密钥平滑轮换窗口，网关缓存 JWKS 10 分钟。" : "Ed25519 + dual-key rollover window with 10m JWKS cache.",
        models: ["gemini-4-neon"],
        toolCalls: { write_file: 2 },
        toolCallCount: 2,
        inputTokens: 13600,
        outputTokens: 2500,
      },
      {
        turnIndex: 4,
        stepIndex: 22,
        createdAt: iso(55),
        userText: zh ? "补全客户端安全存储策略（Windows Credential Manager / macOS Keychain）。" : "Detail native client secret storage (Credential Manager / Keychain).",
        userPreview: zh ? "补全客户端安全存储策略（Windows / macOS Keychain）。" : "Detail native secret storage across OS keychains.",
        assistantText: zh ? "桌面端与 CLI 统一通过系统钥匙串存储 Refresh Token，绝不落盘明文 JSON；Access Token 仅驻留内存。" : "Store Refresh Tokens exclusively in OS keychains; keep Access Tokens in memory only.",
        assistantPreview: zh ? "Refresh Token 统一走系统钥匙串，Access Token 仅驻留内存。" : "Refresh Tokens in OS keychain; Access Tokens memory-only.",
        models: ["gemini-4-neon"],
        toolCalls: { read_file: 4 },
        toolCallCount: 4,
        inputTokens: 14000,
        outputTokens: 2500,
      },
    ],
    [rotationId]: [
      sharedT1,
      sharedT2,
      {
        turnIndex: 3,
        stepIndex: 12,
        createdAt: iso(165),
        userText: zh ? "设计 OAuth2 PKCE + JWKS 密钥轮换方案的详细时序图。" : "Design the OAuth2 PKCE + JWKS key rotation sequence diagram.",
        userPreview: zh ? "设计 OAuth2 PKCE + JWKS 密钥轮换方案的详细时序图。" : "Design OAuth2 PKCE + JWKS key rotation sequence.",
        assistantText: zh ? "采用 EdDSA (Ed25519) 签名 + 双密钥平滑轮换窗口。" : "Using Ed25519 + dual-key rollover window.",
        assistantPreview: zh ? "采用 Ed25519 签名 + 双密钥平滑轮换窗口。" : "Ed25519 + dual-key rollover.",
        models: ["gemini-4-neon"],
        toolCalls: {},
        toolCallCount: 0,
        inputTokens: 13600,
        outputTokens: 2500,
      },
      {
        turnIndex: 4,
        stepIndex: 24,
        createdAt: iso(70),
        userText: zh ? "实现 Refresh Token 家族表与 5 秒并发宽限窗口，避免弱网重试误杀正常会话。" : "Implement refresh token family tracking with a 5s grace window to avoid false revocations on retries.",
        userPreview: zh ? "实现 Refresh Token 家族表与 5 秒并发宽限窗口…" : "Implement refresh family tracking with 5s retry grace window…",
        assistantText: zh ? "已实现 `token_families` 表和幂等刷新锁：同一代 Token 在 5s 内重复刷新返回缓存新令牌；超过宽限窗口则整族吊销并触发安全告警。" : "Implemented `token_families` and idempotent refresh lock: retries within 5s return cached token; later reuse revokes entire family.",
        assistantPreview: zh ? "已实现 token_families 幂等刷新锁与超时整族吊销告警。" : "Implemented token_families idempotent lock and replay family revocation.",
        models: ["gemini-4-neon"],
        toolCalls: { edit_file: 5, run_command: 4 },
        toolCallCount: 9,
        inputTokens: 16200,
        outputTokens: 3200,
      },
      {
        turnIndex: 5,
        stepIndex: 35,
        createdAt: iso(20),
        userText: zh ? "跑一遍并发刷新和重放攻击单元测试并生成 PR 说明。" : "Run concurrency + replay unit tests and draft the PR summary.",
        userPreview: zh ? "运行并发刷新与重放攻击单元测试并生成 PR 说明。" : "Run concurrency & replay tests and draft PR summary.",
        assistantText: zh ? "32/32 测试全部通过，包含 50 并发刷新压测与过期令牌重放吊销验证。" : "32/32 tests passed including 50x concurrent refresh and replay revocation assertions.",
        assistantPreview: zh ? "32/32 测试全部通过，已验证 50 并发刷新与重放整族吊销。" : "32/32 tests passed including 50x concurrent refresh & replay tests.",
        models: ["gemini-4-neon"],
        toolCalls: { run_command: 2 },
        toolCallCount: 2,
        inputTokens: 10000,
        outputTokens: 1600,
      },
    ],
    [passkeyId]: [
      sharedT1,
      sharedT2,
      {
        turnIndex: 3,
        stepIndex: 12,
        createdAt: iso(165),
        userText: zh ? "设计 OAuth2 PKCE + JWKS 密钥轮换方案的详细时序图。" : "Design the OAuth2 PKCE + JWKS key rotation sequence diagram.",
        userPreview: zh ? "设计 OAuth2 PKCE + JWKS 密钥轮换方案的详细时序图。" : "Design OAuth2 PKCE + JWKS key rotation sequence.",
        assistantText: zh ? "采用 EdDSA (Ed25519) 签名 + 双密钥平滑轮换窗口。" : "Using Ed25519 + dual-key rollover window.",
        assistantPreview: zh ? "采用 Ed25519 签名 + 双密钥平滑轮换窗口。" : "Ed25519 + dual-key rollover.",
        models: ["gemini-4-neon"],
        toolCalls: {},
        toolCallCount: 0,
        inputTokens: 13600,
        outputTokens: 2500,
      },
      {
        turnIndex: 4,
        stepIndex: 22,
        createdAt: iso(55),
        userText: zh ? "补全客户端安全存储策略（Windows Credential Manager / macOS Keychain）。" : "Detail native client secret storage.",
        userPreview: zh ? "补全客户端安全存储策略（Windows / macOS Keychain）。" : "Detail native secret storage.",
        assistantText: zh ? "桌面端与 CLI 统一通过系统钥匙串存储。" : "Use OS keychains across desktop & CLI.",
        assistantPreview: zh ? "桌面端与 CLI 统一通过系统钥匙串存储。" : "Use OS keychains across desktop & CLI.",
        models: ["gemini-4-neon"],
        toolCalls: {},
        toolCallCount: 0,
        inputTokens: 14000,
        outputTokens: 2500,
      },
      {
        turnIndex: 5,
        stepIndex: 26,
        createdAt: iso(12),
        userText: zh ? "在此基础上接入 WebAuthn Passkey 作为二期无密码登录方案，给出降级恢复流程。" : "Layer WebAuthn Passkeys on top for Phase 2 passwordless login with account recovery.",
        userPreview: zh ? "接入 WebAuthn Passkey 无密码登录并设计降级恢复流程。" : "Add WebAuthn Passkeys with account recovery flow.",
        assistantText: zh ? "建议在登录页提供 Conditional UI 自动唤起 Passkey，并支持备用硬件 Key + 一次性恢复码作为设备丢失降级通道。" : "Use WebAuthn Conditional UI with backup security key + one-time recovery codes.",
        assistantPreview: zh ? "采用 Conditional UI 自动唤起 Passkey，配合恢复码防设备丢失。" : "Conditional UI Passkeys + one-time recovery codes.",
        models: ["gemini-4-flash"],
        toolCalls: { search_web: 1 },
        toolCallCount: 1,
        inputTokens: 11300,
        outputTokens: 2100,
      },
    ],
    [cookieId]: [
      sharedT1,
      sharedT2,
      sharedT3Root,
      {
        turnIndex: 4,
        stepIndex: 18,
        createdAt: iso(125),
        userText: zh ? "实测 BFF Cookie 模式下 CLI 和第三方 SDK 如何复用鉴权？" : "How do CLI and third-party SDKs authenticate cleanly under BFF Cookies?",
        userPreview: zh ? "实测 BFF Cookie 模式下 CLI 和 SDK 如何复用鉴权？" : "How do CLI & SDKs authenticate under BFF Cookies?",
        assistantText: zh ? "需要维护两套完全独立的鉴权中间件（Cookie + PAT/API Key），审计和权限模型容易分裂，因此不建议采用。" : "Requires two parallel auth stacks (Cookies + PATs), duplicating auditing and policy logic. Not recommended.",
        assistantPreview: zh ? "需并行维护两套鉴权中间件，复杂度过高，建议放弃此分支。" : "Requires dual auth stacks; complexity too high — recommend abandoning.",
        models: ["gemini-4-neon"],
        toolCalls: { read_file: 2 },
        toolCallCount: 2,
        inputTokens: 9100,
        outputTokens: 1900,
      },
    ],
  };

  return {
    forest: {
      generatedAt: iso(0),
      nodes,
      trees: [
        {
          rootId,
          rootTitle: nodes[rootId].displayTitle,
          projectId: "demo-workspace",
          nodeCount: 5,
          branchCount: 4,
          maxDepth: 2,
          latestUpdatedAt: iso(12),
          createdAt: iso(240),
          hasCurrent: true,
          archived: false,
          starred: true,
          pinned: true,
          isSubagent: false,
          totalTokens: 266700,
          memberIds: [rootId, jwtId, rotationId, passkeyId, cookieId],
        },
      ],
      projects: ["demo-workspace"],
      stats: {
        totalConversations: 5,
        totalTrees: 1,
        branchedTreeCount: 1,
        totalBranchEdges: 4,
      },
    },
    detailsById,
    currentConversationId: rotationId,
  };
}

---
name: branch-tree
description: >-
  Manage and visualize Antigravity conversation branches as a parent-child tree.
  Use when the user wants to open the visual Branch Tree panel, view fork
  lineages, create a new child branch conversation from a specific turn, link or
  reparent conversations into a tree, or export a conversation tree.
---

# Conversation Branch Tree

This plugin provides a live **Sidecar UI panel** (`conversation-branch-tree/branch-tree`)
backed directly by `ConversationService` (supporting 1-click automatic child branch
creation and direct conversation switching via `toggleConversation`), plus helper
MCP tools (`conversation-branch-tree_branch_tree`).

## When to Use Each Capability

1. **Open the interactive Visual Branch Tree panel**:
   Emit the clickable Sidecar pill so the user can open/toggle the live panel in
   the side pane immediately:
   `[Branch Tree](sidecar://conversation-branch-tree/branch-tree/)`
   You can also call `open_branch_tree` to inspect or render an inline snapshot.

2. **List or export trees in chat**:
   Call `branch_list_trees` (supports `markdown`, `mermaid`, and `json`).
   Preserve clickable `[Title](conversation://<id>)` links in your reply.

3. **Create a new child branch from a turn (conversational workflow)**:
   - Inside the **Branch Tree** Sidecar panel, clicking `+` on any node or
     `1-Click Branch` on any turn creates a real child conversation automatically
     via `ConversationService` and opens it immediately.
   - From an agent turn, if `branch_create` reports `ConversationService` is
     unavailable inside the MCP server sandbox, use the `conversations` skill
     (`CreateConversation`) with the returned `handoffPrompt` and then call
     `branch_link` to attach the new `childId` under `parentId` at `forkTurnIndex`.

4. **Link, reparent, or organize existing conversations**:
   Call `branch_link` with `childId`, `parentId`, optional `forkTurnIndex`,
   `label`, `status`, `color`, `note` (or `detach: true` to promote to root).

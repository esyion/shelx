# Changelog

All notable changes to shelx are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> Versions prior to `0.2.0` were internal iterations before the project
> was open-sourced; their changes are summarized under "Unreleased / 0.2.0".

## [0.5.7] - 2026-12-24

### Added

- **Tool execution output and error display in the AI assistant.** Preserved
  `outputExcerpt` and `error` from backend `target_state` events across both
  live streaming and history replay. Expanding a tool step now shows the real
  output or error in a scrollable `CodeBlock` under each target (omitting the
  block when there is no output).
- **Subtle `motion` micro-interactions.** Added `motion` wrapped in
  `<MotionConfig reducedMotion="user">` with shared transition presets:
  sliding `layoutId` pill on the workspace view switcher (`终端 / 监控 / 进程 /
  文件`), gentle entrance for the empty state and conversation turns, and
  cross-scale swap between the send and stop button icons.

### Changed

- **Minimal AI assistant empty state and refined composer dock.** Removed the
  decorative sparkles icon, welcome cliché, lifecycle blurb, and hardcoded
  suggestion cards in favor of a calm centered wordmark. Replaced the heavy
  blue double focus ring and oversized radius on the composer with a tailored
  `20px` radius, subtle hairline border, high-contrast monochrome send/stop
  button, and unified `h-7` bottom toolbar controls. Replaced the sparkles icon
  on the thinking row with `AlignLeft`.

### Fixed

- **Filtered non-private-key files from the `~/.ssh` dropdown.** Excluded
  dotfiles, `config` / `config.*`, `known_hosts*`, `authorized_keys*`,
  `environment`, `.pub`, `.cert`, scripts, and backup files while keeping
  custom-named private keys, and stopped mixing path separators on Windows.

## [0.5.6] - 2026-12-24

### Changed

- **Full terminal refactor and xterm 6.0.0 alignment.**
  - Upgraded `@xterm/xterm` to `6.0.0` so it matches the already-installed
    6.x stable addons (`addon-webgl@0.19.0`, `addon-fit@0.11.0`,
    `addon-search@0.16.0`, etc.) instead of mixing 5.5.0 with 6.x addons.
  - Added a single `TerminalSizeController` that waits for a measurable host
    before opening the PTY, rejects transient tiny/hidden dimensions (preventing
    prompts from wrapping at 2–6 columns), deduplicates identical resizes, and
    re-syncs dimensions after `openTerminal` resolves.
  - Decoupled the xterm instance lifecycle from the PTY channel lifecycle:
    disconnecting no longer disposes the terminal or wipes scrollback, encoding
    switches reset only the stream decoder, and late IPC frames after unmount
    are ignored.
  - Added a serialized FIFO `TerminalInputQueue` with 16 KiB chunking and
    generation isolation; right-click paste now uses xterm 6's built-in
    `terminal.paste()` for bracketed-paste compatibility.
  - Restricted the WKWebView IME guard (`xterm#5887`) to macOS so Windows
    WebView2 and Linux keep native input handling.
  - Added backend `terminal-closed` lifecycle events (`remote_closed`,
    `session_closed`, `closed`), automatic registry cleanup on remote exit and
    session close, resize deduplication, and an in-place “重新打开” recovery
    overlay when the remote shell exits.
- **Refreshed AI assistant sidebar inspired by Antigravity.** Compact hairline
  header and thin context sub-bar, full-width left-aligned user prompt cards,
  semantic icons on thinking and tool-step rows (kept collapsed by default in
  strict chronological order), refined inline approval card, open welcome view
  with suggestion cards, and a floating rounded composer dock. The bound
  workspace trigger now highlights the attached workspace name.

### Fixed

- **No more raw session IDs in the AI assistant session selector.** The bound
  session button and menu now resolve connection names, tab titles (for quick
  connections), or hostnames — never bare `sessionId` prefixes or generic
  “当前会话” labels.

## [0.5.5] - 2026-12-16

- **A calmer AI assistant sidebar.** Thinking steps and tool calls now appear
  one per line in the order they happened, collapsed by default — no step
  counts or summaries. The header is a single row (thread title plus search,
  history, new chat and close), the approval card is a clean white card with
  per-host 本次允许 / 总是允许 / 拒绝 choices, and the composer is a soft grey
  pill with the mode button showing just 手动 or 自动.

## [0.5.4] - 2026-12-16

The AI assistant's approval levels are down to two — **手动** and **自动** —
and switching to 自动 takes an explicit, informed yes.

### Added

- **自动 mode: the assistant finishes the task without asking.** In 自动 no
  tool call pauses for approval any more — not commands on your servers, file
  writes and deletes, local workspace commands or new SSH connections. The
  mode menu in the composer and 操作批准方式 in settings both offer it.
- **Turning on 自动 asks you to accept the risk first.** Picking 自动 opens a
  confirmation that lists what gets released (server operations, local
  commands, web search). 允许自动执行 stays disabled until 我已了解风险 is
  ticked; cancelling changes nothing. The same rule is enforced by the
  backend: a request that switches a conversation, or the default for new
  conversations, to 自动 without the acknowledgement is rejected
  (`AGENT_RISK_NOT_ACCEPTED`), so no future entry point can grant it by
  accident.

### Changed

- **Three approval levels become two.** 只读自动, 全部确认 and 仅只读 are
  replaced by 手动 and 自动. Every existing conversation and the saved default
  move to 手动 on first launch: conversations that were 只读自动 behave exactly
  as before; conversations that were 全部确认 or 仅只读 now follow 手动 too —
  read-only lookups run on their own, and everything else asks (允许这一次 /
  本对话内一直允许 / 拒绝). A conversation that was locked to read-only can
  therefore propose changes again, each one still waiting for your approval.
- **自动 is visible while it is on.** The mode button in the composer turns
  amber and reads 自动, so a conversation that no longer asks is recognisable
  at a glance. Switching back to 手动 needs no confirmation.
- **The assistant is told which mode it is in.** Tool descriptions and the
  system prompt no longer claim that every change needs approval; in 自动 the
  assistant is told that no approval step will appear, so it keeps working
  instead of stopping to ask, and to keep changes to what the task needs (no
  deletes, restarts or permission changes you did not ask for).
- **Database and IPC contract.** Migration `0012` rebuilds `agent_threads` for
  the two-value `approval_mode` constraint; messages, runs, tool calls and
  logs are kept. `ApprovalMode` is now `"manual" | "auto"`, thread
  create/update requests take `acceptRisk`, settings gain the internal
  `agent.autoRiskAccepted`, and `IpcErrorCode` adds `AGENT_RISK_NOT_ACCEPTED`.

## [0.5.3] - 2026-12-07

### Changed

- **Provider brand logos in the 「选择提供商」 picker.** The wizard step and
  the preset strip now show real vendor logos instead of the first-letter
  tiles. 35 providers ship as inline SVGs under `src/lib/icons/providers/`
  (extracted from `@lobehub/icons-static-svg` via cc-switch, MIT; near-black
  strokes are rewritten to `currentColor` at generation time so monochrome
  marks invert with the theme). Providers without a vector mark yet
  (byteplus, teleai, moark, digitalocean, llamacpp) keep the letter tile
  fallback. Adds the `bun run gen:icons` pipeline
  (`scripts/gen-provider-icons.mjs` → `src/lib/icons/providers.gen.ts`,
  generated file, do not edit).

## [0.5.2] - 2026-12-06

Security maintenance release: every RustSec advisory that matched the lock
file is cleared by moving the affected locked versions. No feature or UI
change — the IPC contract, settings and the database file format are the
same as in 0.5.1.

### Security

- **Dependency audit refreshed — the CI 依赖漏洞扫描 job is green again.**
  RustSec published a batch of advisories between 2026-12-05 and 2026-12-06
  for crates in the lock file. None came from application code; all are
  cleared by moving the locked versions, without a wholesale `cargo update`:
  - `russh` 0.63.3 → 0.65.4 — RUSTSEC-2026-0495: the agent *server* signed
    with confirm-constrained keys without calling `Agent::confirm`. shelx
    only uses russh's client side and its agent *client*, so it was not
    exposed; the client `Handler` / `Handle` API is unchanged and no
    application code had to change. A loopback test
    (`src-tauri/tests/ssh_loopback.rs`, with russh's own server as the
    peer) now covers handshake, host-key TOFU and mismatch blocking,
    password and private-key auth and `exec` on every `cargo test`, where
    the only transport coverage before needed a docker sshd.
  - `rusqlite` 0.40.2 → 0.41.1 — RUSTSEC-2026-0459 / CVE-2026-119375:
    `libsqlite3-sys` 0.38.2 could return uninitialized page-cache memory
    when a database was opened next to a `-wal` file with a different page
    size. The bundled SQLite engine moves from 3.53.2 to 3.54.1; the
    database file format is unchanged and older builds can still open the
    same database.
  - Transitive, lock file only: `rmcp` 3.8.0 → 3.12.1 (RUSTSEC-2026-0462);
    `zip` 3.0.0 / 8.6.0 → 9.9.0, through `epub` 2.1.6 and `candle-core`
    0.11.1 (RUSTSEC-2026-0367, 0368, 0369, 0429, 0545, 0546, 0547, 0548);
    `url` 2.5.8 → 2.5.9 (RUSTSEC-2026-0592); `cookie` 0.18.2 → 0.18.3
    (RUSTSEC-2026-0594); `crypto-bigint` 0.7.5 → 0.7.11 (RUSTSEC-2026-0387);
    `curve25519-dalek` 5.0.0 → 5.1.0 (RUSTSEC-2026-0620); `zstd` 0.13.3 →
    0.13.6 and `zstd-safe` 7.3.0 → 7.4.2 (RUSTSEC-2026-0391, 0398, 0403).
  - Yanked releases replaced: `async-executor` 1.14.0 → 1.14.1,
    `clipboard-win` 5.4.1 → 5.5.0, `pin-project-lite` 0.2.17 → 0.2.19, and
    `crypto-bigint` above.
- **`rsa` crate (RUSTSEC-2023-0071, Marvin Attack) — resolved.** shelx
  enables the `rsa` feature on `russh` to stay compatible with legacy
  servers that only offer the `ssh-rsa` host-key algorithm. The advisory
  used to be accepted and ignored in `cargo audit` because upstream had no
  fixed release. `russh` 0.65.4 brings `rsa` 0.10.0, the release the
  advisory names as patched, so the advisory no longer matches the
  dependency tree and its `ignore` entry in `.cargo/audit.toml` is removed.

## [0.5.1] - 2026-12-06

Model configuration, reworked around how a model actually gets picked: choose
an API format, pick the provider, paste a key, tick the models. The
context-window and max-output fields are gone, the settings page only chooses
the **default** model, and every conversation can switch models on its own.
Provider presets follow cc-switch's layout (one card per vendor, plans ×
regions as versions).

### Changed

- **API format comes first.** 添加接入点 is a three-step dialog: pick
  Anthropic Messages or OpenAI Responses → pick the provider → fill in the
  form. The provider list only shows vendors that offer the chosen format,
  and each preset carries both formats' endpoints, so switching format keeps
  the same provider. The first step shows how many endpoints you already
  have per format.
- **Provider presets follow cc-switch.** One card per vendor — 40 vendors in
  four groups (模型厂商 / 第三方平台 / 云服务商 / 本地). Plans × regions are
  versions of a vendor instead of separate entries: 智谱 GLM is a single card
  with a 国内 / 海外 toggle rather than two duplicated endpoints, and Kimi,
  火山方舟, 通义千问, 腾讯云 etc. expose their Coding Plan / Token Plan
  variants as 套餐 toggles in the form. Endpoints known not to offer a
  model-list API (several Coding / Token Plan gateways) no longer show a
  获取模型列表 button that cannot work — their recommended models are
  pre-ticked instead.
- **An endpoint is an address, a key and a set of models.** The form no
  longer asks for 上下文窗口 / 单次回复上限. Context windows come from a
  built-in table of model facts (glm / kimi / deepseek / qwen3 / minimax /
  grok …), with a 128K fallback for unknown names (previously 16K, which
  over-compacted long conversations). 获取模型列表 pulls the vendor catalogue
  when one exists; models can also be typed in.
- **默认模型 in settings, switching in the chat.** 设置 → AI → 模型配置
  picks the model new conversations start with; the endpoint list is split
  by API format. The composer has a model menu (切换模型) grouped by endpoint.
  Each conversation remembers its own endpoint + model, so switching mid-chat
  only affects that conversation.
- **Single-choice menus close after choosing** (model menu and approval-mode
  menu in the composer). The assistant panel's empty state now offers a
  新对话 button instead of a bare "no conversation selected".
- **Third-party Anthropic-compatible endpoints send both credentials.** rig's
  Anthropic client only sends `x-api-key`, while several vendors in the
  cc-switch preset list document `Authorization: Bearer` alone (StepFun Step
  Plan, Ollama Cloud …). Endpoints with a custom address now carry
  `x-api-key` and `Authorization: Bearer` with the same key, for the
  connection test and for the conversation alike; the official Anthropic
  endpoint is unchanged.
- **Pasted addresses work as pasted.** An Anthropic-format address that ends
  in `/v1/messages`, `/messages` or `/v1` is normalised the same way for the
  connection test and for the conversation, so the test and the chat can no
  longer disagree about the URL.
- **StepFun follows cc-switch's split.** Step Plan (Anthropic format) and
  pay-as-you-go API (Responses format) are separate 套餐 versions, and the
  海外 endpoints point at `api.stepfun.ai` (they pointed at the console host
  and could not connect).

### Fixed

- **A failed run no longer locks the conversation.** `Failed` was not treated
  as a finished state, so after any model error the composer stayed disabled
  and the next message was rejected until the app restarted. Failed runs now
  release the conversation; 照原问题重试 stays available.
- **Model errors say what happened and what to do.** 智谱's「余额不足或无可用
  资源包」(429 / 1113), rejected keys, missing endpoints, quota and rate-limit
  errors are each translated into a one-line cause plus the way out, with the
  raw response and request id kept as small print for troubleshooting. When a
  reply cannot be parsed, the conversation re-probes the endpoint so the chat
  shows the vendor's actual reason instead of an internal parser error.
- **Connection test reads the reply itself.** 智谱's Responses endpoint answers
  an invalid key with HTTP 200 + an error body; the test used to surface
  rig's `the payload names no \`type\``. The test now sends one minimal
  completion and classifies status code and body directly (2xx-with-error,
  SSE, non-JSON, timeouts), redacting the key from anything echoed back.
- **Model list errors use the same wording**, including the 200-with-error
  body case and "this address has no model-list endpoint".
- **Local endpoints work without a key.** 获取模型列表 and 测试连接 used to
  demand a key even for 本地 providers; they now use the same placeholder the
  save path already used.
- **"Model not found" is no longer reported as a wrong address.** Some
  vendors answer an unknown model with HTTP 404; the test and the chat now
  say 服务商不认识这个模型 and point at the model list instead of 这个地址上
  没有对应的接口. Chinese messages (智谱's「模型不存在」) are recognised too.
- **The composer guards the send button and keeps your text.** When the
  conversation's model has been removed from its endpoint, 发送 stays
  disabled with the reason on it; when a send is rejected, the typed text
  stays in the box. The model menu offers a way to 设置 → AI → 模型配置 when
  no model is usable at all. Changing 默认模型 also applies to the empty new
  conversation that is already open.
- **Endpoint dialog fixes.** Re-picking the provider you already chose (or
  返回表单) no longer clears the name, key or models; the first invalid field
  is focused once on submit instead of stealing focus on every keystroke;
  keys echoed by a vendor into an error body are redacted everywhere
  (placeholder keys such as `local` are left alone).
- **Continuing a paused run keeps its checkpoint.** If the conversation's
  model is no longer available, 继续 refuses with the reason and the run
  stays paused; it used to consume the checkpoint first, losing the run.
- **Model windows for local model names.** `gpt-oss:20b`-style names now match
  the built-in fact table.
- **Database version stamp.** The 0.5.0 migration did not stamp
  `PRAGMA user_version`, leaving databases at 9; migration 0011 stamps 11 and
  a regression test covers upgrading a real 0.5.0 database.

### Notes

- Upgrading from 0.5.0 migrates in place: each endpoint keeps its model
  (`models = [model]`) and every conversation remembers the model it started
  with. The default model starts as the first usable one.
- **GLM Coding Plan keys.** 智谱 only lets plan quota be used from the tools
  it officially names (Claude Code, Codex, Cline …); shelx is not on that
  list, so a plan key gets「余额不足」(1113) even with quota remaining. The
  endpoint form now says so up front and the error explains it. Use a standard
  pay-as-you-go / resource-pack key with shelx. shelx does not disguise
  itself as another tool to get around the vendor's terms.
- **What was verified, and how.** Preset endpoints were probed without
  credentials (the path exists and which credential header the vendor reads
  — 31 of 55 Anthropic-format endpoints demonstrably read `x-api-key`, none
  rejected a request carrying both headers). Vendors that only say
  "Unauthorized" to an unknown key could not be told apart and are covered by
  sending both headers. Gateways that only speak Chat Completions are still
  not supported: switch the endpoint to Anthropic Messages or OpenAI
  Responses.

## [0.5.0] - 2026-12-05

cc-switch-style provider presets for model endpoints. Adding an endpoint is
now: pick a provider card, paste the key, choose a model from the fetched
list — no protocol juggling, no probe-first gate on known endpoints.

### Added

- **Built-in provider presets (选择提供商).** The endpoint dialog now opens
  on a searchable card grid (官方 / 国内提供商 sections plus a pinned
  自定义 card) covering Anthropic, OpenAI, 智谱 GLM (both the Anthropic and
  the Responses endpoints), Z.ai, DeepSeek, Kimi, 通义千问 (百炼), 火山方舟,
  MiniMax and xAI Grok. Every base URL and model-list endpoint is taken from
  the vendor's official docs and wire-verified (unauthenticated probe: 401/403
  = path exists); presets live once in `infrastructure/agent/presets.rs` and
  are served via the new `list_provider_presets` command. Picking a card
  fills protocol, address and the recommended default model automatically.
- **Fetch model list (获取模型列表).** New `list_profile_models` command
  GETs the provider's model catalogue — OpenAI-style `data[].id`,
  Anthropic `data[].id` and the Zhipu Responses `models[].slug` shape are all
  parsed; the auth header follows the target endpoint family (`x-api-key` +
  `anthropic-version` for Anthropic paths, `Authorization: Bearer` for
  OpenAI paths — presets whose list URL crosses families, like Kimi and
  Volcengine Ark, carry both); preset endpoints hit their exact list URL
  while custom addresses try protocol-convention candidates (`/v1/models`,
  `/models`, version-segment aware) in order. The model field becomes a
  searchable combobox: fetch once, pick from the list, or keep typing
  free-form — both feed the same form field. The 刷新 button bypasses the
  per-endpoint cache so newly published models show up.
- **Preset endpoints skip the probe gate.** Saving an endpoint whose
  (protocol, address) matches a built-in preset is auto-marked verified —
  these are officially documented endpoints, not unknown gateways. Only
  custom Responses addresses still require 「测试并确认协议」 before saving
  (same rule on both sides of the IPC boundary).

### Fixed

- **Protocol-probe failures now say what actually happened.** The generic
  「请检查地址、网络或稍后重试」 message swallowed the underlying error;
  `Other` outcomes now surface the original detail — the HTTP status and a
  body excerpt the endpoint actually returned (key redacted to `***`,
  capped at 512 chars), which is what made the Zhipu 200-with-error-body
  case undiagnosable before.

## [0.4.3] - 2026-10-31

Hotfix for the 0.4.2 semantic-search rollout: the prepare action could
crash the whole app, and its entry point was buried too deep to find.

### Fixed

- **Clicking 准备离线检索 crashed the app (present in 0.4.2).** The
  command was synchronous, so it ran on the main thread, where its
  `tokio::spawn` had no Tokio runtime context and panicked into an abort.
  The background prepare task now goes through `tauri::async_runtime::spawn`
  (callable from any thread, matching the port contract), and
  `search_conversations` became an async command so its CPU inference never
  runs on the main thread. Regression test spawns `prepare` from a plain
  non-runtime thread and asserts it settles into the retryable Failed state
  instead of panicking.
- **The conversation-search entry was buried three levels deep** (sidebar →
  panel → dropdown bottom). It is now a full-width, input-styled trigger on
  the first row of the agent panel header — visible the moment the panel
  opens; the duplicate dropdown item was removed.

## [0.4.2] - 2026-10-31

Claude Code-style local workspace for the operations agent. Conversations
can now bind a local folder (workspace) and the agent gains `local_` tools
that operate on the user's own machine: run shell commands in the workspace
root, read/write/list files inside it — every command and write gated by the
existing per-target approval flow. This intentionally supersedes the original
design decision that listed "local shell / local file access" as a non-goal.

### Added

- **Offline semantic search (embedding, memory, history).** A local ONNX
  embedding model (`BAAI/bge-small-zh-v1.5`, Q8 via fastembed, ~24 MB,
  Chinese + English) powers three capabilities, all fully on-device. The
  model ships inside the installer (`resources/embeddings`) and loads from
  disk with zero network access — there is no download path at all, since
  huggingface.co is unreachable on many networks this app runs on:
  **conversation search** (find past chats by meaning — "上次 nginx 连接数
  怎么处理的" — results jump straight to the thread), **semantic memory
  injection** (the agent's shared memories are filtered to the ones relevant
  to each question instead of dumping all of them into the prompt, falling
  back to full injection while the index is not prepared), and the
  groundwork index itself (memories and the most recent 1000 Q&A pairs
  backfilled on prepare; new exchanges indexed as runs complete). Prepare
  never runs by itself: the user clicks 准备 in the dialog and the index is
  built locally from existing history.
- **Vector store on the app's own SQLite (anti-corruption layer).**
  `infrastructure/vector` implements rig's `InsertDocuments` / `VectorStoreIndex`
  contracts directly over the project's rusqlite 0.40 (`vector_documents` table,
  migration 0010): exact cosine top-N, the canonical rig metadata `Filter`, and
  similarity thresholds — the same semantics rig-sqlite provides (its `vec0`
  KNN is exact brute force anyway) without adopting its pinned `rusqlite ^0.32`,
  which cannot coexist with the app's rusqlite 0.40 under libsqlite3-sys's
  single `links = "sqlite3"` slot. Implementing `VectorStoreIndex` also makes
  the index usable as rig's built-in `search_vector_store` tool, ready for
  upcoming RAG / semantic-memory features.

- **Workspaces (登记 + 对话绑定).** Pick a folder via the system directory
  chooser, keep a saved list (most recently used first), and bind one per
  conversation from the thread header. New conversations default to the most
  recently used workspace; deleting a workspace unbinds its conversations
  automatically (`ON DELETE SET NULL`, history preserved).
- **`local_exec` — shell commands on the user's machine.** Full command
  strings via the OS shell (`cmd /d /s /c` on Windows, `sh -c` elsewhere),
  so pipes and redirects work like Claude Code. Always `mutating` category:
  each command asks for approval, 「本对话内一直允许」 acts as the
  session-wide allowlist. Killed on timeout (`agent.localExecTimeoutSecs`,
  1–600 s, default 120), output capped at 256 KiB, non-zero exit codes bring
  the output back to the model instead of being swallowed.
- **`local_read_file` / `local_list_dir`** (read-only, auto-run under the
  default approval mode) and **`local_write_file` / `local_remove_path` /
  `local_rename_path`** (approval-gated). `local_remove_path` never recurses
  and refuses the workspace root itself.
- **Path confinement, two layers.** Lexical normalization rejects `..`,
  drive-relative forms and absolute paths outside the root; canonicalize +
  component-wise prefix check (symlinks resolved) is the real gate. Write
  paths re-verify the parent directory around creation. The
  check-then-open symlink race window is documented as accepted, same class
  of trade-off as comparable tools.
- **Fused local + remote scope.** A bound conversation keeps all SSH host
  tools and gains the local ones; the system prompt explains both. Threads
  without a workspace see no local tools at all (registration and prompt
  share one source of truth, same pattern as `web_search`).
- Audit list and timeline show local operations as 「本机」 (stable
  `local` target id; zero event-contract changes, old timelines replay fine).

### Changed

- `tools_for` takes a third filter (workspace bound); `RunContext` carries a
  workspace snapshot and the local exec timeout; `system_preamble` gains a
  「# 本机工作区」 section when bound.

### Fixed

- **Frontend builds no longer require Google Fonts.** A dead
  `next/font/google` Geist import (unreferenced since the UI switched to
  system sans) failed the whole build whenever `fonts.gstatic.com` was
  unreachable. Removal is a no-op visually.

### Migration

- `0009_agent_workspace.sql`: `agent_workspaces` table (unique root),
  `agent_threads.workspace_id` FK with `ON DELETE SET NULL`.
- `0010_vector_documents.sql`: `vector_documents` table (one row per
  embedding; same-id rows = one multi-vector document, best score wins).
- IPC contract: `ThreadDto`/`Create`/`UpdateThreadRequestDto` gain nullable
  `workspaceId`; new `WorkspaceDto`, `AddWorkspaceRequestDto`,
  `WorkspaceIdRequestDto`; new setting path `agent.localExecTimeoutSecs`;
  new `semantic_status` / `prepare_semantic_index` / `search_conversations`
  commands with `SemanticStatusDto` / `ConversationHitDto`.
  All additive and backward compatible.

## [0.4.1] - 2026-10-26

Conversation lifecycle fix for the operations agent. Clicking 新对话 rapidly
no longer piles up empty conversations: threads now carry an explicit
`draft → active → archived` lifecycle, and at most one draft can exist —
enforced by a partial unique index in SQLite, not by UI discipline.

### Fixed

- **Rapid clicks on「新对话」created one empty conversation per click.**
  `create_agent_thread` is now get-or-create: an existing draft is returned
  as-is (healing a stale model profile when its endpoint was removed), the
  find-and-insert runs under one store lock, and the database itself rejects
  a second draft row. The frontend additionally reuses the draft without an
  IPC round-trip and shares a single in-flight creation between clicks.
- **Deleting a conversation left orphaned approval rows behind** —
  `agent_approvals` never had a foreign key to threads; `delete_thread` now
  clears it too, and migration 0008 sweeps existing orphans so the
  "permanently deleted" promise is true.
- **`list_agent_threads` swallowed storage failures as an empty list** —
  the list is primary navigation now, so errors surface honestly.
- Removed an unused import that failed the strict type check.

### Added

- **Thread lifecycle: 未发送 / 对话 / 已归档.** The conversation selector
  shows the single draft in its own「未发送」group; a draft that receives
  its first message is promoted automatically.
- **Archive & restore.** Selector rows gain an「归档」hover action (not
  offered on drafts — an empty conversation should be used or deleted, not
  archived); the「已归档的对话」entry at the bottom of the selector lists
  archived conversations with restore and permanent-delete actions.
  Archived threads reject sends and resumes with the `AGENT_THREAD_ARCHIVED`
  error code.
- **Draft-aware delete confirmation** — deleting an unsent conversation says
  so plainly; deleting a real one states the actual cascade (messages, runs,
  audit records, memory logs) and suggests archiving as the reversible
  alternative.
- Migration 0008: cleans up leftover zero-message threads (bug fallout),
  adds the `lifecycle` column and the single-draft unique index.

### Changed

- IPC contract: `ThreadDto` gains `lifecycle` and `archivedAt`; new commands
  `archive_agent_thread`, `restore_agent_thread`,
  `list_archived_agent_threads`. Runtime states (running / awaiting
  approval / paused) remain run-scoped and are never persisted on the
  thread.
- The gateway no longer hand-writes approval-mode literal unions; it uses
  the generated contract types (AGENTS.md §5).

## [0.4.0] - 2026-10-24

Web-search release: the assistant can now consult the live web. Configure
a Tavily API key once in settings and every new conversation round gains a
read-only「联网搜索」tool that returns sourced answers — versions, news,
docs and fresh error messages no longer depend on the model's training
cutoff.

### Added

- **Web search for the assistant (Tavily)** — a new page at
  设置 → AI → 联网搜索 manages the key. The key lives only in the
  system secure storage (same store as model keys): it is write-only over
  IPC, never echoed back, never logged, and the page shows only
  已启用 / 未配置. Saving validates length bounds; a「测试连接」button
  runs one real minimal search (1 credit) and shows the verdict verbatim;
  an apply link opens app.tavily.com in the system browser (free tier:
  1,000 credits/month, no credit card).
- **Capability follows configuration** — `web_search` registers into the
  model's tool set only for rounds where a key exists, so the model never
  sees a tool it cannot call; the system prompt gains one line telling it
  to verify time-sensitive questions via search first. Changes take
  effect from the next round and are stated on the page.
- **Readable failures** — Tavily errors are classified for humans
  (key rejected / rate limited / quota exhausted, with the original
  detail attached) under one overall 20-second timeout.

### Changed

- IPC contract: the agent module gains `WebSearchStatusDto`,
  `SaveWebSearchKeyRequestDto`, `TestWebSearchRequestDto`,
  `WebSearchProbeDto` and three commands (`get_web_search_status`,
  `save_web_search_key`, `test_web_search_key`); backward compatible, no
  existing shape changed.
- Bilingual README rewritten with application screenshots.

### Fixed

- `bun run release` with no argument now performs a patch bump as
  documented (previously it errored out).

### Removed

- The inline Rust unit-test suites were dropped from most modules. Kept:
  the IPC-contract freshness/export tests, the tool-host target-resolution
  regressions, and the `ssh_smoke` integration test. Contributors should
  be aware domain invariants no longer have automated regression coverage.

## [0.3.3] - 2026-10-24

Conversation-management release: the thread switcher gains the ability to
pin, rename and delete conversations, so a long history of「新对话」
entries stays navigable. Rename and delete were registered commands with
no UI entry point at all — this release gives every backend capability
its entrance.

### Added

- **Pin, rename, delete from the switcher** — hovering a conversation in
  the switcher menu reveals three actions (pin / rename / delete); pinned
  conversations form a「置顶」group above「最近」and carry a pin glyph,
  and the menu is capped to a fixed height with scrolling instead of
  stretching near full-screen. Pinned-first ordering is enforced by the
  store (migration `0007` adds `pinned_at`), and pinning does not touch
  `updated_at`, so unpinning returns a thread to its natural place in
  "recent" instead of jumping it to the top.
- **Rename dialog** — prefilled with the current title, 80-character
  limit enforced at the source; a failed save keeps the draft open with
  the backend's error message shown verbatim.
- **Delete confirmation** — states the real consequences before acting:
  messages, run records, tool audit and memory logs are deleted together
  and cannot be recovered; deleting the conversation you are viewing
  additionally notes you will return to no-selection.

### Changed

- IPC contract: `ThreadDto` gains `pinnedAt` and `UpdateThreadRequestDto`
  gains `pinned` (both backward compatible, no commands added/removed).
- Simplified workspace and assistant empty-state copy.

## [0.3.2] - 2026-10-23

Follow-up to the desktop-integration release: 0.3.1 was superseded
before publication (its release was destroyed while re-triggering the
failed Linux build, and nothing was ever published or downloaded), so
0.3.2 ships everything from 0.3.1 — theme sync, tray, single instance,
`ssh://` deep links, notifications, window state, autostart, global
shortcut, monitor pinning — plus the dependency hardening below.

### Security

- **Dependency hardening** — `rust-ini` is held at 0.21.1 because
  `tauri-plugin-deep-link` 2.6.2's Linux desktop-file parser does not
  compile against rust-ini ≥ 0.21.2 (the failure broke the Linux build
  and CI); `rustls`, `rustls-webpki`, `webpki-root-certs`, `ctutils`
  and `tokio` were bumped past their RUSTSEC advisories (2026-0346–0349,
  0382, 0383, 0385, 0386); and the updater plugin's unused `zip` feature
  is disabled, dropping zip 4.x (three open advisories, 2026-0367–0369)
  from the tree — no shipped updater artifact is a `.zip`, and the
  feature returns once the plugin ships zip 9.

## [0.3.1] - 2026-10-23

Desktop integration release: the appearance setting, the UI and the
native window now share one theme, and shelx gains the standard
desktop-app behaviors — tray, single instance, deep links, system
notifications, window state memory and more.

### Added

- **Theme synced three ways** — the backend appearance setting, the UI
  and the native window titlebar follow one source of truth; the window
  now starts dark by default instead of flashing a light titlebar, and
  startup sync happens inside the theme provider where it actually
  takes effect.
- **System tray with keep-alive close** — opt-in「关闭窗口时最小化到托盘」
  keeps SSH/SFTP sessions alive after the window closes; restore the
  window or quit from the tray icon.
- **Single instance** — a second launch brings the existing window to
  the front instead of starting another process; two instances would
  otherwise fight over the data directory.
- **`ssh://` deep links** — clicking an ssh:// link opens shelx with
  quick connect prefilled; the link reaches the already-running
  instance.
- **System notifications when unfocused** — transfer completions
  surface as OS notifications while you work in other apps; in-app
  toasts remain while shelx is focused.
- **Window state memory** — size, position and maximized state are
  restored on launch.
- **Launch at login** — opt-in autostart setting.
- **Global summon shortcut** — a preset-tiered shortcut (managed on the
  shortcuts settings page) brings the main window to the front from
  anywhere.
- **Monitor always-on-top** — pin the monitor view above other windows
  while watching server metrics.

### Changed

- Settings gained a「窗口」group — tray close behavior, autostart,
  global shortcut and system notifications — rendered from the backend
  settings schema, so each new capability has its entry point.

## [0.3.0] - 2026-10-23

Stable release of the built-in operations agent, graduating from
`0.3.0-beta`. The agent lives in a docked right-hand panel reached from
the sidebar entry, so the terminal or file list you are viewing is
squeezed — never covered — and keeps running while the panel is
collapsed.

### Added

- **Built-in AI operations agent** — a rig-based agent speaking the
  Responses/Messages protocol only, driving connected hosts through tool
  calls. Each turn is persisted and replayed as a single ordered
  timeline (thinking / tool steps / answer as ordered stream parts,
  chain-of-thought steps keyed by tool `callId`); pending approvals are
  prompt cards with a three-way decision; the system prompt is assembled
  as standard Markdown sections with a host table.
- **AI configuration moved into Settings** — shared memory and model
  profiles left the agent panel's popovers for dedicated pages under
  「设置 → AI」, and the profile form was rebuilt on react-hook-form
  with token limits validated against a backend-owned range contract,
  so out-of-range values are rejected up front.
- **Model window shipped with the package** — the context-usage meter
  takes its budget from the model window bundled with the app and can be
  overridden in settings.
- **ShelxMark brand glyph** — the terminal-prompt arrow mark now
  identifies the assistant in the sidebar entry, panel header and
  message avatars.

### Changed

- Assistant message role copy unified to「助手」(was "Agent"); idle turns
  no longer repeat the role header.
- Approval three-way decisions gained icons; the panel header and input
  area borders were simplified.

### Fixed

- Thinking-then-acting turns now render in true chronological order
  (the second round of thinking is its own block instead of being
  appended to the first), and the settled answer no longer duplicates
  the streamed copy.
- Log timestamps now use the machine's local timezone (`+08:00` style)
  instead of UTC `Z`, so log lines match the system clock.

## [0.3.0-beta] - 2026-10-22

First beta of the built-in operations agent (M5). The agent lives in a
docked right-hand panel reached from the sidebar entry, so the terminal
or file list you are viewing is squeezed — never covered — and keeps
running while the panel is collapsed.

### Added

- **Built-in AI operations agent (beta)** — a rig-based agent speaking
  the Responses/Messages protocol only, driving connected hosts through
  tool calls. Each turn is persisted and replayed as a single ordered
  timeline (thinking / tool steps / answer as ordered stream parts,
  chain-of-thought steps keyed by tool `callId`); pending approvals are
  prompt cards with a three-way decision; the context-usage meter takes
  its budget from the model window shipped with the package and can be
  overridden in settings; the system prompt is assembled as standard
  Markdown sections with a host table.
- **ShelxMark brand glyph** — the terminal-prompt arrow mark now
  identifies the assistant in the sidebar entry, panel header and
  message avatars.

### Changed

- Assistant message role copy unified to「助手」(was "Agent"); idle
  turns no longer repeat the role header.

### Fixed

- Log timestamps now use the machine's local timezone (`+08:00`
  style) instead of UTC `Z`, so log lines match the system clock.

## [0.2.26] - 2026-10-20

### Added

- **Cross-boundary contract is now generated, not hand-copied** — Rust
  types are exported as JSON Schema (`cargo test --lib ipc_contract`) and
  `bun run gen:ipc` compiles them into `src/types/gen/**`; every
  hand-written mirror type in `src/types/*.ts` was replaced by re-exports
  and aliases, so a renamed or misspelled field is now a compile error
  instead of a silently dead setting. Guards: `every_id_field_is_string_typed`,
  enum wire-literal assertions, `src/types/contract.test.ts` and
  `bun run check:ipc` (now part of the pre-commit gate list). The
  procedure itself is specified in docs/IPC_CONTRACT.md.
- **Settings ranges and presets have one owner** — new
  `application/settings/schema.rs` defines path / kind / min / max /
  presets / options / unit / default once, consumed by both `validate()`
  and the UI; the settings screen renders controls from
  `get_settings_schema`, so there is no longer a duplicate range table to
  drift. Adding a setting = register it in Rust, run `bun run gen:ipc`,
  add copy — the control appears by itself.
- **Visible entry points for capabilities that existed but were
  unreachable** — quick connect (temporary session, optional「保存为连接」),
  chmod via the remote context menu, a persistent「传输」button with
  active/pending badges in the tab bar, server overview page reachable
  from the sidebar with real metrics, scrollback rows setting, and a
  keyboard-shortcut reference section in settings.
- **Test connection before saving** — the connection form can now verify
  host / credentials with a throwaway session (released afterwards);
  failures show the backend reason without discarding what was typed.
- **File lists show real modification times** — local entries report
  actual `mtime` and (on unix) real permission bits; a「修改时间」column
  with sorting was added, and the permission column hides itself when the
  platform has no POSIX mode instead of showing a made-up value.

### Changed

- **Settings screen no longer punishes input** — numeric settings became
  preset dropdowns aligned with backend validation; a rejected save keeps
  the chosen value, shows the backend error text inline and names the
  current persisted value instead of the old「保存失败,已恢复原值」.
  Path and free-text fields commit on blur/Enter rather than per
  keystroke, so browsing a directory no longer flashes list errors.
- **Connection form validates per field** — required fields and the port
  range are checked before submitting and focus the first error; invalid
  ports no longer silently fall back to 22; auth method, private key,
  credential storage and encoding are described in user terms (with an
  `~/.ssh` key picker) rather than SSH/OS jargon.
- **Patch writes reject unknown fields** — `update_settings` now refuses
  paths outside the registered contract and returns structured
  `{path,min,max,unit,received}` details for out-of-range values. This is
  the root fix for the block-size setting: the front end had been sending
  `chunkSizeKiB` while serde emits `chunkSizeKib`, so every change was
  silently dropped and the value never took effect.
- **Status fields are enums again** — session status, transfer status and
  direction cross the boundary as typed enums (identical wire literals,
  locked by a regression test), and the transfer list renders Chinese
  status labels instead of raw enum values.

### Fixed

- **Terminal no longer doubles capital letters** — with Caps Lock or
  Shift, a letter was sent twice because the IME guard forwarded the same
  character that xterm had already emitted on `keypress`; the guard now
  defers to xterm's own dedup.
- **Font-size zoom persists correctly** — Ctrl+wheel clamps to the
  backend-allowed 8–32 (previously 6–72, so out-of-range sizes were
  silently reverted on restart) and a rejected write rolls the terminal
  back with the reason shown.
- **Transfer conflicts are no longer a dead end** — dismissing the
  decision dialog leaves the task visibly「等待你决定」with a
  「处理冲突」re-entry, the ambiguous「取消」button was replaced by the
  three real decisions, and the queued-conflict policy setting is now
  actually honoured (uploads used to hard-code「每次询问」).
- **Monitors and overview tell the truth up front** — non-Linux targets
  are explained before a doomed subscribe attempt, disconnection states
  state the next step, and the overview page no longer renders「M4 接入」
  placeholders or raw session ids.
- **Destructive actions describe real consequences** — deleting a
  connection now states that stored credentials remain in the OS keyring
  and are not cleaned up by this version; remote deletion says
  permanently / not recoverable and lists aggregated failures; PID 1
  cannot be killed from the UI.
- **Process kill wording matches behaviour** — the confirm dialog no
  longer implies a force-kill option that the backend does not have.

### Removed

- **Scaffold leftovers** — the Tauri template `greet` command, its DTO
  and application module were deleted (no caller in the front end); the
  language switcher was removed rather than left as a disabled control
  for an unimplemented i18n.

## [0.2.25] - 2026-10-20

### Fixed

- **Update dialog no longer re-checks on open** — with an update already
  detected (sidebar icon lit by the background auto-check), opening the
  dialog now shows it instantly with zero network requests; a check runs
  only when the app holds no update information at all (e.g. auto-check
  disabled or still in its startup delay). Manual refresh stays on the
  「重新检查」button.
- **Dialog title covers the checking state** — while a check was in
  flight the title previously flipped to「已是最新版本」, contradicting
  the blue sidebar icon and the release notes still on screen; it now
  reads「正在检查更新…」.
- **Install obtains the updater handle lazily** — updates found by the
  background auto-check carry no plugin `Update` object, so「立即更新」
  now performs a silent check first (shown as「正在获取更新信息…」),
  refreshes version / release notes when a newer release exists, and
  falls back to "up-to-date" with a toast when the notice is stale
  instead of failing silently. Concurrent install clicks and late
  `app-update-available` events during an install are ignored.

## [0.2.24] - 2026-10-19

### Added

- **Persistent monitoring history** — collection now follows the session
  instead of the monitor view: switching tabs no longer stops collection
  or wipes the ring buffer, so returning to the「监控」tab shows the
  continuous curve instead of rebuilding from zero. Changing the
  sampling interval keeps history in place (no more CPU gap). A
  time-window selector (5m / 15m / 30m / 1h, default 15m) replaces the
  previous hard-coded ~4-minute view; beyond 600 points curves are
  downsampled with the newest point always kept.

### Changed

- **Monitor IPC contract** — `start_monitor`/`stop_monitor` are replaced
  by `ensure_monitor` (idempotent keep-alive, in-place interval update),
  `attach_monitor` (subscribe, returns a subscription id) and
  `detach_monitor` (unsubscribe). Stopping is now owned by the session
  close hook and the disconnect self-check; view unmount only detaches.
  See docs/TECHNICAL_DESIGN.md §9.5 and the IPC table.

### Fixed

- **Sidebar monitor no longer freezes** — the sidebar and the monitor
  view previously fought over a single collector slot per session
  (last starter took over the sample channel; leaving the monitor view
  killed collection entirely, freezing the sidebar on stale values).
  Both are now independent subscribers of a session-scoped collector.

## [0.2.23] - 2026-10-19

### Added

- **Process manager view** — a new「进程」workspace tab (Alt+3, alongside
  终端/监控/文件) shows a task-manager-style process table for the
  connected host: process name, owner, PID, state, current CPU%, memory
  (RSS) and cumulative CPU time. Every column header sorts (click to
  toggle direction with an arrow indicator, stable tie-break by PID) and
  a filter box matches process name / command line / user / PID. The
  list polls every 2s while the tab is open and covers all five UI
  states (loading, error + retry, paused while offline, empty, ready).
- **Kill process** — each row has an end-process action with a
  confirmation dialog that shows the full command line and a
  non-reversible warning. It sends SIGTERM via `kill -TERM <pid>`,
  verifies the real exit status, and reports the outcome via toast
  before refreshing the list; failures keep the dialog open. The PID is
  validated at the command boundary (u64 only, pid 0 rejected to
  protect the process group), so no user input ever reaches the shell
  unescaped.
- **Process snapshot collector and CPU% delta** — `ps` is parsed
  instead of scraping `top` (stable columns, locale-independent). Since
  ps `%CPU` is a lifetime average, the current usage is derived in the
  domain layer by diffing each PID's cumulative CPU time between two
  snapshots (the same algorithm top uses internally); the first
  snapshot reports `null` like the other monitor metrics, and PID reuse
  clamps to 0. Targets without procps (`busybox`) show an empty state
  instead of failing.

## [0.2.22] - 2026-10-19

### Added

- **Load state badge in the monitor view** — the load card now shows a
  state badge (idle / normal / busy / overloaded) derived from the
  1-minute load average divided by the CPU core count; the raw
  1/5/15-minute values move to a caption on the card's right.

### Changed

- **CPU and memory cards use donut charts** — the monitor view shows the
  latest usage as a donut with the percentage in the center instead of
  time-series area charts. Colors come from the `--chart-*` theme tokens,
  so they follow light/dark mode. The default sampling interval drops
  from 5s to 2s.
- **Disk and per-core sections get icon headers** — both sections show a
  header with a hint (mount count / core count) and reflow into more
  columns on wider panels; disk rows now place the percentage before the
  bar. Chart grid lines use `var(--border)` directly, fixing an
  inconsistent `hsl()`/`oklch()` wrapper.

### Fixed

- **Disk list no longer shows pseudo filesystems** — `df` parsing now
  also excludes `efivarfs` and `cgroup2` by type and filters mounts
  under `/proc`, `/sys`, `/dev` and `/snap`, so snap loop devices
  (`/dev/loopN` mounted at `/snap/...`) no longer appear as disks.

## [0.2.21] - 2026-10-18

### Added

- **Disk usage in the sidebar monitor** — the compact sidebar panel now
  shows disk rows under CPU / memory / swap. The root filesystem is
  labeled "磁盘"; additional mount points show their mount path, up to
  three rows (the full list remains in the monitor view). Bars turn
  orange above 85% and red above 95% usage, matching the full monitor
  view.
- **Terminal clipboard over the native channel** — copy-on-select,
  right-click paste and OSC 52 now read and write the system clipboard
  through the native clipboard plugin instead of the Web Clipboard API,
  which WKWebView rejects with `NotAllowedError`. Failures degrade to a
  console warning and no longer produce unhandled rejections.

### Fixed

- **Chinese IME input no longer fragments in the terminal** (macOS) —
  input methods that report keyCode 229 for every key with no
  composition events produced shattered or duplicated text such as
  "f rf ree -h" (upstream xterm.js#5887). A host-level IME guard now
  intercepts those events outside real composition windows and forwards
  the exact inserted text to the terminal; pinyin composition is
  untouched.
- **WebGL context loss no longer breaks the terminal** — when the GPU
  rendering context is lost, the addon disposes itself and the terminal
  falls back to the built-in DOM renderer; cleanup no longer
  double-disposes the dead addon.
- **Clearer macOS keychain error** — when keychain access is denied
  (typical after repeated dev rebuilds change the binary signature),
  the error message now explains that re-saving the password on the
  connection rebuilds the entry.

### Changed

- Network throughput tooltips use adaptive units (KiB/s, MiB/s, …)
  instead of a fixed MB/s, and the monitor time axis now includes the
  hour.
- Polished the disconnected/reconnect banner styling.

## [0.2.20] - 2026-09-21

### Added

- **Update dialog shows live download progress** — after starting an
  install, the dialog switches in place to a determinate progress bar
  when the server reports the update size, or an indeterminate state
  otherwise, then to an "installing" state while the updater takes over
  for install and relaunch. Re-checking for updates is blocked during
  installation; the dialog can be closed and reopened while the
  download continues in the background.

### Changed

- **Terminal settings now apply to already-open terminals instantly** —
  font family, font size, line height and cursor style hot-update live
  terminals (with a refit and pty resize when font metrics change)
  instead of only taking effect for newly opened terminals;
  copy-on-select and right-click paste toggles are read live as well.
  The settings page hint now reads "changes take effect immediately".

### Removed

- **Scrollback buffer setting** (Settings → Terminal) — the terminal
  keeps using a previously saved value or the default 5,000 lines.
- **Default encoding setting** — it had no effect; terminal encoding
  comes from each connection's own configuration.

## [0.2.19] - 2026-09-21

### Added

- **Local data now lives in `~/.shelx`** (previously
  `~/.agents-plus/shelx`). Existing data is offered a guided one-shot
  migration: about two seconds after startup a dialog lists exactly what
  will be moved (SQLite database, logs, fallback credentials with sizes);
  choosing **Migrate** writes an approval marker and relaunches the app,
  and the switch itself is an atomic rename performed early in the next
  startup — before any file handle is open — so it is instant and safe.
- **Settings → Data Storage section** always shows the current data
  directory and, if legacy data is still waiting, a manual "Migrate now"
  entry — dismissing the automatic dialog never hides it.
- **Extensible migration registry** (`MigrationSpec`): future data
  migrations register a stable id plus copy, reusing the same dialog and
  settings entry with no frontend changes.

### Changed

- Choosing **Not now** on the migration dialog permanently silences the
  automatic prompt for that migration (persisted per migration id);
  migration stays available from Settings.
- While legacy data is unmigrated the app keeps running entirely on the
  old directory (single-writer invariant), so deferring never splits or
  merges data.

### Fixed

- In `tauri dev`, approving a migration no longer attempts an automatic
  relaunch (the dev runner reaps the relaunched child, which looked like
  a crash); it now asks for a manual dev-process restart instead.

## [0.2.18] - 2026-09-21

### Added

- **Release notes are now rendered as rich markdown** in the update
  dialog — headings, lists, bold/italic, tables, syntax-highlighted
  code blocks (Shiki), mermaid diagrams, LaTeX math (KaTeX) and
  CJK-aware typography — replacing the raw monospace text dump.
- **Links inside release notes open in the system browser** via the
  opener plugin instead of navigating the embedded web view, which
  would otherwise replace the running app UI.

### Changed

- **Full release notes are shown** with the body scrolling inside the
  dialog, replacing the previous 12-line truncation that could cut
  markdown syntax mid-way.

## [0.2.17] - 2026-09-20

### Added

- **Automatic update checking moved to a Rust background service.**
  A resident loop now checks GitHub for new versions — first check
  10 seconds after launch, every 4 hours afterwards, retrying 5 minutes
  after a failure — replacing the old one-shot frontend timer that
  silently gave up on any transient network hiccup. When a new version
  is found, the sidebar update icon lights up via the new
  `app-update-available` event; the result is cached so the icon
  survives webview reloads (`get_update_notice`), and check failures
  are logged instead of lost.
- **"Auto-check updates" toggle.** New `update.autoCheck` setting
  (default on, exposed in a dedicated Settings section) makes the
  background loop skip network requests entirely while disabled
  (PRD #66).
- **Terminal addons.** `unicode11` (wide/CJK character width),
  `clipboard` (OSC 52), `web-links` (clickable URLs opened via the
  opener plugin) and `serialize` (loaded for upcoming session-restore
  features) are wired up in a unified `base-addons.ts` loader.

### Fixed

- **Manual reconnect always failed.** `reconnect_session` validated the
  `Disconnected → Connecting` transition but never wrote the new state
  back to the session entry, so the session still looked disconnected
  when the fresh connection arrived and the multi-tab teardown guard
  discarded it — every reconnect after a manual close returned
  `SessionClosed`. The transition result is now persisted; the existing
  close-then-reconnect unit tests cover the regression.

## [0.2.16] - 2026-09-20

### Added

- **Multiple terminal tabs per connection.** Opening a connection that
  already has a tab now creates an additional tab instead of focusing
  the existing one. All tabs of the same connection share one
  authenticated SSH session — authentication runs once — and each tab
  owns an independent pty channel (PRD §6.3 multi-terminal).
- **Smart session teardown on tab close.** Closing a tab keeps the
  shared session alive while other tabs still reference it; the SSH
  session is disconnected only when the last referencing tab closes
  (tab-bar × button and `Ctrl+W` share the same code path).
- **Regression tests for session lifecycle races.** New unit tests
  cover online-session reuse and the case where a session is closed
  while authentication is still in progress: the freshly established
  connection is explicitly discarded instead of leaking an orphan
  online session.

### Changed

- **Redesigned disconnect banner.** The in-terminal disconnect notice
  is now a compact floating pill centered at the top — frosted-glass
  background, theme-aware semantic colors, a spinner while connecting
  and a prominent reconnect button when disconnected — replacing the
  full-width red strip.

## [0.2.15] - 2026-09-17

### Changed

- **Upgraded `rustls` to 0.23.45.** Pulled in via `cargo update` to pick
  up the latest patch release of the TLS stack used by `reqwest` /
  `rustls`. No behavioral or configuration changes.

## [0.2.14] - 2026-09-17

### Added

- **Settings page now ships 8 built-in terminal color schemes.**
  `GitHub Light`, `GitHub Dark`, `Dracula`, `One Dark`, `Solarized Light`,
  `Solarized Dark`, `Monokai`, and `Tomorrow Night` are exposed via a
  new `TerminalColorScheme` contract (Rust enum + matching frontend
  type). Picking a scheme applies it to every already-open terminal
  immediately, not only to tabs opened afterwards.
- **Terminal preferences live in a dedicated data layer.**
  `src/lib/terminal-prefs.ts` and `src/lib/terminal-schemes.ts` own the
  palette tables and the user override; the Settings page splits into
  `terminal-section.tsx` plus a shared `form-controls.tsx`, and
  `page.tsx` shrinks accordingly. Old configs with `default` are
  migrated to `GitHub Light` on read.
- **Application-layer tests for the terminal scheme migration.**
  `src-tauri/src/application/settings/tests.rs` covers the legacy
  `default` → `GitHub Light` upgrade path so the contract change is
  regression-protected.

### Changed

- **Development server moved from port 3000 to 56789.** Reduces the
  chance of colliding with other local dev servers; production
  builds and the bundled WebView are unaffected.

### Docs

- **README rewritten in English and Chinese.** Quick start, build,
  signing-key setup, and the macOS `xattr` quarantine workaround are
  now documented in both languages, with feature screenshots kept in
  English.

## [Unreleased]

### Changed

- **Release pipeline now uses `tauri-apps/tauri-action@v1`.** Tag-triggered
  matrix build across macOS Apple Silicon, macOS Intel, Linux x64, and
  Windows x64; `latest.json` is now generated and uploaded by the action,
  and the release is published only after all installers are uploaded.
  The previous hand-rolled bundling/renaming/latest.json assembly steps in
  `.github/workflows/release.yml` are removed.

### Security

- **Transitive `unic-*` and `proc-macro-error` unmaintained warnings.**
  No upstream fix available; flagged by `cargo audit` in CI but the
  audit step is non-blocking (`continue-on-error: true`) until a
  high-severity advisory appears.

## [0.2.13] - 2026-09-14

### Fixed

- **Transfers with the "overwrite" decision failed at the final rename.**
  When a same-name conflict was resolved as overwrite, the finalize step
  renamed the `.partial` file over the existing target, which SFTP v3
  (and the Windows file API) rejects. The engine now deletes the old
  target before renaming, and the answered decision is written back to
  the task's conflict policy so automatic retries no longer re-open the
  dialog.

### Changed

- **Transfer conflict prompt is a modal dialog again.** The
  `transfers/conflict` route introduced in the earlier dialog-to-route
  migration is removed; conflicts now resolve through a command-style
  `TransferConflictDialog` driven by the UI store (`conflictTaskId`)
  while the engine waits in `awaiting_conflict`.
- **Global UI restyle to a Twitter-style theme** — refreshed semantic
  color tokens in `globals.css` and root layout styling.

## [0.2.12] - 2026-09-14

### Fixed

- **All tabs and terminals were lost after navigating to Settings (or any
  page) and back in the packaged app** — the true root cause of issue #3.
  The production CSP `connect-src` directive was missing `'self'`, so the
  Next.js client router's RSC payload fetch (`/route.txt?_rsc=`) was blocked
  and every cross-page navigation degraded into a full page reload, wiping
  all in-memory state. Combined with the 0.2.10 resident-shell change,
  navigation is now a true SPA: entering Settings/Overview/connection forms
  keeps every terminal channel, scrollback and transfer intact.

## [0.2.11] - 2026-09-14

### Fixed

- **Sidebar logo nearly invisible in light theme.** The wordmark was
  hard-coded white; a light-theme variant (`shelx-light.svg`) is now
  swapped in via the `dark:` class so both themes stay legible.
- **Update dialog always said "no release notes".** `latest.json` was
  generated with empty `notes` because tauri-action uploads into a
  pre-created draft without body context. The publish job now extracts
  the section for the released tag from this file, injects it into
  `latest.json` and the release body, and fails the release if the
  section is missing.

### Added

- **Silent update check on startup** (first step of PRD #66). About
  five seconds after launch the app checks once in the background; the
  sidebar icon turns blue when a newer release is found. Failures stay
  silent, and manual checks keep their existing toast feedback.

## [0.2.1] - 2026-09-12

### Added

- **In-app updates via tauri-plugin-updater** — GitHub Releases endpoint
  with minisign signature verification. The sidebar icon turns blue when a
  newer release is available; clicking it opens a dialog that downloads
  and installs the update with a single click (Windows restarts
  automatically, macOS / Linux relaunch via `App::restart`).
- **`get_app_version` command** — exposes the compiled-in package version
  (`CARGO_PKG_VERSION`) to the frontend so the in-app update check can
  compare against the running version.
- **GitHub Releases API client** (`src/gateway/release.ts`) — fallback
  path for development and non-Tauri environments; the update store
  prefers the Tauri command and falls back to this when the command
  fails.
- **`scripts/bump-version.mjs`** — single entry to bump `package.json`,
  `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` in lockstep;
  accepts `patch` / `minor` / `major` / explicit `x.y.z`.
- **Release workflow (`release.yml`)** — `push: tags: ['v*']` triggers
  a three-platform matrix build (Windows / macOS / Linux) and a
  follow-up job that assembles `latest.json` from the uploaded `.sig`
  files so the Tauri updater client can locate the next version.
- **Minisign public key** (`src-tauri/keys/minisign.pub`) — committed
  for signature verification; the matching private key is held only in
  the GitHub Actions secret `TAURI_SIGNING_PRIVATE_KEY`.

### Notes

- macOS artifacts are still **unsigned and not notarized**; first
  launch requires `xattr -dr com.apple.quarantine
  /Applications/shelx.app` or right-click → Open. The README documents
  this.

## [0.2.0] - 2026-09-12

First publicly tagged release. Source-of-truth versions live in
`package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`.

### Added

- **Project skeleton** — Tauri 2 host with statically-exported Next.js 16
  WebView; cross-platform desktop app (Windows / macOS / Linux).
- **SSH terminal** — connection management, multi-tab sessions, xterm.js
  5.5 + WebGL renderer, GBK encoding support, settings per host.
- **SFTP file management** — dual-pane local / remote browser with
  drag-and-drop, transfer queue, retry, cancel, and conflict handling.
- **Server monitor** — CPU, memory, disk, network and load metrics with
  sparklines, polled over the SSH channel.
- **Credentials & storage** — connection records in `rusqlite`, secrets in
  the OS keyring with an `aes-gcm` + `machine-uid` fallback when the
  keyring is unavailable.
- **IPC layer** — typed `IpcResult<T>` contract, single frontend gateway
  (`src/gateway/tauri.ts`), thin `#[tauri::command]` adapters on the
  backend, capability-scoped permissions, restrictive CSP.
- **Engineering rules** — `AGENTS.md` covering layering, IPC contract,
  state / concurrency, security defaults, testing, and quality gates.
- **CI** — GitHub Actions running frontend build + tests, Rust
  `fmt` / `clippy -D warnings` / `test`, and `cargo audit` (non-blocking).
- **Open-source metadata** — MIT license, contributing guide, code of
  conduct, security policy, issue & PR templates.

### Changed

- Pinned xterm to 5.5.0 + matching addon versions (`addon-fit 0.11.0`,
  `addon-search 0.16.0`, `addon-webgl 0.19.0`) for renderer stability.
- Adopted `output: 'export'` for the Next.js frontend; SSR / Server
  Actions / dynamic route handlers are intentionally disabled.
- Refactored frontend code structure for improved readability and
  maintainability.

### Known limitations

- Linux packaging is not exercised in CI; Windows and macOS are the
  primary targets until first tester reports.
- `cargo audit` runs as a non-blocking job; high-severity findings will
  become blocking on the next minor.
- No automatic updater wired yet (resolved in 0.2.1).

[0.2.15]: https://github.com/esyion/shelx/releases/tag/v0.2.15
[0.2.14]: https://github.com/esyion/shelx/releases/tag/v0.2.14
[0.2.13]: https://github.com/esyion/shelx/releases/tag/v0.2.13
[0.2.12]: https://github.com/esyion/shelx/releases/tag/v0.2.12
[0.2.11]: https://github.com/esyion/shelx/releases/tag/v0.2.11
[0.2.1]: https://github.com/esyion/shelx/releases/tag/v0.2.1
[0.2.0]: https://github.com/esyion/shelx/releases/tag/v0.2.0

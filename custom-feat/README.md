# Custom features

Per-feature documentation for the customizations this fork (`zfan2356/paseo`)
carries on top of `getpaseo/paseo`. One document per feature, each recording:

- **Original requirement** — the problem or wish that started the feature, as
  originally raised, before any design happened.
- **Design** — the shape of the change: approach, key modules, and the
  decisions or trade-offs that are not obvious from the diff.

## Conventions

- One feature, one file, kebab-case: `custom-feat/<feature-slug>.md`.
- Write the doc in the same change that lands the feature. A fork feature
  without a doc here is incomplete.
- When a feature is materially extended, update its doc. When upstream absorbs
  a feature, mark it `Status: absorbed by upstream` (keep the file for
  history). When a feature is removed, mark it `Status: removed`.
- This directory is fork-owned and top-level, so it never conflicts with
  upstream merges.

## Relationship to the maintenance ledger

The `paseo-local-maintenance` skill keeps a customization ledger
(`references/customizations.md`) focused on _surviving upstream merges_:
owning files, regression tests, conflict hotspots, focused validation
commands. These docs are the complementary _why and how_ narrative. Keep both
updated; the ledger stays authoritative for merge mechanics, this directory
stays authoritative for intent and design.

## Index

| Doc                                                                        | Feature                                                                               |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [desktop-chat-switching.md](desktop-chat-switching.md)                     | Sidebar hover and switching between retained desktop chats                            |
| [terminal-color-isolation.md](terminal-color-isolation.md)                 | Daemon terminals advertise truecolor and ignore daemon-level color suppression        |
| [terminal-font-isolation.md](terminal-font-isolation.md)                   | Interface fonts do not override terminal cell metrics                                 |
| [latex-markdown-rendering.md](latex-markdown-rendering.md)                 | KaTeX MathML rendering for LaTeX in chat Markdown                                     |
| [unresolved-web-citations.md](unresolved-web-citations.md)                 | Suppress unresolved provider citation controls in rendered prose                      |
| [safe-local-macos-app-replacement.md](safe-local-macos-app-replacement.md) | Installer that replaces the running Mac app safely with rollback                      |
| [stable-local-macos-signing.md](stable-local-macos-signing.md)             | Reusable `Paseo Local` signing identity so TCC grants survive rebuilds                |
| [intermediate-process-folding.md](intermediate-process-folding.md)         | Fold reasoning/tool calls/todos into one collapsible group per turn                   |
| [internal-agent-messages.md](internal-agent-messages.md)                   | Fold received agent reports and adjacent completion notices in chat                   |
| [shellos.md](shellos.md)                                                   | Persistent shells, Kitty shortcuts and session projects in Tode                       |
| [persistent-terminal-sessions.md](persistent-terminal-sessions.md)         | PTYs owned by a detached worker survive daemon restarts                               |
| [viewport-only-terminal-restore.md](viewport-only-terminal-restore.md)     | Reopening a terminal paints the viewport, not replayed scrollback                     |
| [agent-tui-conversation-switch.md](agent-tui-conversation-switch.md)       | Switch an agent conversation between Agent view and its real TUI                      |
| [agent-side-chat.md](agent-side-chat.md)                                   | Removed fork side-chat overlay (replaced by `moyf/sidechat` plugin); kept for history |
| [antigravity-conversations.md](antigravity-conversations.md)               | Antigravity snapshot Side Chats and same-session Agent/TUI switching                  |
| [codex-terminal-image-paste.md](codex-terminal-image-paste.md)             | Paste clipboard images into Codex conversation terminals                              |
| [ink-tui-caret-visibility.md](ink-tui-caret-visibility.md)                 | Visible caret for Ink TUIs on the WebGL renderer                                      |
| [kitty-graphics-ack.md](kitty-graphics-ack.md)                             | Kitty graphics ACKs answered on stdin, never typed at the prompt                      |
| [chrome-link-opener.md](chrome-link-opener.md)                             | Host-window links open in Google Chrome                                               |
| [code-browser.md](code-browser.md)                                         | Removed. Replaced by the [ShellOS session picker](shellos.md#session-projects)        |
| [codex-appearance-theme.md](codex-appearance-theme.md)                     | Codex charcoal appearance theme                                                       |
| [codex-gpt6-fast-mode.md](codex-gpt6-fast-mode.md)                         | Expose Codex Fast for supported GPT-6 models                                          |
| [codex-goal-control.md](codex-goal-control.md)                             | User-directed Codex goal control through the existing Paseo tool path                 |
| [codex-subagent-defaults.md](codex-subagent-defaults.md)                   | Read subagent model and reasoning defaults from Codex configuration                   |
| [acp-stale-feature-fallback.md](acp-stale-feature-fallback.md)             | Start ACP sessions when a saved feature has been retired                              |
| [acp-serialized-error.md](acp-serialized-error.md)                         | Treat a serialized provider error in assistant text as a failed, retried turn         |
| [shared-codex-app-server.md](shared-codex-app-server.md)                   | Share Codex native conversations, live output, and interruption across clients        |
| [magpie-sources.md](magpie-sources.md)                                     | Magpie account/API sources, native management pages and iOS access through plugin RPC |
| [codex-multi-account-usage.md](codex-multi-account-usage.md)               | Separate subscription usage cards for enabled Magpie Codex accounts                   |
| [magpie-context-recovery.md](magpie-context-recovery.md)                   | Recover Codex conversations when subscription and iChat reasoning seals differ        |
| [magpie-codex-compression.md](magpie-codex-compression.md)                 | Recover opaque Codex HTTP 400 responses caused by compressed request compatibility    |
| [magpie-private-provider.md](magpie-private-provider.md)                   | Direct provider access with host-local credentials and protocol compatibility         |
| [magpie-subscription-first.md](magpie-subscription-first.md)               | Removed quota-only routing extension; retained as historical documentation            |
| [magpie-codex-windows.md](magpie-codex-windows.md)                         | Align Codex member windows without changing the original routing behavior             |
| [magpie-auto-speed.md](magpie-auto-speed.md)                               | Union Auto speed tiers and downgrade separately for each provider                     |
| [dsh-model-routes.md](dsh-model-routes.md)                                 | Explicit Official, Unified and iChat model routes for DSH                             |

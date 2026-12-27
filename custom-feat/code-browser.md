# Browse a code folder from the workspace

Status: removed

The workspace launcher now offers [ShellOS session projects](shellos.md#session-projects).
Existing directory-scoped Explorer tabs can still reopen and resolve file links.

## Original requirement

Browse an individual repository, worktree, or plain folder under `~/wxg` while
continuing a conversation from the parent workspace. The workspace tab menu
should offer `VS Code`, followed by a clickable folder picker and an Open action.

## Original design

The picker uses the connected host's existing filesystem requests. It starts at
`~/wxg` when that directory exists and offers the workspace folder as another
starting point. Opening creates a pair of directory-scoped Files and Changes
tabs in Explorer. Both targets retain the selected directory. Changes uses the
checkout root returned by Git and starts with uncommitted changes. The file
editor and diff render in the client.

The current workspace owns the tabs on the same host. Choosing another host
uses an existing workspace there, preferring one rooted at `~/wxg`. The folder
selection has no session binding or workspace creation step.

When an assistant runs from the parent workspace, an active scoped Explorer
tab provides the lookup directory for bare filenames in chat. Qualified links
keep their original resolution rules. A resolved file suggestion goes directly
to the file open path, saving another filesystem probe and suffix lookup.

Playwright covers the `+` menu, two worktrees with the same filename and
different changes, a plain folder, and returning to the original chat. See
`packages/app/e2e/browser/explorer-sidebar.spec.ts`.

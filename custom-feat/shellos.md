# ShellOS

## Original requirement

Give ShellOS its own sidebar entry beside Magpie. Keep an interactive shell
available while moving among projects, use the familiar Kitty shortcuts for
new sessions and splits, and open `tode .` inside Paseo with the extensions
and settings already on the host.

## Use

Update the fork client and install the directory plugin on the host with
ShellOS. Enable trusted directory plugins and approve the ShellOS client
bundle for that host. The plugin needs the fork's `TerminalView` host UI.
Reloading a plugin cannot add this component to an older app.

```sh
paseo plugin install /absolute/path/to/paseo/plugins/shellos --id shellos
paseo plugin ls
```

Open **ShellOS** in the sidebar or Command Center. The host selector chooses
where commands run. Each host has independent sessions. A new shell starts in
the host's home directory. Run `cd` and `ls` as usual. In the desktop app,
`tode`, `tode .`, `tode path/to/folder` and `tode path/to/file` open Tode.
Flags and multi-argument commands fall through to the host's own `tode`.

| Keys                            | Action                                                |
| ------------------------------- | ----------------------------------------------------- |
| `⌘T` or `Ctrl+Shift+T`          | Start another shell, including from Tode              |
| `⌥⌘T`                           | Start in the active shell's last known directory      |
| `⌘D` or `Ctrl+Shift+D`          | Split to the right in that directory                  |
| `⇧⌘D`                           | Split below                                           |
| `⌘` or `⌥⌘` with an arrow       | Focus the adjacent pane                               |
| `⌥1` through `⌥9`               | Select a numbered tab                                 |
| `⇧⌘[` and `⇧⌘]`                 | Select the previous or next tab                       |
| `⇧⌘` with a left or right arrow | Move between tabs from a terminal                     |
| `⇧⌘` with an up or down arrow   | Scroll a page in the terminal                         |
| `⌘K`                            | Clear the terminal viewport and scrollback            |
| `⌘W` or `Ctrl+Shift+W`          | Confirm ending the focused shell                      |
| `⇧⌘E`                           | Open the active shell's directory in Tode             |
| `Ctrl+Shift+Q`                  | Return to the originating terminal, keeping Tode open |

Tode owns editing shortcuts including Save, Find, Close File and line selection.
Use the editor tab's close button to discard its window after confirmation.
Switching tabs or leaving the screen keeps the window alive. Browser and mobile
clients can use the terminal. The Tode workbench requires Electron. Browser
and OS shortcuts may take precedence outside the desktop app.

## Design

The directory plugin owns the screen, shortcuts and tab layout. It uses
Paseo's terminal renderer with ShellOS colors and a local monospace fallback
chain. It launches the host's interactive zsh or Bash in a real PTY. There is
no native Kitty window or dependency on a GUI running on the host.

The daemon requires a workspace owner for ordinary terminals. ShellOS uses a
private background workspace under `~/.local/state/paseo-shellos` so a project
switch or archive leaves these sessions alone. A creation receipt must match
both the terminal ID and name inside that workspace. The
[terminal worker](persistent-terminal-sessions.md) keeps PTYs alive through
normal daemon restarts. Exiting the shell, killing the worker or rebooting the
machine ends them. The desktop and browser store the split tree and active PTY
IDs per host. The screen retains visible panes and two recent terminals to
bound the number of background streams.

Only ShellOS terminals load the integration. It preserves user startup files,
tracks the shell directory and writes each `tode` request by atomic rename.
One watcher sends the request ID to the most recent desktop subscriber for
that focused terminal. The launch consumes the request. A pending request
can survive a disconnect for up to a minute. Output and screen replay cannot
auto-open an editor. An explicit click can open a ShellOS link.

On desktop, opening ShellOS starts a private code-server in the background.
The highest executable numeric build under `~/.local/share/tode/code-server`
uses the existing `~/.local/share/tode/vscode/{user-data,extensions}`. Settings,
theme, keybindings, patched workbench and extension state come from this
installation. Workspace Trust still applies. A missing installation leaves
the terminal usable. The workbench process ends when the plugin stops.

Code-server listens on a random loopback port and requires a random password.
Paseo prepares the host's existing browser partition before navigation. Remote
HTTP and WebSocket traffic use its host tunnel. The webview submits the native
login form to a random `.localhost` origin. Credentials stay out of URLs and
layout storage. A failed remote route never falls back to the client's local
port. Reopening the same path selects the existing guest. When a single folder
window matches its creation receipt, `tode file` can open a file inside that
folder through the private code-server CLI. A Workspace Trust change can
leave an old socket on disk, so the session registry selects the live one.
Files outside that folder, missing CLI support and ambiguous windows fall
back to a separate editor tab. Renderer failure offers a reconnect action.

## Verification

The ShellOS daemon tests exercise both shells, duplicate names, multiple
clients, queued opens and recovery with the same PID, working directory and
environment after daemon replacement. The browser test covers keyboard input,
focus and split restoration. The Electron journey checks the guest's real
workbench, authenticated folder, sandbox, residency and keyboard handoff.
Run it against a packaged development candidate with a disposable app profile.

```sh
PASEO_TEST_TODE_CODE_SERVER="$HOME/.local/share/tode/code-server" \
  node packages/desktop/e2e/shellos.electron.mjs /path/to/Paseo.app
```

For an extension check, use a disposable copy of the Tode profile and a test
repository with a changed file. Check both sides of Worktree Review, switch
Vim between Normal and Insert, save an edit and verify the file on the shell
host. Check that the same guest survives a round trip to the terminal.

import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { vimPlugin } from "./vim.js";

// Load after interactive startup so aliases in the user's rc files don't shadow
// this PTY's tode. Terminal output and replay never trigger an editor request.
const integration = `
[ -n "$SHELLOS_DIR" ] && [ -n "$PASEO_TERMINAL_ID" ] || return
unalias tode 2>/dev/null || true
function _shellos_cwd {
  local status_code=$?
  if [ "$PWD" != "\${_shellos_previous-}" ]; then
    if [ -n "\${BASH_VERSION-}" ]; then
      local title="\${PWD/#$HOME/\\~}"
      printf '\\033]2;%s\\007' "\${title//[[:cntrl:]]/}"
    fi
    printf '%s' "$PWD" > "$SHELLOS_DIR/$PASEO_TERMINAL_ID.cwd" && _shellos_previous="$PWD"
  fi
  return "$status_code"
}
if ! alias vim >/dev/null 2>&1 && ! typeset -f vim >/dev/null 2>&1; then
  function vim {
    command vim --cmd 'let &runtimepath .= "," . escape($SHELLOS_DIR, ",") . "/vim"' "$@"
  }
fi
function tode {
  if [ "$#" -gt 1 ] || [ "\${1#-}" != "$1" ]; then command tode "$@"; return; fi
  local target="\${1:-.}" tmp
  case "$target" in /*) ;; *) target="$PWD/$target" ;; esac
  if [ ! -f "$target" ] && [ ! -d "$target" ]; then
    printf 'tode: no such file or directory: %s\\n' "$target" >&2
    return 1
  fi
  tmp=$(command mktemp "$SHELLOS_DIR/open/.$PASEO_TERMINAL_ID.XXXXXXXXXX") || return
  printf '%s' "$target" > "$tmp" && command mv -f "$tmp" "$SHELLOS_DIR/open/\${tmp##*/.}"
}
_shellos_cwd
`;
const zsh = `if [[ -n "$SHELLOS_ZDOTDIR" ]]; then export ZDOTDIR="$SHELLOS_ZDOTDIR"; else unset ZDOTDIR; fi
if [[ -r "\${ZDOTDIR:-$HOME}/.zshenv" ]]; then source "\${ZDOTDIR:-$HOME}/.zshenv"; fi
autoload -Uz add-zsh-hook
function _shellos_init {
  add-zsh-hook -d precmd _shellos_init
  source "$SHELLOS_DIR/integration"
  add-zsh-hook chpwd _shellos_cwd
}
add-zsh-hook precmd _shellos_init
`;
const bash = `if [ -r "$HOME/.bashrc" ]; then source "$HOME/.bashrc"; fi
source "$SHELLOS_DIR/integration"
PROMPT_COMMAND="_shellos_cwd\${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
`;

export async function writePrivate(file: string, content: string) {
  const tmp = `${file}.${randomUUID()}`;
  await writeFile(tmp, content, { mode: 0o600 });
  await rename(tmp, file);
}

export async function installIntegration(root: string) {
  const vim = join(root, "vim", "plugin");
  await mkdir(vim, { mode: 0o700, recursive: true });
  return Promise.all([
    writePrivate(join(root, "integration"), integration),
    writePrivate(join(vim, "shellos.vim"), vimPlugin),
    writePrivate(join(root, ".zshenv"), zsh),
    writePrivate(join(root, "bashrc"), bash),
  ]);
}

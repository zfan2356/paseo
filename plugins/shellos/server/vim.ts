import { vimTitlePrefix, vimCopySequence } from "../shared/contracts.js";

// Load after the user's vimrc and before Vim starts terminal mode. Keep the
// real TERM so applications launched inside Vim use xterm's capabilities.
export const vimPlugin = String.raw`
if !has('ttyin') || !has('ttyout') || has('gui_running')
  finish
endif

set mouse=a ttymouse=sgr
set t_ti& t_te& t_BE& t_BD& t_PS& t_PE&

if exists('*getregion') && exists('*echoraw') && executable('base64')
  let &titlestring = '${vimTitlePrefix}%t'
  set title

  function! s:CopySelection() abort
    let lines = getregion(getpos('v'), getpos('.'), {'type': mode(), 'exclusive': &selection ==# 'exclusive'})
    if mode() ==# 'V'
      call add(lines, '')
    endif
    let encoded = join(systemlist('base64', join(lines, "\n")), '')
    if !v:shell_error
      call echoraw("\e]52;c;" . encoded . "\x07")
    endif
  endfunction
  execute "set <F13>=\<Esc>${vimCopySequence}"
  " Without an explicit insert-mode mapping Vim inserts the literal <F13>.
  noremap <F13> <Nop>
  noremap! <F13> <Nop>
  xnoremap <silent> <F13> <Cmd>call <SID>CopySelection()<CR>
endif
`;

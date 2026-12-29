# Desktop chat switching

## Original requirement

Moving over the sidebar and opening a conversation felt about half a second behind the pointer. The target was a tenfold improvement in time to the actual conversation, including long replies.

Keeping one conversation open across many turns also made the sidebar and typing lag. Reopening the same chat initially felt faster.

## Design

The sidebar updates its highlight on press. A pointer that merely crosses a row leaves its details unmounted. Resting on the row opens them after 120 ms. Keyboard focus opens them immediately. Controls share the browser's pointer listeners. The [material layer](../docs/fork/design-materials.md) tracks the shell wrappers that need styling.

On a wide web or Electron window, a settled chat can keep its measured layout in the existing workspace deck. A return to that workspace can reveal the real conversation with the selected row. The next task resumes the workspace observers. A new press or keystroke brings that activation forward. A changed timeline, a working agent, a different host, a resized viewport, a split or a sheet goes through normal activation. The existing retention count and expiry still bound the deck.

For a first visit, only a committed navigation may start observing history. The screen gets a frame for the local cache read, then mounts even when the host is slow. The normal visible timeline owner takes over. Pointer movement alone never subscribes to a conversation.

Web search highlights exist only while Find is open. Each retained global highlight rule multiplies style work on the active transcript. Long lists also let the browser skip offscreen layout while preserving the full text, links and outside markers.

A wide desktop chat virtualizes history once it grows beyond the recent window used on first open. Waiting for 100 display rows kept dozens of replies in the page even when the reader stayed at the bottom. The virtualizer still keeps nearby rows and the reading anchor available, and the recent window still respects turn boundaries.

## Regression checks

The growing chat test in `agent-timeline-pagination.spec.ts` appends turns without reloading, scrolls back to the first prompt, then checks the next live turn at the bottom.

In `workspace-switching-and-panes.spec.ts`, the retained reply test checks the destination's last line at the first selected animation frame, including the hit target, separate drafts and a new message received while hidden. `chat-find.spec.ts` checks highlight lifetime and keyboard scrolling. Run the sidebar, scroll-return, timeline and material tests against a production web export as well as focused development tests. Report cold entry and retained return separately. A selected row alone does not measure either.

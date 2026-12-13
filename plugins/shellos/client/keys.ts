import { Platform } from "react-native";
import {
  useActionHandler,
  usePaseo,
  useTerminal,
  type TerminalRef,
  type PluginActionScope,
  type PluginClientContext,
} from "@getpaseo/plugin/client";
import { vimTitlePrefix, vimCopySequence } from "../shared/contracts.js";
import type { Axis } from "./layout.js";

const keys = [
  ["new", "新建终端", "Cmd+T", "Ctrl+Shift+T"],
  ["inherit", "在当前目录新建终端", "Cmd+Alt+T"],
  ["close", "关闭当前窗格", "Cmd+W", "Ctrl+Shift+W"],
  ["next", "下一个标签", "Cmd+Shift+ArrowRight", "Cmd+Shift+]"],
  ["previous", "上一个标签", "Cmd+Shift+ArrowLeft", "Cmd+Shift+["],
  ["right", "左右分屏", "Cmd+D", "Ctrl+Shift+D"],
  ["down", "上下分屏", "Cmd+Shift+D"],
  ["focus-left", "左侧窗格", "Cmd+ArrowLeft", "Cmd+Alt+ArrowLeft"],
  ["focus-right", "右侧窗格", "Cmd+ArrowRight", "Cmd+Alt+ArrowRight"],
  ["focus-up", "上方窗格", "Cmd+ArrowUp", "Cmd+Alt+ArrowUp"],
  ["focus-down", "下方窗格", "Cmd+ArrowDown", "Cmd+Alt+ArrowDown"],
  ["page-up", "向上滚动一页", "Cmd+Shift+ArrowUp"],
  ["page-down", "向下滚动一页", "Cmd+Shift+ArrowDown"],
  ["vim-copy", "复制 Vim 选区", "Cmd+C"],
  ["clear", "清屏", "Cmd+K"],
  ["editor", "在 Tode 中打开当前目录", "Cmd+Shift+E"],
  ["return", "返回终端", "Ctrl+Shift+Q"],
] as const;

export function registerKeys(client: PluginClientContext) {
  for (const [id, title, ...combos] of keys) {
    client.addAction({ id, title: `ShellOS · ${title}`, context: "global" });
    for (const [index, combo] of combos.entries()) {
      client.addKeybinding({
        id: index ? `${id}-alternate` : id,
        action: id,
        combo,
        when: { scope: "deck" },
      });
    }
  }
  for (let index = 1; index <= 9; index++) {
    const id = `tab-${index}`;
    client.addAction({ id, title: `ShellOS · 标签 ${index}`, context: "global" });
    client.addKeybinding({ action: id, combo: `Alt+${index}`, when: { scope: "deck" } });
  }
}

export function VimCopy({ terminal, scope }: { terminal: TerminalRef; scope: PluginActionScope }) {
  const paseo = usePaseo();
  const vim = useTerminal(terminal, (item) => item.title.startsWith(vimTitlePrefix));
  // The title can outlive Vim for a frame. Only route the shortcut while
  // the focused terminal is still reporting mouse input to the application.
  useActionHandler(
    "vim-copy",
    () => {
      if (
        Platform.OS !== "web" ||
        !document.activeElement?.matches(".enable-mouse-events .xterm-helper-textarea")
      ) {
        return { handled: false };
      }
      paseo.terminals.ref(terminal).write(`\x1b${vimCopySequence}`);
    },
    { scope, enabled: vim === true },
  );
  return null;
}

interface KeyActions {
  create(inherit?: boolean, split?: Axis): void;
  close(): void;
  move(step: -1 | 1): void;
  focus(axis: Axis, direction: -1 | 1): void;
  scroll(direction: -1 | 1): void;
  clear(): void;
  editor(): void;
  back(): void;
  jump(index: number): void;
}

export function useShellKeys(scope: PluginActionScope | null, actions: KeyActions) {
  const options = { scope };
  useActionHandler("new", () => actions.create(), options);
  useActionHandler("inherit", () => actions.create(true), options);
  useActionHandler("close", actions.close, options);
  useActionHandler("next", () => actions.move(1), options);
  useActionHandler("previous", () => actions.move(-1), options);
  useActionHandler("right", () => actions.create(true, "row"), options);
  useActionHandler("down", () => actions.create(true, "column"), options);
  useActionHandler("focus-left", () => actions.focus("row", -1), options);
  useActionHandler("focus-right", () => actions.focus("row", 1), options);
  useActionHandler("focus-up", () => actions.focus("column", -1), options);
  useActionHandler("focus-down", () => actions.focus("column", 1), options);
  useActionHandler("page-up", () => actions.scroll(-1), options);
  useActionHandler("page-down", () => actions.scroll(1), options);
  useActionHandler("clear", actions.clear, options);
  useActionHandler("editor", actions.editor, options);
  useActionHandler("return", actions.back, options);
  useActionHandler("tab-1", () => actions.jump(0), options);
  useActionHandler("tab-2", () => actions.jump(1), options);
  useActionHandler("tab-3", () => actions.jump(2), options);
  useActionHandler("tab-4", () => actions.jump(3), options);
  useActionHandler("tab-5", () => actions.jump(4), options);
  useActionHandler("tab-6", () => actions.jump(5), options);
  useActionHandler("tab-7", () => actions.jump(6), options);
  useActionHandler("tab-8", () => actions.jump(7), options);
  useActionHandler("tab-9", () => actions.jump(8), options);
}

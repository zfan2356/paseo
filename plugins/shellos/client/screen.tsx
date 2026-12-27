import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useActionScope,
  useRpc,
  useSubscription,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import {
  confirmDialog,
  Loading,
  takeShellOSProject,
  TerminalView,
  useToast,
  type TerminalViewport,
} from "@getpaseo/plugin/client/ui";
import {
  openEditor,
  requestEditor,
  type Session,
  type EditorRequest,
} from "../shared/contracts.js";
import { neighbor, select, type Axis } from "./layout.js";
import {
  canEmbedEditor,
  connectEditor,
  disposeEditor,
  workbenchForFile,
  Workbench,
} from "./web.js";
import { useEvent } from "./use-event.js";
import { useShellKeys, VimCopy } from "./keys.js";
import { palette } from "./appearance.js";
import { useDeck, displayError } from "./deck.js";
import { Panes } from "./panes.js";
import { label, TabBar, Tool, type EditorTab } from "./tabs.js";

const noSessions: Session[] = [];

export function ShellOS(props: PluginScreenProps) {
  if (!TerminalView) return <Notice message="请先更新 Paseo 客户端以启用 ShellOS 终端。" />;
  return <DeckScreen key={props.host.id} {...props} />;
}

function DeckScreen({ host, theme, layout: screen, params }: PluginScreenProps) {
  const scope = useActionScope("deck");
  const active = scope !== null;
  const { deck, online, commit, order, problem, setProblem, failed, pending, request, open, live } =
    useDeck(host.id, active);
  const launch = useRpc(openEditor);
  const toast = useToast();
  const [opening, setOpening] = useState("");
  const viewport = useRef<TerminalViewport>(null);
  const { layout, list, editors, editor } = deck;
  const current = layout.tabs.find((tab) => tab.focus === layout.active);
  const selected = editors.find((item) => item.key === editor);
  const focused = list?.terminals.find((t) => t.id === layout.active);
  const activeRef = live.find((terminal) => terminal.id === layout.active);

  const pick = useEvent((id: string) => {
    order.current++;
    setOpening("");
    if (layout.active === id && !editor) viewport.current?.focus();
    commit((d) => ({ ...d, editor: null, layout: select(d.layout, id) }));
  });
  const chooseEditor = useEvent((key: string) => {
    order.current++;
    setOpening("");
    commit((d) => ({ ...d, editor: key }));
  });
  const create = useEvent((inherit = false, axis?: Axis) => {
    if (!online) return;
    order.current++;
    setOpening("");
    void request(
      { kind: "create", inherit: inherit ? (layout.active ?? undefined) : undefined },
      axis,
    );
  });
  const back = useEvent(() => {
    const origin = selected?.terminalId ?? layout.active;
    if (origin) pick(origin);
    else {
      order.current++;
      setOpening("");
      commit((d) => ({ ...d, editor: null }));
    }
  });
  const close = useEvent(async (target: Session) => {
    const ok = await confirmDialog({
      title: "关闭终端？",
      message: "这个终端中运行的进程将结束。切换标签或离开 ShellOS 可以保留会话。",
      confirmLabel: "关闭终端",
      cancelLabel: "取消",
      destructive: true,
    });
    if (!ok) {
      viewport.current?.focus();
      return;
    }
    await request({ kind: "close", id: target.id, name: target.name });
  });
  const closeEditor = useEvent(async (tab: EditorTab) => {
    const ok = await confirmDialog({
      title: `关闭 Tode · ${label(tab.path)}？`,
      message: "未保存的更改可能丢失。按 ⌃⇧Q 返回终端可以保留编辑器。",
      confirmLabel: "关闭编辑器",
      cancelLabel: "取消",
      destructive: true,
    });
    if (!ok) return;
    if (tab.key === editor) back();
    commit((d) => ({ ...d, editors: d.editors.filter((e) => e.key !== tab.key) }));
    disposeEditor(tab.key);
  });
  const edit = useEvent(
    async (id: string, path?: string, requestId?: string, project?: boolean) => {
      if (!list || !active || !online) return;
      if (!canEmbedEditor()) {
        setProblem("请在 Paseo 桌面端打开内嵌 Tode。");
        return;
      }
      const token = ++order.current;
      setOpening(path ? label(path) : "Tode");
      setProblem("");
      try {
        const reuseId = editors.length === 1 ? workbenchForFile(editors[0]!.key) : undefined;
        const endpoint = await launch({ terminalId: id, path, requestId, reuseId, project });
        const key = await connectEditor(host.id, list.workspaceId, endpoint);
        const tab = { key, path: endpoint.path, terminalId: id, project: project === true };
        commit((d) => {
          const tabs = d.editors.some((e) => e.key === key)
            ? d.editors.map((e) => (e.key === key ? tab : e))
            : [...d.editors, tab];
          return { ...d, editors: tabs, editor: order.current === token ? key : d.editor };
        });
      } catch (error) {
        if (order.current === token) setProblem(displayError(error));
      } finally {
        if (order.current === token) setOpening("");
      }
    },
  );
  const projectRequest = params.request;
  const projectTerminalId = focused?.id;
  useEffect(() => {
    if (!projectRequest || !active || !online || !projectTerminalId) return;
    const path = takeShellOSProject?.(host.id, projectRequest);
    if (path) void edit(projectTerminalId, path, undefined, true);
  }, [active, online, host.id, projectTerminalId, projectRequest, edit]);
  const reconnect = useEvent(async () => {
    if (!selected) return;
    const ok = await confirmDialog({
      title: "重新连接 Tode？",
      message: "编辑器会重新加载，请先保存文件。",
      confirmLabel: "重新连接",
      cancelLabel: "取消",
    });
    if (!ok) return;
    disposeEditor(selected.key);
    await edit(focused?.id ?? selected.terminalId, selected.path, undefined, selected.project);
  });
  const openLink = useEvent((id: string, url: string) => {
    if (!url.startsWith("shellos-tode:")) return false;
    try {
      const link = new URL(url);
      const path = link.searchParams.get("path");
      if (link.host !== "open" || !path?.startsWith("/")) throw new Error("Tode 路径无效");
      void edit(id, path);
    } catch (error) {
      toast.error(displayError(error));
    }
    return true;
  });
  function jump(index: number) {
    const target = layout.tabs[index];
    if (target) pick(target.focus);
    else {
      const tab = editors[index - layout.tabs.length];
      if (tab) chooseEditor(tab.key);
    }
  }
  function move(step: -1 | 1) {
    const total = layout.tabs.length + editors.length;
    const index = selected
      ? layout.tabs.length + editors.indexOf(selected)
      : layout.tabs.findIndex((t) => t.focus === layout.active);
    if (total) jump((index + step + total) % total);
  }
  const openHere = useEvent(() => {
    if (focused) void edit(focused.id);
  });
  useShellKeys(scope, {
    create,
    back,
    move,
    jump,
    close: () => {
      if (selected) void closeEditor(selected);
      else if (focused) void close(focused);
    },
    focus: (axis, direction) => {
      if (!current || editor) return;
      const id = neighbor(current.pane, current.focus, axis, direction);
      if (id) pick(id);
    },
    scroll: (direction) => viewport.current?.scrollPage(direction),
    clear: () => viewport.current?.clearScrollback(),
    editor: openHere,
  });

  const handleExit = useEvent(() => void request({ kind: "list" }));
  const retryEditor = useEvent(() => {
    if (selected)
      void edit(focused?.id ?? selected.terminalId, selected.path, undefined, selected.project);
  });
  const handleRequest = useEvent(({ terminalId, requestId }: EditorRequest) => {
    if (focused?.id === terminalId && !editor) void edit(terminalId, undefined, requestId);
  });
  const dismiss = useCallback(() => setProblem(""), [setProblem]);
  const progress = opening ? `正在打开 ${opening}…` : "";
  function body() {
    if (!online) return <Notice message={`正在连接 ${host.label}…`} />;
    if (!list && !failed) return <Loading />;
    if (!current && !selected)
      return (
        <Notice
          message={list ? "终端已退出" : "无法连接终端"}
          action={list ? "新建终端" : "重试"}
          onPress={open}
        />
      );
    return (
      <>
        {current && list ? (
          <Panes
            tab={current}
            sessions={list.terminals}
            recent={deck.recent}
            active={active}
            hidden={!!selected}
            viewport={viewport}
            pick={pick}
            onExit={handleExit}
            edit={edit}
            openLink={openLink}
          />
        ) : null}
        {selected && active ? (
          <Workbench pageKey={selected.key}>
            <Notice message="Tode 连接已断开" action="重新连接" onPress={retryEditor} />
          </Workbench>
        ) : null}
      </>
    );
  }
  return (
    <View style={styles.screen} testID="shellos-screen">
      {focused && active && online && !editor ? (
        <Requests terminalId={focused.id} receive={handleRequest} />
      ) : null}
      {scope && activeRef && !editor && online ? (
        <VimCopy terminal={activeRef} scope={scope} />
      ) : null}
      <TabBar
        progress={progress || (pending ? "正在启动终端…" : "")}
        reconnect={reconnect}
        theme={theme}
        layout={layout}
        sessions={list?.terminals ?? noSessions}
        live={live}
        compact={screen.compact}
        editor={editor}
        editors={editors}
        pick={pick}
        chooseEditor={chooseEditor}
        create={create}
        close={close}
        closeEditor={closeEditor}
        open={openHere}
        back={back}
      />
      {problem ? (
        <View style={styles.status}>
          <Text style={styles.problem} selectable>
            {problem}
          </Text>
          <Tool theme={theme} icon="X" text="收起提示" onPress={dismiss} />
        </View>
      ) : null}
      {body()}
    </View>
  );
}

function Requests({
  terminalId,
  receive,
}: {
  terminalId: string;
  receive(event: EditorRequest): void;
}) {
  const [attempt, retry] = useState(0);
  const restart = useCallback(() => retry((n) => n + 1), []);
  return (
    <RequestStream
      key={`${terminalId}:${attempt}`}
      terminalId={terminalId}
      receive={receive}
      retry={restart}
    />
  );
}
function RequestStream({
  terminalId,
  receive,
  retry,
}: {
  terminalId: string;
  receive(event: EditorRequest): void;
  retry(): void;
}) {
  const status = useSubscription(
    requestEditor,
    { terminalId, desktop: canEmbedEditor() },
    (event) => {
      if (event.terminalId === terminalId) receive(event);
    },
  );
  const unavailable = status.status === "error" || status.status === "closed";
  useEffect(() => {
    if (!unavailable) return;
    const timer = setTimeout(retry, 3000);
    return () => clearTimeout(timer);
  }, [unavailable, retry]);
  if (!unavailable) return null;
  return (
    <Pressable onPress={retry} accessibilityRole="button">
      <Text style={styles.notice}>Tode 连接已断开，点此重试</Text>
    </Pressable>
  );
}
function Notice({
  message,
  action,
  onPress,
}: {
  message: string;
  action?: string;
  onPress?(): void;
}) {
  return (
    <View style={styles.center}>
      <Text style={styles.notice}>{message}</Text>
      {action ? (
        <Pressable onPress={onPress} accessibilityRole="button">
          <Text style={styles.link}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, backgroundColor: palette.background },
  center: { flex: 1, gap: 12, justifyContent: "center", alignItems: "center" },
  problem: { flex: 1, color: palette.foreground, fontSize: 13 },
  notice: { color: palette.foreground, fontSize: 13 },
  link: { color: palette.blue, fontSize: 14 },
  status: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 5 },
});

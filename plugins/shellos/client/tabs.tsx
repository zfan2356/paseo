import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useTerminal, type PluginScreenProps, type TerminalRef } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { Session } from "../shared/contracts.js";
import { type Axis, type Layout, type Pane } from "./layout.js";
import { canEmbedEditor } from "./web.js";

export interface EditorTab {
  key: string;
  path: string;
  terminalId: string;
  project: boolean;
}
type Theme = PluginScreenProps["theme"];
export function label(path: string) {
  return path.split("/").findLast(Boolean) ?? "/";
}

function tabIcon(pane: Pane) {
  if (typeof pane === "string") return "SquareTerminal";
  return pane.axis === "row" ? "Columns2" : "Rows2";
}

interface TabBarProps {
  theme: Theme;
  layout: Layout;
  compact: boolean;
  progress: string;
  reconnect(): void;
  sessions: Session[];
  live: readonly TerminalRef[];
  editor: string | null;
  editors: EditorTab[];
  pick(id: string): void;
  chooseEditor(key: string): void;
  close(target: Session): void;
  closeEditor(tab: EditorTab): void;
  create(inherit?: boolean, axis?: Axis): void;
  open(): void;
  back(): void;
}
export function TabBar({
  progress,
  reconnect,
  theme,
  layout,
  live,
  sessions,
  compact,
  editor,
  editors,
  pick,
  chooseEditor,
  close,
  closeEditor,
  create,
  open,
  back,
}: TabBarProps) {
  const scroller = useRef<ScrollView>(null);
  const width = useRef(0);
  const offset = useRef(0);
  const reveal = useCallback((x: number, w: number) => {
    if (!width.current) return;
    if (x < offset.current || x + w > offset.current + width.current) {
      scroller.current?.scrollTo({ x: Math.max(0, x - (width.current - w) / 2), animated: false });
    }
  }, []);
  const terminalActive = !!layout.active && !editor;
  const measure = useCallback((event: LayoutChangeEvent) => {
    width.current = event.nativeEvent.layout.width;
  }, []);
  const scroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.x;
  }, []);
  const bar = useMemo(
    () => [
      styles.bar,
      { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
    ],
    [theme],
  );
  const message = useMemo(
    () => ({ color: theme.colors.foregroundMuted, maxWidth: 130, fontSize: 12 }),
    [theme],
  );
  const createTab = useCallback(() => create(), [create]);
  const splitRight = useCallback(() => create(true, "row"), [create]);
  const splitDown = useCallback(() => create(true, "column"), [create]);
  return (
    <View style={bar}>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.tabs}
        contentContainerStyle={styles.tabRow}
        onLayout={measure}
        onScroll={scroll}
        scrollEventThrottle={16}
      >
        {layout.tabs.map((tab, index) => {
          const terminal = sessions.find((t) => t.id === tab.focus);
          if (!terminal) return null;
          const reference = live.find((r) => r.id === tab.focus);
          const fallback = label(terminal.cwd);
          return (
            <TabButton
              key={tab.focus}
              active={!editor && layout.active === tab.focus}
              theme={theme}
              icon={tabIcon(tab.pane)}
              index={index}
              id={tab.focus}
              target={terminal}
              onSelect={pick}
              onClose={close}
              closeLabel="关闭终端"
              testID={`shellos-tab-${tab.focus}`}
              reveal={reveal}
            >
              {reference ? <LiveTitle terminal={reference} fallback={fallback} /> : fallback}
            </TabButton>
          );
        })}
        {editors.map((tab, index) => (
          <TabButton
            key={tab.key}
            active={tab.key === editor}
            theme={theme}
            icon="FileCode2"
            index={index + layout.tabs.length}
            id={tab.key}
            target={tab}
            onSelect={chooseEditor}
            onClose={closeEditor}
            closeLabel="关闭 Tode"
            testID="shellos-editor-tab"
            reveal={reveal}
          >
            {label(tab.path)}
          </TabButton>
        ))}
      </ScrollView>
      {progress && !compact ? (
        <Text numberOfLines={1} style={message}>
          {progress}
        </Text>
      ) : null}
      <Tool theme={theme} text="新建终端 ⌘T" icon="Plus" testID="shellos-new" onPress={createTab} />
      {terminalActive && !compact ? (
        <>
          <Tool
            theme={theme}
            text="左右分屏 ⌘D"
            icon="Columns2"
            testID="shellos-split-right"
            onPress={splitRight}
          />
          <Tool
            theme={theme}
            text="上下分屏 ⇧⌘D"
            icon="Rows2"
            testID="shellos-split-down"
            onPress={splitDown}
          />
        </>
      ) : null}
      {terminalActive && canEmbedEditor() ? (
        <Tool
          theme={theme}
          text="打开 Tode ⇧⌘E"
          icon="FolderCode"
          testID="shellos-open-editor"
          onPress={open}
        />
      ) : null}
      {editor ? (
        <Tool
          theme={theme}
          text="重新加载 Tode"
          icon="RotateCw"
          testID="shellos-reconnect"
          onPress={reconnect}
        />
      ) : null}
      {editor ? (
        <Tool
          theme={theme}
          text="返回终端 ⌃⇧Q"
          icon="ArrowLeft"
          testID="shellos-back"
          onPress={back}
        />
      ) : null}
    </View>
  );
}

function LiveTitle({ terminal, fallback }: { terminal: TerminalRef; fallback: string }) {
  const title = useTerminal(terminal, (item) => item.title);
  if (!title || title.startsWith("ShellOS-") || title.includes("--rcfile")) return fallback;
  return title.startsWith("~/") || title.startsWith("/") ? label(title) : title;
}
interface ToolProps {
  theme: Theme;
  text: string;
  icon: string;
  onPress(): void;
  testID?: string;
}
export function Tool({ theme, icon, text, onPress, testID }: ToolProps) {
  const [hover, setHover] = useState(false);
  const enter = useCallback(() => setHover(true), []);
  const leave = useCallback(() => setHover(false), []);
  const appearance = useCallback(
    ({ pressed }: { pressed: boolean }) => [
      styles.action,
      { backgroundColor: pressed || hover ? theme.colors.surface2 : "transparent" },
    ],
    [hover, theme],
  );
  const button = (
    <View onPointerEnter={enter} onPointerLeave={leave}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={text}
        testID={testID}
        onPress={onPress}
        style={appearance}
      >
        <Icon name={icon} size={16} color={theme.colors.foreground} />
      </Pressable>
    </View>
  );
  return Platform.OS === "web" ? createElement("div", { title: text }, button) : button;
}
interface TabProps<T> extends Omit<ToolProps, "text" | "onPress"> {
  target: T;
  id: string;
  onSelect(id: string): void;
  active: boolean;
  index: number;
  children: React.ReactNode;
  onClose(value: T): void;
  closeLabel: string;
  reveal(x: number, width: number): void;
}
function TabButton<T>({
  theme,
  active,
  icon,
  onSelect,
  id,
  target,
  testID,
  onClose,
  closeLabel,
  children,
  index,
  reveal,
}: TabProps<T>) {
  const color = active ? theme.colors.foreground : theme.colors.foregroundMuted;
  const bounds = useRef<{ x: number; width: number }>(null);
  useEffect(() => {
    if (active && bounds.current) reveal(bounds.current.x, bounds.current.width);
  }, [active, reveal]);
  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      const b = event.nativeEvent.layout;
      bounds.current = b;
      if (active) reveal(b.x, b.width);
    },
    [active, reveal],
  );
  const select = useCallback(() => onSelect(id), [id, onSelect]);
  const close = useCallback(() => onClose(target), [target, onClose]);
  const state = useMemo(() => ({ selected: active }), [active]);
  const tabStyle = useMemo(
    () => [
      styles.tab,
      {
        backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1,
        borderBottomColor: active ? theme.colors.accent : "transparent",
      },
    ],
    [active, theme],
  );
  const numberStyle = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: 11 }),
    [theme],
  );
  const titleStyle = useMemo(
    () => ({ color, fontSize: theme.fontSize?.sm ?? 13, maxWidth: 170 }),
    [color, theme],
  );
  return (
    <View onLayout={measure} style={tabStyle}>
      <Pressable
        accessibilityRole="tab"
        accessibilityState={state}
        onPress={select}
        testID={testID}
        style={styles.tabLabel}
      >
        <Text style={numberStyle}>{index + 1}</Text>
        <Icon name={icon} color={color} size={14} />
        <Text numberOfLines={1} style={titleStyle}>
          {children}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${closeLabel} ${index + 1}`}
        hitSlop={3}
        onPress={close}
        style={styles.close}
      >
        <Icon name="X" color={color} size={13} />
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    height: 41,
    paddingRight: 6,
    gap: 2,
  },
  tabs: { flex: 1, minWidth: 0 },
  tabRow: { gap: 2, paddingHorizontal: 5 },
  tab: { flexDirection: "row", borderBottomWidth: 2, alignItems: "center", height: 40 },
  tabLabel: {
    flexDirection: "row",
    alignItems: "center",
    height: "100%",
    gap: 7,
    paddingLeft: 11,
    paddingRight: 5,
  },
  close: { width: 26, height: 30, alignItems: "center", justifyContent: "center" },
  action: {
    width: 32,
    height: 32,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
});

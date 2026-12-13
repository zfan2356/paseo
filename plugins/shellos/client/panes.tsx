import { memo, useCallback, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { TerminalView, type TerminalViewport } from "@getpaseo/plugin/client/ui";
import type { Session } from "../shared/contracts.js";
import { positions, type Tab } from "./layout.js";
import { palette, terminalFont } from "./appearance.js";

interface Props {
  tab: Tab;
  sessions: Session[];
  active: boolean;
  hidden: boolean;
  recent: string[];
  viewport: React.Ref<TerminalViewport>;
  pick(id: string): void;
  onExit(): void;
  edit(id: string, path?: string): void;
  openLink(id: string, url: string): boolean;
}

export function Panes({
  tab,
  sessions,
  active,
  hidden,
  recent,
  viewport,
  pick,
  onExit,
  edit,
  openLink,
}: Props) {
  const shown = positions(tab.pane);
  // Keep the current tab and two recently used terminals mounted. The host
  // retains older PTYs without streaming all their output to this device.
  const retained = recent.filter((id) => !shown.some((p) => p.id === id)).slice(0, 2);
  const panes = [
    ...shown,
    ...retained.map((id) => ({ id, left: 0, top: 0, width: 100, height: 100 })),
  ];
  return (
    <View style={hidden ? styles.hidden : styles.root}>
      {panes.map(({ id, left, top, width, height }, index) => {
        const terminal = sessions.find((item) => item.id === id);
        if (!terminal) return null;
        const visible = index < shown.length;
        const presented = visible && active && !hidden;
        const focus = presented && id === tab.focus;
        return (
          <ShellPane
            key={id}
            id={id}
            left={left}
            top={top}
            width={width}
            height={height}
            visible={visible}
            presented={presented}
            focus={focus}
            split={shown.length > 1}
            cwd={terminal.cwd}
            pick={pick}
            onExit={onExit}
            edit={edit}
            openLink={openLink}
            viewport={viewport}
          />
        );
      })}
    </View>
  );
}
interface ShellPaneProps extends Pick<Props, "viewport" | "pick" | "onExit" | "edit" | "openLink"> {
  id: string;
  cwd: string;
  left: number;
  top: number;
  width: number;
  height: number;
  visible: boolean;
  presented: boolean;
  focus: boolean;
  split: boolean;
}
const ShellPane = memo(function ShellPane({
  id,
  cwd,
  left,
  top,
  width,
  height,
  visible,
  presented,
  focus,
  split,
  pick,
  onExit,
  edit,
  openLink,
  viewport,
}: ShellPaneProps) {
  const frame = useMemo(
    () => [
      styles.pane,
      {
        left: `${left}%`,
        top: `${top}%`,
        width: `${width}%`,
        height: `${height}%`,
      } as const,
      !visible && styles.hidden,
      split && (focus ? styles.focused : styles.divided),
    ],
    [left, top, width, height, visible, split, focus],
  );
  const onFocus = useCallback(() => {
    if (!focus && presented) pick(id);
  }, [focus, presented, pick, id]);
  const openFile = useCallback((path: string) => edit(id, path), [edit, id]);
  const openUrl = useCallback((url: string) => openLink(id, url), [openLink, id]);
  return (
    <View style={frame} testID={`shellos-pane-${id}`}>
      <TerminalView
        terminalId={id}
        cwd={cwd}
        active={presented}
        focused={focus}
        onFocus={onFocus}
        onExit={onExit}
        onOpenFile={openFile}
        onOpenUrl={openUrl}
        viewportRef={focus ? viewport : undefined}
        fontFamily={terminalFont}
        palette={palette}
      />
    </View>
  );
});
const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0, minWidth: 0 },
  hidden: { display: "none", pointerEvents: "none" },
  pane: {
    position: "absolute",
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: palette.background,
    borderWidth: 1,
    borderColor: "transparent",
  },
  focused: { borderColor: palette.blue },
  divided: { borderColor: palette.black },
});

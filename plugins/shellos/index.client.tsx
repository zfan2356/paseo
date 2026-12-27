import { useCallback } from "react";
import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { ShellOS } from "./client/screen.js";
import { registerKeys } from "./client/keys.js";
import { disposeEditors } from "./client/web.js";

function ShellItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const open = useCallback(() => openScreen({ screenId: "main" }), [openScreen]);
  return <SidebarRow icon="SquareTerminal" active={!!currentScreen} onPress={open} />;
}
export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "main", title: "ShellOS", Component: ShellOS });
  client.addScreen({ id: "project", title: "ShellOS", Component: ShellOS });
  client.addSidebarHeaderItem({ id: "main", title: "ShellOS", Component: ShellItem });
  client.addCommandCenterItem({
    id: "open-shellos",
    title: "打开 ShellOS",
    icon: "SquareTerminal",
    context: "global",
    keywords: ["terminal", "shell", "tode", "kitty", "终端"],
    onSelect: ({ openScreen }) => openScreen({ screenId: "main" }),
  });
  registerKeys(client);
  return () => disposeEditors();
}

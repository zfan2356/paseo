import type { TerminalViewProps } from "@getpaseo/plugin/client/ui";
import { lazy, Suspense } from "react";
import { useStableEvent } from "@/hooks/use-stable-event";
import type { TerminalLocalFileLinkTarget } from "@/components/terminal-emulator-contract";
import { FilePanelLoading } from "@/file-panels/loading";
import { usePluginInstallationServerId } from "../installation-provider";

const TerminalPane = lazy(async () => ({
  default: (await import("@/components/terminal-pane")).TerminalPane,
}));

const loading = <FilePanelLoading />;

export function TerminalView(props: TerminalViewProps) {
  const hostId = usePluginInstallationServerId();
  const openFile = useStableEvent((location: TerminalLocalFileLinkTarget) =>
    props.onOpenFile?.(location.path),
  );
  const openDirectory = useStableEvent(() => props.onOpenFile?.(props.cwd));
  if (!hostId) throw new Error("TerminalView requires a plugin installation");
  return (
    <Suspense fallback={loading}>
      <TerminalPane
        serverId={hostId}
        workspaceId={null}
        terminalId={props.terminalId}
        cwd={props.cwd}
        isWorkspaceFocused={props.active}
        isPaneFocused={props.active && props.focused}
        onOpenPath={openFile}
        onOpenFileExplorer={openDirectory}
        embed={props}
      />
    </Suspense>
  );
}

export async function prepareBrowserPartition(hostId: string): Promise<string> {
  const { prepareHostBrowserPartition } = await import("@/desktop/browser/proxy");
  const result = await prepareHostBrowserPartition(hostId);
  if (!result.ok) throw new Error(result.message);
  return result.partition;
}

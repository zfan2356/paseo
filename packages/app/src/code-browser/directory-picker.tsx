import { useCallback, useMemo, useState } from "react";
import { skipToken } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import Folder from "lucide-react-native/icons/folder";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { parentDirectory, pathBaseName } from "@/add-project-flow/options";
import { AdaptiveModalSheet, SheetFooter } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useHostRuntimeClient, useHostRuntimeIsConnected, useHosts } from "@/runtime/host-runtime";
import { useFetchQuery } from "@/data/query";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { buildAbsoluteExplorerPath } from "@/utils/explorer-paths";
import { isAbsolutePath } from "@/utils/path";

const ThemedFolder = withUnistyles(Folder);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

interface DirectoryPickerProps {
  serverId: string;
  workspaceId: string;
  onClose: () => void;
  onOpen: (selection: { serverId: string; workspaceId: string; directory: string }) => void;
}

export function CodeDirectoryPicker({
  routeFocused,
  visible,
  ...props
}: DirectoryPickerProps & { routeFocused: boolean; visible: boolean }) {
  if (!routeFocused || !visible) return null;
  return <DirectoryPicker {...props} />;
}

function browseWorkspace(
  workspaces: ReadonlyMap<string, WorkspaceDescriptor> | undefined,
  preferredPath?: string,
): WorkspaceDescriptor | undefined {
  const available = [...(workspaces?.values() ?? [])].filter(
    (workspace) => workspace.workspaceDirectory && !workspace.archivingAt && !workspace.background,
  );
  return (
    available.find((workspace) => workspace.workspaceDirectory === preferredPath) ??
    available.find((workspace) => pathBaseName(workspace.workspaceDirectory) === "wxg") ??
    available[0]
  );
}

function useBrowseRoot(hostId: string) {
  const client = useHostRuntimeClient(hostId);
  const connected = useHostRuntimeIsConnected(hostId);
  return useFetchQuery({
    dataShape: "value",
    queryKey: ["code-browser-root", hostId],
    queryFn:
      client && connected
        ? async () => {
            const result = await client.getDirectorySuggestions({
              query: "~/wxg/",
              includeDirectories: true,
              includeFiles: false,
              limit: 1,
            });
            const entry = result.entries[0];
            if (!entry || entry.kind !== "directory" || !isAbsolutePath(entry.path)) return null;
            return pathBaseName(entry.path) === "wxg" ? entry.path : null;
          }
        : skipToken,
    staleTimeMs: 60_000,
    refetchOnMount: true,
    retry: false,
  });
}

function useFolderListing(hostId: string, root: string | null, directory: string | null) {
  const client = useHostRuntimeClient(hostId);
  const connected = useHostRuntimeIsConnected(hostId);
  const result = useFetchQuery({
    dataShape: "value",
    queryKey: ["code-browser-folders", hostId, root, directory],
    queryFn:
      client && connected && directory && root
        ? () => client.listDirectory(root, directory)
        : skipToken,
    staleTimeMs: 5_000,
    retry: false,
  });
  const folders = useMemo(
    () =>
      result.data?.entries
        .filter((entry) => entry.kind === "directory" && entry.name !== ".git")
        .sort((left, right) => left.name.localeCompare(right.name)) ?? [],
    [result.data],
  );
  return { ...result, folders, connected };
}

function useDirectoryPickerNotice(input: {
  listing: ReturnType<typeof useFolderListing>;
  locatingRoot: boolean;
  workspace?: WorkspaceDescriptor;
  directory: string | null;
}) {
  const { t } = useTranslation();
  const { listing } = input;
  if (!listing.connected) return t("sessionNavigation.offline");
  if (input.locatingRoot) return t("common.loading");
  if (!input.workspace || !input.directory) return t("workspace.codeBrowser.noWorkspace");
  if (listing.isError) return listing.error.message;
  if (listing.isPending) return t("common.loading");
  return listing.folders.length === 0 ? t("workspace.codeBrowser.noFolders") : null;
}

function useStartingFolder(input: {
  hostId: string;
  serverId: string;
  workspaceId: string;
  useWorkspaceRoot: boolean;
}) {
  const { hostId, serverId, workspaceId, useWorkspaceRoot } = input;
  const workspaces = useSessionStore((state) => state.sessions[hostId]?.workspaces);
  const current = hostId === serverId ? workspaces?.get(workspaceId) : undefined;
  const start = useBrowseRoot(hostId);
  const workspace = current ?? browseWorkspace(workspaces, start.data ?? undefined);
  const workspaceRoot = workspace?.workspaceDirectory ?? null;
  const showRootSwitch = !!start.data && !!workspaceRoot && start.data !== workspaceRoot;
  const locatingRoot = !useWorkspaceRoot && start.isPending;
  const preferredRoot = useWorkspaceRoot ? workspaceRoot : (start.data ?? workspaceRoot);
  const root = locatingRoot ? null : preferredRoot;
  return { workspace, locatingRoot, root, showRootSwitch };
}

function DirectoryPicker({ serverId, workspaceId, onClose, onOpen }: DirectoryPickerProps) {
  const { t } = useTranslation();
  const hosts = useHosts();
  const [hostId, setHostId] = useState(serverId);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [useWorkspaceRoot, setUseWorkspaceRoot] = useState(false);
  const { workspace, locatingRoot, root, showRootSwitch } = useStartingFolder({
    hostId,
    serverId,
    workspaceId,
    useWorkspaceRoot,
  });
  const directory = selectedPath ?? root;
  const listing = useFolderListing(hostId, root, directory);
  const host = hosts.find((entry) => entry.serverId === hostId);
  const parent = directory === root ? null : parentDirectory(directory ?? "");
  const canOpen = listing.connected && listing.isSuccess && !!workspace;
  const handleOpen = useCallback(() => {
    if (workspace && directory) onOpen({ serverId: hostId, workspaceId: workspace.id, directory });
  }, [directory, hostId, onOpen, workspace]);
  const handleHostChange = useCallback((id: string) => {
    setHostId(id);
    setSelectedPath(null);
    setUseWorkspaceRoot(false);
  }, []);
  const handleSwitchRoot = useCallback(() => {
    setUseWorkspaceRoot((usingWorkspace) => !usingWorkspace);
    setSelectedPath(null);
  }, []);
  const handleGoUp = useCallback(() => setSelectedPath(parent), [parent]);
  const header = useMemo(() => ({ title: t("workspace.codeBrowser.choose") }), [t]);
  const footer = useMemo(
    () => (
      <SheetFooter style={styles.footer}>
        <Button variant="secondary" onPress={onClose}>
          {t("common.cancel")}
        </Button>
        <Button testID="code-browser-confirm" disabled={!canOpen} onPress={handleOpen}>
          {t("workspace.codeBrowser.open")}
        </Button>
      </SheetFooter>
    ),
    [canOpen, handleOpen, onClose, t],
  );
  const notice = useDirectoryPickerNotice({ listing, workspace, directory, locatingRoot });

  return (
    <AdaptiveModalSheet
      visible
      onClose={onClose}
      header={header}
      footer={footer}
      desktopHeight={480}
      desktopMaxWidth={560}
      testID="code-browser-directory-picker"
    >
      <View style={styles.hostRow}>
        <DropdownMenu compactMode="sheet">
          <DropdownMenuTrigger
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.actions.hosts")}
            testID="code-browser-host"
            style={styles.host}
          >
            <Text style={styles.label} numberOfLines={1}>
              {host?.label ?? hostId} ▾
            </Text>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {hosts.map((entry) => (
              <HostOption
                key={entry.serverId}
                serverId={entry.serverId}
                label={entry.label}
                onSelect={handleHostChange}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {showRootSwitch ? (
          <Button
            variant="ghost"
            size="sm"
            onPress={handleSwitchRoot}
            testID="code-browser-switch-root"
          >
            {useWorkspaceRoot ? "~/wxg" : t("workspace.codeBrowser.workspace")}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          leftIcon={ArrowUp}
          disabled={!parent}
          onPress={handleGoUp}
          testID="code-browser-parent"
        >
          {t("workspace.codeBrowser.parent")}
        </Button>
      </View>
      <Text selectable style={styles.path} testID="code-browser-path">
        {directory ?? "~/wxg"}
      </Text>
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      {root ? (
        <FolderChoices root={root} folders={listing.folders} onSelect={setSelectedPath} />
      ) : null}
    </AdaptiveModalSheet>
  );
}

function HostOption({
  serverId,
  label,
  onSelect,
}: {
  serverId: string;
  label: string;
  onSelect: (serverId: string) => void;
}) {
  const select = useCallback(() => onSelect(serverId), [onSelect, serverId]);
  return <DropdownMenuItem onSelect={select}>{label}</DropdownMenuItem>;
}

function FolderChoices({
  root,
  folders,
  onSelect,
}: {
  root: string;
  folders: ReturnType<typeof useFolderListing>["folders"];
  onSelect: (directory: string) => void;
}) {
  return folders.map((entry) => (
    <FolderChoice
      key={entry.path}
      label={entry.name}
      directory={buildAbsoluteExplorerPath({ workspaceRoot: root, entryPath: entry.path })}
      onSelect={onSelect}
    />
  ));
}

function FolderChoice({
  label,
  directory,
  onSelect,
}: {
  label: string;
  directory: string;
  onSelect: (directory: string) => void;
}) {
  const select = useCallback(() => onSelect(directory), [directory, onSelect]);
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.folder}
      highlightStyle={styles.hovered}
      onPress={select}
    >
      <ThemedFolder size={16} uniProps={muted} />
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  hostRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  host: { flex: 1, minWidth: 0, paddingVertical: theme.spacing[2] },
  label: { color: theme.colors.foreground, fontSize: theme.fontSize.base },
  path: {
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  notice: { color: theme.colors.foregroundMuted, paddingVertical: theme.spacing[3] },
  folder: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[2],
    minHeight: 34,
    borderRadius: theme.borderRadius.sm,
  },
  hovered: { backgroundColor: theme.colors.surface2 },
  footer: { justifyContent: "flex-end", gap: theme.spacing[2] },
}));

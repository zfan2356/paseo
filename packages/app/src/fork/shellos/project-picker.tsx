import { skipToken } from "@tanstack/react-query";
import { z } from "zod";
import { useHostQuery } from "@/data/host-query";
import FolderGit2 from "lucide-react-native/icons/folder-git-2";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { PressHighlight } from "@/components/ui/press-highlight";
import { getIsElectron } from "@/constants/platform";
import { usePluginOpenScreen } from "@/plugins/navigation";
import { useInstalledPlugin } from "@/plugins/registry";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { sessionProjects, stageProject, type SessionProject } from "./projects";

const projectList = z.object({ projects: z.array(z.string()) });
const FolderIcon = withUnistyles(FolderGit2);
const Chevron = withUnistyles(ChevronRight);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

export function ShellOSProjectPicker({
  serverId,
  workspaceId,
  agentId,
  onClose,
}: {
  serverId: string;
  workspaceId: string;
  agentId: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const plugin = useInstalledPlugin(serverId, "shellos");
  const openScreen = usePluginOpenScreen(plugin);
  const online = useHostRuntimeIsConnected(serverId);
  const agents = useSessionStore((state) => state.sessions[serverId]?.agents);
  const marks = useMemo(
    () => (agents && agentId ? sessionProjects(agents, agentId, workspaceId) : []),
    [agents, agentId, workspaceId],
  );
  const paths = marks.map((mark) => mark.path);
  const available = plugin?.surfaces.some((surface) => surface.id === "project");
  const check = useHostQuery({
    serverId,
    queryKey: ["shellos-projects", serverId, agentId, paths],
    dataShape: "value",
    staleTimeMs: 0,
    gcTime: 0,
    retry: false,
    read:
      plugin && available && paths.length
        ? async () => {
            const response = await plugin.invoke("shellos.sessions", { kind: "projects", paths });
            return new Set(projectList.parse(response).projects);
          }
        : skipToken,
  });
  const projects =
    online && available && check.isSuccess && !check.isFetching
      ? marks.filter((mark) => check.data.has(mark.path))
      : [];
  const header = useMemo(() => ({ title: t("workspace.shellos.choose") }), [t]);
  let notice: string | null = null;
  if (!agentId) notice = t("workspace.shellos.noSession");
  else if (!online) notice = t("common.errors.daemonUnavailable");
  else if (!available) notice = t("workspace.shellos.install");
  else if (!marks.length) notice = t("workspace.shellos.empty");
  else if (check.isError) notice = t("workspace.shellos.policyError");
  else if (check.isPending || check.isFetching) notice = t("common.states.loading");
  else if (!projects.length) notice = t("workspace.shellos.filtered");
  else if (!getIsElectron()) notice = t("workspace.shellos.desktop");

  const open = useCallback(
    (path: string) => {
      if (notice) return;
      const request = stageProject(serverId, path);
      openScreen({ screenId: "project", params: { request } });
      onClose();
    },
    [notice, serverId, openScreen, onClose],
  );

  return (
    <AdaptiveModalSheet
      visible
      onClose={onClose}
      header={header}
      desktopMaxWidth={560}
      testID="shellos-project-picker"
    >
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      {projects.map((project) => (
        <ProjectRow key={project.path} project={project} disabled={!!notice} onOpen={open} />
      ))}
    </AdaptiveModalSheet>
  );
}

function ProjectRow({
  project,
  disabled,
  onOpen,
}: {
  project: SessionProject;
  disabled: boolean;
  onOpen: (path: string) => void;
}) {
  const { path, title } = project;
  const select = useCallback(() => onOpen(path), [onOpen, path]);
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityLabel={`${title} · ${path}`}
      disabled={disabled}
      style={styles.row}
      highlightStyle={styles.hovered}
      onPress={select}
    >
      <FolderIcon size={18} uniProps={muted} />
      <View style={styles.details}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Text selectable={disabled} style={styles.path}>
          {path}
        </Text>
      </View>
      {!disabled ? <Chevron size={16} uniProps={muted} /> : null}
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
  },
  details: { flex: 1, minWidth: 0, gap: theme.spacing[1] },
  title: { color: theme.colors.foreground, fontSize: theme.fontSize.base, fontWeight: "500" },
  path: {
    color: theme.colors.foregroundMuted,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
  },
  notice: { color: theme.colors.foregroundMuted, padding: theme.spacing[3] },
  hovered: { backgroundColor: theme.colors.surface2 },
}));

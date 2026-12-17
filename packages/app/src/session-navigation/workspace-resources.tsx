import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { useImportSession } from "@/hooks/use-import-session";
import { usePanelStore } from "@/stores/panel-store";
import { View } from "react-native";
import { SidebarDisplayPreferencesMenu } from "@/components/sidebar/display-preferences/menu";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PanelsTopLeft from "lucide-react-native/icons/panels-top-left";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AdaptiveModalSheet, FULL_SHEET_SNAP_POINTS } from "@/components/adaptive-modal-sheet";
import {
  SidebarModelProvider,
  SidebarWorkspaceList,
  SidebarWorkspaceSwitchProvider,
} from "@/components/sidebar/workspaces";
import { useWorkspaceSwitchCommand } from "@/mobile-panels/switch-cover";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { iconButtonChromeGlyphSize } from "@/components/ui/icon-button-chrome";
import { useIsCompactFormFactor } from "@/constants/layout";

const ResourceIcon = withUnistyles(PanelsTopLeft);
const iconProps = (theme: import("@/styles/theme").Theme) => ({
  color: theme.colors.foregroundMuted,
});

export function WorkspaceResourcesButton({
  testID = "workspace-resources-open",
}: {
  testID?: string;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const [visible, setVisible] = useState(false);
  const open = useCallback(() => setVisible(true), []);
  const close = useCallback(() => setVisible(false), []);
  return (
    <>
      <ToolbarButton
        label={t("sessionNavigation.workspaceResources")}
        compact={compact}
        onPress={open}
        testID={testID}
      >
        <ResourceIcon size={iconButtonChromeGlyphSize("small", compact)} uniProps={iconProps} />
      </ToolbarButton>
      {visible ? <WorkspaceResourcesSheet onClose={close} /> : null}
    </>
  );
}

export function WorkspaceResourcesSheet({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const header = useMemo(() => ({ title: t("sessionNavigation.workspaceResources") }), [t]);
  return (
    <AdaptiveModalSheet
      visible
      onClose={onClose}
      header={header}
      snapPoints={FULL_SHEET_SNAP_POINTS}
      scrollable={false}
      desktopHeight={520}
      bodyStyle={styles.body}
      testID="workspace-resources-sheet"
    >
      <SidebarModelProvider active>
        <WorkspaceResourceList onClose={onClose} />
      </SidebarModelProvider>
    </AdaptiveModalSheet>
  );
}

function WorkspaceResourceList({ onClose }: { onClose(): void }) {
  const compact = useIsCompactFormFactor();
  const openProject = useOpenAddProject();
  const addProject = useCallback(() => openProject(), [openProject]);
  const importSession = useImportSession();
  const baseSwitchCommand = useWorkspaceSwitchCommand();
  const switchCommand = useMemo(
    () => ({
      ...baseSwitchCommand,
      openWorkspace: (destination: Parameters<typeof baseSwitchCommand.openWorkspace>[0]) => {
        usePanelStore.getState().showMobileAgent();
        onClose();
        baseSwitchCommand.openWorkspace(destination);
      },
    }),
    [baseSwitchCommand, onClose],
  );
  return (
    <View style={styles.fill} testID="workspace-resource-list">
      {compact ? (
        <View style={styles.preferences}>
          <SidebarDisplayPreferencesMenu />
        </View>
      ) : null}
      <SidebarWorkspaceSwitchProvider value={switchCommand}>
        <SidebarWorkspaceList onAddProject={addProject} onImportSession={importSession.open} />
      </SidebarWorkspaceSwitchProvider>
      {importSession.sheet}
    </View>
  );
}
const styles = StyleSheet.create({
  body: { height: 520, flexShrink: 1 },
  fill: { flex: 1 },
  preferences: { alignItems: "flex-end" },
});

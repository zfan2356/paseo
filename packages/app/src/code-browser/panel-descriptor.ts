import { useTranslation } from "react-i18next";
import { pathBaseName } from "@/add-project-flow/options";
import type { PanelDescriptor, PanelPresentation } from "@/panels/panel-registry";

export function useCodeDirectoryPanelDescriptor(
  presentation: PanelPresentation,
  target: { directory?: string },
): PanelDescriptor {
  const { t } = useTranslation();
  const label = presentation.label(t);
  const path = target.directory;
  return {
    label: path ? `${label} · ${pathBaseName(path) || path}` : label,
    subtitle: presentation.subtitle(t),
    tooltip: path ?? presentation.tooltip(t),
    titleState: "ready",
    icon: presentation.icon,
    statusBucket: null,
  };
}

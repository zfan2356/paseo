import type { View } from "react-native";
import { isWeb } from "@/constants/platform";

// Keep :has() candidates on the shell paths. A bare div:has() makes Chromium revisit
// the transcript whenever hovering a row adds or removes a shared style rule.
export const materialPathRef = isWeb ? markMaterialPath : undefined;

function markMaterialPath(view: View | null): void {
  if (!(view instanceof HTMLElement)) return;
  // Shared wrappers keep the hint for their lifetime. The live slots still decide the layout.
  let parent = view.parentElement;
  while (parent && parent !== document.body && !parent.hasAttribute("data-material-path")) {
    parent.setAttribute("data-material-path", "");
    parent = parent.parentElement;
  }
}

// `dataSet` values for fork hooks. Hooks that extend an existing upstream attribute write the
// `data-material` value inline instead (menu, transcript, transcript-content, chat-find).
export const MATERIAL_SLOTS = {
  scrollControls: { material: "scroll-controls" },
  composerTracks: { material: "composer-tracks" },
  tooltip: { material: "tooltip" },
  toast: { material: "toast" },
  popover: { material: "popover" },
  autocomplete: { material: "autocomplete" },
  fullscreen: { material: "fullscreen" },
  chromeStatic: { material: "chrome-static" },
  chrome: { material: "chrome" },
  secondary: { material: "secondary" },
  secondaryExpanded: { material: "secondary-expanded" },
  callout: { material: "callout" },
  banner: { material: "banner" },
  window: { material: "window" },
  panelFrame: { material: "panel-frame" },
  panel: { material: "panel" },
  dockDivider: { material: "dock-divider" },
  sidebar: { material: "sidebar" },
  workspaceRow: { material: "workspace-row" },
  workspaceColumn: { material: "workspace-column" },
  settings: { material: "settings" },
  header: { material: "header" },
  dialog: { material: "dialog" },
  sheet: { material: "sheet" },
  dock: { material: "dock" },
  dockComposer: { material: "dock-composer" },
  composer: { material: "composer" },
  solid: { material: "solid" },
} as const;

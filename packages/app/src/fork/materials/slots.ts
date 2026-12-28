import { useMemo } from "react";
import type { View } from "react-native";
import { isWeb } from "@/constants/platform";

type SlotPath = "sidebar" | "frame" | "row" | "explorer" | "settings";

// Stylesheets change on hover. Live path markers keep matching independent of the size of
// the retained transcripts. A common ancestor can serve more than one mounted workspace.
export function useMaterialPathRef(role: SlotPath, enabled = true) {
  return useMemo(() => {
    if (!isWeb || !enabled) return undefined;
    const key = "data-material-has-" + role;
    const ancestors: HTMLElement[] = [];
    return (view: View | null) => {
      for (const element of ancestors) {
        const remaining = Number(element.getAttribute(key)) - 1;
        if (remaining > 0) element.setAttribute(key, String(remaining));
        else element.removeAttribute(key);
      }
      ancestors.length = 0;
      if (!(view instanceof HTMLElement)) return;
      for (let parent = view.parentElement; parent; parent = parent.parentElement) {
        ancestors.push(parent);
        parent.setAttribute(key, String(Number(parent.getAttribute(key)) + 1));
      }
    };
  }, [enabled, role]);
}

// `dataSet` values for fork hooks. Hooks that extend an existing upstream attribute write the
// `data-material` value inline instead (menu, transcript, transcript-content, chat-find).
export const MATERIAL_SLOTS = {
  scrollControls: { material: "scroll-controls" },
  trackScroller: { material: "track-scroller" },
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

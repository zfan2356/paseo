import { useLayoutEffect, useRef } from "react";
import type { LayoutChangeEvent, View } from "react-native";
import { MATERIAL_SLOTS } from "./slots";

// Agent tabs float the workspace chrome and composer over the transcript. Each publishes
// its height on its parent so the transcript reserves that space and nothing is covered.
export function workspaceChromeSlot(activeTab: { kind: string } | null | undefined) {
  return activeTab?.kind === "agent" ? MATERIAL_SLOTS.chrome : MATERIAL_SLOTS.chromeStatic;
}

function publishParentHeight(event: LayoutChangeEvent, property: string): void {
  // react-native-web exposes the measured element as nativeEvent.target.
  const target = (event.nativeEvent as unknown as { target?: unknown }).target;
  if (target instanceof HTMLElement && event.nativeEvent.layout.height > 0) {
    target.parentElement?.style.setProperty(property, `${event.nativeEvent.layout.height}px`);
  }
}

export function publishChromeClearance(event: LayoutChangeEvent): void {
  publishParentHeight(event, "--paseo-chrome-clearance");
}

export function useComposerClearanceRef(centered: boolean) {
  const ref = useRef<View>(null);
  useLayoutEffect(() => {
    const composer = ref.current;
    if (centered || !(composer instanceof HTMLElement)) return;
    const dock = composer.parentElement;
    if (!dock) return;

    const property = "--paseo-composer-clearance";
    const measure = () => {
      const measured = composer.getBoundingClientRect().height;
      if (measured === 0) return;
      const height = `${measured}px`;
      if (dock.style.getPropertyValue(property) !== height)
        dock.style.setProperty(property, height);
    };
    // Publish queue insertions and removals in the same frame as the transcript update.
    // React Native Web's onLayout defers measurement to a later task.
    const rows = new MutationObserver(measure);
    rows.observe(composer, { childList: true, subtree: true });
    const size = new ResizeObserver(measure);
    size.observe(composer);
    measure();
    return () => {
      rows.disconnect();
      size.disconnect();
      dock.style.removeProperty(property);
    };
  }, [centered]);
  return ref;
}

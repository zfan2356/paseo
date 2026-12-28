import { type CSSProperties, useMemo } from "react";
import { RetainedPanelActivity } from "@/components/retained-panel";
import { useIsCompactFormFactor } from "@/constants/layout";
import { singleChat } from "./index.web";
import type { WorkspaceSlotProps } from "./panel";

const shown: CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
};
// Preserve the layout box and scroll offsets. The collapsed transform also keeps synchronous
// geometry readers from treating a parked pane as a visible target.
const hidden: CSSProperties = { display: "none" };
const parked: CSSProperties =
  typeof CSS !== "undefined" && CSS.supports("content-visibility", "hidden")
    ? { ...shown, contentVisibility: "hidden", transform: "scale(0)" }
    : hidden;

export function WorkspaceSlot({
  workspace,
  active,
  visible,
  testID,
  children,
}: WorkspaceSlotProps) {
  const compact = useIsCompactFormFactor();
  const style = useMemo(() => {
    if (visible) return shown;
    return !compact && singleChat(workspace) ? parked : hidden;
  }, [visible, compact, workspace]);
  return (
    <RetainedPanelActivity active={active}>
      <div data-testid={testID} aria-hidden={visible ? undefined : true} style={style}>
        {children}
      </div>
    </RetainedPanelActivity>
  );
}

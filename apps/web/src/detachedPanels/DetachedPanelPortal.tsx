import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { PortalContainerContext } from "../components/ui/portal-container";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { DetachedPanelWindowContext } from "./detachedPanelContext";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import type { DetachedWindow } from "./detachedWindows";

export function DetachedPanelPortal(props: {
  readonly detachedWindow: DetachedWindow;
  readonly target: "panelRoot" | "webviewRoot";
  readonly children: ReactNode;
}) {
  // The shared tooltip renders from its provider, so the provider must use the trigger's document.
  return createPortal(
    <OwnerWindowContext value={props.detachedWindow.window}>
      <DetachedPanelWindowContext value={props.detachedWindow}>
        <PortalContainerContext value={props.detachedWindow.portalRoot}>
          <SharedTooltipProvider>{props.children}</SharedTooltipProvider>
        </PortalContainerContext>
      </DetachedPanelWindowContext>
    </OwnerWindowContext>,
    props.detachedWindow[props.target],
  );
}

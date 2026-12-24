import { createContext, use } from "react";

import { useDetachedPanelWindow } from "~/detachedPanels/detachedPanelContext";
import { useNativeTitlebarHeight } from "~/lib/windowControlsOverlay";

/**
 * Where popups mount. Unset means this document's body. A thread pop-out sets its own window's
 * body, because a popup left in the main window opens on the wrong screen.
 */
export const PortalContainerContext = createContext<HTMLElement | undefined>(undefined);

export const usePortalContainer = () => use(PortalContainerContext);

/** A detached panel uses a native frame outside the page. */
export function usePortalTitlebarHeight(): number {
  const height = useNativeTitlebarHeight();
  return useDetachedPanelWindow() ? 0 : height;
}

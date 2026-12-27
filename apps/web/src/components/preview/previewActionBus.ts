export type PreviewAction =
  | "toggle-panel"
  | "refresh"
  | "back"
  | "forward"
  | "focus-url"
  | "zoom-in"
  | "zoom-out"
  | "reset-zoom"
  | "find";

/** Preview keybinding commands a detached browser window handles itself. */
export const PREVIEW_COMMAND_ACTIONS: Readonly<Record<string, PreviewAction>> = {
  "preview.refresh": "refresh",
  "preview.focusUrl": "focus-url",
  "preview.zoomIn": "zoom-in",
  "preview.zoomOut": "zoom-out",
  "preview.resetZoom": "reset-zoom",
  "preview.find": "find",
};

const EVENT_NAME = "t3code:preview-action";

/**
 * Send actions to the window holding the preview. A thread and its detached browsers share
 * one renderer, but each listens on its own window.
 */
export function dispatchPreviewAction(action: PreviewAction, view?: Window): void {
  if (typeof window === "undefined") return;
  (view ?? window).dispatchEvent(new CustomEvent<PreviewAction>(EVENT_NAME, { detail: action }));
}

export function subscribePreviewAction(
  listener: (action: PreviewAction) => void,
  view?: Window,
): () => void {
  if (typeof window === "undefined") return () => {};
  const target = view ?? window;
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<PreviewAction>).detail;
    if (typeof detail === "string") listener(detail);
  };
  target.addEventListener(EVENT_NAME, handler);
  return () => target.removeEventListener(EVENT_NAME, handler);
}

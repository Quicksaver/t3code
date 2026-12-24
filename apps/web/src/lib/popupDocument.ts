import { readAppliedThemeCss, subscribeThemeCss } from "../themeCss";
import { trackPenPresses } from "./pressPointer";

/** Copies the attributes `source` has onto `target`, dropping ones it lost. */
function copyAttributes(source: Element, target: Element) {
  // Copied first: removing attributes while iterating the live map would skip some.
  for (const attribute of Array.from(target.attributes)) {
    if (!source.hasAttribute(attribute.name)) target.removeAttribute(attribute.name);
  }
  for (const attribute of source.attributes) {
    if (target.getAttribute(attribute.name) !== attribute.value) {
      target.setAttribute(attribute.name, attribute.value);
    }
  }
}

interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
}

function windowControlsOverlayOf(view: Window | null): WindowControlsOverlay | undefined {
  const navigator: (Navigator & { windowControlsOverlay?: WindowControlsOverlay }) | undefined =
    view?.navigator;
  return navigator?.windowControlsOverlay;
}

/**
 * Tracks pen contacts and mirrors this page's styles and root attributes for the popup's lifetime.
 * Each window reports whether its own native buttons cover its page through the `wco` class.
 */
export function setupPopupDocument(child: Document, kind: "thread" | "panel"): () => void {
  const copies = new Map<Node, Node>();
  const overlay = kind === "thread" ? windowControlsOverlayOf(child.defaultView) : undefined;
  const syncHead = () => {
    const sources = document.head.querySelectorAll('style, link[rel="stylesheet"]');
    const live = new Set<Node>(sources);
    for (const [source, copy] of copies) {
      if (live.has(source)) continue;
      copy.parentNode?.removeChild(copy);
      copies.delete(source);
    }
    let next: Node | null = null;
    for (const source of Array.from(sources).reverse()) {
      let copy = copies.get(source);
      if (!copy?.isEqualNode(source)) {
        copy?.parentNode?.removeChild(copy);
        copy = child.importNode(source, true);
        copies.set(source, copy);
      }
      if (!copy.parentNode || copy.nextSibling !== next) child.head.insertBefore(copy, next);
      next = copy;
    }
  };
  const syncRoot = () => {
    copyAttributes(document.documentElement, child.documentElement);
    child.documentElement.classList.toggle("wco", overlay?.visible === true);
    if (kind === "panel") copyAttributes(document.body, child.body);
  };
  syncHead();
  syncRoot();
  // A theme's own CSS is a constructed sheet, which only the document that made it can use.
  const view = child.defaultView;
  const themeCopy = view ? new view.CSSStyleSheet() : null;
  const syncThemeCss = () => themeCopy?.replaceSync(readAppliedThemeCss());
  if (themeCopy) child.adoptedStyleSheets = [themeCopy];
  syncThemeCss();
  const stopThemeCss = subscribeThemeCss(syncThemeCss);
  const headObserver = new MutationObserver(syncHead);
  headObserver.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  const rootObserver = new MutationObserver(syncRoot);
  rootObserver.observe(document.documentElement, { attributes: true });
  if (kind === "panel") rootObserver.observe(document.body, { attributes: true });
  overlay?.addEventListener("geometrychange", syncRoot);
  const stopTrackingPens = trackPenPresses(child);
  return () => {
    stopTrackingPens();
    headObserver.disconnect();
    rootObserver.disconnect();
    overlay?.removeEventListener("geometrychange", syncRoot);
    stopThemeCss();
  };
}

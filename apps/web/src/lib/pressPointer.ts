import { isElementOfAnyWindow } from "./ownerWindow";

interface Pointer {
  readonly pointerId: number;
  readonly pointerType: string;
}

interface Move extends Pointer {
  readonly buttons: number;
  readonly currentTarget?: EventTarget | null;
}

// Pens that dispatched their own pointerdown are real contacts, never a mouse press's moves.
const pressedPens = new Map<number, symbol>();

/** Track contacts in the main document, thread pop-outs and detached panels. */
export function trackPenPresses(doc: Document) {
  const owner = Symbol();
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const lift = (event: PointerEvent) => pressedPens.delete(event.pointerId);
  doc.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "pen") pressedPens.set(event.pointerId, owner);
    },
    options,
  );
  doc.addEventListener("pointerup", lift, options);
  doc.addEventListener("pointercancel", lift, options);
  return () => {
    controller.abort();
    // A popup can close mid-press without delivering pointerup or pointercancel.
    for (const [id, source] of pressedPens) {
      if (source === owner) pressedPens.delete(id);
    }
  };
}

if (typeof document !== "undefined") trackPenPresses(document);

/**
 * Whether a move belongs to the press. WSLg's X11 reports a mouse press and release as `mouse` but
 * every move between them as a `pen` with another id and no pointerdown of its own, so such a
 * pressed pen move counts toward a mouse press. An element holding the press's capture also
 * captures the pen until the press ends.
 */
export function isPressMove(press: Pointer, move: Move): boolean {
  if (move.pointerId === press.pointerId) return true;
  if (press.pointerType !== "mouse" || move.pointerType !== "pen" || (move.buttons & 1) === 0) {
    return false;
  }
  if (pressedPens.has(move.pointerId)) return false;
  const target = move.currentTarget ?? null;
  if (
    typeof Node !== "undefined" &&
    isElementOfAnyWindow(target) &&
    target.hasPointerCapture(press.pointerId) &&
    !target.hasPointerCapture(move.pointerId)
  ) {
    captureUntilRelease(target, press.pointerId, move.pointerId);
  }
  return true;
}

function captureUntilRelease(target: Element, pressId: number, moveId: number) {
  try {
    target.setPointerCapture(moveId);
  } catch {
    return;
  }
  const doc = target.ownerDocument;
  const release = (event: PointerEvent) => {
    if (event.pointerId !== pressId) return;
    doc.removeEventListener("pointerup", release, { capture: true });
    doc.removeEventListener("pointercancel", release, { capture: true });
    try {
      target.releasePointerCapture(moveId);
    } catch {}
  };
  doc.addEventListener("pointerup", release, { capture: true });
  doc.addEventListener("pointercancel", release, { capture: true });
}

"use client";

/**
 * Shared modal behaviour: move focus into the dialog on open, trap Tab
 * inside it, close on Escape, lock body scroll while open, and restore
 * focus to the opener on close. Used by the WalletConnect modal, the
 * token picker, the mobile explore filter overlay and the navbar
 * menu/account drawers.
 *
 * Nested dialogs form a stack: only the topmost dialog answers Escape
 * and Tab, so closing an inner dialog never also closes the one under
 * it. Non-modal popovers (alerts, wallet connect panel) deliberately do
 * not use this — they must not trap focus.
 */

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Nested dialogs share one lock; only the last close restores scrolling.
// The lock sits on documentElement (the actual scroller; body overflow
// alone lets some mobile browsers keep scrolling the page behind).
let scrollLocks = 0;
let lockedOverflow = "";

function lockScroll() {
  if (scrollLocks === 0) {
    lockedOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
  }
  scrollLocks += 1;
}

function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.documentElement.style.overflow = lockedOverflow;
}

/**
 * Inert everything outside the dialog: walk from the container up to
 * <body>, inerting each ancestor's siblings, so the page behind is out
 * of the tab order, the accessibility tree and hit testing — not just
 * focus-trapped. Returns a restore that puts each sibling's previous
 * inert value back (nested dialogs layer correctly).
 */
function inertSiblings(container: HTMLElement) {
  const touched: Array<{ el: HTMLElement; inert: boolean }> = [];
  let node: HTMLElement | null = container;
  while (node && node !== document.body) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement)) continue;
      touched.push({ el: sibling, inert: sibling.inert });
      sibling.inert = true;
    }
    node = parent;
  }
  return () => {
    for (const { el, inert } of touched) el.inert = inert;
  };
}

// Open dialogs, oldest first. Only the last entry handles keys.
const dialogStack: object[] = [];

export function useDialog({
  open,
  onClose,
  containerRef,
  initialFocus,
}: {
  open: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
  /** Selector for the control to focus first; defaults to the first focusable. */
  initialFocus?: string;
}) {
  // Latest onClose without re-running the focus effect: parent re-renders
  // must not steal focus back to the first control mid-dialog.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const token = {};
    dialogStack.push(token);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;
    // The container itself is the fallback focus target (and the trap's
    // anchor when it holds no focusable controls), so it must be
    // programmatically focusable even if the caller forgot tabIndex={-1}.
    if (container && !container.hasAttribute("tabindex")) {
      container.setAttribute("tabindex", "-1");
    }
    const focusables = () =>
      container
        ? Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
            (el) =>
              !el.closest('[aria-hidden="true"]') &&
              (el.getClientRects().length > 0 || el === document.activeElement),
          )
        : [];
    const initial = initialFocus ? container?.querySelector<HTMLElement>(initialFocus) : null;
    (initial ?? focusables()[0] ?? container)?.focus();
    lockScroll();
    const restoreInert = container ? inertSiblings(container) : () => {};

    function onKeyDown(event: KeyboardEvent) {
      // A dialog under another modal stays inert: the topmost one owns
      // Escape and the Tab trap.
      if (dialogStack[dialogStack.length - 1] !== token) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) {
        // Nothing to tab to: keep focus on the dialog itself instead of
        // letting Tab escape into the page behind the modal.
        event.preventDefault();
        container?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      // Focus on the container itself (tabIndex -1) is "before the first
      // control": Shift+Tab wraps to the last, Tab enters at the first.
      const outsideList = active === container || !container?.contains(active);
      if (event.shiftKey && (active === first || outsideList)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outsideList)) {
        event.preventDefault();
        first.focus();
      }
    }
    function onPointerDown(event: PointerEvent) {
      if (dialogStack[dialogStack.length - 1] !== token) return;
      // The opener toggle lives outside the dialog: its own click must
      // close (not pointerdown-close then click-reopen).
      const target = event.target as HTMLElement | null;
      if (target?.closest('[aria-haspopup="dialog"], [aria-expanded="true"]')) return;
      if (container && !container.contains(event.target as Node)) onCloseRef.current();
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      restoreInert();
      const index = dialogStack.indexOf(token);
      if (index >= 0) dialogStack.splice(index, 1);
      unlockScroll();
      // Restore focus to the opener, but never steal it back from a
      // control the user has already moved to outside the dialog (for
      // example the link whose click both closed and navigated).
      const active = document.activeElement;
      const focusInsideDialog = !active || active === document.body || Boolean(container?.contains(active));
      if (focusInsideDialog && previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus?.();
      }
    };
    // containerRef/initialFocus are stable per dialog; open drives the lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

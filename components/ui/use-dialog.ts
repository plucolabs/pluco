"use client";

/**
 * Shared modal behaviour (the WalletConnect pairing modal pattern):
 * move focus into the dialog on open, trap Tab inside it, close on
 * Escape, lock body scroll while open, and restore focus to the opener
 * on close. Used by the WalletConnect modal, the token picker and the
 * mobile explore filter overlay.
 */

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Nested dialogs share one lock; only the last close restores scrolling.
let scrollLocks = 0;
let lockedOverflow = "";

function lockScroll() {
  if (scrollLocks === 0) {
    lockedOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLocks += 1;
}

function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = lockedOverflow;
}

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
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;
    const focusables = () =>
      container
        ? Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
            (el) => el.getClientRects().length > 0 || el === document.activeElement,
          )
        : [];
    const initial = initialFocus ? container?.querySelector<HTMLElement>(initialFocus) : null;
    (initial ?? focusables()[0] ?? container)?.focus();
    lockScroll();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !container?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !container?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      unlockScroll();
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus?.();
    };
    // containerRef/initialFocus are stable per dialog; open drives the lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

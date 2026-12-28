"use client";

/**
 * pluco's own WalletConnect pairing modal: QR code for scanning with a wallet
 * app on another device, a deeplink for wallet apps on this device, and a
 * copyable pairing link. Rendered by WalletProvider while pairing.
 */

import { useEffect, useRef, useState } from "react";
import { Copy, Check, X } from "lucide-react";
import { WalletConnectIcon } from "@/components/ui/brand-icons";

export function WalletConnectModal({ uri, onCancel }: { uri: string; onCancel: () => void }) {
  const [qrPath, setQrPath] = useState<string | null>(null);
  const [qrSize, setQrSize] = useState(0);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [qrFailed, setQrFailed] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Latest onCancel without re-running the focus effect: provider re-renders
  // must not steal focus back to the first control mid-pairing.
  const onCancelRef = useRef(onCancel);
  useEffect(() => { onCancelRef.current = onCancel; }, [onCancel]);

  // Focus management: move focus into the dialog on open, keep Tab cycling
  // inside it, close on Escape, and restore focus to the opener on close.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusables = () =>
      dialog
        ? Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )
          )
        : [];
    focusables()[0]?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, []);

  useEffect(() => {
    let live = true;
    void import("qr").then(({ default: encodeQR }) => {
      if (!live) return;
      const raw = encodeQR(uri, "raw") as boolean[][];
      const quiet = 4; // QR spec quiet zone: 4 modules on every side.
      let path = "";
      raw.forEach((row, y) => {
        row.forEach((cell, x) => {
          if (cell) path += "M" + (x + quiet) + " " + (y + quiet) + "h1v1h-1z";
        });
      });
      setQrSize(raw.length + quiet * 2);
      setQrPath(path);
    }).catch(() => {
      if (live) { setQrPath(null); setQrFailed(true); }
    });
    return () => { live = false; };
  }, [uri]);

  async function copy() {
    setCopyFailed(false);
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(uri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Connect with WalletConnect"
      className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4"
      onClick={onCancel}
    >
      <div
        ref={dialogRef}
        className="max-h-[calc(100dvh-2rem)] w-full max-w-[340px] overflow-y-auto overscroll-contain rounded-2xl border border-line-strong bg-ink p-5 text-center"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 text-[13px] font-medium text-paper">
            <WalletConnectIcon size={18} /> WalletConnect
          </span>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel WalletConnect pairing"
            className="touch-target focus-ring grid h-8 w-8 place-items-center rounded-full text-mute hover:bg-paper/[.06] hover:text-paper"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <p className="mt-3 text-[12px] leading-5 text-mute">
          Scan with Bitget, Trust, Rainbow or another wallet app, or open it on this device.
        </p>
        <div className="mx-auto mt-4 grid h-[220px] w-[220px] place-items-center bg-white p-2">
          {qrPath ? (
            <svg viewBox={"0 0 " + qrSize + " " + qrSize} className="h-full w-full" role="img" aria-label="WalletConnect pairing QR code">
              <path d={qrPath} fill="#000" />
            </svg>
          ) : (
            <p className="px-4 text-[12px] leading-5 text-black">{qrFailed ? "QR code could not be prepared. Use “Open in wallet app” or copy the pairing link below instead." : "Preparing QR code…"}</p>
          )}
        </div>
        <a href={uri} className="btn mt-4 flex h-11 w-full items-center justify-center text-[13px]">
          Open in wallet app
        </a>
        <button
          type="button"
          onClick={() => void copy()}
          className="btn-secondary mt-2 flex h-11 w-full items-center justify-center gap-2 text-[13px]"
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? "Pairing link copied" : "Copy pairing link"}
        </button>
        {copyFailed ? <p role="alert" className="mt-2 break-all text-[12px] leading-5 text-gold">Copy is unavailable in this browser. Open the wallet app button above instead.</p> : null}
      </div>
    </div>
  );
}

"use client";

/**
 * QR code for a wallet address (or any short payment string), rendered as
 * an inline SVG using the same `qr` encoder as the WalletConnect pairing
 * modal. The address stays visible beside it as text: the QR is a shortcut
 * for a scanning wallet, never the only copy of the address.
 */

import { useEffect, useState } from "react";

type QrData = { value: string; path: string; size: number };

export function AddressQr({ value, label, size = 168 }: { value: string; label: string; size?: number }) {
  const [qr, setQr] = useState<QrData | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);

  const ready = qr && qr.value === value ? qr : null;
  const failed = failedFor === value;

  useEffect(() => {
    let live = true;
    void import("qr").then(({ default: encodeQR }) => {
      if (!live) return;
      const raw = encodeQR(value, "raw") as boolean[][];
      const quiet = 4; // QR spec quiet zone: 4 modules on every side.
      let path = "";
      raw.forEach((row, y) => {
        row.forEach((cell, x) => {
          if (cell) path += "M" + (x + quiet) + " " + (y + quiet) + "h1v1h-1z";
        });
      });
      setQr({ value, path, size: raw.length + quiet * 2 });
    }).catch(() => {
      if (live) setFailedFor(value);
    });
    return () => { live = false; };
  }, [value]);

  return (
    <figure className="inline-flex flex-col items-center gap-2">
      <div
        className="grid place-items-center overflow-hidden rounded-2xl border border-line bg-white p-2"
        style={{ width: size, height: size }}
      >
        {ready ? (
          <svg
            viewBox={"0 0 " + ready.size + " " + ready.size}
            width={size - 16}
            height={size - 16}
            role="img"
            aria-label={label}
            shapeRendering="crispEdges"
          >
            <rect width={ready.size} height={ready.size} fill="#ffffff" />
            <path d={ready.path} fill="#000000" />
          </svg>
        ) : (
          <p className="px-3 text-center text-[11px] leading-4 text-black" role="status">
            {failed ? "QR code could not be prepared. Copy the address instead." : "Preparing QR code…"}
          </p>
        )}
      </div>
      <figcaption className="text-[11px] text-faint">{label}</figcaption>
    </figure>
  );
}

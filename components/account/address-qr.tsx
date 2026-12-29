"use client";

/**
 * QR code for a wallet address (or any short payment string), rendered as
 * an inline SVG using the same `qr` encoder as the WalletConnect pairing
 * modal. The address stays visible beside it as text: the QR is a shortcut
 * for a scanning wallet, never the only copy of the address.
 */

import { useEffect, useState } from "react";

export function AddressQr({ value, label, size = 168 }: { value: string; label: string; size?: number }) {
  const [qrPath, setQrPath] = useState<string | null>(null);
  const [qrSize, setQrSize] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    setQrPath(null);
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
      setQrSize(raw.length + quiet * 2);
      setQrPath(path);
    }).catch(() => {
      if (live) setFailed(true);
    });
    return () => { live = false; };
  }, [value]);

  return (
    <figure className="inline-flex flex-col items-center gap-2">
      <div
        className="grid place-items-center overflow-hidden rounded-2xl border border-line bg-white p-2"
        style={{ width: size, height: size }}
      >
        {qrPath && qrSize ? (
          <svg
            viewBox={"0 0 " + qrSize + " " + qrSize}
            width={size - 16}
            height={size - 16}
            role="img"
            aria-label={label}
            shapeRendering="crispEdges"
          >
            <rect width={qrSize} height={qrSize} fill="#ffffff" />
            <path d={qrPath} fill="#000000" />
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

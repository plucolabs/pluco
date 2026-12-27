"use client";

/**
 * Last-resort error boundary: replaces the root layout, so it must render
 * its own <html>/<body> and cannot rely on globals.css or any provider.
 * Inline styles only, PLUCO black/white.
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background: "#050505",
          color: "#f5f5f3",
          fontFamily: "system-ui, Arial, sans-serif",
          padding: "24px",
          boxSizing: "border-box",
        }}
      >
        <main style={{ maxWidth: 440, textAlign: "center" }}>
          <p style={{ fontSize: 11, letterSpacing: ".18em", textTransform: "uppercase", color: "#b8b8b5", margin: 0 }}>
            PLUCO
          </p>
          <h1 style={{ fontSize: 28, lineHeight: 1.15, margin: "14px 0 0" }}>
            Something went wrong.
          </h1>
          <p style={{ fontSize: 14, lineHeight: 1.7, color: "#b8b8b5", margin: "12px 0 0" }}>
            The page failed to load. Your wallet and anything you own onchain
            are unaffected. Try again, or come back in a moment.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              marginTop: 24,
              minHeight: 44,
              padding: "0 22px",
              borderRadius: 9999,
              border: "1px solid rgba(255,255,255,.22)",
              background: "#f5f5f3",
              color: "#050505",
              fontSize: 13,
              fontWeight: 650,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}

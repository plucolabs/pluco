import type { CSSProperties } from "react";

export function Marquee({
  items,
  duration = 38,
  className = "",
}: {
  items: string[];
  duration?: number;
  className?: string;
}) {
  const group = (hidden?: boolean) => (
    <div className="marquee-group" aria-hidden={hidden || undefined}>
      {items.map((item) => (
        <span key={item} className="marquee-item">
          {item}
        </span>
      ))}
    </div>
  );

  return (
    <div className={`marquee border-b border-line py-3.5 ${className}`.trim()}>
      <div
        className="marquee-track"
        style={{ "--marquee-duration": `${duration}s` } as CSSProperties}
      >
        {group()}
        {group(true)}
      </div>
    </div>
  );
}

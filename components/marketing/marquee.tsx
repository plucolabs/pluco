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
      {items.map((item, index) => (
        <span key={item + "-" + index} className="marquee-item">
          {item}
        </span>
      ))}
    </div>
  );

  return (
    <div
      className={`marquee border-b border-line py-3.5 ${className}`.trim()}
      style={
        {
          maskImage:
            "linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)",
          WebkitMaskImage:
            "linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)",
        } as CSSProperties
      }
    >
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

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/** x, y, width and height, all as a percentage of the photo. */
type Box = readonly [x: number, y: number, width: number, height: number];

export type Mark = {
  label: string;
  box: Box;
  /** Where to show an enlarged copy of the box. Keep the proportions of the box. */
  inset?: Box;
};

type PhotoReadProps = {
  photo: string;
  alt: string;
  width: number;
  height: number;
  marks: readonly Mark[];
  className?: string;
  eager?: boolean;
  children?: ReactNode;
};

const place = ([x, y, width, height]: Box): CSSProperties => ({
  left: `${x}%`,
  top: `${y}%`,
  width: `${width}%`,
  height: `${height}%`,
});

/** The shortest line between the facing sides of a box and its enlargement. */
function leader(box: Box, inset: Box) {
  const toRight = inset[0] > box[0];
  return {
    x1: toRight ? box[0] + box[2] : box[0],
    y1: box[1] + box[3] / 2,
    x2: toRight ? inset[0] : inset[0] + inset[2],
    y2: inset[1] + inset[3] / 2,
  };
}

/** A photo with the clothes marked up: boxes, enlarged details and labels. */
export function PhotoRead({
  photo,
  alt,
  width,
  height,
  marks,
  className = "",
  eager = false,
  children,
}: PhotoReadProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        element.dataset.on = "true";
        seen.disconnect();
      },
      { threshold: 0.35 },
    );
    seen.observe(element);
    return () => seen.disconnect();
  }, []);

  return (
    <div
      className={`read ${className}`}
      ref={ref}
      style={{ "--ratio": width / height } as CSSProperties}
    >
      <img src={photo} alt={alt} width={width} height={height} loading={eager ? "eager" : "lazy"} />
      {children}
      <div className="read__marks" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {marks.map(
            (mark, index) =>
              mark.inset && (
                <line
                  key={mark.label}
                  {...leader(mark.box, mark.inset)}
                  style={{ "--i": index } as CSSProperties}
                />
              ),
          )}
        </svg>
        {marks.map((mark, index) => {
          const [x, y, w, h] = mark.box;
          return (
            <div key={mark.label} style={{ "--i": index } as CSSProperties}>
              <span className="read__box" style={place(mark.box)}>
                {!mark.inset && <b>{mark.label}</b>}
              </span>
              {mark.inset && (
                <span
                  className="read__inset"
                  style={{
                    ...place(mark.inset),
                    backgroundImage: `url(${photo})`,
                    backgroundPosition: `${(x / (100 - w)) * 100}% ${(y / (100 - h)) * 100}%`,
                    backgroundSize: `${10000 / w}% ${10000 / h}%`,
                  }}
                >
                  <b>{mark.label}</b>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

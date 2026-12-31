import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

/** The dressed avatar in Mirra's own CLO recording, from the front round to the back. */
const TURN = Array.from(
  { length: 11 },
  (_, view) => `/mirra/avatar/turn-${String(view).padStart(2, "0")}.webp`,
);
const LAST = TURN.length - 1;
const FRAME_MS = 110;

/** Turns once when it comes into view. Drag or use the arrow keys to turn it by hand. */
export function AvatarTurn({ still }: { still: boolean }) {
  const [view, setView] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; view: number } | null>(null);
  const touched = useRef(false);

  // One short turn to the side and back, to show that it can be turned.
  useEffect(() => {
    const element = root.current;
    if (!element || still) return;
    let timer: number | undefined;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        seen.disconnect();
        let tick = 0;
        timer = window.setInterval(() => {
          tick += 1;
          const next = tick <= 6 ? tick : 14 - tick;
          if (touched.current || next < 0) return window.clearInterval(timer);
          if (tick !== 7 && tick !== 8) setView(next);
        }, FRAME_MS);
      },
      { threshold: 0.6 },
    );
    seen.observe(element);
    return () => {
      seen.disconnect();
      window.clearInterval(timer);
    };
  }, [still]);

  const turnTo = (next: number) => {
    touched.current = true;
    setView(Math.min(LAST, Math.max(0, Math.round(next))));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, view };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const width = event.currentTarget.clientWidth;
    turnTo(drag.current.view - ((event.clientX - drag.current.x) / width) * LAST * 1.2);
  };

  const onPointerEnd = () => {
    drag.current = null;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const move = { ArrowLeft: 1, ArrowRight: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    turnTo(view + move);
  };

  const degrees = Math.round((view / LAST) * 180);

  return (
    <div
      ref={root}
      className="avatar"
      role="slider"
      tabIndex={0}
      aria-label="Turn the avatar"
      aria-valuemin={0}
      aria-valuemax={180}
      aria-valuenow={degrees}
      aria-valuetext={degrees === 0 ? "Front" : degrees === 180 ? "Back" : `${degrees} degrees`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
    >
      {TURN.map((src, index) => (
        <img key={src} src={src} alt="" loading="lazy" data-on={view === index} />
      ))}
    </div>
  );
}

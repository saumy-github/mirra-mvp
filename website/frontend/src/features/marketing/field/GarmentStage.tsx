import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { GarmentField, type FieldOptions } from "./garment-field";
import { GARMENTS } from "./garments";

const HOLD_MS = 7000;

type GarmentStageProps = FieldOptions & {
  /** The garment to begin with, as an index of GARMENTS. */
  start?: number;
  /** Adds a button that goes to the next garment. */
  browse?: boolean;
};

/** Clothes drawn as points and being read, on a blue ground. Fills its positioned parent. */
export function GarmentStage({ start = 0, browse, center, inputs }: GarmentStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fieldRef = useRef<GarmentField | null>(null);
  const [index, setIndex] = useState(start);
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const reduceMotion = useReducedMotion();

  const next = useCallback(() => setIndex((current) => (current + 1) % GARMENTS.length), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let field: GarmentField;
    try {
      field = new GarmentField(canvas, start, { center, inputs });
    } catch {
      setFailed(true);
      return;
    }
    fieldRef.current = field;
    let frame = 0;
    let running = false;
    let started = false;
    let cancelled = false;

    const tick = (now: number) => {
      frame = running ? window.requestAnimationFrame(tick) : 0;
      field.draw(now);
    };
    const resize = new ResizeObserver(() => {
      field.resize();
      if (reduceMotion) field.drawStill();
    });
    if (reduceMotion) field.onPhoto = () => field.drawStill();
    const seen = new IntersectionObserver(
      ([entry]) => {
        running = entry.isIntersecting;
        setVisible(running);
        if (running && !started) {
          started = true;
          if (!reduceMotion) field.gather(performance.now());
        }
        if (running && !frame && !reduceMotion) frame = window.requestAnimationFrame(tick);
      },
      { threshold: 0.12 },
    );

    field.load().then(
      () => {
        if (cancelled) return;
        resize.observe(canvas);
        seen.observe(canvas);
      },
      () => setFailed(true),
    );

    const spot = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      field.point(event.clientX - box.left, event.clientY - box.top, performance.now());
    };
    const leave = () => field.leave();
    if (!reduceMotion) {
      canvas.addEventListener("pointermove", spot);
      canvas.addEventListener("pointerleave", leave);
    }
    return () => {
      cancelled = true;
      seen.disconnect();
      resize.disconnect();
      window.cancelAnimationFrame(frame);
      canvas.removeEventListener("pointermove", spot);
      canvas.removeEventListener("pointerleave", leave);
      fieldRef.current = null;
    };
  }, [reduceMotion, start, center, inputs]);

  useEffect(() => {
    const field = fieldRef.current;
    field?.show(index, performance.now());
    if (reduceMotion) {
      field?.drawStill();
      return;
    }
    if (!visible) return;
    const timer = window.setTimeout(next, HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [index, next, reduceMotion, visible]);

  return (
    <>
      <div className="stage">
        {failed ? (
          <img src="/mirra/read/jacket-read.webp" alt="A jacket drawn as points" />
        ) : (
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={`${GARMENTS[index].name} drawn as points, with its parts marked`}
            onClick={next}
          />
        )}
      </div>
      {browse && !failed && (
        <button className="stage__next" type="button" onClick={next}>
          {GARMENTS[index].name}. Show the next one
        </button>
      )}
    </>
  );
}

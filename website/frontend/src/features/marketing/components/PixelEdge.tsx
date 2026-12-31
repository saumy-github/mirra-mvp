import { useEffect, useRef } from "react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";

/** Keep in step with the height of .pixel-edge in marketing.css. */
const ROWS = 9;

/** A repeatable random number from 0 to 1 for each square. */
function noise(column: number, row: number) {
  const value = Math.sin(column * 127.1 + row * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

type PixelEdgeProps = {
  /** Which side of the edge is blue. */
  blue: "above" | "below";
};

/** The change between a blue section and the page: squares that shrink away while scrolling. */
export function PixelEdge({ blue }: PixelEdgeProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let frame = 0;

    const draw = () => {
      frame = 0;
      const box = canvas.getBoundingClientRect();
      const view = window.innerHeight;
      if (box.bottom < 0 || box.top > view) return;
      const passed = reduceMotion ? 0.5 : (view - box.top) / (view + box.height);
      // The blue above dissolves while it leaves, the blue below fills in while it arrives.
      const power = Math.exp((passed - 0.5) * (blue === "above" ? 1.8 : -1.8));
      const cell = box.height / ROWS;
      context.clearRect(0, 0, box.width, box.height);
      context.fillStyle = getComputedStyle(canvas).color;
      for (let row = 0; row < ROWS; row += 1) {
        const down = (row + 0.5) / ROWS;
        const fill = (blue === "above" ? 1 - down : down) ** power;
        for (let column = 0; column * cell < box.width; column += 1) {
          const wanted = fill * 1.75 - noise(column, row) * 0.8;
          if (wanted < 0.06) continue;
          // Nearly full squares close up, so no thin frames are left between them.
          const size = wanted > 0.6 ? 1 : wanted;
          // A little overlap, so full squares leave no hairlines.
          const side = size === 1 ? cell + 1 : cell * size;
          const inset = (cell - side) / 2;
          context.fillRect(column * cell + inset, row * cell + inset, side, side);
        }
      }
    };
    const request = () => {
      frame ||= window.requestAnimationFrame(draw);
    };
    const resize = new ResizeObserver(() => {
      const ratio = Math.min(window.devicePixelRatio, 2);
      canvas.width = canvas.clientWidth * ratio;
      canvas.height = canvas.clientHeight * ratio;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw();
    });
    resize.observe(canvas);
    window.addEventListener("scroll", request, { passive: true });
    return () => {
      resize.disconnect();
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", request);
    };
  }, [blue, reduceMotion]);

  return <canvas className="pixel-edge" ref={ref} aria-hidden="true" />;
}

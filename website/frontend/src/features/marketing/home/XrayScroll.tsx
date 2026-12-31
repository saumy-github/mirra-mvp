import { useEffect, useRef } from "react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { PhotoRead, type Mark } from "./PhotoRead";

type XrayScrollProps = {
  photo: string;
  xray: string;
  alt: string;
  width: number;
  height: number;
  marks: readonly Mark[];
  className?: string;
  /** The direction in which the reading line crosses the photo. */
  direction: "across" | "down";
};

/** A photo that turns into its X-ray as it is scrolled through the screen. */
export function XrayScroll({ xray, direction, ...photo }: XrayScrollProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const box = element.getBoundingClientRect();
      const view = window.innerHeight;
      const middle = box.top + box.height / 2;
      const progress = reduceMotion ? 0.5 : (view * 0.78 - middle) / (view * 0.56);
      element.style.setProperty("--read", String(Math.min(1, Math.max(0, progress))));
    };
    const request = () => {
      frame ||= window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
    };
  }, [reduceMotion]);

  return (
    <div className="xray" data-direction={direction} ref={ref}>
      <PhotoRead {...photo}>
        <img src={xray} alt="" width={photo.width} height={photo.height} loading="lazy" />
        <i className="xray__line" />
      </PhotoRead>
    </div>
  );
}

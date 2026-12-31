import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { MIRRA_STEPS } from "../content";
import type { DrapeScene } from "../drape/drape-scene";
import { SAMPLE_GARMENT } from "../sample-garment";

/** Scroll progress at which each step begins. */
const STARTS = [0, 0.27, 0.5, 1];
const LABELS = ["Your shopper", "Your garment", "The fit"];

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number, from: number, to: number) => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** Beside the copy on wide screens, between the copy and the bottom edge on narrow ones. */
function pose(scene: DrapeScene, story: number, width: number, height: number, copyEnd: number) {
  const beside = width > 900;
  const top = beside ? 84 : copyEnd + 24;
  const room = Math.max(200, height - top - (beside ? 48 : 40));
  const sheet = ease(story, 0.2, 0.3) * (1 - ease(story, 0.46, 0.62));
  const share = beside ? 0.56 : 0.94;
  const fit = (tall: number, wide: number) =>
    Math.max((tall * height) / room, (wide * height) / (width * share));
  const figure = fit(102, 104);
  // The cutting sheet, front and back beside each other, is 124 cm wide.
  const cutting = fit(112, 130);
  scene.setView({
    height: figure + (cutting - figure) * sheet,
    centerY: 113 - sheet * 4,
    shiftX: beside ? 0.2 : 0,
    shiftY: 0.5 - (top + room / 2) / height,
  });
  const scan = 1 - ease(story, 0.16, 0.28);
  scene.setTurn(scan * (0.5 - story * 1.6) - ease(story, 0.72, 1) * 0.38, scan * 0.16);
  scene.setStory(story);
  scene.render();
}

/** One pinned 3D scene: measurements become a body, a photo becomes a pattern, physics fits it. */
export function HowItWorks() {
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [step, setStep] = useState(0);
  const [failed, setFailed] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const [section, canvas] = [sectionRef.current, canvasRef.current];
    if (!section || !canvas) return;
    let scene: DrapeScene | null = null;
    let cancelled = false;
    let frame = 0;
    let visible = false;
    let started = false;
    let shown = -1;
    let drawn = -1;
    let resized = true;
    let copyEnd = 0;

    const target = () => {
      if (reduceMotion) return 1;
      const box = section.getBoundingClientRect();
      // The scan starts while the section is still arriving, so it never opens empty.
      const lead = window.innerHeight * 0.5;
      return clamp((lead - box.top) / (lead + box.height - window.innerHeight));
    };

    const tick = () => {
      frame = visible ? window.requestAnimationFrame(tick) : 0;
      const goal = target();
      shown = shown < 0 ? goal : shown + (goal - shown) * 0.14;
      if (Math.abs(goal - shown) < 0.0004) shown = goal;
      if (shown === drawn && !resized) return;
      if (!reduceMotion) {
        setStep(shown >= STARTS[2] ? 2 : shown >= STARTS[1] ? 1 : 0);
      }
      if (!scene) return;
      drawn = shown;
      resized = false;
      pose(scene, shown, canvas.clientWidth, canvas.clientHeight, copyEnd);
    };

    const resize = new ResizeObserver(() => {
      if (!canvas.clientWidth) return;
      scene?.resize(canvas.clientWidth, canvas.clientHeight);
      const copy = Array.from(section.querySelectorAll("li"));
      copyEnd = reduceMotion ? 0 : Math.max(...copy.map((li) => li.offsetTop + li.offsetHeight));
      resized = true;
    });

    const start = async () => {
      const module = await import("../drape/drape-scene");
      const data = await module.loadDrape();
      if (cancelled) return;
      scene = new module.DrapeScene(canvas, data);
      scene.setColor(SAMPLE_GARMENT.color);
      scene.setLineColor("#0562ef");
      resize.observe(canvas);
    };

    const near = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting;
        if (visible && !started) {
          started = true;
          start().catch(() => setFailed(true));
        }
        if (visible && !frame) frame = window.requestAnimationFrame(tick);
      },
      { rootMargin: "700px 0px" },
    );
    near.observe(section);

    return () => {
      cancelled = true;
      near.disconnect();
      resize.disconnect();
      window.cancelAnimationFrame(frame);
      scene?.dispose();
    };
  }, [reduceMotion]);

  return (
    <section
      className="process"
      id="how-it-works"
      ref={sectionRef}
      data-still={reduceMotion}
      aria-labelledby="how-it-works-title"
    >
      <h2 className="sr-only" id="how-it-works-title">
        How Mirra works
      </h2>
      <div className="process__screen">
        <canvas ref={canvasRef} aria-hidden="true" />
        {failed && <img className="process__fallback" src={SAMPLE_GARMENT.still} alt="" />}
        <ol>
          {MIRRA_STEPS.map((item, index) => (
            <li key={item.title} data-active={reduceMotion || index === step}>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </li>
          ))}
        </ol>
        <div className="process__steps" aria-hidden="true">
          {LABELS.map((label, index) => (
            <b key={label} data-active={index === step}>
              {label}
            </b>
          ))}
        </div>
      </div>
    </section>
  );
}

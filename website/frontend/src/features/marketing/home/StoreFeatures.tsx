import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { MIRRA_FEATURES } from "../content";
import { StoreScene } from "./StoreScene";

/** Keep in step with the store-wait animation in home.css. */
const STAY_MS = 5200;

/**
 * Five facts about the store set-up. They take turns while in view. Pointing at one opens it and
 * holds the clock until the pointer leaves; a click or tap stops the clock for good.
 */
export function StoreFeatures() {
  const [active, setActive] = useState(0);
  const [inView, setInView] = useState(false);
  const [held, setHeld] = useState(false);
  const [picked, setPicked] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const body = bodyRef.current;
    if (!body || reduceMotion) return;
    const seen = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), {
      threshold: 0.4,
    });
    seen.observe(body);
    return () => seen.disconnect();
  }, [reduceMotion]);

  const auto = inView && !held && !picked;

  useEffect(() => {
    if (!auto) return;
    const timer = window.setTimeout(
      () => setActive((index) => (index + 1) % MIRRA_FEATURES.length),
      STAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [active, auto]);

  const pick = (index: number) => {
    setPicked(true);
    setActive(index);
  };

  return (
    <section className="store" id="product" aria-labelledby="store-title">
      <h2 id="store-title">It lives in your Shopify store.</h2>
      <div className="store__body" ref={bodyRef} data-auto={auto}>
        <ul onPointerLeave={() => setHeld(false)}>
          {MIRRA_FEATURES.map((feature, index) => (
            <li
              key={feature.title}
              data-active={index === active}
              onPointerEnter={(event) => {
                if (event.pointerType !== "mouse") return;
                setHeld(true);
                setActive(index);
              }}
            >
              <button type="button" aria-expanded={index === active} onClick={() => pick(index)}>
                {feature.title}
              </button>
              <div className="store__more" inert={index !== active}>
                <div>
                  <p>{feature.body}</p>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <div className="store__frame">
          {MIRRA_FEATURES.map((feature, index) => (
            <StoreScene
              key={feature.title}
              name={feature.scene}
              label={feature.alt}
              active={index === active}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

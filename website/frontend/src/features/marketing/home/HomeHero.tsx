import { Link } from "react-router-dom";
import { PixelEdge } from "../components/PixelEdge";
import { MIRRA_HERO } from "../content";
import { GarmentStage } from "../field/GarmentStage";

/** The headline in two halves with the clothes between them, and who Mirra is for. */
export function HomeHero() {
  return (
    <>
      <section className="hero" data-ground="blue">
        <h1>
          {MIRRA_HERO.title.map((half) => (
            <span key={half[0]}>
              {half.map((line) => (
                <span key={line}>{line} </span>
              ))}
            </span>
          ))}
        </h1>
        <GarmentStage inputs browse />
        <div className="hero__offer">
          <p>
            <strong>{MIRRA_HERO.audience}</strong> {MIRRA_HERO.support}
          </p>
          <div className="hero__actions">
            <Link className="button" to="/join">
              {MIRRA_HERO.join}
            </Link>
            <Link className="button button--line" to="/#mirra-in-action">
              {MIRRA_HERO.demo}
            </Link>
          </div>
        </div>
      </section>
      <PixelEdge blue="above" />
    </>
  );
}

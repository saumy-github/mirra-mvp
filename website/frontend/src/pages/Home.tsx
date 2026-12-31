import { MIRRA_OUTCOMES } from "@/features/marketing/content";
import { HomeHero } from "@/features/marketing/home/HomeHero";
import { HowItWorks } from "@/features/marketing/home/HowItWorks";
import { LiveDemo } from "@/features/marketing/home/LiveDemo";
import { PhotoRead, type Mark } from "@/features/marketing/home/PhotoRead";
import { StoreFeatures } from "@/features/marketing/home/StoreFeatures";
import { XrayScroll } from "@/features/marketing/home/XrayScroll";
import "@/features/marketing/home/home.css";

const BODIES: readonly Mark[] = [
  { label: "Size L, loose", box: [8.0, 20.6, 21.3, 43.9] },
  { label: "Size L, close", box: [33.5, 31.1, 21.9, 35.6] },
  { label: "Size L, tight", box: [64.2, 22.2, 24.2, 42.2] },
];

const JACKET: readonly Mark[] = [
  { label: "Collar", box: [39.4, 8.4, 21.5, 15.6] },
  { label: "Pocket", box: [55.7, 33.1, 15.1, 19.5] },
  { label: "Cuff", box: [7.3, 77.3, 13.8, 11] },
];

export default function Home() {
  return (
    <main className="home" id="top">
      <HomeHero />

      <section className="bodies" id="why-mirra">
        <div className="bodies__copy">
          <h2>
            <span>Same jacket. </span>
            <span>Same size. </span>
            <span>Three fits.</span>
          </h2>
          <p>
            Your size chart can’t tell a shopper which one they’ll be. So they guess, order two
            sizes, or leave your store. Mirra shows them.
          </p>
        </div>
        <XrayScroll
          photo="/mirra/read/bodies-blue.webp"
          xray="/mirra/read/bodies-read.webp"
          alt="Three people of different builds wearing the same blue jacket, each with a different fit"
          width={2200}
          height={1228}
          marks={BODIES}
          direction="across"
        />
      </section>

      <section className="source">
        <XrayScroll
          photo="/mirra/read/jacket-blue.webp"
          xray="/mirra/read/jacket-read.webp"
          alt="A blue work jacket on a white background"
          width={1400}
          height={1400}
          marks={JACKET}
          direction="down"
        />
        <div className="source__copy">
          <h2>It starts with one sample.</h2>
          <p>
            Send four plain photos of a single garment and your size chart. Mirra reads the piece
            seam by seam, from collar to hem, and builds every size from it.
          </p>
        </div>
      </section>

      <HowItWorks />
      <LiveDemo />
      <StoreFeatures />

      <section className="outcomes" id="outcomes">
        <h2>What it does for your brand.</h2>
        <ul>
          {MIRRA_OUTCOMES.map((outcome) => (
            <li key={outcome.title}>
              <PhotoRead {...outcome.photo} width={1600} height={1120} />
              <h3>{outcome.title}</h3>
              <p>{outcome.body}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

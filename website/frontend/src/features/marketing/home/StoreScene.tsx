import type { CSSProperties, ReactNode } from "react";

export type SceneName = "button" | "catalogue" | "phone" | "publication" | "launch";

/** Delays each part of a scene a little more than the one before. */
const at = (index: number) => ({ "--i": index }) as CSSProperties;

const garment = (name: string) => `/mirra/garments/${name}.webp`;
const avatar = (name: string) => `/mirra/avatar/${name}.webp`;

const CATALOGUE = [
  ["Denim jacket", garment("denim-jacket")],
  ["Striped T-shirt", avatar("striped-t-shirt-navy")],
  ["Lambswool knit", garment("cobalt-knit")],
  ["Wide trousers", avatar("trousers-olive")],
  ["Wool coat", garment("red-coat")],
  ["Boxy T-shirt", avatar("t-shirt-rose")],
] as const;

const PUBLISHED = [
  ["Striped T-shirt", "Bone and navy", "striped-t-shirt-navy", true],
  ["Boxy T-shirt", "Cobalt", "t-shirt-cobalt", true],
  ["Wide trousers", "Stone", "trousers-stone", true],
  ["Logo T-shirt", "Black", "logo-t-shirt-black", false],
] as const;

/** The steps of the dashboard's own onboarding. */
const LAUNCH = [
  "Verify your store",
  "Connect Shopify",
  "Invite your team",
  "Choose your plan",
  "Accept terms",
  "Billing details",
  "Activate subscription",
  "Launch checklist",
];

const Tick = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="m3.5 8.5 3 3 6-7" />
  </svg>
);

const SCENES: Record<SceneName, ReactNode> = {
  button: (
    <div className="scene__product">
      <img className="scene__figure" src={avatar("shot")} alt="" loading="lazy" />
      <div className="scene__card" style={at(1)}>
        <strong>Boxy T-shirt</strong>
        <span>$48</span>
        <div className="scene__sizes">
          <i>S</i>
          <i data-on="true">M</i>
          <i>L</i>
        </div>
        <div className="scene__try">Try it on</div>
        <div className="scene__buy">Add to cart</div>
      </div>
    </div>
  ),
  catalogue: (
    <ul className="scene__tiles">
      {CATALOGUE.map(([name, src], index) => (
        <li key={name} style={at(index)}>
          <div data-cut={src.includes("/avatar/")}>
            <img src={src} alt="" loading="lazy" />
          </div>
          <strong>{name}</strong>
          <em>
            <Tick /> Synced
          </em>
        </li>
      ))}
    </ul>
  ),
  phone: (
    <div className="scene__phone" style={at(0)}>
      <div className="scene__address">yourstore.com</div>
      <img src="/mirra/screens/studio-phone.webp" alt="" loading="lazy" />
    </div>
  ),
  publication: (
    <div className="scene__sheet">
      <header>
        <strong>yourbrand.vto.mirra.com</strong>
        <em>Serving shoppers</em>
      </header>
      <ul>
        {PUBLISHED.map(([name, colour, picture, live], index) => (
          <li key={name} style={at(index)} data-live={live}>
            <img src={avatar(picture)} alt="" loading="lazy" />
            <div>
              <strong>{name}</strong>
              <span>{colour}</span>
            </div>
            <span>{live ? "Live to shoppers" : "Not visible"}</span>
            <i />
          </li>
        ))}
      </ul>
    </div>
  ),
  launch: (
    <div className="scene__sheet scene__sheet--launch">
      <header>
        <strong>Welcome to Mirra</strong>
        <span>8 of 8</span>
      </header>
      <div className="scene__bar" />
      <ol>
        {LAUNCH.map((name, index) => (
          <li key={name} style={at(index)}>
            <i>
              <Tick />
            </i>
            {name}
          </li>
        ))}
      </ol>
    </div>
  ),
};

/** One picture of the store section, drawn from the product's own garments, labels and screens. */
export function StoreScene({ name, label, active }: SceneProps) {
  return (
    <div className="scene" data-active={active} aria-hidden={!active} role="img" aria-label={label}>
      {SCENES[name]}
    </div>
  );
}

type SceneProps = { name: SceneName; label: string; active: boolean };

import type { SceneName } from "./home/StoreScene";

export type NavigationItem = {
  label: string;
  href: string;
};

export type FeatureContent = {
  title: string;
  body: string;
  scene: SceneName;
  /** Describes the picture for screen readers. */
  alt: string;
};

export type FooterLink = NavigationItem;

export type FooterLinkColumn = {
  title: string;
  links: readonly FooterLink[];
};

export const MIRRA_NAVIGATION = [
  { label: "How it works", href: "/#how-it-works" },
  { label: "Product", href: "/#product" },
  { label: "Pricing", href: "/pricing" },
  { label: "FAQ", href: "/faq" },
] as const satisfies readonly NavigationItem[];

export const MIRRA_HEADER = {
  brand: "Mirra",
  homeLabel: "Mirra homepage",
  login: {
    label: "Login",
    ariaLabel: "Log in to Mirra",
    // Mirra's own auth route — the standalone site pointed at the ChatGPT
    // starter template's sign-in, which does not exist in this app.
    href: "/auth/login",
  },
  demo: {
    label: "Join",
    href: "/join",
  },
} as const;

export const MIRRA_HERO = {
  title: [
    ["Realistic", "Virtual Try On"],
    ["for your", "Shopify store"],
  ],
  audience: "For fashion brands on Shopify.",
  support:
    "Mirra adds a Try it on button to your product pages, so shoppers see the fit on their own body before they buy.",
  join: "Join with your store",
  demo: "See it working",
} as const;

export const MIRRA_STEPS = [
  {
    title: "Measurements become a body.",
    body: "Your shopper enters their height, chest, waist and hips. Mirra builds a 3D twin with those proportions.",
  },
  {
    title: "Your garment becomes a pattern.",
    body: "Front, back and sleeves are cut as real panels, in millimetres, just like a pattern cutter would.",
  },
  {
    title: "Physics does the fitting.",
    body: "Your garment is sewn around their twin and the cloth settles. The fit is calculated, not guessed.",
  },
] as const;

export const MIRRA_FEATURES: readonly FeatureContent[] = [
  {
    title: "One button on your product page.",
    body: "It opens the piece in the Mirra studio, on your shopper’s own avatar and in their size.",
    scene: "button",
    alt: "A Try it on button beside the sizes, and the T-shirt worn by an avatar",
  },
  {
    title: "Your Shopify catalogue, synced.",
    body: "Products, variants and stock come straight from Shopify. Mirra reads them and never writes to your store.",
    scene: "catalogue",
    alt: "Six garments from a Shopify catalogue, each marked as synced",
  },
  {
    title: "No app. Nothing to download.",
    body: "The studio runs in your shopper’s own browser, on a phone or a laptop.",
    scene: "phone",
    alt: "The Mirra studio open in a phone browser",
  },
  {
    title: "Your store stays yours.",
    body: "Your try-on page has its own address and shows only your garments. You choose which ones are live.",
    scene: "publication",
    alt: "A brand’s own try-on address and a list of which garments shoppers can see",
  },
  {
    title: "A fitting room in 7 days.",
    body: "Connect Shopify, run the first sync and work through a short launch checklist with our team.",
    scene: "launch",
    alt: "The eight steps of the Mirra launch checklist, all complete",
  },
];

export const MIRRA_OUTCOMES = [
  {
    title: "Fewer returns to pay for",
    body: "A wrong size gets caught on the product page, before shipping and restocking.",
    photo: {
      photo: "/mirra/photos/returns.webp",
      alt: "A blue jacket hanging out of a returned parcel in a stockroom",
      marks: [{ label: "Returned", box: [40.1, 36.9, 18.9, 42.8] }],
    },
  },
  {
    title: "One size per order, not two",
    body: "Shoppers who can see the fit don’t need to buy two sizes and send one back.",
    photo: {
      photo: "/mirra/photos/two-sizes.webp",
      alt: "The same blue jacket in two sizes on a rail, above an opened parcel",
      marks: [
        { label: "M?", box: [21.5, 18.3, 25.3, 43.9] },
        { label: "L?", box: [56.2, 18.3, 26.6, 48.6] },
      ],
    },
  },
  {
    title: "More finished checkouts",
    body: "Doubt about fit is settled before it turns into an abandoned cart.",
    photo: {
      photo: "/mirra/photos/one-parcel.webp",
      alt: "One folded blue jacket in an opened parcel",
      marks: [{ label: "Kept", box: [34.2, 24, 44.5, 57.9] }],
    },
  },
] as const;

export const MIRRA_FOOTER_CTA = {
  headline: "Bring the fitting room to your Shopify store.",
  body: "Apply for early access with your brand. It takes about 2 minutes, and we reply by email.",
  action: "Join with your store",
} as const;

export const MIRRA_FOOTER_COLUMNS = [
  {
    title: "Company",
    links: [
      { label: "Why Mirra", href: "#why-mirra" },
      { label: "Contact", href: "/join" },
    ],
  },
  {
    title: "Product",
    links: [
      { label: "How it works", href: "#how-it-works" },
      { label: "Virtual try-on", href: "#mirra-in-action" },
      { label: "Shopify integration", href: "#product" },
      { label: "Security", href: "/security" },
      { label: "FAQ", href: "/faq" },
    ],
  },
  {
    title: "For Shopify brands",
    links: [
      { label: "Join", href: "/join" },
      { label: "See Mirra in action", href: "#mirra-in-action" },
      { label: "Implementation", href: "#product" },
      { label: "Partner with us", href: "/join" },
    ],
  },
] as const satisfies readonly FooterLinkColumn[];

export const MIRRA_FOOTER_LEGAL = {
  copyright: "© 2026 Mirra",
  links: [
    { label: "Terms", href: "/terms" },
    { label: "Privacy", href: "/privacy" },
    { label: "Data & security", href: "/security" },
  ],
  brand: {
    wordmark: "Mirra",
  },
} as const;

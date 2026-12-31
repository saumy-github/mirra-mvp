import { QueryClient } from "@tanstack/react-query";
import type {
  AvatarProfile,
  GarmentCategory,
  ProductListPage,
  PublicProduct,
  SignatureLook,
} from "@/integrations/mirra-api/types";
import type { HangerEntry, OutfitLayer } from "@/lib/hanger";

/**
 * Sample data for the studio on the homepage. The avatar and the cut of the garments come from
 * Mirra's own CLO recording. The other colours, the stripes and the print are applied to stills of
 * it, and names and prices are placeholders.
 */

type Colour = { id: string; name: string; swatch: string };

const BONE = "#f3eee4";
const colour = (id: string, name: string, swatch: string): Colour => ({ id, name, swatch });

const bars = (base: string, line: string) =>
  `repeating-linear-gradient(${base} 0 5px, ${line} 5px 8px)`;

const COLOURS: Record<string, readonly Colour[]> = {
  "t-shirt": [
    colour("cobalt", "Cobalt", "#2f6bf0"),
    colour("bone", "Bone", BONE),
    colour("black", "Black", "#2b2d33"),
    colour("brick", "Brick", "#d8432f"),
    colour("rose", "Rose", "#eeb0bb"),
  ],
  "striped-t-shirt": [
    colour("navy", "Bone and navy", bars(BONE, "#1d2f66")),
    colour("red", "Bone and red", bars(BONE, "#cc3327")),
    colour("midnight", "Navy and bone", bars("#243765", BONE)),
  ],
  "logo-t-shirt": [colour("bone", "Bone", BONE), colour("black", "Black", "#2b2d33")],
  trousers: [
    colour("stone", "Stone", "#d9cdb8"),
    colour("black", "Black", "#2b2d33"),
    colour("navy", "Navy", "#2a3a63"),
    colour("olive", "Olive", "#5b6b4e"),
  ],
};

/** The colour each garment shows in the rail. The T-shirt matches the one the avatar wears. */
const RAIL_COLOUR: Record<string, string> = {
  "t-shirt": "black",
  "striped-t-shirt": "red",
  "logo-t-shirt": "bone",
  trousers: "olive",
};

const garment = (
  id: string,
  name: string,
  category: string,
  garmentCategory: GarmentCategory,
  price: number,
  description: string,
): PublicProduct => ({
  publicProductId: id,
  name,
  subtitle: null,
  category,
  garmentCategory,
  description,
  materialAndCare: null,
  manufacturingInfo: null,
  fitInfo: null,
  taxNote: null,
  price,
  currency: "USD",
  thumbnailUrl: `/mirra/avatar/${id}-${RAIL_COLOUR[id]}.webp`,
  publicationStatus: "published",
  tryOnEligible: true,
  sizeChart: null,
  variants: COLOURS[id].map((colour) => ({
    publicVariantId: `${id}-${colour.id}`,
    colorName: colour.name,
    colorSwatch: colour.swatch,
    size: "M",
    price,
    currency: "USD",
    inStock: true,
    tryOnEligible: true,
    garmentAssetUrl: null,
    assetStatus: "ready" as const,
  })),
});

export const PRODUCTS: readonly PublicProduct[] = [
  garment("t-shirt", "Boxy T-shirt", "Tops", "top", 48, "A boxy T-shirt with dropped shoulders."),
  garment(
    "striped-t-shirt",
    "Striped T-shirt",
    "Tops",
    "top",
    56,
    "The boxy T-shirt with stripes below a plain yoke.",
  ),
  garment(
    "logo-t-shirt",
    "Logo T-shirt",
    "Tops",
    "top",
    52,
    "The boxy T-shirt with a chest print.",
  ),
  garment("trousers", "Wide trousers", "Bottoms", "bottom", 92, "Full-length, wide-leg trousers."),
];

/** One garment in one colour. */
type Piece = { product: string; colour: string };

/** What the avatar wears in the recording. */
export const WORN = {
  top: { product: "t-shirt", colour: "black" },
  bottom: { product: "trousers", colour: "black" },
};

export const RECENT: readonly Piece[] = [
  WORN.top,
  { product: "striped-t-shirt", colour: "navy" },
  { product: "t-shirt", colour: "cobalt" },
  WORN.bottom,
  { product: "logo-t-shirt", colour: "bone" },
];

const productOf = (piece: Piece) =>
  PRODUCTS.find((item) => item.publicProductId === piece.product) ?? PRODUCTS[0];
export const colourName = (piece: Piece) =>
  COLOURS[piece.product].find((item) => item.id === piece.colour)?.name ?? "";
export const pieceId = (piece: Piece) => `${piece.product}-${piece.colour}`;

const pictureOf = (piece: Piece) => `/mirra/avatar/${pieceId(piece)}.webp`;

export const AVATAR: AvatarProfile = {
  avatarProfileId: "sample",
  avatarLabel: "7F3A",
  version: 1,
  engineVersion: "clo-avatar",
  createdAt: "",
  updatedAt: "",
  previewAssetUrl: "/mirra/avatar/face.webp",
  measurements: [],
  unitsPreference: "metric",
};

export const layerOf = (piece: Piece): OutfitLayer => {
  const product = productOf(piece);
  return {
    category: product.garmentCategory,
    productPublicId: piece.product,
    variantPublicId: pieceId(piece),
    assetUrl: pictureOf(piece),
    thumbnailUrl: pictureOf(piece),
    name: product.name,
    price: product.price,
    size: "M",
    locked: false,
  };
};

export const recentOf = (piece: Piece): HangerEntry => ({
  id: pieceId(piece),
  productPublicId: piece.product,
  variantPublicId: pieceId(piece),
  size: "M",
  layers: {},
  avatarProfileVersion: 1,
  tryOnSessionId: "sample",
  renderId: pieceId(piece),
  renderedAssetUrl: null,
  thumbnailUrl: pictureOf(piece),
  productName: `${productOf(piece).name}, ${colourName(piece)}`,
  generatedAt: "",
  engineVersion: "clo-vto",
  status: "cached",
});

const look = (id: string, name: string): SignatureLook => ({
  lookId: id,
  name,
  isDefault: false,
  avatarProfileVersion: 1,
  thumbnailUrl: `/mirra/avatar/look-${id}.webp`,
  layers: [],
  createdAt: "",
  updatedAt: "",
});

export const LOOKS: SignatureLook[] = [
  look("cobalt", "Cobalt"),
  look("harbour", "Harbour"),
  look("brick", "Brick"),
];

/** The garment rail reads its pieces from a query cache. This one is already full, so it never calls the API. */
export function createSampleCatalogue() {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
  });
  const categories = [...new Set(PRODUCTS.map((product) => product.category))];
  for (const category of ["all", ...categories]) {
    const items = PRODUCTS.filter((item) => category === "all" || item.category === category);
    const page: ProductListPage = { items, categories, nextCursor: null, total: items.length };
    client.setQueryDefaults(["rail", category, "0"], { queryFn: () => page });
    client.setQueryData(["rail", category, "0"], page, { updatedAt: Date.now() + 864e5 });
  }
  return client;
}

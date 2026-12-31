type Part = readonly [name: string, x: number, y: number];

export type Garment = {
  name: string;
  photo: string;
  /** Places worth naming, as fractions of the photo. */
  parts: readonly Part[];
};

/** In the order of the tiles in /mirra/garments/maps.png. */
export const GARMENTS: readonly Garment[] = [
  {
    name: "Denim jacket",
    photo: "/mirra/garments/denim-jacket.webp",
    parts: [
      ["Collar", 0.5, 0.2],
      ["Shoulder", 0.2, 0.31],
      ["Pocket", 0.64, 0.43],
      ["Cuff", 0.18, 0.85],
      ["Hem", 0.5, 0.78],
    ],
  },
  {
    name: "Wool coat",
    photo: "/mirra/garments/red-coat.webp",
    parts: [
      ["Lapel", 0.4, 0.25],
      ["Shoulder", 0.68, 0.2],
      ["Button", 0.43, 0.47],
      ["Cuff", 0.26, 0.56],
      ["Hem", 0.55, 0.91],
    ],
  },
  {
    name: "Satin skirt",
    photo: "/mirra/garments/satin-skirt.webp",
    parts: [
      ["Waist", 0.5, 0.13],
      ["Drape", 0.4, 0.5],
      ["Side seam", 0.68, 0.45],
      ["Hem", 0.5, 0.88],
    ],
  },
  {
    name: "Twill blazer",
    photo: "/mirra/garments/charcoal-blazer.webp",
    parts: [
      ["Lapel", 0.4, 0.34],
      ["Shoulder", 0.78, 0.27],
      ["Pocket", 0.31, 0.67],
      ["Cuff", 0.84, 0.82],
      ["Hem", 0.37, 0.88],
    ],
  },
  {
    name: "Lambswool knit",
    photo: "/mirra/garments/cobalt-knit.webp",
    parts: [
      ["Neck", 0.5, 0.21],
      ["Shoulder", 0.74, 0.27],
      ["Rib", 0.5, 0.81],
      ["Cuff", 0.18, 0.85],
    ],
  },
  {
    name: "Overcoat",
    photo: "/mirra/garments/black-overcoat.webp",
    parts: [
      ["Lapel", 0.42, 0.26],
      ["Shoulder", 0.3, 0.19],
      ["Button", 0.5, 0.51],
      ["Cuff", 0.74, 0.6],
      ["Hem", 0.5, 0.93],
    ],
  },
];

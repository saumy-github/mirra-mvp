/**
 * Mirra brand artwork as vectors, redrawn from the original PNG exports so it
 * stays sharp at any size. `public/brand/*.svg` holds the same shapes as files.
 */

export type MirraLogoVariant = "dark" | "light";

export const MIRRA_MARK_VIEWBOX = "0 0 88.51 103.8";
export const MIRRA_MARK_PATH =
  "M44.26 58.95C42.33 31.93 28.32 15.5 0 0V68.66C8.15 91.38 23.53 103.8 44.26 103.8C64.98 103.8 80.36 91.38 88.51 68.66V0C60.19 15.5 46.18 31.93 44.26 58.95Z";

export const MIRRA_WORDMARK_VIEWBOX = "180 -1539 4700 1565";
/** One path per letter, so each can be animated on its own. */
export const MIRRA_WORDMARK_PATHS = [
  "M180 0V-1490H450L817 -550Q830 -517 846 -468Q863 -418 882 -360Q900 -302 917 -244Q934 -187 947 -138H905Q919 -184 936 -240Q953 -297 972 -356Q990 -414 1007 -465Q1024 -516 1037 -550L1399 -1490H1670V0H1483V-851Q1483 -897 1484 -956Q1484 -1015 1486 -1080Q1487 -1145 1488 -1212Q1490 -1279 1491 -1342H1507Q1486 -1273 1462 -1202Q1439 -1130 1416 -1064Q1394 -997 1374 -942Q1354 -887 1340 -851L1007 0H842L504 -851Q490 -886 471 -940Q452 -993 430 -1058Q407 -1124 383 -1196Q359 -1269 334 -1342H352Q354 -1286 356 -1221Q357 -1156 358 -1090Q359 -1023 360 -962Q361 -900 361 -851V0Z",
  "M2008 0V-1118H2188V0ZM2099 -1301Q2048 -1301 2011 -1336Q1974 -1371 1974 -1420Q1974 -1470 2011 -1504Q2048 -1539 2099 -1539Q2151 -1539 2188 -1504Q2225 -1470 2225 -1420Q2225 -1371 2188 -1336Q2151 -1301 2099 -1301Z",
  "M2504 0V-1118H2678V-946H2690Q2721 -1031 2800 -1082Q2880 -1134 2980 -1134Q3000 -1134 3028 -1133Q3055 -1132 3071 -1131V-950Q3063 -952 3031 -956Q2999 -960 2963 -960Q2883 -960 2820 -926Q2756 -893 2720 -834Q2684 -776 2684 -700V0Z",
  "M3275 0V-1118H3449V-946H3461Q3492 -1031 3572 -1082Q3651 -1134 3751 -1134Q3771 -1134 3798 -1133Q3826 -1132 3842 -1131V-950Q3834 -952 3802 -956Q3770 -960 3734 -960Q3654 -960 3590 -926Q3527 -893 3491 -834Q3455 -776 3455 -700V0Z",
  "M4359 26Q4253 26 4166 -14Q4080 -54 4029 -131Q3978 -208 3978 -318Q3978 -414 4016 -474Q4054 -534 4118 -568Q4181 -603 4258 -620Q4335 -637 4413 -647Q4513 -660 4576 -667Q4639 -674 4670 -691Q4700 -708 4700 -749V-755Q4700 -825 4674 -874Q4648 -922 4596 -948Q4544 -974 4466 -974Q4386 -974 4329 -949Q4272 -924 4236 -886Q4201 -849 4183 -810L4010 -867Q4053 -969 4126 -1026Q4199 -1084 4287 -1108Q4375 -1132 4461 -1132Q4517 -1132 4588 -1118Q4660 -1105 4726 -1065Q4793 -1025 4836 -946Q4880 -868 4880 -737V0H4703V-152H4691Q4672 -113 4630 -72Q4588 -30 4521 -2Q4454 26 4359 26ZM4390 -133Q4490 -133 4559 -172Q4628 -211 4664 -274Q4700 -336 4700 -404V-559Q4689 -546 4652 -536Q4615 -525 4568 -517Q4520 -509 4476 -504Q4431 -498 4405 -495Q4340 -487 4284 -468Q4227 -448 4193 -410Q4159 -373 4159 -309Q4159 -251 4189 -212Q4219 -173 4271 -153Q4323 -133 4390 -133Z",
] as const;

const LOGO_COLORS: Record<MirraLogoVariant, { tile: string; mark: string; word: string }> = {
  /** Dark mark on a light tile, for light surfaces. */
  dark: { tile: "#f7f5f0", mark: "#000", word: "#000" },
  /** Light mark on a dark tile, for dark surfaces. */
  light: { tile: "#050203", mark: "#f7f5f0", word: "#f7f5f0" },
};

type LogoProps = {
  alt?: string;
  className?: string;
  variant?: MirraLogoVariant;
};

function MarkTile({ variant }: { variant: MirraLogoVariant }) {
  return (
    <>
      <rect width="181" height="181" rx="54" fill={LOGO_COLORS[variant].tile} />
      <path
        d={MIRRA_MARK_PATH}
        transform="translate(46.79 38.54)"
        fill={LOGO_COLORS[variant].mark}
      />
    </>
  );
}

function labelProps(alt: string) {
  return alt ? { role: "img", "aria-label": alt } : { "aria-hidden": true };
}

export function MirraMark({
  alt = "",
  className = "",
  size = 30,
  variant = "dark",
}: LogoProps & {
  size?: number;
  /** Kept for compatibility with the previous drawn mark. */
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 181 181"
      width={size}
      height={size}
      className={`shrink-0 ${className}`.trim()}
      {...labelProps(alt)}
    >
      <MarkTile variant={variant} />
    </svg>
  );
}

export function MirraLogo({
  alt = "Mirra",
  className = "",
  height = 40,
  variant = "dark",
}: LogoProps & { height?: number }) {
  return (
    <svg
      viewBox="0 0 400 181"
      width={Math.round((height * 400) / 181)}
      height={height}
      className={`block max-w-full ${className}`.trim()}
      {...labelProps(alt)}
    >
      <MarkTile variant={variant} />
      <g transform="translate(203 121.9) scale(0.0415) translate(-180 0)">
        {MIRRA_WORDMARK_PATHS.map((path) => (
          <path d={path} key={path} fill={LOGO_COLORS[variant].word} />
        ))}
      </g>
    </svg>
  );
}

/** Compatibility alias for older call sites; new brand placements use MirraLogo. */
export function MirraWordmark({ className = "" }: { className?: string }) {
  return <MirraLogo className={className} height={34} />;
}

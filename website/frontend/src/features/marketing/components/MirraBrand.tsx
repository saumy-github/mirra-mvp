import {
  MIRRA_MARK_PATH,
  MIRRA_MARK_VIEWBOX,
  MIRRA_WORDMARK_PATHS,
  MIRRA_WORDMARK_VIEWBOX,
} from "@/components/ui/logo";

/** Untiled lockup in the current text colour. */
export function MirraBrand() {
  return (
    <span className="brand" aria-hidden="true">
      <svg viewBox={MIRRA_MARK_VIEWBOX}>
        <path d={MIRRA_MARK_PATH} />
      </svg>
      <svg viewBox={MIRRA_WORDMARK_VIEWBOX}>
        {MIRRA_WORDMARK_PATHS.map((path) => (
          <path d={path} key={path} />
        ))}
      </svg>
    </span>
  );
}

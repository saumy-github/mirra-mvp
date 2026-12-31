import { Link, useLocation } from "react-router-dom";
import { MIRRA_FOOTER_COLUMNS, MIRRA_FOOTER_CTA, MIRRA_FOOTER_LEGAL } from "../content";
import { GarmentStage } from "../field/GarmentStage";
import { MirraBrand } from "./MirraBrand";
import { PixelEdge } from "./PixelEdge";

function footerHref(href: string) {
  return href.startsWith("#") ? `/${href}` : href;
}

export function SiteFooter() {
  const { pathname } = useLocation();

  return (
    <>
      {!/^\/(join|auth|business)(\/|$)/.test(pathname) && (
        <>
          <PixelEdge blue="below" />
          <section className="closing" id="book-a-demo" data-ground="blue">
            <GarmentStage start={3} center={0.72} />
            <div className="closing__copy">
              <h2>{MIRRA_FOOTER_CTA.headline}</h2>
              <p>{MIRRA_FOOTER_CTA.body}</p>
              <Link className="button" to="/join">
                {MIRRA_FOOTER_CTA.action}
              </Link>
            </div>
          </section>
          <PixelEdge blue="above" />
        </>
      )}
      <footer className="footer" id="footer">
        <div className="footer__directory">
          <div className="footer__about">
            <MirraBrand />
            <p>Virtual try-on for Shopify stores, built on real garment patterns and physics.</p>
          </div>
          {MIRRA_FOOTER_COLUMNS.map((column) => (
            <nav aria-label={`${column.title} links`} key={column.title}>
              <h2>{column.title}</h2>
              {column.links.map((link) => (
                <Link to={footerHref(link.href)} key={link.label}>
                  {link.label}
                </Link>
              ))}
            </nav>
          ))}
        </div>
        <div className="footer__end">
          <span>{MIRRA_FOOTER_LEGAL.copyright}</span>
          {MIRRA_FOOTER_LEGAL.links.map((link) => (
            <Link to={link.href} key={link.label}>
              {link.label}
            </Link>
          ))}
        </div>
      </footer>
    </>
  );
}

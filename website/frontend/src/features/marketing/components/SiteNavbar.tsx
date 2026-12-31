import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { LOGIN_OPEN } from "@/config/login-open";
import { useAccount, useAuthMutations } from "@/hooks/use-shopper";
import { MIRRA_HEADER, MIRRA_NAVIGATION } from "../content";
import { MirraBrand } from "./MirraBrand";

type MirraViewer = {
  displayName: string;
  email: string;
};

function viewerInitials(viewer: MirraViewer) {
  const source = viewer.displayName.includes("@") ? viewer.email.split("@")[0] : viewer.displayName;
  const words = source
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);

  return (
    words
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase())
      .join("") || "M"
  );
}

function isCurrentDestination(pathname: string, href: string) {
  if (href.startsWith("/#")) return false;
  return pathname === href;
}

export function SiteNavbar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [onBlue, setOnBlue] = useState(pathname === "/");
  const toggleRef = useRef<HTMLButtonElement>(null);

  const { continueAsGuest } = useAuthMutations();
  const { data: account } = useAccount();
  const viewer: MirraViewer | null =
    account && !account.isGuest ? { displayName: account.displayName, email: account.email } : null;

  const accountHref = viewer ? "/profile" : MIRRA_HEADER.login.href;
  const accountLabel = viewer
    ? `Signed in as ${viewer.displayName}. Go to your profile`
    : MIRRA_HEADER.login.ariaLabel;

  const handleQuickAccess = async () => {
    try {
      setMenuOpen(false);
      await continueAsGuest.mutateAsync();
      navigate("/studio");
    } catch {
      navigate("/auth/login");
    }
  };

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setMenuOpen(false));

    return () => window.cancelAnimationFrame(raf);
  }, [pathname]);

  useEffect(() => {
    const closeForNavigation = () => setMenuOpen(false);

    window.addEventListener("mirra:navigation-start", closeForNavigation);
    return () => window.removeEventListener("mirra:navigation-start", closeForNavigation);
  }, []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !menuOpen) return;
      setMenuOpen(false);
      toggleRef.current?.focus();
    };

    document.body.classList.toggle("menu-open", menuOpen);
    document.body.style.overflow = menuOpen ? "hidden" : previousOverflow;
    document.addEventListener("keydown", closeOnEscape);
    window.dispatchEvent(new CustomEvent("mirra:menu-state", { detail: { open: menuOpen } }));

    return () => {
      document.body.classList.remove("menu-open");
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
      if (menuOpen) {
        window.dispatchEvent(new CustomEvent("mirra:menu-state", { detail: { open: false } }));
      }
    };
  }, [menuOpen]);

  // The bar takes the colour of the section behind it.
  useEffect(() => {
    const update = () => {
      setScrolled(window.scrollY > 24);
      const middle = 32;
      setOnBlue(
        Array.from(document.querySelectorAll('[data-ground="blue"]')).some((section) => {
          const box = section.getBoundingClientRect();
          return box.top <= middle && box.bottom > middle;
        }),
      );
    };
    update();
    // The old page is still there for a moment after a link is followed.
    const settled = window.setTimeout(update, 450);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      window.clearTimeout(settled);
      window.removeEventListener("scroll", update);
    };
  }, [pathname]);

  return (
    <header
      className="nav"
      data-on={onBlue && !menuOpen ? "blue" : "page"}
      data-open={menuOpen}
      data-scrolled={scrolled}
    >
      <div className="nav__bar">
        <Link
          className="nav__brand"
          to="/"
          aria-label={MIRRA_HEADER.homeLabel}
          onClick={() => setMenuOpen(false)}
        >
          <MirraBrand />
        </Link>

        <nav className="nav__links" aria-label="Main navigation">
          {MIRRA_NAVIGATION.map((item) => (
            <Link
              to={item.href}
              key={item.label}
              aria-current={isCurrentDestination(pathname, item.href) ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="nav__actions">
          <Link className="nav__account" to={accountHref} aria-label={accountLabel}>
            {viewer ? (
              <>
                <span className="nav__avatar" aria-hidden="true">
                  {viewerInitials(viewer)}
                </span>
                Profile
              </>
            ) : (
              MIRRA_HEADER.login.label
            )}
          </Link>
          <Link className="button button--small" to={MIRRA_HEADER.demo.href}>
            {MIRRA_HEADER.demo.label}
          </Link>
          <button
            ref={toggleRef}
            className="nav__toggle"
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-controls="mobile-navigation"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
          >
            <span aria-hidden="true" />
            <span aria-hidden="true" />
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {menuOpen && (
          <motion.div
            id="mobile-navigation"
            className="nav__sheet"
            initial={reducedMotion ? { opacity: 0 } : { clipPath: "inset(0 0 100% 0)" }}
            animate={reducedMotion ? { opacity: 1 } : { clipPath: "inset(0 0 0% 0)" }}
            exit={reducedMotion ? { opacity: 0 } : { clipPath: "inset(0 0 100% 0)" }}
            transition={{ duration: reducedMotion ? 0.15 : 0.5, ease: [0.22, 1, 0.36, 1] }}
          >
            <nav aria-label="Mobile navigation">
              {MIRRA_NAVIGATION.map((item) => (
                <Link
                  to={item.href}
                  key={item.label}
                  aria-current={isCurrentDestination(pathname, item.href) ? "page" : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  {item.label}
                </Link>
              ))}
              <Link to={MIRRA_HEADER.demo.href} onClick={() => setMenuOpen(false)}>
                {MIRRA_HEADER.demo.label}
              </Link>
            </nav>
            <div className="nav__sheet-actions">
              <Link to={accountHref} aria-label={accountLabel} onClick={() => setMenuOpen(false)}>
                {viewer ? viewer.displayName : MIRRA_HEADER.login.label}
              </Link>
              {/* TEMPORARY: no guest access while login is closed. See config/login-open.ts. */}
              {LOGIN_OPEN && !viewer && (
                <button
                  type="button"
                  onClick={handleQuickAccess}
                  disabled={continueAsGuest.isPending}
                >
                  {continueAsGuest.isPending ? "Opening…" : "Try the studio as a guest"}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

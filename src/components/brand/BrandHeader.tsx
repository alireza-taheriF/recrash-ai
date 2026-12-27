"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, Menu, Moon, Sun, X } from "lucide-react";
import { BRAND_NAV_ITEMS } from "./types";

export interface BrandHeaderProps {
  currentPage: string;
  light: boolean;
  onToggleTheme: () => void;
  iconSrc?: string;
}

export function BrandHeader({
  currentPage,
  light,
  onToggleTheme,
  iconSrc = "/icons/recrash-mark.svg",
}: BrandHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const isHome = !currentPage;

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  return (
    <header className="rc-brand-header">
      <nav aria-label="Primary navigation">
        <a className="brand" href="/">
          <img src={iconSrc} width={36} height={36} alt="" aria-hidden="true" />
          ReCrash <em>AI</em>
        </a>
        <div
          id="rc-primary-nav-links"
          className={menuOpen ? "links open" : "links"}
        >
          {BRAND_NAV_ITEMS.map((item) => {
            const active = item.route === "" ? isHome : item.route === currentPage;
            return (
              <a
                key={item.label}
                className={active ? "active" : ""}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </a>
            );
          })}
        </div>
        <button
          type="button"
          title="Theme"
          aria-label={light ? "Switch to dark theme" : "Switch to light theme"}
          aria-pressed={light}
          onClick={onToggleTheme}
        >
          {light ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
        </button>
        <a
          className="btn nav"
          href="/workspace"
          aria-current={currentPage === "workspace" ? "page" : undefined}
        >
          Workspace <ArrowUpRight aria-hidden="true" />
        </a>
        <button
          type="button"
          className="mobile"
          title="Menu"
          aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={menuOpen}
          aria-controls="rc-primary-nav-links"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </button>
      </nav>
    </header>
  );
}

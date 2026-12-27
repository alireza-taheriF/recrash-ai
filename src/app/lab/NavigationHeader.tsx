"use client";
import { ArrowUpRight, Menu, Moon, Sun } from "lucide-react";

const NAV_ITEMS = [
  "Overview",
  "Examples",
  "Validation",
  "Methodology",
  "Research",
  "About",
] as const;

export function NavigationHeader({
  page,
  home,
  light,
  menuOpen,
  onToggleTheme,
  onToggleMenu,
}: {
  page: string;
  home: boolean;
  light: boolean;
  menuOpen: boolean;
  onToggleTheme: () => void;
  onToggleMenu: () => void;
}) {
  return (
    <header>
      <nav>
        <a className="brand" href="/">
          <img src="/icon.svg" width="36" alt="" />
          ReCrash <em>AI</em>
        </a>
        <div className={menuOpen ? "links open" : "links"}>
          {NAV_ITEMS.map((label, i) => (
            <a
              className={
                (i ? label.toLowerCase() === page : home) ? "active" : ""
              }
              key={label}
              href={i ? "/" + label.toLowerCase() : "/"}
            >
              {label}
            </a>
          ))}
        </div>
        <button title="Theme" onClick={onToggleTheme}>
          {light ? <Moon /> : <Sun />}
        </button>
        <a className="btn nav" href="/workspace">
          Workspace <ArrowUpRight />
        </a>
        <button className="mobile" title="Menu" onClick={onToggleMenu}>
          <Menu />
        </button>
      </nav>
    </header>
  );
}

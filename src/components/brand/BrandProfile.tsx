"use client";
import { RESEARCHER_PROFILE } from "./types";

export function BrandProfile() {
  return (
    <article className="rc-brand-profile" aria-label="Independent research profile">
      <h2>Independent research</h2>
      <p>
        {RESEARCHER_PROFILE.summary} The project explores affordable,
        transparent analysis with locally processed footage.{" "}
        {RESEARCHER_PROFILE.tagline}
      </p>
    </article>
  );
}

export function BrandFooter() {
  return (
    <footer className="rc-brand-footer">
      <span>
        Research prototype. Results require independent verification.
      </span>
      <span className="rc-brand-footer-links">
        <a href="/documentation">Documentation</a>
        <a href="/privacy">Privacy</a>
      </span>
    </footer>
  );
}

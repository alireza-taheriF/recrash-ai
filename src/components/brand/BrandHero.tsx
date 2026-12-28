"use client";
import { ChevronRight, Play, Upload } from "lucide-react";

export interface BrandHeroProps {
  versionLabel?: string;
}

export function BrandHero({ versionLabel = "V1.0" }: BrandHeroProps) {
  return (
    <div className="hero rc-brand-hero">
      <span className="pill">
        <i aria-hidden="true" />
        Research Prototype <b aria-hidden="true" /> {versionLabel}
      </span>
      <h1>
        From ordinary footage
        <br />
        <em>to spatial reconstruction.</em>
      </h1>
      <p>
        Analyze vehicle motion, reconstruct collision scenarios and examine
        <br className="wide" /> the uncertainty behind every estimate.
      </p>
      <div className="actions">
        <a className="btn primary" href="/demo">
          <Play fill="currentColor" aria-hidden="true" />
          Launch Interactive Demo
        </a>
        <a className="btn" href="/workspace?import">
          <Upload aria-hidden="true" />
          Analyze Your Video
        </a>
        <a className="more" href="/validation">
          Explore Validation <ChevronRight aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

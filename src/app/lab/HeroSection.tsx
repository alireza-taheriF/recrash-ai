"use client";
import { ChevronRight, Play, Upload } from "lucide-react";

export function HeroSection() {
  return (
    <div className="hero">
      <span className="pill">
        <i />
        Research Prototype <b /> V1.0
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
          <Play fill="currentColor" />
          Launch Interactive Demo
        </a>
        <a className="btn" href="/workspace?import">
          <Upload />
          Analyze Your Video
        </a>
        <a className="more" href="/validation">
          Explore Validation <ChevronRight />
        </a>
      </div>
    </div>
  );
}

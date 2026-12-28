"use client";

import {
  DEFENSIBLE_CONTRIBUTIONS,
  METHODOLOGY_EQUATIONS,
  RESEARCH_LIMITATIONS,
} from "./equations";
import { InteractiveDiagrams } from "./InteractiveDiagrams";
import { AUTHOR_AFFILIATION, VERIFIED_REFERENCES } from "./references";

export interface MethodologyViewProps {
  /** Optional heading label override (e.g. "Methodology", "Research", "About"). */
  sectionTitle?: string;
  /** Whether to render the interactive SVG diagrams (default true). */
  showDiagrams?: boolean;
}

export function MethodologyView({
  sectionTitle = "Methodology & scientific scope",
  showDiagrams = true,
}: MethodologyViewProps) {
  return (
    <section aria-label={sectionTitle}>
      <h1>{sectionTitle}</h1>

      <article aria-labelledby="equations-heading">
        <h2 id="equations-heading">Mathematical formulations</h2>
        <p>
          Every stage preserves explicit timestamps in seconds from media
          origin, explicit units (pixels or calibrated road-plane meters), and
          provenance separating observations from estimates and counterfactuals.
        </p>
        {METHODOLOGY_EQUATIONS.map((eq) => (
          <div key={eq.id} style={{ marginBottom: "18px" }}>
            <h3>
              {eq.step} — {eq.title}
            </h3>
            <p>
              <code>{eq.formulaText}</code>
            </p>
            <ul>
              {eq.variables.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
            <p>
              <strong>Units &amp; frame:</strong> {eq.unitsAndFrame}{" "}
              <strong>Provenance:</strong> {eq.provenance}{" "}
              (<code>{eq.codeModule}</code>)
            </p>
          </div>
        ))}
      </article>

      {showDiagrams && (
        <article aria-labelledby="diagrams-heading">
          <h2 id="diagrams-heading">Interactive diagnostic diagrams</h2>
          <p>
            Each diagram below runs the same TypeScript math modules used in the
            workspace (<code>calibrate</code>, <code>path</code>, and{" "}
            <code>stop</code>) with no pre-baked curves.
          </p>
          <InteractiveDiagrams />
        </article>
      )}

      <article aria-labelledby="limits-heading">
        <h2 id="limits-heading">Research limitations &amp; non-claims</h2>
        <ul>
          {RESEARCH_LIMITATIONS.map((limit) => (
            <li key={limit.id}>
              <strong>{limit.category}:</strong> {limit.statement}
            </li>
          ))}
        </ul>
        <p>
          Inspect{" "}
          <a href="/validation">synthetic validation</a> for measured
          development errors across all six encoded scenes.
        </p>
      </article>

      <article aria-labelledby="contributions-heading">
        <h2 id="contributions-heading">Defensible research contributions</h2>
        <ul>
          {DEFENSIBLE_CONTRIBUTIONS.map((item) => (
            <li key={item.id}>
              <strong>{item.title}:</strong> {item.detail}
            </li>
          ))}
        </ul>
      </article>

      <article aria-labelledby="references-heading">
        <h2 id="references-heading">Verified references</h2>
        <ol>
          {VERIFIED_REFERENCES.map((ref) => (
            <li key={ref.id}>
              {ref.authors} ({ref.year}). <em>{ref.title}</em>. {ref.venue}.{" "}
              <a href={ref.url} target="_blank" rel="noreferrer">
                {ref.identifier}
              </a>{" "}
              — {ref.relevance}
            </li>
          ))}
        </ol>
      </article>

      <article aria-labelledby="author-heading">
        <h2 id="author-heading">Independent research &amp; affiliation</h2>
        <p>{AUTHOR_AFFILIATION.summary}</p>
        <p>
          Research prototype. Results require independent verification.
        </p>
      </article>
    </section>
  );
}

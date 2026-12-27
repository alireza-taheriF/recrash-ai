import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AUTHOR_AFFILIATION,
  DEFENSIBLE_CONTRIBUTIONS,
  METHODOLOGY_EQUATIONS,
  RESEARCH_LIMITATIONS,
  VERIFIED_REFERENCES,
  evaluateDerivativeWindowDemo,
  evaluateReferenceSpreadDemo,
} from "../../../src/components/methodology";

const readRepoFile = (rel: string) =>
  readFileSync(resolve(process.cwd(), rel), "utf8");

describe("Agent 13 · Methodology, interactive diagrams, and academic materials", () => {
  it("provides complete mathematical formulations, limitations, contributions, and verified references", () => {
    expect(METHODOLOGY_EQUATIONS.length).toBeGreaterThanOrEqual(6);
    for (const eq of METHODOLOGY_EQUATIONS) {
      expect(eq.formulaText.length).toBeGreaterThan(10);
      expect(eq.latex.length).toBeGreaterThan(10);
      expect(eq.variables.length).toBeGreaterThanOrEqual(2);
      expect(eq.unitsAndFrame.length).toBeGreaterThan(10);
      expect(eq.provenance.length).toBeGreaterThan(10);
    }

    expect(RESEARCH_LIMITATIONS.length).toBeGreaterThanOrEqual(5);
    expect(DEFENSIBLE_CONTRIBUTIONS.length).toBeGreaterThanOrEqual(4);

    expect(VERIFIED_REFERENCES.length).toBeGreaterThanOrEqual(6);
    for (const ref of VERIFIED_REFERENCES) {
      expect(ref.url).toMatch(/^https:\/\/(doi\.org\/10\.|arxiv\.org\/abs\/)/);
      expect(ref.year).toBeGreaterThanOrEqual(1955);
      expect(ref.authors.length).toBeGreaterThan(3);
    }

    expect(AUTHOR_AFFILIATION.name).toBe("Alireza Taheri");
    expect(AUTHOR_AFFILIATION.institution).toBe(
      "Shahrood University of Technology",
    );
  });

  it("computes real calibration extrapolation sensitivity and derivative window trade-offs", () => {
    // Compact reference hull (2 m half-span) extrapolated to 12 m should have much larger shift than distributed hull (10 m half-span)
    const compact = evaluateReferenceSpreadDemo(2, 12);
    const distributed = evaluateReferenceSpreadDemo(10, 12);
    expect(compact.insideHull).toBe(false);
    expect(compact.radialShiftM).toBeGreaterThan(distributed.radialShiftM);
    expect(Number.isFinite(compact.condition)).toBe(true);

    // Wide derivative window should reduce speed MAE under pixel noise compared to short window
    const shortWin = evaluateDerivativeWindowDemo(2.0, false);
    const wideWin = evaluateDerivativeWindowDemo(2.0, true);
    expect(shortWin.pairs.length).toBeGreaterThan(10);
    expect(wideWin.maeSpeed).toBeLessThan(shortWin.maeSpeed);
  });

  it("keeps PAPER.md, Meeting.md, Outreach.md, and proposal.py consistent with verified metrics and affiliations", () => {
    const paper = readRepoFile("research/PAPER.md");
    const meeting = readRepoFile("docs/Meeting.md");
    const outreach = readRepoFile("docs/Outreach.md");
    const proposalPy = readRepoFile("research/proposal.py");

    // Accurate author affiliation everywhere
    for (const doc of [paper, meeting, outreach, proposalPy]) {
      expect(doc).toContain("Alireza Taheri");
      expect(doc).toContain("Shahrood University of Technology");
    }

    // Verified development metrics match VALIDATION.md (no fabricated numbers)
    for (const doc of [paper, meeting, proposalPy]) {
      expect(doc).toContain("0.377");
      expect(doc).toContain("0.610");
      expect(doc).toContain("0.554");
      expect(doc).toContain("0.806");
      expect(doc).toContain("118");
      expect(doc).toContain("122");
    }

    // Verified DOIs in PAPER.md
    expect(paper).toContain("10.1109/34.601246");
    expect(paper).toContain("10.1017/CBO9780511811685");
    expect(paper).toContain("2107.08430");
    expect(paper).toContain("10.1002/nav.3800020109");
    expect(paper).toContain("10.1109/ICIP.2016.7533003");
    expect(paper).toContain("10.59161/JCGM101-2008");

    // Outreach drafts must be explicitly marked unsent and contain accurate faculty affiliations
    expect(outreach).toMatch(/UNSENT/i);
    expect(outreach).toMatch(/Never send automatically/i);
    expect(outreach).toContain("Professor Ayman Habib");
    expect(outreach).toContain("Purdue University");
    expect(outreach).toContain("Professor Darcy Bullock");
    expect(outreach).toContain("Professor Srinivas Akella");
    expect(outreach).toContain("University of North Carolina at Charlotte");
  });
});

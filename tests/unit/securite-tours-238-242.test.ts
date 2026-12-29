/** Audit 360°, chantier 06, tours 238 à 242 : dates des pannes et aperçu des affiches. Données fictives. */
import { describe, expect, it } from "vitest";
import { shortNote } from "@/lib/admin/safety";
import { issueLine, lastDate } from "@/lib/maintenance/rules";
import { postingLine, type PostingModel } from "@/lib/compliance/postings";

const day = (d: Date) => d.toISOString().slice(0, 10);
const issue = { status: "ouvert", retired: false, reportedAt: new Date("2026-12-01T10:00:00Z"), resolvedAt: null };
const resolvedAt = new Date("2026-12-22T10:00:00Z");

describe("ligne d'une panne (C06-438)", () => {
  it("donne à une panne réparée la date de sa réparation", () => {
    expect(issueLine({ ...issue, status: "resolu", resolvedAt }, day)).toBe("Réparée le 2026-12-22");
    // Un équipement retiré après sa réparation garde sa réparation.
    expect(issueLine({ ...issue, status: "resolu", retired: true, resolvedAt }, day)).toBe("Réparée le 2026-12-22");
    expect(issueLine({ ...issue, status: "resolu" }, day)).toBe("Réparée");
  });
  it("dit que la date des autres est celle du signalement", () => {
    expect(issueLine(issue, day)).toBe("Signalée le 2026-12-01");
    expect(issueLine({ ...issue, status: "en_cours" }, day, "Personne fictive")).toBe(
      "Prise en charge par Personne fictive · signalée le 2026-12-01",
    );
    expect(issueLine({ ...issue, status: "en_cours" }, day)).toBe("Prise en charge · signalée le 2026-12-01");
    expect(issueLine({ ...issue, retired: true }, day)).toBe("Équipement retiré · signalée le 2026-12-01");
  });
  it("classe une panne réparée à sa réparation", () => {
    expect(lastDate({ ...issue, status: "resolu", resolvedAt })).toBe(resolvedAt.getTime());
    expect(lastDate(issue)).toBe(issue.reportedAt.getTime());
  });
});

it("sépare les numéros d'urgence écrits sur plusieurs lignes (C06-441)", () => {
  const model = { fields: [{ key: "n", label: "Numéros" }], body: ["En cas d'urgence :", "{n}"] };
  expect(postingLine(model as unknown as PostingModel, { n: "SAMU : 15\nPolice secours : 17\n\n Pompiers : 18" })).toBe(
    "En cas d'urgence : · SAMU : 15 · Police secours : 17 · Pompiers : 18",
  );
});

it("raccourcit une très longue observation, et seulement elle (C06-443)", () => {
  expect(shortNote("Joint usé")).toBe("Joint usé");
  const long = "mot ".repeat(500).trim();
  const cut = shortNote(long);
  expect(cut.length).toBeLessThanOrEqual(241);
  expect(cut.endsWith("mot…")).toBe(true);
  expect(shortNote("a".repeat(400))).toBe(`${"a".repeat(240)}…`);
  // À peine trop longue : la couper ne ferait rien gagner.
  expect(shortNote("a".repeat(270))).toBe("a".repeat(270));
});

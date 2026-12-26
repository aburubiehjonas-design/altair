import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pieceAction } from "@/lib/administratif/piece-action";

/** Audit 360°, chantier 06, tour 57 : un bouton n'est proposé qu'à la personne qui peut s'en servir (C06-176, C06-177). */
const all = { deposit: true, postings: true };
const none = { deposit: false, postings: false };
const doc = { source: "document", href: "/administratif/documents?piece=gaz#deposer", docs: [] as unknown[] };

describe("bouton d'une pièce de contrôle", () => {
  it("avec le droit : déposer, renouveler, dater ou préparer", () => {
    expect(pieceAction(doc, all)).toBe("Déposer");
    expect(pieceAction({ ...doc, docs: [1] }, all)).toBe("Renouveler");
    expect(pieceAction({ ...doc, docs: [1], undated: "id" }, all)).toBe("Dater");
    expect(pieceAction({ ...doc, source: "affichage" }, all)).toBe("Préparer");
  });

  it("sans le droit : rien pour une pièce qui manque, « Ouvrir » pour ce qui existe", () => {
    expect(pieceAction(doc, none)).toBeNull();
    expect(pieceAction({ ...doc, docs: [1] }, none)).toBe("Ouvrir");
    expect(pieceAction({ ...doc, source: "affichage" }, none)).toBe("Ouvrir");
    expect(pieceAction({ ...doc, href: "/administratif/securite?e=1" }, none)).toBe("Ouvrir");
  });

  it("registre de sécurité jamais commencé : on ouvre le registre, aucun PDF n'est demandé (C06-179)", () => {
    expect(pieceAction({ ...doc, href: "/administratif/securite?e=1#noter" }, all)).toBe("Ouvrir");
  });

  it("la tuile « Pannes et entretien » demande l'accès aux pannes", () => {
    const page = readFileSync("src/app/(app)/administratif/page.tsx", "utf8");
    expect(page).toMatch(
      /hasPermission\(s\.ctx, "maintenance\.view"\)\s*\?\s*\[\s*\{\s*href: `\/administratif\/pannes/,
    );
  });
});

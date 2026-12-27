import { describe, expect, it } from "vitest";
import { pieceAction, reportToDeposit } from "@/lib/administratif/piece-action";
import { lirePage } from "../lire-page";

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

  it("contrôle noté à la main : le registre propose d'en déposer le rapport, au bon endroit (C06-181)", () => {
    const line = { kind: "controle", topic: "gaz", state: "ok", last: { source: "saisie", documentId: null } };
    expect(reportToDeposit(line)).toBe("gaz");
    expect(reportToDeposit({ ...line, topic: "extincteurs" })).toBe("ext");
    // Rapport déjà là, contrôle à refaire, exercice d'évacuation ou contrôle sans pièce : rien à déposer.
    expect(reportToDeposit({ ...line, last: { source: "document", documentId: "d" } })).toBeNull();
    expect(reportToDeposit({ ...line, last: { source: "saisie", documentId: "d" } })).toBeNull();
    expect(reportToDeposit({ ...line, state: "expired" })).toBeNull();
    expect(reportToDeposit({ ...line, state: "never", last: null })).toBeNull();
    expect(reportToDeposit({ ...line, kind: "exercice_incendie", topic: "evacuation" })).toBeNull();
    expect(reportToDeposit({ ...line, topic: "eclairage_securite" })).toBeNull();
  });

  it("registre de sécurité jamais commencé : on ouvre le registre, aucun PDF n'est demandé (C06-179)", () => {
    expect(pieceAction({ ...doc, href: "/administratif/securite?e=1#noter" }, all)).toBe("Ouvrir");
  });

  it("la tuile « Pannes et entretien » demande l'accès aux pannes", () => {
    const page = lirePage("src/app/(app)/administratif/page.tsx");
    expect(page).toContain('repairs={hasPermission(s.ctx, "maintenance.view")}');
    expect(page).toMatch(/\.\.\.\(repairs\s*\?\s*\[\s*\{\s*href: `\/administratif\/pannes/);
  });
});

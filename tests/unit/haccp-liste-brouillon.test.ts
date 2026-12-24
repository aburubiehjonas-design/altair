import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CHECKLIST_DRAFT_MAX_AGE_MS,
  checklistDraftFromForm,
  checklistDraftKey,
  readChecklistDraft,
} from "@/lib/haccp/checklist-draft";

/** Appli HACCP, tour 11 : une liste de contrôle interrompue garde ses réponses. */
const T0 = Date.UTC(2026, 11, 24, 7, 0);
const POINTS = ["Sols propres", "Poubelles vidées"];
const saisie = (o: Record<string, string>) => {
  const f = new FormData();
  f.set("clientRef", "ref-1");
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return checklistDraftFromForm(f, POINTS, T0);
};

describe("Brouillon d'une liste de contrôle", () => {
  it("garde réponses, explications, commentaire et identifiant d'envoi", () => {
    const raw = saisie({ "r:0": "oui", "r:1": "non", "c:1": "Sacs changés", comment: "Service calme" });
    expect(readChecklistDraft(raw, T0 + 60_000, POINTS)).toEqual({
      at: T0,
      ref: "ref-1",
      answers: ["oui", "non"],
      notes: ["", "Sacs changés"],
      comment: "Service calme",
    });
  });

  it("rien de coché : aucun brouillon", () => {
    expect(saisie({ "r:0": "", "r:1": "", comment: " " })).toBeNull();
  });

  it("3 heures au plus", () => {
    const raw = saisie({ "r:0": "oui" });
    expect(readChecklistDraft(raw, T0 + CHECKLIST_DRAFT_MAX_AGE_MS, POINTS)).not.toBeNull();
    expect(readChecklistDraft(raw, T0 + CHECKLIST_DRAFT_MAX_AGE_MS + 1, POINTS)).toBeNull();
    expect(readChecklistDraft(raw, T0 - 3_600_000, POINTS)).toBeNull();
  });

  it("points modifiés entre-temps : chaque réponse suit son point, jamais la mauvaise question ; contenu abîmé ignoré", () => {
    const raw = saisie({ "r:0": "oui" })!;
    const lu = (items: string[], r = raw) => readChecklistDraft(r, T0, items);
    expect(lu(["Poubelles vidées", "Sols propres"])).toMatchObject({ answers: ["", "oui"], modifiee: true });
    expect(lu(["Frigos fermés", ...POINTS])).toMatchObject({ answers: ["", "oui", ""], notes: ["", "", ""] });
    expect(lu(["Sols lavés et secs", "Poubelles vidées"])).toBeNull();
    expect(lu(POINTS)).not.toHaveProperty("modifiee");
    // Le même texte deux fois au lieu d'une : impossible de savoir lequel avait été coché.
    expect(lu(["Sols propres", "Sols propres", "Poubelles vidées"])).toBeNull();
    expect(readChecklistDraft(raw.slice(0, 30), T0, POINTS)).toBeNull();
    expect(readChecklistDraft(raw.replace('"oui"', '"peut-être"'), T0, POINTS)).toBeNull();
    expect(checklistDraftKey("a", "t")).not.toBe(checklistDraftKey("b", "t"));
  });

  it("effacé de l'appareil à la déconnexion, comme les autres brouillons", () => {
    expect(readFileSync("src/lib/pwa/effacer-copies.ts", "utf8")).toContain("CHECKLIST_DRAFT_PREFIX]");
    expect(readFileSync("src/components/pwa/offline-planning.tsx", "utf8")).toContain("effacerCopies();");
  });
});

describe("historiques des listes et des réceptions", () => {
  it.each(["checklists", "receptions"])("%s : les liens se touchent au doigt (44 px)", (page) => {
    const src = readFileSync(`src/app/(app)/haccp/${page}/page.tsx`, "utf8");
    expect(src.match(/pointer-coarse:min-h-11/g)).toHaveLength(2);
  });
});

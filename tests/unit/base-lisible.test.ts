import { describe, expect, it } from "vitest";
import { CHANNEL, CHANNEL_SHORT, shortCell, shortId, typeFr } from "@/app/(app)/plateforme/base-de-donnees/format";
import { sameEvent } from "@/app/(app)/plateforme/base-de-donnees/event-list";
import { previewCell } from "@/lib/platform/db-catalog";
import { adminSections } from "@/app/(app)/plateforme/nav";
import { screenName } from "@/lib/platform/screen-names";
import { codesOfWords } from "@/lib/compliance/journal-labels";

/** Tour 42 (C14-140, C14-141) : la base se lit en mots, sans jargon PostgreSQL ni codes du journal. */
describe("Base de données lisible", () => {
  it("types de colonne en clair, type d'ALTAIR = choix dans une liste", () => {
    expect(typeFr("timestamp with time zone")).toBe("Date et heure");
    expect(typeFr("numeric(12,2)")).toBe("Nombre exact");
    expect(typeFr("character varying(200)")).toBe("Texte");
    expect(typeFr("audit_source")).toBe("Choix dans une liste");
  });
  it("identifiant raccourci, tout le reste inchangé", () => {
    expect(shortCell("a29febb1-e2be-47f8-b1e5-3d2719229908")).toBe("a29febb1…");
    // Un nom de table au journal n'est pas un identifiant : « billing_invoices » s'affichait « billing_ » (C14-167).
    expect(shortId("a29febb1-e2be-47f8-b1e5-3d2719229908")).toBe("a29febb1");
    expect(shortId("billing_invoices")).toBe("billing_invoices");
    expect(shortCell("25/12/2026 12:17")).toBe("25/12/2026 12:17");
  });
  it("chaque canal a son libellé court", () => {
    expect(Object.keys(CHANNEL_SHORT).sort()).toEqual(Object.keys(CHANNEL).sort());
  });
  it("mots français → codes, sans accent ni majuscule ; rien pour une recherche vide", () => {
    expect(codesOfWords("SALARIE").subjects).toContain("employee");
    expect(codesOfWords("  ")).toEqual({ actions: [], subjects: [] });
  });
  it("aperçu : heure lue en UTC montrée à l'heure de Paris, comme partout (C14-142)", () => {
    const at = (v: string) => previewCell("users", "created_at", v, "timestamp with time zone");
    expect(at("2026-12-24 17:51:00.949+00")).toMatch(/24\/12\/2026.*18.51/);
    expect(at("2026-07-14 22:30:00+00")).toMatch(/15\/07\/2026.*0?0.30/);
  });
  it("deux gestes ne se regroupent que s'ils sont identiques", () => {
    const e = { action: "auth.login", entityId: "a", at: new Date(), who: "Gérant", org: "Test", source: "web" };
    expect(sameEvent(e, { ...e, at: new Date(0) })).toBe(true);
    expect(sameEvent(e, { ...e, entityId: "b" })).toBe(false);
    expect(sameEvent(e, { ...e, who: null })).toBe(false);
  });
  it("Vitesse réelle : l'écran porte le nom écrit dans ALTAIR, jamais un nom inventé", () => {
    expect(screenName("/login")).toBe("Connexion");
    expect(screenName("/haccp/thermometres")).toBe("Thermomètres");
    expect(screenName("/plateforme/groupes/:id")).toBe("Admin ALTAIR : Groupes d'établissements, une fiche");
    expect(screenName("/inconnu/ici")).toBeNull();
    const pages = adminSections(true).flatMap((x) => x.groups.flatMap((g) => g.pages.map((p) => p.href)));
    expect(pages.filter((href) => !screenName(href))).toEqual([]);
  });
  it("aperçu des mesures : le code d'une carte de fidélité n'est jamais montré (C14-137)", () => {
    expect(previewCell("client_measures", "route", "/carte/AB12CD34EF", "text")).toBe("[texte]");
  });
});

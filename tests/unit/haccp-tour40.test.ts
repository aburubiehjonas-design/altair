/** Tour 40 : le registre de décongélation ne crie « à jeter » que pour les produits encore à vérifier (C01-274). */
import { describe, expect, it } from "vitest";
import { badgeEtiquette, etatDecongelation, urgentsDAbord } from "@/lib/haccp/etat-etiquette";

const l = (id: string, dlc: string, cancelledAt: Date | null = null) => ({ id, dlc, cancelledAt });
const today = "2026-12-25";

describe("registre de décongélation (C01-274)", () => {
  it("« à jeter » depuis le dernier jour ouvert seulement, puis « Date passée »", () => {
    expect(etatDecongelation(l("a", "2026-12-24"), today, "2026-12-24")).toBe("a-jeter");
    expect(etatDecongelation(l("a", "2026-12-23"), today, "2026-12-24")).toBe("passee");
    // Fermé du 23 au 24 : ce qui a expiré le 22, dernier jour ouvert, reste à jeter.
    expect(etatDecongelation(l("a", "2026-12-22"), today, "2026-12-22")).toBe("a-jeter");
    expect(etatDecongelation(l("a", today), today, "2026-12-24")).toBe("dernier-jour");
    expect(etatDecongelation(l("a", "2026-12-26"), today, "2026-12-24")).toBe("demain");
    expect(etatDecongelation(l("a", "2026-12-28"), today, "2026-12-24")).toBe("en-cours");
    expect(etatDecongelation(l("a", "2026-12-24", new Date()), today, "2026-12-24")).toBe("annulee");
  });

  it("les produits à jeter sont en tête, le reste garde l'ordre du registre", () => {
    const rows = [
      l("1", "2026-12-28"),
      l("2", today),
      l("3", "2026-12-10"),
      l("4", "2026-12-24"),
      l("5", "2026-12-26"),
    ];
    expect(urgentsDAbord(rows, today, "2026-12-24").map((r) => r.id)).toEqual(["4", "2", "1", "3", "5"]);
  });
});

describe("produit noté fini ou jeté (appli HACCP, tour 167)", () => {
  const jete = { ...l("4", "2026-12-24"), sortie: "jete" as const };
  it("il ne crie plus « à jeter » et ne remonte plus en tête", () => {
    expect(etatDecongelation(jete, today, "2026-12-24")).toBe("jete");
    expect(etatDecongelation({ ...jete, cancelledAt: new Date() }, today, "2026-12-24")).toBe("annulee");
    expect(urgentsDAbord([l("1", "2026-12-28"), jete], today, "2026-12-24").map((r) => r.id)).toEqual(["1", "4"]);
    expect(badgeEtiquette({ ...jete, kind: "production", originalDateKind: null }, today, "2026-12-24")).toEqual({
      t: "Jeté",
      tone: "neutral",
    });
  });
});

describe("badge de date des étiquettes imprimées (C01-275)", () => {
  const e = (kind: string, dlc: string, originalDateKind: string | null = null) =>
    badgeEtiquette({ kind, dlc, originalDateKind, cancelledAt: null }, today, "2026-12-24");

  it("un plat témoin gardé assez longtemps n'est pas un produit périmé", () => {
    expect(e("temoin", "2026-12-24")).toEqual({ t: "Garde terminée", tone: "neutral" });
    expect(e("temoin", today)).toBeNull();
  });

  it("rouge pour ce qui est encore à vérifier, gris ensuite, rien pour un entamé à DDM", () => {
    expect(e("production", "2026-12-24")).toEqual({ t: "DLC dépassée", tone: "danger" });
    expect(e("production", "2026-12-20")).toEqual({ t: "Date passée", tone: "neutral" });
    expect(e("ouverture", "2026-12-24", "ddm")).toBeNull();
    expect(e("production", "2026-12-26")).toBeNull();
  });
});

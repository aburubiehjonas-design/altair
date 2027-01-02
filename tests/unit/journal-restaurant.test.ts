import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { valeurLisible } from "@/lib/compliance/journal-valeurs";
import { auditEstablishment, FICHES_DU_RESTAURANT } from "@/lib/services/core/audit";

// C07-309 : une ligne du journal sans restaurant échappe au filtre et au responsable d'un seul site.
const appels = (src: string): string[] => {
  const out: string[] = [];
  for (let i = src.indexOf("writeAudit("); i >= 0; i = src.indexOf("writeAudit(", i + 1)) {
    let j = i + 10;
    for (let d = 0; ; j++) {
      if (src[j] === "(") d++;
      if (src[j] === ")" && --d === 0) break;
    }
    out.push(src.slice(i, j + 1));
  }
  return out;
};

describe("Journal › restaurant de chaque réglage", () => {
  it("une fiche tenue par restaurant donne son restaurant", () => {
    const id = "5873aabb-a4d9-42a5-9d53-c8dcae9fa331";
    for (const entityType of FICHES_DU_RESTAURANT) expect(auditEstablishment({ entityType, entityId: id })).toBe(id);
    expect(auditEstablishment({ entityType: "integration", entityId: id })).toBeNull();
  });

  it("une fermeture se lit en une phrase", () => {
    const f = { from: "2027-08-02", to: "2027-08-15", label: "Congés" };
    expect(valeurLisible("closures", [f, { from: "2027-03-01", to: "2027-03-01", label: null }])).toBe(
      "du 02/08/2027 au 15/08/2027 (Congés), le 01/03/2027",
    );
    expect(valeurLisible("x", { from: "2027-08-02", to: "2027-08-15", total: 3 })).not.toContain("du 02");
  });

  it("toute écriture dont la fiche est un restaurant le dit", () => {
    const oublis: string[] = [];
    for (const f of execSync("git grep -l 'writeAudit(' -- src/lib/services").toString().trim().split("\n"))
      for (const a of appels(readFileSync(f, "utf8"))) {
        if (!/entityId: [^\n]*(?:[eE]stablishmentId|\best\.id)\b/.test(a)) continue;
        const type = /entityType: ([^\n]*)/.exec(a)?.[1] ?? "";
        const connu = type.includes('"establishment"') || FICHES_DU_RESTAURANT.some((t) => type.includes(`"${t}"`));
        // Donné à part, ou présent dans « après » (première clé de l'objet).
        if (!connu && !/^\s*establishmentId[:,]|after: \{ establishmentId/m.test(a)) oublis.push(`${f} ${type}`);
      }
    expect(oublis).toEqual([]);
  });
});

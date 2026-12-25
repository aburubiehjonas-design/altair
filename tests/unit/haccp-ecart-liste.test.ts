/** Contre-audit CA01-02 : l'écart d'une liste avec beaucoup de « Non » reste lisible et mène à la liste. */
import { describe, expect, it } from "vitest";
import { correctiveSourceHref, refusedPointsText } from "@/lib/haccp/automation";

describe("écart ouvert par une liste de contrôle", () => {
  it("un seul point : le texte saisi, sans répéter le point", () => {
    expect(refusedPointsText([{ label: "Sol propre", comment: "Sol relavé après service" }])).toBe(
      "Sol relavé après service",
    );
  });
  it("vingt points : aucun coupé au milieu, le reste est compté, et tout tient dans le registre", () => {
    const points = Array.from({ length: 20 }, (_, i) => ({ label: `Point ${i + 1}`, comment: "x".repeat(90) }));
    const t = refusedPointsText(points);
    const reste = Number(/ ; et (\d+) autres points dans la liste$/.exec(t)?.[1]);
    expect(t.match(/Point \d+ : x{90}/g)).toHaveLength(20 - reste);
    const detail = `Action immédiate indiquée : ${t}. À clôturer par un responsable après vérification.`;
    expect(detail.length).toBeLessThan(1000);
  });
  it("lien vers la page de l'enregistrement, quand elle existe", () => {
    expect(correctiveSourceHref("liste_controle", "abc")).toBe("/haccp/checklists/resultats/abc");
    expect(correctiveSourceHref("refroidissement", "abc")).toBe("/haccp/refroidissement/abc");
    expect(correctiveSourceHref("huile", "abc")).toBeNull();
    expect(correctiveSourceHref("liste_controle", null)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { regrouper, type LigneJournal } from "@/app/(app)/administration/journal/regroupement";

const ligne = (id: number, x: Partial<LigneJournal & { jour: string }> = {}) => ({
  id,
  jour: "lundi",
  action: "stock.settings_saved",
  label: "Réglages du stock",
  summary: "Réglages du stock",
  reason: null,
  userId: "u1",
  who: "Camille",
  entityId: "e1",
  entityName: null,
  establishmentId: "r1",
  source: "web",
  ...x,
});
const ids = (rows: ReturnType<typeof ligne>[]) =>
  regrouper(rows, (r) => r.jour).map((g) => [g.r, ...g.suite].map((r) => r.id));

describe("Journal : lignes répétées regroupées (audit 360° C07-167)", () => {
  it("réunit les lignes voisines identiques, sans en perdre une", () => {
    expect(ids([ligne(1), ligne(2), ligne(3, { entityId: "e2" }), ligne(4)])).toEqual([[1, 2], [3], [4]]);
  });
  it("sépare les jours, les personnes, les motifs et ce qui a changé", () => {
    const autres = [{ jour: "mardi" }, { userId: "u2" }, { reason: "Erreur" }, { summary: "Modifié : seuil" }];
    for (const x of autres) expect(ids([ligne(1), ligne(2, x)])).toEqual([[1], [2]]);
  });
  it("montre l'alerte de nouvel appareil en premier, jamais cachée par une connexion ordinaire", () => {
    const c = { label: "Connexion", summary: "Connexion" };
    expect(
      ids([
        ligne(1, { ...c, action: "auth.login" }),
        ligne(2, { action: "auth.new_device" }),
        ligne(3, { ...c, action: "auth.login" }),
      ]),
    ).toEqual([[2, 1, 3]]);
  });
});

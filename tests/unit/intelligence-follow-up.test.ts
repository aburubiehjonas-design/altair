import { describe, expect, it } from "vitest";
import { dismissRecoSchema, recoDomain, splitRecommendations, type FollowAction } from "@/lib/intelligence/follow-up";
import type { Recommendation } from "@/lib/intelligence/rules";

const reco = (id: string): Recommendation => ({
  id,
  domain: recoDomain(id)!,
  severity: "conseil",
  title: id,
  finding: "",
  action: "",
  impact: null,
  hypotheses: [],
  confidence: "moyenne",
  sources: [],
  href: "/",
  establishment: null,
});
const act = (
  sourceKey: string,
  status: FollowAction["status"],
  createdAt: string,
  decidedAt: string | null = null,
): FollowAction => ({ sourceKey, actionId: `a-${sourceKey}-${createdAt}`, status, createdAt, decidedAt });
const TODAY = "2026-11-30";

describe("Suivi des recommandations", () => {
  it("identifiant : domaine reconnu, sinon refus", () => {
    expect(recoDomain("achats.hausse.123")).toBe("achats");
    expect(recoDomain("ventes.baisse.e1.2026-11-20")).toBe("ventes");
    expect(recoDomain("carte.prix.burger maison")).toBe("carte");
    expect(recoDomain("autre.x")).toBeNull();
    expect(recoDomain("carte.prix.<script>")).toBeNull();
  });

  it("saisie : raison d'au moins 3 caractères, durée 7, 30 ou 90 jours", () => {
    expect(
      dismissRecoSchema.parse({ recoId: "carte.prix.burger", title: "t", reason: " Prix ok ", days: "90" }),
    ).toMatchObject({ reason: "Prix ok", days: 90 });
    expect(
      dismissRecoSchema.safeParse({ recoId: "carte.prix.burger", title: "t", reason: "ok", days: "30" }).success,
    ).toBe(false);
    expect(
      dismissRecoSchema.safeParse({ recoId: "carte.prix.burger", title: "t", reason: "raison", days: "15" }).success,
    ).toBe(false);
  });

  it("répartit actives, traitées récemment et ignorées", () => {
    const items = ["achats.hausse.a", "achats.offre.b", "carte.prix.c", "carte.retirer.d", "budget.rythme.e"].map(reco);
    const r = splitRecommendations(
      items,
      [
        act("achats.hausse.a", "sent", "2026-11-20T10:00:00Z", "2026-11-20T10:05:00Z"), // traitée il y a 10 jours : masquée
        act("achats.offre.b", "pending", "2026-11-29T10:00:00Z"), // en attente : reste active avec son lien
        act("carte.prix.c", "applied", "2026-09-01T10:00:00Z", "2026-09-01T10:00:00Z"), // traitée il y a plus de 30 jours : revient
        act("carte.retirer.d", "done_manual", "2026-11-01T10:00:00Z", "2026-11-01T10:00:00Z"),
        act("carte.retirer.d", "discarded", "2026-11-25T10:00:00Z", "2026-11-25T10:00:00Z"), // la plus récente compte : écartée → active
      ],
      [
        {
          recoId: "budget.rythme.e",
          title: "Rythme",
          reason: "Mois atypique",
          until: "2026-12-07",
          by: null,
          createdAt: "2026-11-30T09:00:00Z",
        },
        {
          recoId: "achats.offre.zz",
          title: "Ancienne",
          reason: "Déjà négocié",
          until: "2026-12-30",
          by: "Jonas",
          createdAt: "2026-11-01T09:00:00Z",
        },
        {
          recoId: "carte.prix.c",
          title: "Échue",
          reason: "Fin",
          until: TODAY,
          by: null,
          createdAt: "2026-11-01T09:00:00Z",
        }, // échéance atteinte : ignorée plus
      ],
      TODAY,
    );
    expect(r.active.map((x) => x.id)).toEqual(["achats.offre.b", "carte.prix.c", "carte.retirer.d"]);
    expect(r.active[0]!.follow).toMatchObject({ status: "pending" });
    expect(r.active[1]!.follow).toBeUndefined();
    expect(r.active[2]!.follow).toBeUndefined();
    expect(r.treated.map((x) => [x.id, x.follow.status])).toEqual([["achats.hausse.a", "sent"]]);
    expect(r.ignored.map((x) => [x.recoId, x.reco?.id ?? null])).toEqual([
      ["budget.rythme.e", "budget.rythme.e"],
      ["achats.offre.zz", null],
    ]);
  });
});

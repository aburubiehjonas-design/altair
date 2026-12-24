import { describe, expect, it } from "vitest";
import { fromOpenGaps } from "@/lib/home/todo";
import { fromMarketingWaiting, fromThermometers } from "@/lib/home/todo-waiting";

const now = new Date("2026-12-24T10:00:00Z");
const old = new Date("2026-11-01T10:00:00Z");
const place = { id: "e1", name: null };

describe("accueil « À faire » : ce que les modules annonçaient déjà (tour 23)", () => {
  it("thermomètre faux : urgent ; à vérifier : cette semaine ; ajouté aujourd'hui ou à jour : rien", () => {
    const r = fromThermometers(
      [
        { name: "Sonde 1", status: "non_fiable", createdAt: old },
        { name: "Sonde 2", status: "a_verifier", createdAt: old },
        { name: "Laser", status: "a_verifier", createdAt: old },
        { name: "Neuf", status: "a_verifier", createdAt: new Date("2026-12-24T08:00:00Z") },
        { name: "Bon", status: "a_jour", createdAt: old },
      ],
      now,
      place,
    );
    expect(r.map((x) => [x.title, x.level, x.detail])).toEqual([
      ["Thermomètre à recaler ou à remplacer", "urgent", "Sonde 1 · les relevés faits avec ne sont pas fiables"],
      ["2 thermomètres à vérifier", "semaine", "Sonde 2, Laser · eau glacée, 3 minutes"],
    ]);
    expect(r[0]!.href).toBe("/haccp/thermometres?e=e1");
    expect(fromThermometers([], now, place)).toEqual([]);
  });

  it("marketing : une ligne par sorte, le lien ouvre ce qui attend", () => {
    const r = fromMarketingWaiting(
      {
        failed: { count: 1, href: "/reseaux-sociaux/p9" },
        toApprove: [{ id: "p1" }, { id: "p2" }],
        groups: 1,
        broken: 2,
      },
      { id: "e1", name: "Café fictif" },
    );
    expect(r.map((x) => [x.title, x.level, x.href])).toEqual([
      ["Groupe à valider sous 48 h", "urgent", "/groupes?e=e1"],
      ["2 réponses publiées à corriger", "semaine", "/reputation/reponses?e=e1"],
      ["Publication en échec", "semaine", "/reseaux-sociaux/p9"],
      ["2 publications à valider", "semaine", "/reseaux-sociaux/p1"],
    ]);
    expect(r[0]).toMatchObject({ detail: "à confirmer sur le site du Club · Café fictif", place: "Café fictif" });
    expect(fromMarketingWaiting({ failed: null, toApprove: [], groups: 0, broken: 0 }, place)).toEqual([]);
  });

  it("produit rappelé : le responsable sait que l'équipe a déjà répondu", () => {
    const g = (title: string, proposed: boolean) => ({ source: "rappel_produit", title, proposed });
    const o = { establishmentId: "e1", place: null, manage: true };
    const comte = g("Rappel produit (concerné) : Comté", true);
    expect(fromOpenGaps([comte], o)[0]!.detail).toBe("Comté · réponse de l'équipe à valider");
    expect(fromOpenGaps([comte, g("Rappel produit (concerné) : Brie", false)], o)[0]!.detail).toBe(
      "Comté, Brie · dont 1 réponse à valider",
    );
  });
});

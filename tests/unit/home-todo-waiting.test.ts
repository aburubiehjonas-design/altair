import { describe, expect, it } from "vitest";
import { fromOpenGaps } from "@/lib/home/todo";
import {
  fromMarketingWaiting,
  fromMySignatures,
  fromPriceLists,
  fromRecurringDrafts,
  fromThermometers,
} from "@/lib/home/todo-waiting";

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
        failed: [{ count: 1, href: "/reseaux-sociaux/p9", network: null }],
        toApprove: [{ id: "p1" }, { id: "p2" }],
        groups: 1,
        broken: 2,
        stuckNews: [{ id: "n1" }],
        xhs: 1,
      },
      { id: "e1", name: "Café fictif" },
    );
    expect(r.map((x) => [x.title, x.level, x.href])).toEqual([
      ["Groupe à valider sous 48 h", "urgent", "/groupes?e=e1"],
      ["2 réponses publiées à corriger", "semaine", "/reputation/reponses?e=e1"],
      ["Publication en échec", "semaine", "/reseaux-sociaux/p9"],
      ["Actualité Google non partie", "semaine", "/reputation/actualites/n1"],
      ["2 publications à valider", "semaine", "/reseaux-sociaux/p1"],
      ["Publication Xiaohongshu à valider", "semaine", "/xiaohongshu?e=e1"],
    ]);
    // Clients sans réponse : avant tout le reste (C04-259).
    const none = { failed: [], toApprove: [], groups: 0, broken: 0, stuckNews: [], xhs: 0 };
    // Clients attendus pendant les congés notés : à prévenir (C08-253).
    const shut = (count: number, firstDay: string | null) =>
      fromMarketingWaiting({ ...none, whileClosed: { count, firstDay, href: "/jour" } }, { id: "e1", name: null }).map(
        (x) => [x.title, x.level, x.detail, x.href],
      );
    expect(shut(0, null)).toEqual([]);
    expect(shut(1, "2027-02-01")).toEqual([
      ["Réservation un jour de fermeture", "urgent", "le 01/02, prévenir le client", "/jour"],
    ]);
    expect(shut(3, "2027-02-01")[0]!.slice(0, 3)).toEqual([
      "3 réservations un jour de fermeture",
      "urgent",
      "le 01/02, prévenir ces clients",
    ]);
    const calls = (bookings: number, ids: string[]) =>
      fromMarketingWaiting(
        { ...none, groups: 1, waiting: { bookings, href: "/jour", requests: ids.map((id) => ({ id })) } },
        { id: "e1", name: null },
      ).map((x) => [x.title, x.level, x.href]);
    expect(calls(1, ["d1"])).toEqual([
      ["Réservation à confirmer", "urgent", "/jour"],
      ["Demande de groupe à rappeler", "urgent", "/groupes?e=e1&demande=d1#demande-d1"],
      ["Groupe à valider sous 48 h", "urgent", "/groupes?e=e1"],
    ]);
    expect(calls(2, ["d1", "d2"]).map((x) => x[0])).toEqual([
      "2 réservations à confirmer",
      "2 demandes de groupe à rappeler",
      "Groupe à valider sous 48 h",
    ]);
    const two = fromMarketingWaiting(
      { failed: [], toApprove: [], groups: 0, broken: 0, stuckNews: [{ id: "n1" }, { id: "n2" }], xhs: 2 },
      place,
    );
    // Actualités Google à valider : elles expirent à leur heure (C04-261).
    const drafts = (...ids: string[]) =>
      fromMarketingWaiting({ ...none, newsToApprove: ids.map((id) => ({ id })) }, place).map((x) => [x.title, x.href]);
    expect(drafts()).toEqual([]);
    expect(drafts("n1")).toEqual([["Actualité Google à valider", "/reputation/actualites/n1"]]);
    expect(drafts("n1", "n2")).toEqual([["2 actualités Google à valider", "/reputation/actualites?e=e1"]]);
    // Retenue à son heure : il reste un jour, et c'est dit (C04-377).
    const delay = (...late: boolean[]) =>
      fromMarketingWaiting({ ...none, newsToApprove: late.map((l, i) => ({ id: `n${i}`, late: l })) }, place)[0]!
        .detail;
    expect(delay(false)).toBe("sans votre accord avant l'heure prévue, rien n'est publié");
    expect(delay(true)).toBe("l'heure prévue est passée : sans votre accord sous 24 h, rien n'est publié");
    expect(delay(true, false)).toBe("heure passée pour 1 : sans votre accord sous 24 h, rien n'est publié");
    // Des échecs sur les deux réseaux : une ligne par page où les corriger (C04-277).
    expect(
      fromMarketingWaiting(
        {
          ...none,
          failed: [
            { count: 2, href: "/instagram", network: "Instagram" },
            { count: 1, href: "/reseaux-sociaux/f1", network: "Facebook" },
          ],
        },
        place,
      ).map((x) => [x.key, x.title]),
    ).toEqual([
      ["marketing-echecs-instagram-e1", "2 publications Instagram en échec"],
      ["marketing-echecs-facebook-e1", "Publication Facebook en échec"],
    ]);
    // Newsletter dont des e-mails ne sont pas partis (C04-276).
    expect(fromMarketingWaiting({ ...none, unsent: [{ id: "c1", unsent: 12 }] }, place)[0]).toMatchObject({
      title: "Newsletter à renvoyer",
      level: "urgent",
      detail: "12 e-mails non partis : possible dans les 7 jours après l'envoi",
      href: "/marketing/c1",
    });
    // Au pluriel, les noms propres gardent leur majuscule (C08-174).
    expect(two.map((x) => x.title)).toEqual([
      "2 actualités Google non parties",
      "2 publications Xiaohongshu à valider",
    ]);
    expect(r[0]).toMatchObject({ detail: "à confirmer sur le site du Club · Café fictif", place: "Café fictif" });
    expect(
      fromMarketingWaiting({ failed: [], toApprove: [], groups: 0, broken: 0, stuckNews: [], xhs: 0 }, place),
    ).toEqual([]);
  });

  it("commande récurrente préparée : urgente si la livraison est pour demain, sinon cette semaine", () => {
    const d = (id: string, expectedDate: string) => ({ id, supplier: "Crèmerie fictive", expectedDate, place: null });
    const r = fromRecurringDrafts([d("a", "2026-12-31"), d("b", "2027-01-01"), d("c", "2027-01-04")], "2026-12-31");
    expect(r.map((x) => [x.level, x.detail])).toEqual([
      ["urgent", "préparée, pas encore commandée · livraison aujourd'hui"],
      ["urgent", "préparée, pas encore commandée · livraison demain"],
      ["semaine", "préparée, pas encore commandée · livraison le 04/01/2027"],
    ]);
    expect(r[0]).toMatchObject({
      title: "Commande récurrente à envoyer : Crèmerie fictive",
      href: "/achats/commandes/a",
    });
  });

  it("mercuriales : seulement celles qui ont des prix en attente et pas encore revues", () => {
    const m = (id: string, n: number, reviewedAt: Date | null = null) => ({
      id,
      supplierName: "Primeur fictif",
      pending: Array.from({ length: n }, () => ({})),
      reviewedAt,
    });
    expect(fromPriceLists([m("vide", 0), m("revue", 4, now)])).toEqual([]);
    expect(fromPriceLists([m("vide", 0), m("r1", 2), m("revue", 4, now)])).toMatchObject([
      {
        title: "Mercuriale reçue à vérifier",
        detail: "Primeur fictif · 2 lignes en attente",
        href: "/achats/mercuriales/recues#r-r1",
      },
    ]);
  });

  it("document à signer par la personne elle-même", () => {
    expect(fromMySignatures([])).toEqual([]);
    expect(fromMySignatures([{ title: "Avenant" }])).toMatchObject([
      { title: "Document à signer pour vous", detail: "Avenant", href: "/mon-planning/documents" },
    ]);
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

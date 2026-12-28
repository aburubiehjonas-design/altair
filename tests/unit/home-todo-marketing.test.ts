import { describe, expect, it } from "vitest";
import { fromMarketingStopped, type MarketingStopped } from "@/lib/home/todo-marketing";

const TODAY = "2026-12-27";
const none: MarketingStopped = {
  pageCut: false,
  bookable: [],
  weekdays: [],
  groupServices: [],
  replies: false,
  posts: null,
  google: null,
  ads: null,
  renewal: null,
  refused: null,
  auto: null,
  xhs: { due: [], held: 0, toConfirm: [], noPhoto: null },
};
const read = (w: Partial<MarketingStopped>, name: string | null = null) =>
  fromMarketingStopped({ ...none, ...w }, TODAY, { id: "e1", name });

describe("accueil « À faire » : marketing arrêté ou ouvert à tort (C08-255, C08-256)", () => {
  it("rien d'arrêté : rien à dire", () => {
    expect(read({})).toEqual([]);
    expect(read({ xhs: null })).toEqual([]);
    expect(read({ pageCut: true })[0]).toMatchObject({ title: "Page de réservation coupée", level: "urgent" });
  });

  it("résumé du mois que plus personne ne reçoit (C08-293)", () => {
    expect(read({ reportLost: true }, "Café fictif")).toMatchObject([
      {
        title: "Résumé marketing du mois : personne ne le reçoit",
        level: "temps",
        detail: "la personne qui le recevait n'a plus accès · Café fictif",
        href: "/marketing-aujourdhui/rapport?e=e1",
      },
    ]);
  });

  it("réservable un jour fermé : urgent dans la semaine, jours habituels nommés", () => {
    const [near] = read({
      bookable: [
        { from: "2026-12-31", to: "2027-01-04" },
        { from: "2027-02-01", to: "2027-02-01" },
      ],
    });
    expect(near).toMatchObject({
      title: "Réservable en ligne un jour de fermeture",
      level: "urgent",
      detail: "du 31/12 au 04/01 et 1 autre période, des clients peuvent encore réserver",
      href: "/reservations-google?e=e1",
    });
    expect(read({ bookable: [{ from: "2027-02-01", to: "2027-02-01" }] })[0]).toMatchObject({
      level: "semaine",
      detail: "le 01/02, des clients peuvent encore réserver",
    });
    expect(read({ weekdays: [1, 7] }, "Café fictif")[0]).toMatchObject({
      level: "semaine",
      detail: "chaque lundi et dimanche, des clients peuvent encore réserver · Café fictif",
      place: "Café fictif",
    });
  });

  it("places d'un groupe, fiche Google fermée, annonces payées, accès Meta", () => {
    const r = read({
      groupServices: [{ day: "2026-12-30" }, { day: "2027-01-20" }],
      google: "definitif",
      ads: { from: "2026-12-27", to: "2027-01-04", now: true },
      renewal: { until: "2027-01-05T23:30:00Z", expired: false, what: "Instagram" },
    });
    expect(r.map((t) => [t.title, t.level, t.detail])).toEqual([
      ["Places d'un groupe encore proposées en ligne", "urgent", "2 services, le premier le 30/12"],
      ["Google affiche « Fermé définitivement »", "urgent", "à rouvrir si ce n'est pas voulu"],
      [
        "Publicité en cours pendant la fermeture",
        "urgent",
        "fermé jusqu'au 04/01, les annonces Meta sont toujours payées",
      ],
      // Minuit passé à Paris : la date de Paris, comme sur la page Connexions.
      ["Accès à Instagram à renouveler", "semaine", "avant le 06/01, sinon plus rien ne se publie"],
    ]);
  });

  it("automatismes en pause et publications Xiaohongshu : le lien ouvre la seule concernée", () => {
    const r = read({
      replies: true,
      posts: "arretees",
      xhs: { due: [{ id: "x1" }], held: 2, toConfirm: [{ id: "x2" }, { id: "x3" }], noPhoto: null },
    });
    expect(r.map((t) => [t.title, t.href])).toEqual([
      ["Réponses automatiques aux avis en pause", "/reputation/reponses?e=e1"],
      ["Actualités Google en pause", "/reputation/actualites/reglages?e=e1"],
      ["Publication Xiaohongshu à publier", "/xiaohongshu/publier/x1"],
      ["2 publications Xiaohongshu jamais validées à temps", "/xiaohongshu?e=e1"],
      ["2 publications Xiaohongshu à confirmer", "/xiaohongshu?e=e1"],
    ]);
  });

  it("publications automatiques qui ne partent plus, photos épuisées, autorisation Facebook refusée (C04-357 à C04-360)", () => {
    const xhs = { due: [], held: 0, toConfirm: [], noPhoto: "epuisees" as const };
    expect(
      read(
        { refused: "publier sur Instagram", auto: { photos: false, href: "/instagram/automatique?e=e1" }, xhs },
        "Café fictif",
      ).map((t) => [t.title, t.level, t.detail, t.href]),
    ).toEqual([
      [
        "Autorisation Facebook manquante",
        "semaine",
        "publier sur Instagram · Café fictif",
        "/administration/connexions?e=e1#cx-meta",
      ],
      [
        "Publications Instagram et Facebook : plus rien ne part seul",
        "semaine",
        "réglages à enregistrer de nouveau · Café fictif",
        "/instagram/automatique?e=e1",
      ],
      [
        "Xiaohongshu : toutes vos photos ont servi",
        "semaine",
        "plus rien ne se prépare · Café fictif",
        "/instagram/photos?e=e1",
      ],
    ]);
    expect(read({ auto: { photos: true, href: "/facebook/photos?e=e1" } })[0]).toMatchObject({
      title: "Publications automatiques sans photo",
      action: "Ajouter",
      href: "/facebook/photos?e=e1",
    });
  });
});

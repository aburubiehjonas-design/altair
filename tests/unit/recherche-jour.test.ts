import { describe, expect, it } from "vitest";
import { openSearchGroups } from "@/lib/search/visible";
import { dayGroup, periodGroup, typedDay } from "@/lib/search/days";
import { namedPart } from "@/lib/search/phrase";

// Audit 360°, chantier 08, tour 15 : une date tapée dans la recherche ouvre la journée.
const TODAY = "2026-12-24";

describe("recherche › date tapée", () => {
  it.each([
    ["23/12/2026", "2026-12-23"],
    ["23.12.26", "2026-12-23"],
    ["2026-12-23", "2026-12-23"],
    ["Mercredi 23 décembre", "2026-12-23"],
    ["1er août 2025", "2025-08-01"],
    ["3 janv.", "2027-01-03"],
    ["hier", "2026-12-23"],
    ["Aujourd’hui", TODAY],
    ["après-demain", "2026-12-26"],
    ["29/02", "2028-02-29"],
  ])("%s", (q, day) => expect(typedDay(q, q === "29/02" ? "2027-12-24" : TODAY)).toBe(day));

  it("sans année, la date la plus proche : le 3 janvier, « 28/12 » est l'an dernier", () => {
    expect(typedDay("28/12", "2027-01-03")).toBe("2026-12-28");
  });

  it.each(["31/02/2026", "12,50", "12/50", "0123456789", "lot 12/12", "12", "3 sel", "FA-12-12", "constructor"])(
    "« %s » n'est pas une date",
    (q) => expect(typedDay(q, TODAY)).toBeNull(),
  );

  it("les liens suivent les droits ; un jour à venir n'ouvre que le planning", () => {
    const all = dayGroup("1/12", TODAY, () => true)!;
    expect(all.label).toBe("Mardi 1er décembre 2026");
    expect(all.items.map((i) => i.href)).toEqual([
      "/finance/mon-argent?from=2026-12-01&to=2026-12-01",
      "/planning?semaine=2026-11-30&vue=jour&jour=2026-12-01",
      "/pointeuse/emargement?d=2026-12-01",
      "/haccp/historique?from=2026-12-01&to=2026-12-01",
    ]);
    expect(dayGroup("demain", TODAY, () => true)!.items.map((i) => i.title)).toEqual(["Planning du jour"]);
    expect(dayGroup("hier", TODAY, (p) => p === "haccp.view")!.items).toHaveLength(1);
    expect(dayGroup("hier", TODAY, () => false)).toBeNull();
  });

  it("la journée passe avant tout, et une simple ressemblance disparaît", () => {
    const item = { id: "x", title: "x", detail: "", href: "/fichiers" };
    const other = (key: string, weak: boolean) => ({ key, label: key, items: [item], weak });
    const groups = [other("pages", true), other("tickets", false), dayGroup("hier", TODAY, () => true)!];
    expect(openSearchGroups(groups, null, true).map((g) => g.key)).toEqual(["jour", "tickets"]);
    expect(openSearchGroups(groups.slice(0, 2), null, true)).toHaveLength(2);
  });

  it("la phrase dit quel lien de la journée vient d'abord", () => {
    const first = (phrase: string) => dayGroup("hier", TODAY, () => true, phrase)!;
    expect(first("températures d'hier").items[0]!.title).toBe("Relevés de température du jour");
    expect(first("pointages d'hier").items[0]!.title).toBe("Pointages du jour");
    expect(first("qui travaillait hier").items[0]!.title).toBe("Planning du jour");
    expect(first("ventes d'hier").items[0]!.title).toBe("Ventes et résultat du jour");
    expect(first("ventes d'hier").weak).toBeUndefined();
    expect(first("hier").weak).toBeUndefined();
    expect(first("avis d'hier").weak).toBe(true);
  });

  it("« avis d'hier » : la page Avis d'abord, la journée ensuite", () => {
    const pages = {
      key: "pages",
      label: "Pages",
      items: [{ id: "a", title: "Google", detail: "", href: "/reputation" }],
    };
    const day = (phrase: string) => dayGroup("hier", TODAY, () => true, phrase)!;
    expect(openSearchGroups([day("avis d'hier"), pages], null, true).map((g) => g.key)).toEqual(["pages", "jour"]);
    expect(openSearchGroups([day("ventes d'hier"), pages], null, true).map((g) => g.key)).toEqual(["jour", "pages"]);
  });
});

describe("recherche › période dite sans date (tour 29)", () => {
  // Jeudi 24 décembre 2026.
  const first = (q: string, today = TODAY) => periodGroup(q, today, () => true)?.items[0]?.href ?? null;
  const money = (from: string, to: string) => `/finance/mon-argent?from=${from}&to=${to}`;
  const plan = (day: string, monday: string) => `/planning?semaine=${monday}&vue=jour&jour=${day}`;
  it.each([
    ["ventes samedi", money("2026-12-19", "2026-12-19")],
    ["ventes de samedi dernier", money("2026-12-19", "2026-12-19")],
    ["ventes jeudi", money(TODAY, TODAY)],
    ["ventes jeudi dernier", money("2026-12-17", "2026-12-17")],
    ["planning samedi", plan("2026-12-26", "2026-12-21")],
    ["qui travaille lundi ?", plan("2026-12-28", "2026-12-28")],
    ["planning jeudi prochain", plan("2026-12-31", "2026-12-28")],
    ["ventes semaine dernière", money("2026-12-14", "2026-12-20")],
    ["ventes de la dernière semaine", money("2026-12-14", "2026-12-20")],
    ["ventes du mois de novembre", money("2026-11-01", "2026-11-30")],
    ["ventes de la semaine", money("2026-12-21", TODAY)],
    ["planning semaine prochaine", "/planning?semaine=2026-12-28"],
    ["résultat du mois dernier", money("2026-11-01", "2026-11-30")],
    ["chiffre d'affaires du mois en cours", money("2026-12-01", TODAY)],
    ["planning du mois prochain", "/planning?vue=mois&mois=2027-01"],
    ["ventes décembre", money("2026-12-01", TODAY)],
    ["ventes de janvier", money("2026-01-01", "2026-01-31")],
    ["planning janvier", "/planning?vue=mois&mois=2027-01"],
    ["ventes décembre 2025", money("2025-12-01", "2025-12-31")],
    ["ventes décembre dernier", money("2025-12-01", "2025-12-31")],
    ["ventes 2025", money("2025-01-01", "2025-12-31")],
    ["ventes de l'année dernière", money("2025-01-01", "2025-12-31")],
    ["températures semaine dernière", "/haccp/historique?from=2026-12-14&to=2026-12-20"],
  ])("« %s »", (q, href) => expect(first(q)).toBe(href));

  it("autour du 1er janvier, l'année suit", () => {
    expect(first("ventes mois dernier", "2027-01-01")).toBe(money("2026-12-01", "2026-12-31"));
    expect(first("ventes décembre", "2027-01-01")).toBe(money("2026-12-01", "2026-12-31"));
    expect(first("ventes semaine dernière", "2027-01-01")).toBe(money("2026-12-21", "2026-12-27"));
    expect(first("ventes février", "2028-03-02")).toBe(money("2028-02-01", "2028-02-29"));
    expect(first("planning mois prochain", "2026-12-31")).toBe("/planning?vue=mois&mois=2027-01");
  });

  it.each([
    "facture Metro décembre",
    "congés août",
    "avis samedi",
    "mardi gras",
    "ventes",
    "semaine 52",
    "jour de l'an",
    "mot de passe",
    "cours",
    "ventes prochaines",
    "planning Alex lundi",
    "pointages semaine dernière",
  ])("« %s » garde ses résultats habituels", (q) => expect(first(q)).toBeNull());

  it("droits : pas de lien de remplacement quand la page demandée est refusée", () => {
    const planner = (p: string) => p === "team.view";
    expect(periodGroup("ventes semaine dernière", TODAY, planner)).toBeNull();
    expect(periodGroup("ventes samedi", TODAY, planner)).toBeNull();
    expect(periodGroup("semaine dernière", TODAY, planner)!.items).toHaveLength(1);
  });

  it("le titre dit la période comprise", () => {
    const label = (q: string) => periodGroup(q, TODAY, () => true)!.label;
    expect(label("ventes semaine dernière")).toBe("Semaine du 14 décembre au 20 décembre 2026");
    expect(label("ventes novembre")).toBe("Novembre 2026");
    expect(label("ventes 2025")).toBe("Année 2025");
    expect(label("planning samedi")).toBe("Samedi 26 décembre 2026");
  });

  it("une question posée avec « ai-je » ou « a-t-on » ouvre la bonne journée (tour 41)", () => {
    for (const q of ["combien ai-je vendu hier", "combien a-t-on vendu hier ?", "avons-nous vendu hier"])
      expect(namedPart(q)?.name).toBe("hier");
    expect(first("combien ai-je vendu la semaine dernière")).toBe(first("ventes semaine dernière"));
    expect(namedPart("rendez-vous Metro")).toBeNull();
  });
});

describe("ce soir, ce midi (C08-257)", () => {
  const all = () => true;
  const open = (q: string, can = all as (p: string) => boolean) =>
    periodGroup(q, TODAY, can)?.items.map((i) => i.title);
  it("ouvre la journée d'aujourd'hui, la page citée d'abord", () => {
    expect(typedDay("ce soir", TODAY)).toBe(TODAY);
    expect(open("qui travaille ce soir")?.[0]).toBe("Planning du jour");
    expect(open("réservations ce soir")?.[0]).toBe("Réservations du jour");
    expect(open("combien de couverts samedi")?.[0]).toBe("Réservations du jour");
    // Une autre demande garde sa propre réponse ; les réservations ne sont proposées qu'à qui les voit.
    expect(open("livraison ce soir")).toBeUndefined();
    expect(open("qui travaille ce midi")).not.toContain("Réservations du jour");
    expect(open("réservations ce soir", (p) => p !== "reservations.view")).toBeUndefined();
  });
});

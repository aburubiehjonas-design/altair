import { describe, expect, it } from "vitest";
import { addDaysIso } from "@/lib/reports/period";
import { mondayOf } from "@/lib/team/planning";
import { openSearchGroups } from "@/lib/search/visible";
import { dayGroup, periodGroup, typedDay } from "@/lib/search/days";
import { enFrancais } from "@/lib/search/autres-langues";
import { emergencyFor } from "@/lib/search/secours";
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

  it.each([
    ["réservations nouvel an", "/reservations-google?j=2027-01-01#jour-2027-01-01"],
    ["réservations saint valentin", "/reservations-google?j=2027-02-14#jour-2027-02-14"],
    ["planning du réveillon", plan("2026-12-31", "2026-12-28")],
    ["planning du réveillon de Noël", plan(TODAY, "2026-12-21")],
    ["qui travaille le jour de l'an ?", plan("2027-01-01", "2026-12-28")],
    ["qui travaille le 31", plan("2026-12-31", "2026-12-28")],
    ["qui travaille le 1er", plan("2027-01-01", "2026-12-28")],
    ["planning lundi de Pâques", plan("2027-03-29", "2027-03-29")],
    ["ventes de Noël", money("2025-12-25", "2025-12-25")],
    ["ventes Noël 2024", money("2024-12-25", "2024-12-25")],
    ["planning Toussaint", plan("2026-11-01", "2026-10-26")],
    ["planning semaine 53", "/planning?semaine=2026-12-28"],
    ["planning semaine 1", "/planning?semaine=2027-01-04"],
    ["planning semaine 52", "/planning?semaine=2026-12-21"],
    ["ventes semaine 1", money("2025-12-29", "2026-01-04")],
  ])("fête, semaine ou quantième : « %s » (C08-266)", (q, href) => expect(first(q)).toBe(href));

  it.each(["noël", "semaine 1", "planning semaine 54", "planning 31", "ventes Metro noël", "planning semaine 53 2025"])(
    "« %s » n'ouvre aucune période",
    (q) => expect(first(q)).toBeNull(),
  );

  it("des ventes sans année sont déjà passées ; un planning peut venir (C08-266)", () => {
    const href = (raw: string, phrase: string) => dayGroup(raw, TODAY, () => true, phrase)!.items[0]!.href;
    expect(href("1er janvier", "ventes du 1er janvier")).toBe(money("2026-01-01", "2026-01-01"));
    expect(href("31/12", "relevés du 31/12")).toBe("/haccp/historique?from=2025-12-31&to=2025-12-31");
    expect(href("1er janvier", "planning du 1er janvier")).toBe(plan("2027-01-01", "2026-12-28"));
    expect(href("demain", "ventes de demain")).toBe(plan("2026-12-25", "2026-12-21"));
    expect(href("1er janvier 2027", "ventes du 1er janvier 2027")).toBe(plan("2027-01-01", "2026-12-28"));
  });

  it("« ventes du 1er janvier » garde la date entière", () => {
    expect(namedPart("ventes du 1er janvier")?.name).toBe("1er janvier");
  });

  it.each([
    ["bulletins de décembre", "/rh/bulletins?mois=2026-12"],
    ["fiches de paie de novembre", "/rh/bulletins?mois=2026-11"],
    ["fin de mois novembre", "/rh/fin-de-mois?mois=2026-11"],
    ["acomptes du mois dernier", "/rh/acomptes?mois=2026-11"],
    ["navigo novembre", "/rh/transports?mois=2026-11"],
    ["congés de janvier", "/rh/absences?mois=2027-01"],
    ["congés août 2026", "/rh/absences?mois=2026-08"],
    ["absences janvier", "/rh/absences?mois=2027-01"],
  ])("page mensuelle : « %s » (C08-268)", (q, href) => expect(first(q)).toBe(href));

  it.each([
    ["ventes du 1er au 15 décembre", "/finance/mon-argent?from=2026-12-01&to=2026-12-15"],
    ["ventes du 1 au 15 décembre 2025", "/finance/mon-argent?from=2025-12-01&to=2025-12-15"],
    ["ventes du 20 novembre au 5 décembre", "/finance/mon-argent?from=2026-11-20&to=2026-12-05"],
    ["ventes du 5 au 10 janvier", "/finance/mon-argent?from=2026-01-05&to=2026-01-10"],
    ["températures du 01/12 au 10/12", "/haccp/historique?from=2026-12-01&to=2026-12-10"],
    ["ventes 1er trimestre", "/finance/mon-argent?from=2026-01-01&to=2026-03-31"],
    ["résultat du trimestre dernier", "/finance/mon-argent?from=2026-07-01&to=2026-09-30"],
    ["ventes 4e trimestre 2025", "/finance/mon-argent?from=2025-10-01&to=2025-12-31"],
    ["pointages semaine dernière", null],
    ["paie novembre", "/rh/bulletins?mois=2026-11"],
    ["heures sup novembre", "/rh/fin-de-mois?mois=2026-11"],
    ["ventes du 15 au 1er décembre", null],
    ["ventes du 30 au 31 février", null],
    ["masse salariale novembre", null],
    ["vitrine du 1er au 15 décembre", null],
  ])("plusieurs jours : « %s » (C08-270)", (q, href) => {
    if (q.startsWith("pointages"))
      expect(periodGroup(q, TODAY, () => true)?.items[0]?.href).toBe(
        `/pointeuse/semaine?d=${addDaysIso(mondayOf(TODAY), -7)}`,
      );
    else expect(first(q)).toBe(href);
  });

  it("week-end : celui qui vient, celui en cours ou le dernier passé (C08-270)", () => {
    const at = (q: string, today: string) => periodGroup(q, today, () => true)?.items.map((i) => i.href) ?? null;
    const [wed, sun] = ["2026-12-23", "2026-12-27"];
    for (const w of ["week-end", "weekend", "week end"]) {
      expect(at(`planning ce ${w}`, wed)).toEqual(["/planning?semaine=2026-12-21"]);
      expect(at(`ventes du ${w}`, wed)).toEqual(["/finance/mon-argent?from=2026-12-19&to=2026-12-20"]);
    }
    expect(at("ventes du week-end", sun)).toEqual(["/finance/mon-argent?from=2026-12-26&to=2026-12-27"]);
    // C08-280 : le lundi, les ventes de « ce week-end » sont celles des deux jours passés.
    expect(at("ventes ce week-end", "2026-12-28")).toEqual(["/finance/mon-argent?from=2026-12-26&to=2026-12-27"]);
    expect(at("planning ce week-end", "2026-12-28")).toEqual(["/planning?semaine=2026-12-28"]);
    expect(at("ventes week-end dernier", sun)).toEqual(["/finance/mon-argent?from=2026-12-19&to=2026-12-20"]);
    expect(at("réservations ce week-end", sun)).toEqual(["/reservations-google?j=2026-12-27#jour-2026-12-27"]);
    expect(periodGroup("réservations week-end prochain", sun, () => true)?.items.map((i) => i.title)).toEqual([
      "Réservations du samedi 2 janvier",
      "Réservations du dimanche 3 janvier",
    ]);
  });

  it("page mensuelle : seulement un mois, avec le droit de la page (C08-268)", () => {
    for (const q of ["fin de mois", "bulletins", "congés Alex janvier", "congés semaine prochaine", "avance Metro"])
      expect(first(q), q).toBeNull();
    expect(periodGroup("bulletins de décembre", TODAY, (p) => p === "team.view")).toBeNull();
  });

  it("autour du 1er janvier, l'année suit", () => {
    expect(first("ventes mois dernier", "2027-01-01")).toBe(money("2026-12-01", "2026-12-31"));
    expect(first("ventes décembre", "2027-01-01")).toBe(money("2026-12-01", "2026-12-31"));
    expect(first("ventes semaine dernière", "2027-01-01")).toBe(money("2026-12-21", "2026-12-27"));
    expect(first("ventes février", "2028-03-02")).toBe(money("2028-02-01", "2028-02-29"));
    expect(first("planning mois prochain", "2026-12-31")).toBe("/planning?vue=mois&mois=2027-01");
  });

  it.each([
    "facture Metro décembre",
    "avis samedi",
    "mardi gras",
    "ventes",
    "semaine 52",
    "jour de l'an",
    "mot de passe",
    "cours",
    "ventes prochaines",
    "planning Alex lundi",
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

describe("recherche › urgence (C08-272)", () => {
  it.each([
    ["Samu", "Besoin d'aide tout de suite", ["15", "17", "18", "112"]],
    ["numéros d’urgence", "Besoin d'aide tout de suite", ["15", "17", "18", "112"]],
    ["étouffement", "Une personne s'étouffe", ["15", "112"]],
    ["client qui s'étouffe", "Une personne s'étouffe", ["15", "112"]],
    ["réanimation", "Faire un massage cardiaque", ["15", "112"]],
    ["feu", "Un feu en cuisine", ["18", "112"]],
    ["fuite d'eau", "Une fuite d'eau", []],
    ["pompier", "Besoin d'aide tout de suite", ["15", "17", "18", "112"]],
    ["intoxication", "Besoin d'aide tout de suite", ["15", "17", "18", "112"]],
    ["évanoui", "Une personne ne réagit plus", ["15", "18", "112"]],
    ["noyade", "Une personne ne réagit plus", ["15", "18", "112"]],
    ["étoufement", "Une personne s'étouffe", ["15", "112"]],
    ["suicide", "Parler à quelqu'un, maintenant", ["15", "112", "3114"]],
  ])("« %s » : la consigne et les numéros d'abord", (q, title, numbers) => {
    expect(emergencyFor(q)).toMatchObject({ title, numbers });
  });
  it.each(["", "crème brûlée", "pot-au-feu", "arrêt maladie", "commande urgente", "carte d'hiver", "départ salarié"])(
    "« %s » n'est pas une urgence",
    (q) => expect(emergencyFor(q)).toBeNull(),
  );
});

describe("recherche › mot d'une autre langue (C08-274)", () => {
  it.each([
    ["Payslip", "bulletin de paie"],
    ["my schedule", "planning"],
    ["invoices", "facture"],
    ["Day off", "congés"],
    ["排班", "planning"],
    ["contraseña", "mot de passe"],
  ])("« %s » se cherche « %s »", (q, fr) => expect(enFrancais(q)).toBe(fr));
  it("« emergency » et « choking » donnent la consigne", () => {
    for (const q of ["emergency", "choking", "fire", "heart attack", "救命"])
      expect(emergencyFor(enFrancais(q) ?? "")?.numbers, q).toContain("112");
  });
  it.each(["menu", "stock", "four", "extra", "facture Metro", "Bill Martin", "commande", "avis", "la"])(
    "« %s » reste tel quel",
    (q) => expect(enFrancais(q)).toBeNull(),
  );
});

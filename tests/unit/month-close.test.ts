import { describe, expect, it } from "vitest";
import {
  VARIABLE_FIELDS,
  defaultCloseMonth,
  diffVariables,
  monthBounds,
  monthChecks,
  type VariableRow,
} from "@/lib/team/month-close";

const blank = () => Object.fromEntries(VARIABLE_FIELDS.map((f) => [f.key, ""])) as VariableRow["values"];
const row = (id: string, name: string, v: Partial<VariableRow["values"]>): VariableRow => ({
  employeeId: id,
  name,
  team: "Salle",
  values: { ...blank(), ...v },
});

describe("fin de mois : comparaison avec la version envoyée", () => {
  it("liste chaque variable modifiée, ajoutée ou disparue", () => {
    const sent = [
      row("a", "Eva Exemple", { heures: "151,67", repas: "10" }),
      row("b", "Max Fictif", { heures: "80,00" }),
    ];
    const now = [
      row("a", "Eva Exemple", { heures: "155,00", repas: "10", acompte: "200,00 €" }),
      row("c", "Zoé Test", { mouvement: "Entrée le 20/11" }),
    ];
    const all = diffVariables(sent, now, true);
    expect(all.map((c) => `${c.name}:${c.field}:${c.before}>${c.after}`)).toEqual([
      "Eva Exemple:heures:151,67>155,00",
      "Eva Exemple:acompte:>200,00 €",
      "Max Fictif:heures:80,00>",
      "Zoé Test:mouvement:>Entrée le 20/11",
    ]);
  });
  it("mêmes primes et mêmes transports dans un autre ordre : rien n'a changé (C12-185)", () => {
    const v = (primes: string, transport: string) => [row("a", "Eva", { primes, transport })];
    const sent = v("150,00 € (Noël, Assiduité)", "Navigo 45,40 € · Prime de transport 20,00 €");
    expect(
      diffVariables(sent, v("150,00 € (Assiduité, Noël)", "Prime de transport 20,00 € · Navigo 45,40 €"), true),
    ).toEqual([]);
    expect(diffVariables(sent, v("160,00 € (Assiduité, Noël)", "Navigo 45,40 €"), true)).toHaveLength(2);
  });
  it("mutuelle réclamée pour un stagiaire avant l'envoi, vide depuis : rien n'a changé (C02-257)", () => {
    const m = (mouvement: string) => [row("a", "Eva", { mouvement })];
    expect(diffVariables(m("Avenant au 12/11"), m("Avenant au 12/11 (avant : CDI 24 h)"), true)).toEqual([]);
    expect(diffVariables(m("Avenant au 12/11"), m("Avenant au 13/11 (avant : CDI 24 h)"), true)).toHaveLength(1);
    const v = (mutuelle: string) => [row("a", "Eva", { mutuelle })];
    expect(diffVariables(v("Non renseignée"), v(""), true)).toEqual([]);
    expect(diffVariables(v("Adhésion"), v(""), true)).toHaveLength(1);
  });
  it("moitié de journée écrite depuis l'envoi : rien n'a changé ; une autre moitié ensuite, si (C02-244)", () => {
    const v = (absences: string) => [row("a", "Eva", { absences })];
    const morning = "CP 1,5 j (du 09/12 au 10/12, matin seulement le 10/12) · RTT 1 j (le 15/12)";
    expect(diffVariables(v("RTT 1 j (le 15/12) · CP 1,5 j (du 09/12 au 10/12)"), v(morning), true)).toEqual([]);
    expect(diffVariables(v("CP 0,5 j (le 09/12)"), v("CP 0,5 j (le 09/12, matin)"), true)).toEqual([]);
    expect(diffVariables(v(morning), v(morning.replace("matin", "après-midi")), true)).toHaveLength(1);
    expect(diffVariables(v("CP 2 j (du 09/12 au 10/12) · RTT 1 j (le 15/12)"), v(morning), true)).toHaveLength(1);
  });
  it("congés décomptés écrits depuis l'envoi : rien n'a changé ; un autre nombre ensuite, si (C02-255)", () => {
    const v = (absences: string) => [row("a", "Eva", { absences })];
    const week = "CP 7 j dont 6 décomptés (du 07/12 au 13/12) · RTT 0,5 j (le 15/12, matin)";
    expect(diffVariables(v("CP 7 j (du 07/12 au 13/12) · RTT 0,5 j (le 15/12, matin)"), v(week), true)).toEqual([]);
    expect(diffVariables(v("RTT 0,5 j (le 15/12) · CP 7 j (du 07/12 au 13/12)"), v(week), true)).toEqual([]);
    expect(diffVariables(v(week), v(week.replace("6", "5")), true)).toHaveLength(1);
    expect(diffVariables(v("CP 6 j (du 07/12 au 12/12) · RTT 0,5 j (le 15/12, matin)"), v(week), true)).toHaveLength(1);
  });
  it("sans accès aux données sensibles, les montants ne sont ni comparés ni montrés", () => {
    const sent = [row("a", "Eva", { acompte: "100,00 €" })],
      now = [row("a", "Eva", { acompte: "200,00 €" })];
    expect(diffVariables(sent, now, false)).toEqual([]);
    expect(diffVariables(sent, now, true)).toHaveLength(1);
  });
  it("un mois déjà envoyé n'est pas « modifié » par la précision des heures après minuit", () => {
    const now = (feries: string) => [row("a", "Eva", { feries })];
    const sent = now("11/11 Armistice 7,00");
    expect(diffVariables(sent, now("11/11 Armistice 7,00 (dont 1,00 après minuit)"), true)).toEqual([]);
    expect(diffVariables(now(""), now("01/01 Jour de l'an 2,00 (après minuit, service du 31/12)"), true)).toEqual([]);
    expect(diffVariables(sent, now("11/11 Armistice 8,00 (dont 1,00 après minuit)"), true)).toHaveLength(1);
  });
  it("aucune différence quand rien n'a bougé", () => {
    const r = [row("a", "Eva", { heures: "10,00" })];
    expect(diffVariables(r, r, true)).toEqual([]);
  });
});

describe("fin de mois : contrôle avant l'envoi", () => {
  const base = {
    establishmentId: "e1",
    month: "2026-11",
    plannedOnly: [],
    pendingClock: 0,
    noShows: [],
    withoutContract: [],
    withoutHours: [],
    pendingAdvances: 0,
    sickness: [],
    entriesWithoutDpae: [],
    exits: [],
  };
  it("rien à signaler", () => expect(monthChecks(base)).toEqual([]));
  it("sorties du mois : six noms au plus, les autres comptés (C02-313)", () => {
    const exits = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, name: `Fictif ${i}`, date: "2026-11-30" }));
    const detail = (n: number) => monthChecks({ ...base, exits: exits.slice(0, n) })[0]!.detail;
    expect(detail(9)).toMatch(/Fictif 5 le 30\/11 et 3 autres : solde de tout compte/);
    expect(detail(9)).not.toContain("Fictif 6");
    expect(detail(6)).not.toContain("autre");
  });
  it("un autre restaurant n'a pas confirmé ses heures : signalé, avec les semaines (tour 247)", () => {
    const check = (days: string[]) =>
      monthChecks({ ...base, pendingAcross: [{ name: "Eva", days }] }).find((c) => c.key === "ailleurs-a-confirmer");
    expect(check([])).toBeUndefined();
    expect(check(["2026-11-09", "2026-11-16"])).toMatchObject({
      severity: "orange",
      href: "/pointeuse/paie?e=e1&m=2026-11",
      detail: expect.stringContaining("Eva (semaine du 09/11, 16/11)"),
    });
  });
  it("les liens ouvrent le mois contrôlé, au premier jour à regarder (C12-210)", () => {
    const eva = { id: "a", name: "Eva" };
    const links = Object.fromEntries(
      monthChecks({
        ...base,
        plannedOnly: [
          { name: "Eva", days: 2, first: "2026-11-14" },
          { name: "Léo", days: 1, first: "2026-11-03" },
          { name: "Max", days: 0 },
        ],
        pendingClock: 1,
        firstPending: "2026-11-09",
        noShows: [{ name: "Eva", count: 1, first: "2026-11-20" }],
        mixedWeeks: [{ name: "Eva", days: ["2026-11-09"] }],
        idle: [eva, { id: "b", name: "Léo" }],
        sickness: [{ name: "Eva", days: 2 }],
        transportPending: [eva],
        transportMissing: [eva],
        transportTwice: [eva, { id: "b", name: "Léo" }],
        overtimeYear: [{ ...eva, hours: 320 }],
      }).map((c) => [c.key, c.href]),
    );
    expect(links).toMatchObject({
      planning: "/pointeuse/emargement?e=e1&d=2026-11-03",
      pointages: "/pointeuse?e=e1&d=2026-11-09",
      injustifiees: "/pointeuse/emargement?e=e1&d=2026-11-20",
      "avenant-semaine": "/pointeuse/paie?e=e1&m=2026-11",
      "sans-activite": "/planning?e=e1&vue=mois&mois=2026-11",
      arrets: "/rh/absences?e=e1&mois=2026-11",
      transport_a_verifier: "/rh/transports?e=e1&mois=2026-11",
      transport_manquant: "/rh/transports?e=e1&mois=2026-11",
      transport_double: "/equipe",
      contingent: "/rh/bande-heures?e=e1&annee=2026",
    });
  });
  it("plus de six personnes au-dessus d'un seuil : les autres sont comptées (C12-211)", () => {
    const people = Array.from({ length: 8 }, (_, k) => ({ id: `p${k}`, name: `P${k}` }));
    const c = monthChecks({
      ...base,
      extrasDays: people.map((p) => ({ ...p, days: 55 })),
      overtimeYear: people.map((p) => ({ ...p, hours: 320 })),
    });
    expect(c.map((x) => x.key)).toEqual(["extras", "contingent"]);
    for (const x of c) {
      expect(x.detail).toContain("P5");
      expect(x.detail).toContain("et 2 autres");
    }
  });
  it("rouge d'abord, puis orange, puis bleu, avec un lien utile", () => {
    const c = monthChecks({
      ...base,
      exits: [{ id: "x", name: "Max", date: "2026-11-30" }],
      pendingAdvances: 2,
      plannedOnly: [
        { name: "Eva", days: 3 },
        { name: "Léo", days: 0 },
      ],
      sickness: [{ name: "Max", days: 1.5 }],
    });
    expect(c.map((x) => x.key)).toEqual(["planning", "acomptes", "arrets", "sorties"]);
    expect(c[0]!.detail).toContain("3 journées");
    expect(c[0]!.detail).not.toContain("Léo");
    expect(c[1]!.href).toBe("/rh/acomptes?e=e1&filtre=a_traiter");
    expect(c[3]!.detail).toContain("Max le 30/11");
    expect(c[3]!.href).toBe("/equipe/x?onglet=contrats");
  });
  it("une arrivée sans départ bloque l'envoi (RH-16)", () => {
    const c = monthChecks({
      ...base,
      incompleteClock: [
        { name: "Eva", days: ["2026-11-12", "2026-11-14"] },
        { name: "Léo", days: [] },
      ],
    });
    expect(c.map((x) => x.key)).toEqual(["pointage-incomplet"]);
    expect(c[0]!.severity).toBe("rouge");
    expect(c[0]!.detail).toContain("Eva (12/11, 14/11)");
    expect(c[0]!.detail).not.toContain("Léo");
    expect(c[0]!.href).toBe("/pointeuse/emargement?e=e1&d=2026-11-12"); // le premier jour à corriger
  });
});

describe("fin de mois : dates", () => {
  it("bornes du mois", () => {
    expect(monthBounds("2026-02")).toEqual({ first: "2026-02-01", last: "2026-02-28" });
    expect(monthBounds("2028-02").last).toBe("2028-02-29");
  });
  it("mois proposé : le précédent jusqu'au 10", () => {
    expect(defaultCloseMonth("2026-12-10")).toBe("2026-11");
    expect(defaultCloseMonth("2026-12-11")).toBe("2026-12");
    expect(defaultCloseMonth("2027-01-05")).toBe("2026-12");
  });
});

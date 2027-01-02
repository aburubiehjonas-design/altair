import { describe, expect, it } from "vitest";
import { monthChecks, type CheckInput } from "@/lib/team/month-checks";
import type { LegalOver } from "@/lib/team/heures-legales";

/** Contrôles avant l'envoi à la comptable, un par un et à chaque seuil (audit 360°, chantier 12, tour 160). */
const input = (o: Partial<CheckInput> = {}): CheckInput => ({
  establishmentId: "r1",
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
  ...o,
});
const checks = (o: Partial<CheckInput>) => monthChecks(input(o));
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `P${i + 1}` }));
const withDays = (n: number, days: string[]) => people(n).map((p) => ({ ...p, days }));

it("mois complet : aucun contrôle, même avec des lignes à zéro", () => {
  expect(monthChecks(input())).toEqual([]);
  expect(
    checks({
      plannedOnly: [{ name: "A", days: 0 }],
      noShows: [{ name: "A", count: 0 }],
      sickness: [{ name: "A", days: 0 }],
      incompleteClock: [{ name: "A", days: [] }],
      absentClocked: [{ name: "A", days: [] }],
      mixedWeeks: [{ name: "A", days: [] }],
      withoutBreak: [{ name: "A", days: [] }],
      afterEnd: withDays(1, []),
      legalOvers: [{ id: "e1", name: "A", overs: [] }],
      unpaidAdvances: { month: "2026-11", people: [] },
    }),
  ).toEqual([]);
});

it("liens : une personne ouvre sa fiche, plusieurs ouvrent la liste", () => {
  const cases: [Partial<CheckInput>, Partial<CheckInput>, string, string][] = [
    [{ withoutContract: people(1) }, { withoutContract: people(2) }, "/equipe/e1?onglet=contrats", "/equipe"],
    [{ withoutHours: people(1) }, { withoutHours: people(2) }, "/equipe/e1?onglet=contrats", "/equipe"],
    [{ entriesWithoutDpae: people(1) }, { entriesWithoutDpae: people(2) }, "/equipe/e1?onglet=contrats", "/equipe"],
    [
      { afterEnd: withDays(1, ["2026-11-20"]) },
      { afterEnd: withDays(2, ["2026-11-20"]) },
      "/equipe/e1?onglet=contrats",
      "/equipe?statut=sortis",
    ],
    [{ idle: people(1) }, { idle: people(2) }, "/equipe/e1", "/planning?e=r1&vue=mois&mois=2026-11"],
    [{ transportTwice: people(1) }, { transportTwice: people(2) }, "/equipe/e1?onglet=contrats", "/equipe"],
    [
      { exits: people(1).map((p) => ({ ...p, date: "2026-11-20" })) },
      { exits: people(2).map((p) => ({ ...p, date: "2026-11-20" })) },
      "/equipe/e1?onglet=contrats",
      "/equipe",
    ],
    [
      { extrasDays: people(1).map((p) => ({ ...p, days: 50 })) },
      { extrasDays: people(2).map((p) => ({ ...p, days: 50 })) },
      "/equipe/e1?onglet=contrats",
      "/equipe",
    ],
  ];
  for (const [one, two, first, second] of cases)
    expect([checks(one), checks(two)].map((c) => c.map((x) => x.href))).toEqual([[first], [second]]);
});

describe("heures pas encore comptées", () => {
  it("nombre de journées et premier jour à regarder", () => {
    const [c] = checks({
      plannedOnly: [
        { name: "A", days: 2, first: "2026-11-12" },
        { name: "B", days: 1, first: "2026-11-03" },
        { name: "C", days: 0, first: "2026-11-01" },
      ],
    });
    expect(c).toMatchObject({ key: "planning", severity: "rouge", href: "/pointeuse/emargement?e=r1&d=2026-11-03" });
    expect(c!.detail).toBe("3 journées d'après le planning seul, sans shift validé ni pointage (A, B)");
    expect(checks({ plannedOnly: [{ name: "A", days: 1 }] })[0]).toMatchObject({ href: "/pointeuse/emargement?e=r1" });
    expect(checks({ pendingClock: 1, firstPending: "2026-11-05" })[0]).toMatchObject({
      detail: "1 pointage hors ligne à valider, hors du compte",
      href: "/pointeuse?e=r1&d=2026-11-05",
    });
  });
  it("six noms au plus, le reste compté", () => {
    const days = ["2026-11-09", "2026-11-02"];
    for (const key of ["incompleteClock", "absentClocked", "mixedWeeks", "withoutBreak", "emptyWeeks"] as const) {
      const [six, seven, eight] = [6, 7, 8].map((n) => checks({ [key]: withDays(n, days) })[0]!.detail);
      expect(six, key).toContain("P6 (");
      expect(six, key).not.toContain("autre");
      expect(seven, key).toContain(" et 1 autre");
      expect(seven, key).not.toContain("P7");
      expect(eight, key).toContain(" et 2 autres");
    }
    expect(checks({ incompleteClock: withDays(2, days) })[0]!.href).toContain("&d=2026-11-02");
    expect(checks({ absentClocked: withDays(2, days) })[0]!.href).toContain("&d=2026-11-02");
    expect(checks({ withoutBreak: withDays(2, days) })[0]!.href).toContain("&d=2026-11-02");
  });
  it("jours après la fin du contrat : cinq écrits, le reste compté", () => {
    const days = (n: number) => Array.from({ length: n }, (_, i) => `2026-11-0${i + 1}`);
    const detail = (n: number) => checks({ afterEnd: withDays(1, days(n)) })[0]!.detail;
    expect(detail(5)).toContain("P1 (01/11, 02/11, 03/11, 04/11, 05/11) :");
    expect(detail(6)).toContain("05/11 et 1 autre) :");
    expect(detail(7)).toContain("05/11 et 2 autres) :");
    expect(checks({ afterEnd: withDays(7, days(1)) })[0]!.detail).toContain("P6 (01/11) et 1 autre :");
  });
  it("pauses : trois jours écrits, au-delà le nombre", () => {
    const detail = (n: number) =>
      checks({ withoutBreak: withDays(1, ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"].slice(0, n)) })[0]!
        .detail;
    expect(detail(3)).toContain("P1 (01/11, 02/11, 03/11)");
    expect(detail(4)).toContain("P1 (4 jours)");
  });
});

describe("limites légales", () => {
  const over = (kind: LegalOver["kind"], date = "2026-11-10"): LegalOver => ({ kind, date, minutes: 660, limit: 600 });
  it("la même limite dépassée plusieurs fois se dit une fois", () => {
    const text = (n: number) =>
      checks({ legalOvers: [{ id: "e1", name: "A", overs: Array(n).fill(over("jour")) }] })[0]!.detail;
    expect(text(1)).not.toContain("autre");
    expect(text(2)).toContain(" et 1 autre fois.");
    expect(text(3)).toContain(" et 2 autres fois.");
    const [c] = checks({ legalOvers: [{ id: "e1", name: "A", overs: [over("jour"), over("semaine", "2026-11-02")] }] });
    expect(c).toMatchObject({ key: "durees-legales", href: "/pointeuse/emargement?e=r1&d=2026-11-02" });
  });
  it("temps partiel dépassé depuis 12 semaines : à part", () => {
    const list = (n: number) =>
      checks({ legalOvers: people(n).map((p) => ({ ...p, overs: [over("partiel_habituel")] })) });
    expect(list(1).map((c) => [c.key, c.href])).toEqual([["temps-partiel-habituel", "/equipe/e1?onglet=contrats"]]);
    expect(list(2)[0]!.href).toBe("/equipe");
    expect(list(6)[0]!.detail).not.toContain("autre");
    expect(list(7)[0]!.detail).toContain(" ; et 1 autre.");
    const many = (n: number) =>
      checks({ legalOvers: people(n).map((p) => ({ ...p, overs: [over("jour")] })) })[0]!.detail;
    expect(many(6)).not.toContain("autre");
    expect(many(7)).toContain(" ; et 1 autre.");
  });
});

it("extras et contingent : prévenus avant la limite, rouges au-delà", () => {
  const level = (o: Partial<CheckInput>) => checks(o)[0]?.severity ?? null;
  expect([49, 50, 60, 61].map((days) => level({ extrasDays: [{ id: "e1", name: "A", days }] }))).toEqual([
    null,
    "orange",
    "orange",
    "rouge",
  ]);
  expect([299, 300, 360, 361].map((hours) => level({ overtimeYear: [{ id: "e1", name: "A", hours }] }))).toEqual([
    null,
    "orange",
    "orange",
    "rouge",
  ]);
  expect(checks({ overtimeYear: [{ id: "e1", name: "A", hours: 310.5 }] })[0]).toMatchObject({
    href: "/rh/bande-heures?e=r1&annee=2026",
  });
  expect(checks({ overtimeYear: [{ id: "e1", name: "A", hours: 310.5 }] })[0]!.detail).toContain("A 310,5 h depuis");
  const seven = {
    extrasDays: people(7).map((p) => ({ ...p, days: 50 })),
    overtimeYear: people(7).map((p) => ({ ...p, hours: 300 })),
  };
  for (const c of checks(seven)) expect(c.detail).toMatch(/P6 \d+ (j|h) et 1 autre /);
});

it("acomptes, absences, arrêts, sorties et transports", () => {
  expect(checks({ pendingAdvances: 1 })[0]!.detail).toBe("1 demande sans réponse");
  expect(checks({ pendingAdvances: 2 })[0]!.detail).toBe("2 demandes sans réponse");
  const paid = (n: number) => checks({ unpaidAdvances: { month: "2026-10", people: people(n) } })[0]!;
  expect(paid(1).detail).toContain("1 acompte (P1) : déduit de");
  expect(paid(2).detail).toContain("2 acomptes (P1, P2) : déduits de");
  expect(paid(1).href).toContain("&mois=2026-10");
  expect(
    checks({
      noShows: [
        { name: "A", count: 2, first: "2026-11-08" },
        { name: "B", count: 1, first: "2026-11-04" },
      ],
    })[0],
  ).toMatchObject({
    detail: "3 absences à confirmer (A, B)",
    href: "/pointeuse/emargement?e=r1&d=2026-11-04",
  });
  expect(checks({ sickness: [{ name: "A", days: 1 }] })[0]!.detail).toBe("A : joindre les arrêts à l'envoi");
  expect(checks({ leaveOverCaps: [{ name: "A", overs: ["mariage 5 j", "décès 4 j"] }] })[0]!.detail).toContain(
    "A : mariage 5 j, décès 4 j.",
  );
  expect(checks({ exits: [{ id: "e1", name: "A", date: "2026-11-20", left: "démission" }] })[0]!.detail).toContain(
    "20/11 (démission) :",
  );
  expect(checks({ transportPending: people(1), transportMissing: people(1) }).map((c) => c.key)).toEqual([
    "transport_a_verifier",
    "transport_manquant",
  ]);
});

it("rouge, puis orange, puis bleu", () => {
  const all = checks({
    sickness: [{ name: "A", days: 1 }],
    withoutHours: people(1),
    pendingClock: 2,
    idle: people(1),
    withoutContract: people(1),
  });
  expect(all.map((c) => c.severity)).toEqual(["rouge", "rouge", "orange", "orange", "bleu"]);
});

it("huit personnes : la première est nommée, la septième est comptée avec les autres", () => {
  const huit = withDays(8, ["2026-11-20", "2026-11-05"]);
  const cas: Partial<CheckInput>[] = [
    { incompleteClock: huit },
    { absentClocked: huit },
    { mixedWeeks: huit },
    { withoutBreak: huit },
    { leaveOverCaps: people(8).map((p) => ({ name: p.name, overs: ["mariage"] })) },
    { withoutContract: people(8) },
    { extrasDays: people(8).map((p) => ({ ...p, days: 55 })) },
    { overtimeYear: people(8).map((p) => ({ ...p, hours: 310 })) },
  ];
  for (const c of cas) {
    const { detail } = checks(c)[0]!;
    expect(detail).toMatch(/^P1\b.*\bP6\b.* et 2 autres/);
    expect(detail).not.toMatch(/\bP7\b/);
  }
});

it("le lien ouvre la première journée à revoir, même si elle est écrite en second", () => {
  const jours = withDays(2, ["2026-11-20", "2026-11-05"]);
  for (const c of [{ incompleteClock: jours }, { absentClocked: jours }, { withoutBreak: jours }])
    expect(checks(c)[0]!.href).toBe("/pointeuse/emargement?e=r1&d=2026-11-05");
  expect(checks({ incompleteClock: withDays(1, ["2026-11-05"]) })[0]!.detail).toContain("P1 (05/11)");
});

it("une seule personne au-delà du plafond suffit à passer en rouge", () => {
  const [a, b] = people(2) as [{ id: string; name: string }, { id: string; name: string }];
  const gravite = (c: Partial<CheckInput>) => checks(c)[0]!.severity;
  const jours = (x: number, y: number) => ({
    extrasDays: [
      { ...a, days: x },
      { ...b, days: y },
    ],
  });
  const heures = (x: number, y: number) => ({
    overtimeYear: [
      { ...a, hours: x },
      { ...b, hours: y },
    ],
  });
  expect([gravite(jours(55, 61)), gravite(jours(55, 60))]).toEqual(["rouge", "orange"]);
  expect([gravite(heures(300, 361)), gravite(heures(300, 360))]).toEqual(["rouge", "orange"]);
});

it("le bouton dit où il mène : la fiche d'une personne, ou la page de l'équipe", () => {
  const bouton = (c: Partial<CheckInput>) => checks(c)[0]!.action;
  expect([bouton({ idle: people(1) }), bouton({ idle: people(2) })]).toEqual(["Fiche", "Planning"]);
  expect([bouton({ transportTwice: people(1) }), bouton({ transportTwice: people(2) })]).toEqual([
    "Voir la fiche",
    "Équipe",
  ]);
});

it("les contrôles bleus, rouges et orange sont triés quel que soit leur ordre de départ", () => {
  // Les pauses (bleu) sont calculées avant les acomptes (orange), et le contingent (rouge ici) en tout dernier.
  const all = checks({
    withoutBreak: withDays(1, ["2026-11-05"]),
    pendingAdvances: 1,
    overtimeYear: people(1).map((p) => ({ ...p, hours: 400 })),
  });
  expect(all.map((c) => c.key)).toEqual(["contingent", "acomptes", "pauses"]);
});

it("au-delà de six : les plus gros dépassements d'abord, sinon l'ordre des noms, quel que soit l'ordre reçu (C12-346)", () => {
  const heures = people(9).map((p, i) => ({ ...p, hours: 301 + i }));
  const detail = (l: typeof heures) => checks({ overtimeYear: l }).find((c) => c.key === "contingent")!.detail;
  expect(detail(heures)).toMatch(/^P9 309 h, P8 308 h, P7 307 h, P6 306 h, P5 305 h, P4 304 h et 3 autres /);
  expect(detail([...heures].reverse())).toBe(detail(heures));
  const noms = (l: { id: string; name: string }[]) =>
    checks({ idle: l }).find((c) => c.key === "sans-activite")!.detail;
  expect(noms(people(9).reverse())).toMatch(/^P1, P2, P3, P4, P5, P6 et 3 autres /);
});

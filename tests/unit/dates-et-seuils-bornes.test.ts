import { describe, expect, it } from "vitest";
import { applySupplierCredits } from "@/lib/bank/supplier-credits";
import { D, detectPayrollOverlap, Money, weakestStatus } from "@/lib/finance";
import { quelleComparaison } from "@/lib/finance/compare";
import { etat } from "@/lib/finance/payroll-cost-fiche";
import { objectivesFromTarget } from "@/lib/finance/planning-objectives";
import { mergeTheoretical } from "@/lib/finance/recipe-versions";
import { importedBeforeEnd, monthSummaries } from "@/lib/finance/sales-history";
import { refusedPointsText } from "@/lib/haccp/automation";
import { checklistDraftFromForm, readChecklistDraft } from "@/lib/haccp/checklist-draft";
import { sortCurve } from "@/lib/haccp/cooling";
import { dangerExitText } from "@/lib/haccp/cooling-text";
import { parseLabelText } from "@/lib/haccp/label-text";
import { HYGIENE_RULES_VERSION, personnelStatus, trainingObligationMet } from "@/lib/haccp/personnel";
import { thermoStatus } from "@/lib/haccp/thermometers";
import { lossUnits } from "@/lib/purchasing/loss-units";
import { parseLosses } from "@/lib/purchasing/loss-queue";
import { habitsFromGroups } from "@/lib/purchasing/order-habits";
import { INBOX_MAX_ATTACHMENT_BYTES, priceListAttachments } from "@/lib/purchasing/price-list-inbox";
import { filterStock } from "@/lib/purchasing/stock-filter";
import { awayDuring, type AwaySpan } from "@/lib/team/absence-overlap";
import { reviewsDue } from "@/lib/team/development";
import { dpaeContractNature } from "@/lib/team/dpae";
import { signatureFileCategory } from "@/lib/team/file-rules";
import { legalOvers } from "@/lib/team/heures-legales";
import { isNightWorker } from "@/lib/team/holiday-rights";
import { versionToday } from "@/lib/team/hr";
import { hostWarnings, type OtherInternship } from "@/lib/team/internships";
import { holidaysInLeave } from "@/lib/team/leave-holidays";
import { nextMedicalVisit } from "@/lib/team/medical-visit";
import { checkEmployeeWeek } from "@/lib/team/planning";
import { daysLabel } from "@/lib/team/planning-notices";

/** Dates et seuils de tous les modules : attendus calculés à la main (chantier 12, tour 162). Données fictives. */
describe("finance", () => {
  it("statut le moins sûr : celui de la seule donnée, sinon le pire", () => {
    expect(weakestStatus(["real_validated"])).toBe("real_validated");
    expect(weakestStatus(["real_validated", "forecast", "estimated"])).toBe("forecast");
    expect(weakestStatus([])).toBe("missing");
  });

  it("charge de salaires : le premier et le dernier jour de la période comptent, pas ceux d'à côté", () => {
    const r = detectPayrollOverlap(
      [
        {
          id: "c",
          establishmentId: "e",
          category: "payroll",
          periodStart: "2026-10-01",
          periodEnd: "2026-12-31",
          amountHt: "3000.00",
          status: "real_unvalidated",
          supplier: null,
          decision: null,
        },
      ],
      ["2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01"].map((date) => ({ establishmentId: "e", date })),
      { from: "2026-11-01", to: "2026-11-30" },
      () => true,
    );
    expect([...r.replacedDays.get("e")!].sort()).toEqual(["2026-11-01", "2026-11-30"]);
  });

  it("objectifs : un budget trop petit pour une heure ne donne ni heures ni productivité", () => {
    expect(objectivesFromTarget("10", "10", "20")).toEqual({ cost: "1.00", hours: null, productivity: null });
    expect(objectivesFromTarget("200", "10", "20")).toEqual({ cost: "20.00", hours: "1", productivity: "200.00" });
  });

  it("période comparée : un an avant à un mois près, puis deux ans", () => {
    expect(quelleComparaison("2026-12-02", "2026-01-01")).toBe("Même période un an avant"); // 335 jours
    expect(quelleComparaison("2026-12-02", "2026-01-02")).toBe("Période comparée"); // 334 jours
    expect(quelleComparaison("2026-12-02", "2024-12-02")).toBe("Même période deux ans avant");
  });

  it("consommation de deux tranches : inconnue sans aucune ligne de vente, connue dès la première", () => {
    const part = (lineCount: number) => ({
      byItem: lineCount ? new Map([["farine", new D(2)]]) : null,
      coveredItems: new Set<string>(),
      coverage: {
        coveredHt: Money.zero(),
        totalHt: Money.zero(),
        ratio: null,
        reliability: "none" as const,
        lineCount,
      },
      unmapped: [],
      failed: [],
      mapped: [],
      ignored: [],
    });
    expect(mergeTheoretical([part(0), part(0)]).byItem).toBeNull();
    expect(
      mergeTheoretical([part(1), part(0)])
        .byItem?.get("farine")
        ?.toString(),
    ).toBe("2");
  });

  it("fiabilité de la masse salariale : pointage en attente, taux absent, heures en plus", () => {
    const rel = (o: { overtime?: number; missing?: number; pendingClock?: number }) =>
      etat(
        { est: "e", note: { pendingClock: o.pendingClock ?? 0 } } as never,
        {
          h: {
            hours: { planning: 0 },
            missing: new Map(o.missing ? [["eva", o.missing]] : []),
            valued: 60,
            monthlyConverted: 0,
            noCoefMinutes: 0,
          },
          maj: { overtime: { complementary: 0, ot10: o.overtime ?? 0, ot20: 0, ot50: 0 } },
          p: { bonusTotal: new D(0), bonusWithoutCoef: false },
        } as never,
      ).grossRel;
    expect([rel({}), rel({ overtime: 1 }), rel({ missing: 1 }), rel({ pendingClock: 1 })]).toEqual([
      "high",
      "medium",
      "low",
      "low",
    ]);
  });

  it("export de ventes : déposé le dernier jour du mois, le mois n'est pas fini", () => {
    const on = (day: string) => importedBeforeEnd({ month: "2026-11-01", importedAt: new Date(`${day}T12:00:00Z`) });
    expect([on("2026-11-30"), on("2026-12-01")]).toEqual([true, false]);
    expect(importedBeforeEnd({ month: "2026-11-01" })).toBe(false);
  });
  it("export de ventes : l'avertissement hors taxes contre TTC seulement si l'an dernier existe dans l'autre base", () => {
    const row = (month: string, amountHt: string | null, amountTtc: string | null) =>
      ({ month, kind: "total", label: "Total", amountHt, amountTtc, fileName: "x.xlsx" }) as never;
    const warned = (...rows: never[]) =>
      monthSummaries(rows)[0]!.growth.warnings.some((w) => w.includes("a été importé en"));
    const now = row("2026-11-01", "100", null);
    expect(warned(now)).toBe(false);
    expect(warned(now, row("2025-11-01", "90", null))).toBe(false);
    expect(warned(now, row("2025-11-01", null, "99"))).toBe(true);
  });

  it("avoir épuisé par la première facture : la suivante n'en porte pas la mention", () => {
    const bill = (id: string, due: string, amount: string) => ({ id, supplier: "Cave", due, amount: Money.of(amount) });
    const r = applySupplierCredits(
      [bill("b1", "2026-11-01", "100"), bill("b2", "2026-11-15", "50")],
      [{ supplier: "cave ", number: "A-12", date: "2026-10-20", amount: Money.of("100") }],
    );
    expect([...r.usedOn]).toEqual([["b1", ["A-12"]]]);
    expect([r.rest.get("b1")!.toFixed(), r.rest.get("b2")!.toFixed()].map(Number)).toEqual([0, 50]);
    expect(r.unused.isZero()).toBe(true);
  });
});

describe("achats", () => {
  it("habitudes : une quantité à zéro n'est pas une habitude", () => {
    const g = (...quantities: string[]) => ({
      itemId: "i",
      supplierId: "s",
      quantities,
      days: ["2026-11-02", "2026-11-09"],
      pack: null,
    });
    expect(habitsFromGroups([g("0", "0")], "2026-11-15")).toEqual([]);
    expect(habitsFromGroups([g("3", "3")], "2026-11-15")).toMatchObject([{ usual: "3", everyDays: 7, due: true }]);
  });

  it("stock : noms proches seulement quand aucun nom ne correspond", () => {
    const row = (name: string) => ({
      status: "ok" as const,
      lastMovement: null,
      item: { name, supplierRef: null, barcode: null, family: null, storageZone: null },
    });
    const all = [row("Mozzarella"), row("Farine")] as never[];
    const find = (q: string) => {
      const r = filterStock(all, { q, famille: "", zone: "", vue: "tous" }, "2026-11-15");
      return [r.close, r.rows.length];
    };
    expect([find("farine"), find("mozarella"), find("")]).toEqual([
      [false, 1],
      [true, 1],
      [false, 2],
    ]);
  });

  it("perte : un colis d'une seule unité n'est pas proposé", () => {
    const has = (packSize: string) =>
      lossUnits({ name: "Produit", unit: "pièce", packSize }).some((u) => u.value === "colis");
    expect([has("1"), has("2")]).toEqual([false, true]);
  });

  it("pertes gardées sur l'appareil : une entrée abîmée est laissée de côté", () => {
    const kept = (fields: unknown) => parseLosses(JSON.stringify([{ key: "k", label: "Beurre", fields }])).length;
    expect([[["q", "2"]], [["q", 2]], [[1, "2"]], ["qx"], "q"].map(kept)).toEqual([1, 0, 0, 0, 0]);
  });

  it("mercuriale reçue : tableaux, puis PDF, puis photos ; poids aux limites", () => {
    const a = (fileName: string, mime: string, size = 50_000) => ({ fileName, mime, size });
    const names = (...l: ReturnType<typeof a>[]) => priceListAttachments(l).map((r) => r.map((x) => x.fileName));
    const octets = "application/octet-stream";
    expect(
      names(
        a("photo.jpg", "image/jpeg"),
        a("tarif", "application/pdf"),
        a("TARIF.PDF", octets),
        a("prix.xlsx", octets),
        a("prix.csv", "text/csv"),
      ),
    ).toEqual([["prix.xlsx"], ["tarif", "TARIF.PDF"], ["photo.jpg"]]);
    const kept = (mime: string, size: number) => names(a("x.jpg", mime, size)).length;
    expect([kept("image/jpeg", 19_999), kept("image/jpeg", 20_000)]).toEqual([0, 1]);
    expect([0, 1, INBOX_MAX_ATTACHMENT_BYTES, INBOX_MAX_ATTACHMENT_BYTES + 1].map((n) => kept(octets, n))).toEqual([
      0, 1, 1, 0,
    ]);
  });
});

describe("HACCP", () => {
  it("étiquette sans mot-clé : la date du jour est une limite, celle d'hier non", () => {
    const dlc = (text: string) => parseLabelText(text, "2026-11-15").dlc;
    expect([dlc("JAMBON 15/11/2026"), dlc("JAMBON 14/11/2026"), dlc("JAMBON 20/11/2026 21/11/2026")]).toEqual([
      "2026-11-15",
      null,
      null,
    ]);
  });

  it("personnel : chaque manque suffit à passer à l'orange", () => {
    const row = (o: { validUntil?: string | null; hasFile?: boolean; signedVersion?: string | null }) => [
      {
        employeeId: "e",
        name: "Ana",
        training: { validUntil: o.validUntil ?? null, hasFile: o.hasFile ?? true },
        signedVersion: o.signedVersion === undefined ? HYGIENE_RULES_VERSION : o.signedVersion,
      },
    ];
    const tone = (o: Parameters<typeof row>[0]) => personnelStatus(row(o) as never, "2026-11-15").tone;
    expect([
      tone({}),
      tone({ signedVersion: null }),
      tone({ hasFile: false }),
      tone({ validUntil: "2026-11-01" }),
      personnelStatus([], "2026-11-15").tone,
    ]).toEqual(["success", "warning", "warning", "warning", "danger"]);
    const met = (staff: number, trained: number) => trainingObligationMet({ staff, trained });
    expect([met(1, 1), met(1, 0), met(0, 1)]).toEqual([true, false, false]);
  });

  it("thermomètre : à vérifier bientôt jusqu'au jour prévu, en retard le lendemain", () => {
    const state = (today: string) => thermoStatus({ day: "2026-11-01", conform: true }, today);
    // 30 jours après le 1er novembre : le 1er décembre.
    expect(["2026-11-25", "2026-11-26", "2026-12-01", "2026-12-02"].map((d) => state(d).status)).toEqual([
      "a_jour",
      "bientot",
      "bientot",
      "a_verifier",
    ]);
    expect(state("2026-12-01")).toMatchObject({ dueOn: "2026-12-01", daysLeft: 0 });
  });

  it("refroidissement : départ, mesures, puis fin, même à la même heure ; durée dite seulement avec son heure", () => {
    const at = new Date("2026-11-15T12:00:00Z");
    const p = (kind: "debut" | "point" | "fin", temp: string, when = at) => ({ kind, temp, at: when });
    const list = [p("fin", "8"), p("point", "40"), p("debut", "75"), p("point", "50", new Date(+at - 60_000))];
    expect(sortCurve(list).map((x) => x.temp)).toEqual(["75", "50", "40", "8"]);
    const text = (dangerMinutes: number | null, dangerExitAt: Date | null) =>
      dangerExitText({ dangerMinutes, dangerExitAt, status: "en_cours", endAt: null, targetTemp: "10.0" } as never);
    expect([text(45, null), text(null, at)]).toEqual(["en cours", "en cours"]);
    expect(text(45, at)).toBe("sous 10 °C en 45 min (à 13:00)");
  });

  it("liste de contrôle : un brouillon sans heure, sans numéro ou d'une autre version est refusé", () => {
    const f = new FormData();
    f.set("r:0", "oui");
    f.set("clientRef", "ref");
    const good = JSON.parse(checklistDraftFromForm(f, ["Frigo fermé"], 1_000)!) as Record<string, unknown>;
    const read = (o: object) => readChecklistDraft(JSON.stringify({ ...good, ...o }), 2_000, ["Frigo fermé"]);
    expect(read({})).toMatchObject({ at: 1_000, ref: "ref", answers: ["oui"] });
    for (const o of [{ v: 2 }, { at: "1000" }, { ref: 5 }, { ref: "" }, { items: "x" }, { comment: 1 }, { notes: [] }])
      expect(read(o), JSON.stringify(o)).toBeNull();
  });

  it("points refusés trop longs : le nombre qui reste, au singulier et au pluriel", () => {
    const point = (n: number) => ({ label: "x".repeat(n), comment: "a" });
    expect(refusedPointsText([point(690), point(10)])).toMatch(/ ; et 1 autre point dans la liste$/);
    expect(refusedPointsText([point(690), point(10), point(1)])).toMatch(/ ; et 2 autres points dans la liste$/);
  });
});

describe("équipe", () => {
  const shift = (endTime: string) => ({
    id: "s",
    employeeId: "e",
    team: "Salle",
    date: "2026-11-02",
    startTime: "19:00",
    endTime,
    breakMinutes: 30,
  });
  it("mineur de 16 ans : après 22 h, dérogation possible jusqu'à 23 h 30, interdit une minute plus tard", () => {
    const level = (end: string) =>
      checkEmployeeWeek("e", "Salle", "2026-11-02", [shift(end)], [], { birthDate: "2009-12-01" }).find((a) =>
        /^Mineur (après|la nuit)/.test(a.message),
      )?.level;
    expect(["22:00", "22:01", "23:30", "23:31"].map(level)).toEqual([undefined, "warning", "warning", "danger"]);
  });

  it("deux services collés : aucun repos entre les deux, c'est signalé", () => {
    const day = (date: string, start: string, end: string) => ({
      date,
      minutes: 360,
      bounds: { start: new Date(start), end: new Date(end) },
    });
    const overs = legalOvers("Salle", null, [
      day("2026-11-02", "2026-11-02T17:00:00Z", "2026-11-03T01:00:00Z"),
      day("2026-11-03", "2026-11-03T01:00:00Z", "2026-11-03T07:00:00Z"),
    ] as never);
    expect(overs.filter((o) => o.kind === "repos")).toEqual([
      { kind: "repos", date: "2026-11-03", minutes: 0, limit: expect.any(Number) },
    ]);
  });

  it("travail de nuit : les 365 jours d'avant aujourd'hui, ni plus ni moins", () => {
    const worked = (date: string, minutes = 480) =>
      isNightWorker([{ date, minutes, nightMin: 280 * 60 }], "2026-12-01");
    expect([worked("2025-12-01"), worked("2025-11-30"), worked("2026-11-30"), worked("2026-12-01")]).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(worked("2026-11-30", 0)).toBe(false);
  });

  it("visite médicale saisie le jour de la dernière : elle est faite, la suivante vient du délai légal", () => {
    expect(nextMedicalVisit({ last: "2026-01-10", next: "2026-01-10" })).toEqual({ on: "2031-01-10", legal: true });
    expect(nextMedicalVisit({ last: "2026-01-10", next: "2026-01-11" })).toEqual({ on: "2026-01-11", legal: false });
  });

  it("collègues absents : les jours qui se suivent sont réunis, une coupure d'un jour sépare", () => {
    const s = (employeeId: string, from: string, to: string, waiting = false): AwaySpan => ({
      employeeId,
      name: employeeId,
      from: `2026-11-${from}`,
      to: `2026-11-${to}`,
      part: "journee",
      waiting,
    });
    const away = (...l: AwaySpan[]) =>
      awayDuring({ employeeId: "moi", startDate: "2026-11-02", endDate: "2026-11-20", part: "journee" }, l).map(
        (x) => `${x.name} ${x.from.slice(8)}-${x.to.slice(8)}`,
      );
    expect(away(s("b", "05", "06"), s("a", "05", "06"), s("b", "03", "04"), s("a", "08", "30"))).toEqual([
      "a 05-06",
      "a 08-20",
      "b 03-06",
    ]);
    expect(away(s("a", "03", "04", true), s("a", "05", "06"))).toEqual(["a 05-06", "a 03-04"]);
  });

  it("jours nommés dans l'alerte de planning, du lundi au dimanche", () => {
    expect(daysLabel(["2026-12-14", "2026-12-15", "2026-12-19", "2026-12-20"])).toBe(
      "lun. 14/12, mar. 15/12, sam. 19/12, dim. 20/12",
    );
  });

  it("congé qui finit un jour férié : il est signalé", () => {
    const labels = (endDate: string) =>
      holidaysInLeave({ kind: "conge_paye", part: "journee", startDate: "2026-12-21", endDate }, "ouvrables", null).map(
        (h) => h.date,
      );
    expect([labels("2026-12-24"), labels("2026-12-25")]).toEqual([[], ["2026-12-25"]]);
  });

  it("contrats : nature déclarée, rangement du document signé, version du jour", () => {
    expect(dpaeContractNature("extra")).toEqual({
      code: "CDD",
      label: "Contrat à durée déterminée d'usage (extra)",
    });
    expect(
      ["contrat", "avenant", "solde_tout_compte", "releve_heures", "avertissement"].map(signatureFileCategory),
    ).toEqual(["contrat", "contrat", "fin_contrat", "releve_heures", "autre"]);
    const [a, b] = ["2026-12-01", "2027-01-01"].map((startDate) => ({ startDate, endDate: null }));
    expect([versionToday([a!, b!], "2026-11-01"), versionToday([a!, b!], "2027-01-01")]).toEqual([a, b]);
  });

  it("entretien prévu : seulement celui de la même sorte, pas encore fait", () => {
    const review = (id: string, kind: string, status: string) => ({
      id,
      kind,
      status,
      doneOn: null,
      scheduledOn: "2026-12-10",
    });
    const planned = (...l: ReturnType<typeof review>[]) =>
      reviewsDue("2026-01-01", l, "2026-11-15").find((r) => r.kind === "professionnel")!.planned;
    expect(planned(review("a", "annuel", "prevu"), review("b", "professionnel", "annule"))).toBeNull();
    expect(planned(review("c", "professionnel", "prevu"))).toEqual({ id: "c", scheduledOn: "2026-12-10" });
  });

  it("stagiaires arrivés après la fin de ce stage : ils ne comptent pas", () => {
    const later = (employeeId: string): OtherInternship => ({
      employeeId,
      startDate: "2026-06-01",
      endDate: "2026-07-31",
      position: "Cuisine",
      tutor: null,
      sameEstablishment: false,
    });
    const mine = { employeeId: "moi", startDate: "2026-03-01", endDate: "2026-04-30", position: "Salle", tutor: null };
    expect(hostWarnings(mine, ["a", "b", "c", "d"].map(later), 10)).toEqual([]);
    expect(hostWarnings({ ...mine, endDate: "2026-06-01" }, ["a", "b", "c", "d"].map(later), 10)).toHaveLength(1);
  });
});

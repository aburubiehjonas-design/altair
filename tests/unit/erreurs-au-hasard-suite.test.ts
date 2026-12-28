/** Suite des endroits où une erreur glissée au hasard n'était vue par aucun essai (tour 166). Données fictives, calculs à la main. */
import { describe, expect, it } from "vitest";
import type { AccessContext } from "@/lib/auth/permissions";
import {
  computePayrollTracking,
  computeSalesDetail,
  computeSalesMetrics,
  computeShiftCostStrip,
  Money,
  type DetailLineInput,
} from "@/lib/finance";
import { isBudgetBasis } from "@/lib/finance/budget-growth";
import { compareOffers, potentialSaving } from "@/lib/finance/supplier-offers";
import { buildPms, type PmsInput } from "@/lib/haccp/pms";
import { hubStatuses } from "@/lib/haccp/hub";
import { virguleOubliee } from "@/lib/haccp/virgule-oubliee";
import { allergenes } from "@/lib/haccp/visite-blanche-documents";
import { readFileUnit } from "@/lib/purchasing/file-unit";
import { newProductFromCount } from "@/lib/purchasing/imported-stock";
import { filterProducts } from "@/lib/purchasing/product-filter";
import { closeNames } from "@/lib/purchasing/product-search";
import { orderDoubt } from "@/lib/purchasing/typing-doubts";
import { unpricedLines } from "@/lib/purchasing/unpriced-note";
import { ratioPct } from "@/lib/stock/food-cost";
import { compareZones, NO_ZONE } from "@/lib/stock/storage-zones";
import { HIDDEN_ABSENCE, seesAbsenceReason, visibleAbsenceKind, withVisibleKinds } from "@/lib/team/absence-privacy";
import { proposePlanning } from "@/lib/team/auto-planning";
import { buildSessions, missesBreakEnd } from "@/lib/team/clock";
import { dpaeMissing } from "@/lib/team/dpae";
import { buildDpaeXml, type DpaeXmlInput } from "@/lib/team/dpae-xml";
import { leavesOverCap } from "@/lib/team/leave-caps";
import { firstVisitDue } from "@/lib/team/medical-visit";
import { belowMinimum } from "@/lib/team/minimum-wage";
import { addDays } from "@/lib/team/planning";
import { frDate, watchItems, type WatchEmployee } from "@/lib/team/rh";
import { cdiDoc } from "@/lib/team/templates";
import { timesheetDays, type TimesheetShift } from "@/lib/team/timesheet";

const compte = (...droits: string[]) => ({ permissions: new Set(droits) }) as unknown as AccessContext;
const nov = { from: "2026-11-01", to: "2026-11-30" };

describe("motif d'absence", () => {
  it("lu par qui gère l'équipe ou les données réservées, chacun seul ; par personne d'autre", () => {
    const voit = (...droits: string[]) => seesAbsenceReason(compte(...droits));
    expect([voit("team.manage"), voit("team.sensitive")]).toEqual([true, true]);
    expect([voit(), voit("team.view", "planning.view", "planning.manage")]).toEqual([false, false]);
  });
  it("arrêt maladie caché au chef de cuisine, avec son commentaire ; congé payé écrit", () => {
    const chef = compte("team.view", "planning.manage");
    expect([visibleAbsenceKind(chef, "maladie"), visibleAbsenceKind(chef, "conge_paye")]).toEqual([
      HIDDEN_ABSENCE,
      "conge_paye",
    ]);
    const lignes = [{ kind: "maladie", comment: "grippe", note: "voir certificat" }];
    expect(withVisibleKinds(chef, lignes)).toEqual([{ kind: HIDDEN_ABSENCE, comment: null, note: null }]);
    expect(withVisibleKinds(compte("team.sensitive"), lignes)).toEqual(lignes);
  });
});

let n = 0;
const vente = (over: Partial<DetailLineInput>): DetailLineInput => ({
  id: `l${++n}`,
  establishmentId: "E1",
  businessDate: "2026-11-02",
  ticketRef: `T${n}`,
  amountHt: "100.00",
  vatRate: "0.1000",
  vatAmount: "10.00",
  amountTtc: "110.00",
  covers: null,
  paymentMethod: null,
  status: "real_unvalidated",
  batchId: "b",
  formatVersion: 2,
  ...over,
});

describe("ventes", () => {
  const chiffres = (sales: DetailLineInput[]) =>
    computeSalesMetrics({ period: nov, sales: sales as never, payments: [], lastSyncAt: null, isDemo: false });
  it("catégories : 100 € classés sur 125 €, soit 80 % ; l'avis dit les 20 % restants", () => {
    const c = chiffres([vente({ category: "Plats" }), vente({ amountHt: "25.00" })]).byCategory.coverage;
    expect(Number(c.value)).toBe(80);
    expect(c.warnings.join(" ")).toMatch(/^20(,00)? % du CA HT/);
  });
  it("meilleurs produits : part de chacun dans le total", () => {
    const r = chiffres([
      vente({ product: "Burger", quantity: "1", amountHt: "75.00" }),
      vente({ product: "Salade", quantity: "1", amountHt: "25.00" }),
    ]).topProducts.rows;
    expect(r.map((x) => Number(x.sharePct.value))).toEqual([75, 25]);
  });
  it("une seule ligne au nom d'un serveur suffit à cacher le détail sans le droit Équipe", () => {
    expect(chiffres([vente({ serverName: "Julie" }), vente({})]).serverHidden).toBe(true);
    expect(chiffres([vente({}), vente({ serverName: " " })]).serverHidden).toBe(false);
  });
  it("couverts jamais saisis : donnée manquante, pas zéro", async () => {
    const d = await computeSalesDetail({ period: nov, lines: [vente({})], lastSyncAt: null, isDemo: false });
    expect(d.kpis.covers.value).toBeNull();
    expect(d.kpis.covers.warnings.join(" ")).toContain("Donnée manquante");
  });
});

describe("finance", () => {
  it("coût matière d'un tout petit chiffre d'affaires : 0,10 € sur 0,50 €, soit 20 % ; rien sur zéro", () => {
    expect(ratioPct(Money.of("0.10"), Money.of("0.50"))!.toFixed(1)).toBe("20.0");
    expect(ratioPct(Money.of("0.10"), Money.zero())).toBeNull();
  });
  it("budget du jour à zéro : aucun pourcentage, jamais une division par zéro", () => {
    const r = computeShiftCostStrip({
      days: ["2026-11-02"],
      shifts: [{ id: "s", employeeId: "eva", date: "2026-11-02", startTime: "10:00", minutes: 60 }],
      establishmentId: "e",
      versions: [],
      employees: [{ id: "eva", rate: "12", weeklyMinutes: 2100 }],
      budgets: new Map([["2026-11-02", { value: "0", source: "jour" as const }]]),
      minProductivity: "60",
      maxCostPct: "30",
    });
    expect(r.days[0]).toMatchObject({ cost: "12.00", costPct: null, overCostPct: false });
  });
  it("base d'un objectif : seulement les deux connues", () => {
    expect(["last_year", "previous_month", "autre", null, 1].map(isBudgetBasis)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
  it("offres : la meilleure d'abord, l'écart des autres au dixième", () => {
    const offre = (id: string, priceHt: string) => ({ id, priceHt, contentQuantity: "1", contentUnit: "kg" });
    const r = compareOffers([offre("cher", "4.00"), offre("bas", "3.00")], "kg");
    // 1 ÷ 3 = 33,333… %.
    expect(r.rows.map((x) => [x.offer.id, x.best, x.gapPct?.toString()])).toEqual([
      ["bas", true, "0"],
      ["cher", false, "33.3"],
    ]);
  });
  it("économie possible : lue sur 365 jours, aujourd'hui compris", () => {
    const f = potentialSaving({
      lastPaidNormalized: "5",
      best: "4",
      quantity12mInBase: "10",
      baseLabel: "au kg",
      firstPurchaseDate: "2025-01-01",
      today: "2026-12-31",
      isDemo: false,
    });
    expect(f.period).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(Number(f.value)).toBe(10);
  });
  it("suivi de la paie : prime du jour comptée dans le réel de l'équipe, repas sans valeur et pointages dits", () => {
    const r = computePayrollTracking({
      period: { from: "2026-11-02", to: "2026-11-08" },
      today: "2026-11-04",
      planned: [],
      actual: [
        {
          establishmentId: "e",
          employeeId: "eva",
          team: "Salle",
          date: "2026-11-02",
          minutes: 60,
          rate: "12",
          method: "validated",
        },
      ],
      extras: [
        { establishmentId: "e", employeeId: "eva", team: "Salle", date: "2026-11-04", kind: "prime", gross: "50" },
        { establishmentId: "e", employeeId: "eva", team: "Salle", date: "2026-11-05", kind: "prime", gross: "7" },
      ],
      versions: [],
      salesByDay: new Map(),
      threshold: null,
      pendingClock: 1,
      unvaluedMeals: 2,
      paidLeavePct: "0",
      isDemo: false,
      now: "2026-11-04T12:00:00.000Z",
    });
    // 1 h à 12 € et la prime d'aujourd'hui ; celle de demain n'est que prévue.
    expect(Number(r.actualGross.value)).toBe(62);
    expect(Number(r.plannedGross.value)).toBe(57);
    expect(Number(r.teams[0]!.actual.gross)).toBe(62);
    expect(Number(r.teams[0]!.planned.gross)).toBe(57);
    expect(r.actualGross.reliability).toBe("low");
    expect(r.warnings.join(" ")).toContain("2 repas validés non valorisés");
  });
});

describe("achats", () => {
  it("inventaire importé : un prix d'un euro tout rond est celui du kilo", () => {
    expect(newProductFromCount("500", "g", "1")).toMatchObject({ quantity: "0.5", unit: "kg", price: "1" });
  });
  it("unités du fichier : un seul article dans le colis reste compris", () => {
    expect(readFileUnit("1 x 2 kg")).toMatchObject({ count: "1", each: { quantity: "2", unit: "kg" } });
    expect(readFileUnit("carton de 1")).not.toBeNull();
    expect(readFileUnit("carton de 0")).toBeNull();
  });
  it("recherche : un nom qui commence par un des mots passe devant un mot coupé", () => {
    const noms = filterProducts([{ name: "Caillait entier" }, { name: "Lait entier" }], "entier lait");
    expect(noms.map((x) => x.name)).toEqual(["Lait entier", "Caillait entier"]);
  });
  it("noms proches : un mot trop court n'est jamais corrigé, même avec un mot long à côté", () => {
    expect(closeNames(["Mozzarella di bufala"], "mozarella di")).toEqual(new Set(["Mozzarella di bufala"]));
    expect(closeNames(["Mozzarella di bufala"], "mozarella de")).toBeNull();
  });
  it("commande : question posée à cinq fois l'habitude, pas juste en dessous", () => {
    const l = (amount: string) => orderDoubt([{ name: "Citron", unit: "kg", amount, usual: "10" }]);
    expect(l("50")).toContain("50 kg au lieu de 10 kg");
    expect(l("49.9")).toBeNull();
  });
  it("prix à confirmer : avant réception, prix nul ; après, seulement une ligne reçue sans prix", () => {
    const l = (unitPriceHt: string, receivedQuantity: string | null, receivedUnitPriceHt: string | null) =>
      [{ unitPriceHt, receivedQuantity, receivedUnitPriceHt }] as const;
    expect([unpricedLines(l("0", null, null), false), unpricedLines(l("2", null, null), false)]).toEqual([1, 0]);
    const recu = (...x: Parameters<typeof l>) => unpricedLines(l(...x), true);
    expect([recu("0", "3", "0"), recu("0", "3", "2"), recu("0", "0", "0"), recu("0", null, null)]).toEqual([
      1, 0, 0, 0,
    ]);
    expect(recu("2", "3", "0")).toBe(0);
  });
  it("zones : deux fois la même sont égales, « Sans zone » compris", () => {
    expect([compareZones(NO_ZONE, NO_ZONE), compareZones("Bar", "Bar")]).toEqual([0, 0]);
    expect([compareZones(NO_ZONE, "Bar"), compareZones("Bar", NO_ZONE)]).toEqual([1, -1]);
  });
});

describe("hygiène", () => {
  it("accueil : un contrôle sans page connue n'ajoute aucune pastille", () => {
    const s = hubStatuses({ gaps: [{ id: "inconnu", severity: "mineur" }], ok: [], level: "satisfaisant" } as never);
    expect(Object.keys(s)).toEqual(["/haccp/visite-blanche"]);
  });
  it("allergènes à compléter : un plat, puis plusieurs", () => {
    const titre = (incomplete: number) => {
      let vu: { title: string } | null = null;
      allergenes({
        i: { allergens: { dishes: 5, incomplete } },
        q: "",
        check: (g: { title: string } | null) => void (vu = g),
      } as never);
      return (vu as { title: string } | null)?.title ?? null;
    };
    expect([titre(1), titre(3), titre(0)]).toEqual([
      "Allergènes à compléter pour un plat",
      "Allergènes à compléter pour 3 plats",
      null,
    ]);
  });
  it("plan de maîtrise sanitaire : responsable et plages manquants dits, arbre numéroté de Q1 à Q4", () => {
    const plan = (responsibleName: string | null, tempMax: string | null) =>
      JSON.stringify(
        buildPms({
          establishment: {
            name: "T",
            company: null,
            addressLine: null,
            postalCode: null,
            city: null,
            siret: null,
            apeCode: null,
          },
          activity: null,
          profile: responsibleName ? { responsibleName } : null,
          equipment: [
            {
              name: "Cellule",
              kind: "cellule",
              location: null,
              tempTracked: true,
              tempMin: null,
              tempMax,
              readingsPerDay: 1,
              serviceEveryMonths: null,
              servicePartner: null,
              sensor: false,
            },
          ],
          cleaning: [],
          checklists: [],
          coolingMethods: [],
          shelfLife: { recipes: [], items: [] },
          suppliers: [],
          pest: null,
          lab: null,
          records: [],
          corrective: { total: 0, open: 0 },
          today: "2026-12-19",
        } as unknown as PmsInput),
      );
    const [vide, complet] = [plan(null, null), plan("Lucie Fictive", "3")];
    expect(vide).toContain("maîtrise sanitaire non désignée");
    expect(vide).toContain("Plage de température non réglée : Cellule.");
    expect(complet).not.toContain("non désignée");
    expect(complet).not.toContain("Plage de température non réglée");
    expect(complet).toMatch(/"Q1 (oui|non), Q2 (oui|non), Q3 (oui|non), Q4 (oui|non)"/);
  });
  it("virgule oubliée : rien à proposer quand elle est déjà écrite", () => {
    expect([virguleOubliee("35", "0", "4"), virguleOubliee("3,5", "0", "4"), virguleOubliee("", "0", "4")]).toEqual([
      "3,5",
      null,
      null,
    ]);
  });
});

describe("équipe", () => {
  it("date écrite : jour, mois, année et rien d'autre", () => {
    expect(frDate("2026-12-08")).toBe("08/12/2026");
  });
  it("fin de pause oubliée : seulement quand la pause va jusqu'au départ", () => {
    const at = (heure: string) => new Date(`2026-11-10T${heure}:00Z`);
    const debut = [
      { kind: "in" as const, at: at("09:00") },
      { kind: "break_start" as const, at: at("11:00") },
    ];
    const oublie = buildSessions([...debut, { kind: "out", at: at("15:00") }]).sessions[0]!;
    const tard = buildSessions([...debut, { kind: "break_end", at: at("14:57") }, { kind: "out", at: at("15:00") }])
      .sessions[0]!;
    expect([oublie.breakUnended, tard.breakUnended]).toEqual([true, true]);
    expect([oublie, tard].map(missesBreakEnd)).toEqual([true, false]);
  });
  it("relevé d'heures : une journée validée à moitié dans un seul restaurant suffit à la dire partielle", () => {
    const s = (establishmentId: string, startTime: string, endTime: string, valide: boolean): TimesheetShift => ({
      date: "2026-11-10",
      establishmentId,
      startTime,
      endTime,
      breakMinutes: 0,
      actualStart: null,
      actualEnd: null,
      actualBreakMinutes: null,
      noShow: false,
      validatedAt: valide ? new Date("2026-11-11T08:00:00Z") : null,
    });
    const partielle = (soir: boolean) =>
      timesheetDays(
        "2026-11",
        [s("a", "08:00", "10:00", true), s("b", "11:00", "14:00", true), s("b", "18:00", "22:00", soir)],
        [],
        [],
      )[9]!.partial;
    expect([partielle(false), partielle(true)]).toEqual([true, false]);
  });
  it("congé pour enfant malade : le 1er janvier compte dans l'année", () => {
    const jour = (date: string) => ({ date, kind: "enfant_malade", part: "journee" });
    const suite = ["2026-03-02", "2026-03-03", "2026-03-04"].map(jour);
    const avis = (premier: string) => leavesOverCap([jour(premier), ...suite], "2026-03-01", "2026-03-31");
    expect(avis("2026-01-01")).toEqual([expect.stringContaining("4 jours")]);
    expect(avis("2025-12-31")).toEqual([]);
  });
  it("première visite médicale : 90 jours dès 18 ans, avant l'embauche pour un mineur", () => {
    const limite = (birthDate: string) =>
      firstVisitDue({ hiredOn: "2026-11-02", kind: "cdi", birthDate, on: "2026-11-02" })!.limit;
    expect(limite("2008-11-02")).toBe(addDays("2026-11-02", 90));
    expect(limite("2008-11-03")).toBe("2026-11-01");
  });
  it("apprenti sans date de naissance connue : salaire non contrôlé, sans erreur", () => {
    const c = { kind: "apprentissage", hourlyGross: "5", weeklyHours: "35", level: "I", step: "1" } as never;
    expect(belowMinimum(c, null, "2026-11-02", "2026-09-01")).toBeNull();
    expect(belowMinimum(c, "2008-01-01", "2026-11-02", null)).toBeNull();
  });
  it("contrat à remettre : orange jusqu'au dernier jour, rouge le lendemain", () => {
    const e = {
      id: "e1",
      name: "Salarié Fictif",
      position: null,
      contract: { kind: "cdd", startDate: "2026-11-02", endDate: "2027-06-30", trialEndDate: null },
      hiredOn: "2026-11-02",
      dpaeMissing: false,
      workPermitExpiry: null,
      medicalVisitDate: "2026-11-02",
      medicalVisitNextDue: null,
      pendingSignatures: 0,
      cpPrevBalance: null,
      bankYearEnd: null,
      unsignedCdd: { startedOn: "2026-11-02", before: "2026-11-04" },
    } as unknown as WatchEmployee;
    const vu = (today: string) => {
      const x = watchItems([e], today, { sensitive: true, yearEndBank: false }).find((i) =>
        i.key.startsWith("contrat_remis"),
      )!;
      return [x.severity, x.title];
    };
    expect(vu("2026-11-04")).toEqual(["orange", "Contrat à durée déterminée à remettre"]);
    expect(vu("2026-11-05")).toEqual(["rouge", "Contrat à durée déterminée pas encore remis"]);
  });
  it("planning proposé : la productivité inconnue est dite", async () => {
    const days = Array.from({ length: 7 }, (_, i) => ({
      date: addDays("2026-12-07", i),
      forecastHt: null,
      closed: false,
      labels: [],
    }));
    const avis = async (targetProductivityHt: string | null) =>
      (
        await proposePlanning({
          monday: "2026-12-07",
          days,
          targetProductivityHt,
          historyRevenueHt: null,
          history: [],
          historyWeeks: 8,
          employees: [],
          existing: [],
          previousDay: [],
          absences: [],
        })
      ).warnings.join(" ");
    expect(await avis(null)).toContain("Productivité visée inconnue");
    expect(await avis("60")).not.toContain("Productivité visée inconnue");
  });
  it("déclaration d'embauche : numéro de sécurité sociale demandé s'il manque ; raison sociale à 32 lettres", () => {
    const manque = (socialSecurity: string | null) =>
      dpaeMissing({} as never, { socialSecurity } as never, { kind: "cdi" } as never).some((x) =>
        x.startsWith("Numéro de sécurité sociale"),
      );
    expect([manque(null), manque("295036912345651")]).toEqual([true, false]);
    const x: DpaeXmlInput = {
      employer: {
        siret: "12345678900007",
        legalName: "A".repeat(40),
        apeCode: "56.10A",
        urssafCode: "999",
        street: "1 rue de l'Exemple",
        postalCode: "75011",
        city: "Paris",
      },
      employee: {
        birthName: "Fictive",
        usualName: "Fictive",
        firstName: "Léa",
        gender: "F",
        nir: null,
        birthDate: "1995-03-01",
        birthPlace: "Lyon",
        birthDepartment: "69",
      },
      contract: {
        nature: "CDI",
        startDate: "2026-12-14",
        hireTime: "09:30",
        endDate: null,
        healthServiceCode: "123",
        trialDays: 60,
      },
    };
    expect(buildDpaeXml(x, { test: true, today: "2026-12-10" })).toContain(`Designation.Text>${"A".repeat(32)}<`);
  });
  it("contrat de 36 h : temps plein avec heures supplémentaires, jamais temps partiel", () => {
    const texte = (weeklyHours: string) =>
      JSON.stringify(
        cdiDoc(
          { companyName: "Exemple", siret: "98765432100011", city: "Paris" } as never,
          { gender: "F", firstName: "Lucie", lastName: "Fictive", birthName: "Fictive" } as never,
          {
            id: "c",
            kind: "cdi",
            startDate: "2026-12-01",
            position: "Serveuse",
            category: "employe",
            weeklyHours,
          } as never,
          { team: "Salle" },
          new Date("2026-12-01T10:00:00Z"),
        ),
      );
    expect(texte("36")).not.toContain("temps partiel");
    expect(texte("36")).toContain("majorations pour heures supplémentaires incluses");
    expect(texte("34")).toContain("temps partiel");
  });
});

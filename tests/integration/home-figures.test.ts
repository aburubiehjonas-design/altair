import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { groupPapers, papersToDeposit } from "@/lib/services/administratif/administratif-ensemble";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { and, eq, lt } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { addDocument } from "@/lib/services/finance/business-docs";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { createEmployee } from "@/lib/services/team/team";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import * as payablesService from "@/lib/services/finance/payables";
import { calendarForecast, createForecastEvent, deleteForecastEvent } from "@/lib/services/finance/forecast-calendar";
import { homeFigures } from "@/lib/services/steering/home-figures";
import { homeHidden, saveHomeVisible } from "@/lib/services/steering/home-prefs";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { serviceBriefing } from "@/lib/services/steering/service-briefing";
import { addDaysIso } from "@/lib/reports/period";
import { HOME_ITEMS } from "@/lib/home/prefs";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 23/12/2026, chantier 08 (Accueil). Données fictives, résultats attendus calculés à la main.
const plain = (v: string | null) => v?.replace(/[\u00a0\u202f]/g, " ");
const TODAY = "2026-12-23";
const NOW = new Date(`${TODAY}T09:00:00Z`);
const FINANCE = ["finance"] as const;
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let cafe: string, bistrot: string, voisin: string;

/** Une vente par jour, du premier au dernier jour compris. */
async function sales(
  { org: { id: org }, userId: user }: typeof A,
  est: string,
  from: string,
  to: string,
  amountHt: string,
) {
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: org,
      establishmentId: est,
      source: "csv",
      fileName: "t.csv",
      fileSha256: `${est}-${from}`,
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: from,
      periodTo: to,
      status: "completed",
      importedBy: user,
    })
    .returning();
  const days: string[] = [];
  for (let d = from; d <= to; d = addDaysIso(d, 1)) days.push(d);
  await db.insert(schema.salesEntries).values(
    days.map((d) => ({
      organizationId: org,
      establishmentId: est,
      batchId: batch!.id,
      businessDate: d,
      ticketRef: d,
      amountHt,
      vatRate: "0.1000",
      vatAmount: "0",
      amountTtc: amountHt,
      rowHash: `${est}-${d}`,
    })),
  );
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Accueil");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Accueil SAS" });
  cafe = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café" })).id;
  bistrot = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  const cb = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  voisin = (await createEstablishment(B.ctx, { companyId: cb.id, name: "Voisin" })).id;
  // Café : 1 000 € par jour cette année jusqu'à hier, 800 € l'an dernier. Bistrot : 500 € par jour, arrêté le 20.
  await sales(A, cafe, "2026-11-01", "2026-12-22", "1000.00");
  await sales(A, cafe, "2025-11-01", "2026-01-31", "800.00");
  await sales(A, bistrot, "2026-12-01", "2026-12-20", "500.00");
  await sales(B, voisin, "2026-12-01", "2026-12-22", "99999.00");
  await db.insert(schema.monthlyBudgets).values({
    organizationId: A.org.id,
    establishmentId: cafe,
    month: "2026-12-01",
    revenueHt: "40000",
  });
});
afterAll(async () => {
  await pool.end();
});

const tiles = async (ids: string[], ctx = A.ctx) => {
  const f = await homeFigures(ctx, FINANCE, ids, TODAY);
  return { f, tile: (k: string) => f!.tiles.find((t) => t.key === k)! };
};

describe("Accueil › chiffres clés", () => {
  it("un restaurant : jour, mois, prévision et objectif calculés à la main", async () => {
    const { f, tile } = await tiles([cafe]);
    expect(f).toMatchObject({
      period: { from: "2026-12-01", to: "2026-12-22" },
      monthName: "décembre",
      noSales: false,
    });
    expect(tile("ca-jour")).toMatchObject({
      label: "Ventes d'hier",
      note: null,
      change: { text: "+25,0 %", tone: "good" },
    });
    expect(tile("ca-jour").figure.value).toBe("1000.00");
    // 22 jours × 1 000 € face à 22 × 800 €.
    expect(Number(tile("ca-mois").figure.value)).toBe(22000);
    expect(tile("ca-mois").change?.text).toBe("+25,0 %");
    // Prévision d'un jour : moyenne de l'an dernier = 800 €. Fin de mois : 22 000 + 9 × 800 = 29 200 €, 73 % de 40 000.
    expect(Number(tile("prevu-jour").figure.value)).toBe(800);
    expect(tile("fin-mois").alert).toBe(true);
    expect(plain(tile("fin-mois").note)).toBe("73 % de l'objectif (40 000 €)");
    expect(Number(tile("fin-mois").figure.value)).toBe(29200);
  });

  it("un événement noté dans Prévisions compte aussi sur l'accueil : mêmes montants que la page", async () => {
    const event = await createForecastEvent(A.ctx, {
      establishmentId: cafe,
      label: "Marché de Noël",
      fromDay: TODAY,
      toDay: TODAY,
      impactPct: "50",
    });
    const { tile } = await tiles([cafe]);
    const page = await calendarForecast(A.ctx, [cafe], { from: TODAY, to: "2027-01-05" });
    await deleteForecastEvent(A.ctx, event.id);
    // 800 € + 50 % = 1 200 € aujourd'hui ; fin de mois : 29 200 + 400.
    expect(Number(tile("prevu-jour").figure.value)).toBe(1200);
    expect(tile("prevu-jour").note).toBe("Marché de Noël");
    expect(tile("prevu-jour").figure.value).toBe(page.days[0]!.revenue.value);
    expect(Number(tile("fin-mois").figure.value)).toBe(29600);
  });

  it("ventes en retard : les jours pas encore reçus gardent leur prévision dans la fin de mois", async () => {
    // Bistrot sans ventes l'an dernier : on le lui donne le temps du test, 400 € par jour.
    await sales(A, bistrot, "2025-11-01", "2026-01-31", "400.00");
    const { tile } = await tiles([bistrot]);
    await db
      .delete(schema.salesEntries)
      .where(and(eq(schema.salesEntries.establishmentId, bistrot), lt(schema.salesEntries.businessDate, "2026-02-01")));
    // 20 jours reçus × 500 € + 11 jours prévus (21 au 31) × 400 €.
    expect(Number(tile("fin-mois").figure.value)).toBe(14400);
  });

  it("données absentes : « manquantes », jamais 0", async () => {
    const { tile } = await tiles([cafe]);
    for (const k of ["salaires", "achats", "prime"])
      expect(tile(k).figure).toMatchObject({ value: null, status: "missing" });
  });

  it("deux restaurants : jour comparé à restaurants égaux, objectif partiel non additionné", async () => {
    const { tile } = await tiles([cafe, bistrot]);
    expect(tile("ca-jour")).toMatchObject({ note: "1 restaurant sur 2", change: { text: "+25,0 %" } });
    expect(Number(tile("ca-mois").figure.value)).toBe(32000);
    expect(tile("fin-mois")).toMatchObject({ note: "pas d'objectif fixé", figure: { value: null, status: "missing" } });
  });

  it("restaurant ouvert en cours de mois l'an dernier : aucune hausse annoncée, la raison est écrite", async () => {
    const co = await createCompany(B.ctx, { legalName: "Récent SAS" });
    const recent = (await createEstablishment(B.ctx, { companyId: co.id, name: "Récent" })).id;
    await sales(B, recent, "2025-12-20", "2026-01-31", "1000.00");
    await sales(B, recent, "2026-11-01", "2026-12-22", "1000.00");
    const one = await tiles([recent], B.ctx);
    // Vingt-deux jours face à trois : « +633 % » serait faux. Hier se compare, le jour existait déjà.
    expect(one.tile("ca-mois")).toMatchObject({ change: null, note: "moins d'un an de ventes", alert: false });
    for (const k of ["resultat", "salaires", "achats", "prime"]) expect(one.tile(k).change).toBeNull();
    expect(one.tile("ca-jour").change?.direction).toBe("flat");
    const both = await tiles([recent, voisin], B.ctx);
    expect(both.tile("ca-mois").note).toBe("moins d'un an de ventes pour 2 restaurants sur 2");
    expect(both.tile("ca-jour").change).toBeNull();
  });

  it("restaurant dont les ventes n'arrivent plus : la date du dernier jour reçu est écrite", async () => {
    const { tile } = await tiles([bistrot]);
    expect(tile("ca-jour").label).toBe("Ventes du dimanche 20");
    expect(tile("ca-mois")).toMatchObject({ note: "ventes reçues jusqu'au 20 déc.", alert: true });
    // Vingt jours face à vingt-deux : aucune évolution ni alerte tirée d'un mois incomplet.
    for (const k of ["ca-mois", "resultat", "salaires", "achats", "prime"]) expect(tile(k).change).toBeNull();
    expect(tile("resultat")).toMatchObject({ note: "ventes incomplètes", alert: false });
    const both = await tiles([cafe, bistrot]);
    expect(both.tile("ca-mois").note).toBe("ventes en retard pour 1 restaurant sur 2");
  });

  it("coût nourriture au-dessus de l'objectif du mois : dit sur la case Achats, pas la première semaine (C08-166)", async () => {
    const C = await makeTenant("Objectif");
    const co = await createCompany(C.ctx, { legalName: "Objectif SAS" });
    const est = (await createEstablishment(C.ctx, { companyId: co.id, name: "Objectif" })).id;
    await sales(C, est, "2026-12-01", "2026-12-22", "1000.00");
    const buy = (day: string, amountHt: string, category: "food" | "payroll" = "food") =>
      createExpense(C.ctx, {
        establishmentId: est,
        category,
        label: "Charge fictive",
        amountHt,
        periodStart: day,
        periodEnd: day,
        vatRate: "5.5",
        dataStatus: "real_unvalidated",
      });
    await buy("2026-12-03", "2000");
    const achats = async (today: string) =>
      (await homeFigures(C.ctx, FINANCE, [est], today))!.tiles.find((t) => t.key === "achats")!;
    // Sans objectif : rien à comparer.
    expect(await achats(TODAY)).toMatchObject({ note: null, alert: false });
    await db.insert(schema.monthlyBudgets).values({
      organizationId: C.org.id,
      establishmentId: est,
      month: "2026-12-01",
      foodCostPct: "28",
    });
    // Le 4 décembre : 2 000 € pour 3 000 € de ventes, trop tôt pour conclure.
    expect(await achats("2026-12-04")).toMatchObject({ note: null, alert: false });
    // 2 000 / 22 000 = 9,1 % : objectif tenu, la case n'ajoute rien.
    expect(await achats(TODAY)).toMatchObject({ note: null, alert: false });
    // (2 000 + 5 700) / 22 000 = 35 %.
    await buy("2026-12-10", "5700");
    const over = await achats(TODAY);
    expect(over.alert).toBe(true);
    expect(plain(over.note)).toBe("nourriture 35,0 %, objectif 28,0 %");
    // Deux jours de ventes pas reçus : aucun dépassement affirmé, et « Coûts principaux » le dit aussi (C08-167).
    expect(await achats("2026-12-25")).toMatchObject({ note: "ventes incomplètes", alert: false });
    await buy("2026-12-10", "4400", "payroll");
    const late = (await homeFigures(C.ctx, FINANCE, [est], "2026-12-25"))!;
    expect(late.tiles.find((t) => t.key === "prime")!.note).toBe("ventes incomplètes");
  });

  it("aucune vente : une seule invitation à relier la caisse", async () => {
    const co = await createCompany(B.ctx, { legalName: "Vide SAS" });
    const vide = (await createEstablishment(B.ctx, { companyId: co.id, name: "Vide" })).id;
    expect((await tiles([vide], B.ctx)).f).toMatchObject({ noSales: true, lastSale: null });
  });

  it("C08-234 : fermeture notée, le mois sans vente dit « fermé » et l'arrêt des ventes n'alerte pas", async () => {
    const H = schema.haccpDaySettings;
    await db.insert(H).values({
      organizationId: A.ctx.organizationId,
      establishmentId: bistrot,
      closures: [{ from: "2026-12-21", to: "2027-03-14", label: "Fermeture d'hiver" }],
    });
    const at = async (ids: string[], day: string) => (await homeFigures(A.ctx, FINANCE, ids, day))!;
    const month = (f: Awaited<ReturnType<typeof at>>) => f.tiles.find((t) => t.key === "ca-mois")!;
    const f = await at([bistrot], "2027-01-08");
    expect(month(f)).toMatchObject({ note: "fermé sur ces jours", alert: false });
    expect(month(f).figure.value).toBeNull();
    expect(f.shut).toBe(true);
    expect(await at([bistrot], "2027-02-28")).toMatchObject({ noSales: true, lastSale: "2026-12-20", shut: true });
    // Un seul des deux est fermé : l'alerte reste.
    expect((await at([cafe, bistrot], "2027-02-28")).shut).toBe(false);
    await db.delete(H).where(eq(H.establishmentId, bistrot));
  });

  it("ventes arrêtées depuis plus de six semaines : la dernière date connue, pas l'accueil d'un nouveau restaurant", async () => {
    const f = await homeFigures(A.ctx, FINANCE, [cafe, bistrot], "2027-02-28");
    expect(f).toMatchObject({ noSales: true, lastSale: "2026-12-22" });
    expect((await homeFigures(A.ctx, FINANCE, [bistrot], "2027-02-28"))?.lastSale).toBe("2026-12-20");
    expect((await tiles([cafe])).f?.lastSale).toBeNull();
  });

  it("droits : ni sans le module, ni sans « finance.view », ni pour le restaurant d'un autre compte", async () => {
    expect(await homeFigures(A.ctx, ["haccp"], [cafe], TODAY)).toBeNull();
    expect(await homeFigures({ ...A.ctx, role: "chef" }, FINANCE, [cafe], TODAY)).toBeNull();
    expect(await homeFigures(A.ctx, FINANCE, [], TODAY)).toBeNull();
    await expect(homeFigures(A.ctx, FINANCE, [voisin], TODAY)).rejects.toThrow();
    await expect(homeFigures({ ...A.ctx, establishmentIds: [bistrot] }, FINANCE, [cafe], TODAY)).rejects.toThrow();
  });
});

describe("Accueil › À faire et Aujourd'hui", () => {
  it("factures en retard et documents échus, dans le restaurant choisi seulement", async () => {
    await db.insert(schema.pennylaneRecords).values(
      (["2026-12-10", "2026-12-15", "2027-01-10"] as const).map((dueDate, i) => ({
        organizationId: A.org.id,
        establishmentId: cafe,
        kind: "supplier_invoice",
        paymentStatus: "unpaid",
        externalId: `h${i}`,
        thirdParty: "MAREE FICTIVE",
        date: "2026-11-20",
        dueDate,
        amount: "100.50",
        remaining: "100.50",
        raw: { payment_status: "to_be_paid" },
      })),
    );
    await addDocument(
      A.ctx,
      { establishmentId: cafe, category: "assurance", title: "Assurance fictive", expiresOn: "2026-12-01" } as never,
      null,
    );
    const todo = await homeTodo(A.ctx, FINANCE, NOW, [cafe]);
    expect(todo.tasks.map((t) => [t.module, t.level, t.title])).toEqual([
      ["administratif", "urgent", "Document échu : Assurance fictive"],
      ["finance", "semaine", "2 factures en retard de paiement"],
      ["administratif", "temps", expect.stringMatching(/^\d+ papiers à déposer$/)],
    ]);
    // Tour 31 : le nombre est celui du tableau des papiers par restaurant (Administratif), et le lien ouvre ce qui reste à traiter.
    const [papers] = await groupPapers(A.ctx, { now: NOW, ids: [cafe] });
    expect(todo.tasks[2]).toMatchObject({
      title: `${papers!.missing} papiers à déposer`,
      href: `/administratif/documents?e=${cafe}&voir=deposer`,
    });
    // Tour 54 (C08-188) : la liste ouverte compte autant de papiers que la tâche.
    const board = await adminBoard(A.ctx, cafe, { now: NOW });
    expect(await papersToDeposit(A.ctx, [...board.pieces, ...board.others])).toHaveLength(papers!.missing);
    expect(plain(todo.tasks[1]!.detail)).toBe("201,00 € TTC · la plus ancienne était due le 10/12/2026");
    expect(todo).toMatchObject({ covered: ["finance", "administratif"], failed: [], sites: { read: 1, total: 1 } });
    // Le bistrot n'a plus de ventes depuis le 20 (C08-224) ; rien du café ne s'y mêle.
    expect((await homeTodo(A.ctx, FINANCE, NOW, [bistrot])).tasks.map((t) => [t.level, t.title])).toEqual([
      ["semaine", "Ventes à importer"],
      ["temps", expect.stringMatching(/^\d+ papiers à déposer$/)],
    ]);
  });

  it("salarié au planning puis déclaré malade : compté absent, pas présent ; un repos travaillé reste présent", async () => {
    const D = await makeTenant("Équipe fictive");
    const co = await createCompany(D.ctx, { legalName: "Équipe SAS" });
    const est = (await createEstablishment(D.ctx, { companyId: co.id, name: "Salle" })).id;
    const person = (firstName: string) =>
      createEmployee(D.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      });
    const [malade, repos] = [await person("Ana"), await person("Luc")];
    for (const e of [malade, repos])
      await createShift(D.ctx, {
        establishmentId: est,
        employeeId: e.id,
        date: TODAY,
        startTime: "18:00",
        endTime: "23:00",
      } as never);
    await setAbsence(D.ctx, { employeeId: malade.id, date: TODAY, kind: "maladie" });
    await setAbsence(D.ctx, { employeeId: repos.id, date: TODAY, kind: "repos_hebdo" });
    expect((await serviceBriefing(D.ctx, ["rh"], NOW)).team).toEqual({ midi: 0, soir: 1, open: 0, away: 1 });

    // Après minuit, le service d'hier qui finit à 1 h est encore là ; une fois fini, la journée qui commence (C11-094).
    await createShift(D.ctx, {
      establishmentId: est,
      employeeId: (await person("Zoé")).id,
      date: TODAY,
      startTime: "19:00",
      endTime: "01:00",
    } as never);
    const nuit = (hhmm: string) => new Date(`${addDaysIso(TODAY, 1)}T${hhmm}:00+01:00`);
    expect((await serviceBriefing(D.ctx, ["rh"], nuit("00:30"))).team).toEqual({
      midi: 0,
      soir: 2,
      open: 0,
      away: 1,
      eve: true,
    });
    expect((await serviceBriefing(D.ctx, ["rh"], nuit("01:30"))).team).toEqual({ midi: 0, soir: 0, open: 0, away: 0 });

    // Deux restaurants : la tuile dit où sont les shifts à pourvoir et les absents (C11-096).
    const autre = (await createEstablishment(D.ctx, { companyId: co.id, name: "Terrasse" })).id;
    await createShift(D.ctx, {
      establishmentId: autre,
      employeeId: null,
      team: "Salle",
      date: TODAY,
      startTime: "18:00",
      endTime: "23:00",
    } as never);
    expect((await serviceBriefing(D.ctx, ["rh"], NOW)).team).toMatchObject({
      open: 1,
      away: 1,
      openAt: autre,
      awayAt: est,
    });
    expect((await serviceBriefing(D.ctx, ["rh"], NOW, undefined, [autre])).team).toEqual({
      midi: 0,
      soir: 0,
      open: 1,
      away: 0,
    });
  });

  it("commande jamais partie chez le fournisseur : à transmettre, jamais « attendue aujourd'hui » ; retards de 60 jours", async () => {
    const D = await makeTenant("Achats fictifs");
    const co = await createCompany(D.ctx, { legalName: "Achats SAS" });
    const est = (await createEstablishment(D.ctx, { companyId: co.id, name: "Cuisine" })).id;
    const supplier = async (name: string) => (await createSupplier(D.ctx, { name })).id;
    const [parti, muet, vieux] = [await supplier("Primeur A"), await supplier("Marée B"), await supplier("Cave C")];
    const order = (supplierId: string, number: string, expectedDate: string, emailedTo: string | null) => ({
      organizationId: D.org.id,
      establishmentId: est,
      supplierId,
      number,
      expectedDate,
      emailedTo,
      status: "sent" as const,
      orderedAt: NOW,
      createdBy: D.userId,
    });
    await db
      .insert(schema.purchaseOrders)
      .values([
        order(parti, "F-1", TODAY, "a@exemple.test"),
        order(muet, "F-2", TODAY, null),
        order(vieux, "F-3", addDaysIso(TODAY, -40), "c@exemple.test"),
        order(vieux, "F-4", addDaysIso(TODAY, -90), "c@exemple.test"),
      ]);
    expect((await serviceBriefing(D.ctx, ["achats"], NOW)).deliveries).toEqual({
      today: ["Primeur A"],
      late: 1,
      unsent: 1,
    });
    const todo = await homeTodo(D.ctx, ["achats"], NOW);
    expect(todo.tasks.map((t) => [t.level, t.title])).toEqual([
      ["urgent", "Transmettre la commande à Marée B"],
      ["jour", "Recevoir Primeur A"],
      ["semaine", "Recevoir Cave C"],
      ["temps", expect.stringContaining("papiers à déposer")],
    ]);
  });

  it("neuf restaurants : la tâche urgente du dernier est bien dans « À faire »", async () => {
    const C = await makeTenant("Groupe fictif");
    const company = await createCompany(C.ctx, { legalName: "Groupe fictif SAS" });
    const ids: string[] = [];
    for (let n = 1; n <= 9; n++)
      ids.push((await createEstablishment(C.ctx, { companyId: company.id, name: `Restaurant fictif ${n}` })).id);
    await addDocument(
      C.ctx,
      { establishmentId: ids[8], category: "assurance", title: "Assurance fictive", expiresOn: "2026-12-01" } as never,
      null,
    );
    const todo = await homeTodo(C.ctx, FINANCE, NOW);
    expect(todo.sites).toEqual({ read: 9, total: 9 });
    expect(todo.tasks.map((t) => t.title)).toContain("Document échu : Assurance fictive");
  });

  it("une lecture en échec est dite, les autres modules restent affichés", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const spy = vi.spyOn(payablesService, "overduePayables").mockRejectedValue(new Error("panne"));
    const todo = await homeTodo(A.ctx, FINANCE, NOW, [cafe]);
    expect(todo.failed).toEqual(["finance"]);
    expect([...new Set(todo.tasks.map((t) => t.module))]).toEqual(["administratif"]);
    spy.mockRestore();
    log.mockRestore();
  });

  it("compte en lecture seule : aucun module annoncé « à jour », HACCP lu quand même", async () => {
    const todo = await homeTodo({ ...A.ctx, role: "viewer" }, ["haccp", "finance"], NOW);
    expect(todo.tasks).toEqual([]);
    expect(todo.covered).toEqual([]);
  });

  it("réservations du jour : annulées exclues, rien d'affiché pour un restaurant qui n'en reçoit pas", async () => {
    expect((await serviceBriefing(A.ctx, [], NOW)).bookings).toBeUndefined();
    const base = {
      organizationId: A.org.id,
      establishmentId: cafe,
      day: TODAY,
      time: "20:00",
      name: "Client fictif",
      startsAt: NOW,
      endsAt: new Date(NOW.getTime() + 3_600_000),
      createdBy: A.userId,
    };
    await db.insert(schema.reservations).values([
      { ...base, covers: 4, status: "confirmee" },
      { ...base, covers: 2, status: "en_attente" },
      { ...base, covers: 9, status: "annulee" },
    ] as never);
    // Compte de plusieurs restaurants : la carte ouvre celui qui reçoit (C08-187).
    expect((await serviceBriefing(A.ctx, [], NOW)).bookings).toEqual({
      count: 2,
      covers: 6,
      at: { id: cafe, name: null },
    });
    expect((await serviceBriefing(A.ctx, [], NOW, undefined, [cafe])).bookings).toEqual({ count: 2, covers: 6 });
    expect((await serviceBriefing(A.ctx, [], NOW, undefined, [bistrot])).bookings).toBeUndefined();
    expect((await serviceBriefing(B.ctx, [], NOW)).bookings).toBeUndefined();
  });
});

describe("Accueil › Personnaliser", () => {
  it("chacun son réglage, audité ; les blocs d'une autre origine sont gardés", async () => {
    expect((await homeHidden(A.ctx)).size).toBe(0);
    await saveHomeVisible(
      A.ctx,
      HOME_ITEMS.map((i) => i.key).filter((k) => k !== "pages"),
    );
    await saveHomeVisible(A.ctx, ["bref"]);
    expect(await homeHidden(A.ctx)).toEqual(new Set(HOME_ITEMS.map((i) => i.key).filter((k) => k !== "bref")));
    expect((await homeHidden(B.ctx)).size).toBe(0);
    const L = schema.dashboardLayouts;
    const rows = await db
      .select()
      .from(L)
      .where(and(eq(L.userId, A.userId), eq(L.organizationId, A.org.id)));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.preset).toBe("perso");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "dashboard.home.save"));
    expect(audit).toHaveLength(2);
    await expect(saveHomeVisible({ ...A.ctx, role: "staff" }, [])).rejects.toThrow();
  });

  it("avis sans réponse : l'accueil d'un restaurant ne compte pas ceux d'un autre (C08-186)", async () => {
    const review = {
      organizationId: A.org.id,
      establishmentId: cafe,
      source: "google",
      rating: 2,
      reviewedOn: TODAY,
      author: "Client fictif",
      text: "Avis fictif",
      fingerprint: "avis-fictif-c08-186",
      createdBy: A.userId,
    };
    await db.insert(schema.reviews).values(review as never);
    const count = async (only?: string[]) =>
      (await homeTodo(A.ctx, ["marketing"], NOW, only)).tasks.filter((t) => t.key === "marketing-avis").length;
    expect(await count()).toBe(1);
    expect(await count([cafe])).toBe(1);
    expect(await count([bistrot])).toBe(0);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { addSchedule, listSchedules, removeSchedule, runDueSchedules } from "@/lib/services/steering/reports";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense } from "@/lib/services/finance/expenses";
import { addReview } from "@/lib/services/marketing/reputation";
import { saveAccount } from "@/lib/services/finance/bank";
import { saveBudget } from "@/lib/services/finance/budget";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  groupDashboard,
  summaryRecipientCandidates,
  weeklyGroupSummary,
} from "@/lib/services/steering/group-dashboard";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-11-30";
const NOV = { from: "2026-11-01", to: "2026-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let soleil: string, lune: string, etoile: string, coSoleil: string, coEtoile: string, estB: string;

const sales = (rows: string[]) => ["date;reference;categorie;montant_ttc;taux_tva;couverts", ...rows].join("\n");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  B = await makeTenant("Voisin");
  coSoleil = (await createCompany(A.ctx, { legalName: "SAS Soleil" })).id;
  coEtoile = (await createCompany(A.ctx, { legalName: "SARL Étoile" })).id;
  soleil = (await createEstablishment(A.ctx, { companyId: coSoleil, name: "Le Soleil d'Or", city: "Paris" })).id;
  lune = (await createEstablishment(A.ctx, { companyId: coSoleil, name: "La Lune" })).id;
  etoile = (await createEstablishment(A.ctx, { companyId: coEtoile, name: "L'Étoile" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Ailleurs",
    })
  ).id;
  // Novembre : Soleil 2 000 € HT, Lune 1 000 € HT ; octobre : Soleil 1 000 € HT. L'Étoile n'a aucune vente.
  await importSalesFile(A.ctx, {
    establishmentId: soleil,
    fileName: "s.csv",
    content: sales([
      "2026-10-10;O1;Cuisine;1100,00;10;20",
      "2026-11-03;T1;Cuisine;1100,00;10;20",
      "2026-11-10;T2;Cuisine;1100,00;10;20",
    ]),
    today: TODAY,
  });
  await importSalesFile(A.ctx, {
    establishmentId: lune,
    fileName: "l.csv",
    content: sales(["2026-11-04;L1;Cuisine;1100,00;10;10"]),
    today: TODAY,
  });
  await importSalesFile(B.ctx, {
    establishmentId: estB,
    fileName: "b.csv",
    content: sales(["2026-11-04;B1;Cuisine;99000,00;10;10"]),
    today: TODAY,
  });
  await createExpense(A.ctx, {
    establishmentId: soleil,
    category: "food",
    label: "Marchandises",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "600",
    vatRate: "5.5",
    dataStatus: "real_unvalidated",
  });
  await createExpense(A.ctx, {
    establishmentId: lune,
    category: "food",
    label: "Marchandises",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "400",
    vatRate: "5.5",
    dataStatus: "real_unvalidated",
  });
  await addReview(A.ctx, { establishmentId: soleil, source: "google", reviewedOn: "2026-11-20", rating: 5 }, TODAY);
  await addReview(A.ctx, { establishmentId: lune, source: "google", reviewedOn: "2026-11-21", rating: 3 }, TODAY);
});
afterAll(async () => {
  await pool.end();
});

describe("tableau de bord groupe", () => {
  it("établissements regroupés par société, totaux par société et pour l'ensemble, repris du moteur du résultat", async () => {
    const g = await groupDashboard(A.ctx, NOV, "precedente", TODAY);
    expect(g.companies.map((c) => c.name)).toEqual(["SARL Étoile", "SAS Soleil"]);
    const soleilCo = g.companies.find((c) => c.id === coSoleil)!;
    expect(soleilCo.establishments.map((e) => e.name)).toEqual(["La Lune", "Le Soleil d'Or"]);
    expect(g.companies.find((c) => c.id === coEtoile)!.subtotal).toBeNull();
    const s = soleilCo.establishments.find((e) => e.establishmentId === soleil)!;
    expect(s.finance!.revenueHt.current.value).toBe("2000.00");
    expect(s.finance!.revenueHt.previous.value).toBe("1000.00");
    expect(s.finance!.revenueHt.previous.period).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(s.finance!.foodCostRatio.current.value).toBe("30.00");
    // Sous-total = même moteur appelé sur les établissements de la société (aucun recalcul à part).
    const ref = await getOperatingResult(A.ctx, [soleil, lune], NOV);
    expect(soleilCo.subtotal!.finance!.revenueHt.current.value).toBe(ref.revenueHt.value);
    expect(soleilCo.subtotal!.finance!.foodCostRatio.current.value).toBe(ref.foodCostRatio.value);
    expect(g.total!.finance!.revenueHt.current.value).toBe("3000.00");
    // L'Étoile sans vente : Donnée manquante, jamais 0.
    const et = g.companies.find((c) => c.id === coEtoile)!.establishments[0]!;
    expect(et.finance!.revenueHt.current.value).toBeNull();
    expect(et.finance!.revenueHt.current.status).toBe("missing");
    // Aucune donnée d'une autre organisation.
    expect(g.total!.finance!.revenueHt.current.value).not.toContain("99");
    expect(g.establishmentCount).toBe(3);
  });

  it("classement, avis, conformité non vérifiable et alertes", async () => {
    const g = await groupDashboard(A.ctx, NOV, "precedente", TODAY);
    expect(g.ranks.revenueHt!.get(soleil)).toBe("best");
    expect(g.ranks.revenueHt!.get(lune)).toBe("worst");
    expect(g.ranks.revenueHt!.has(etoile)).toBe(false);
    expect(g.ranks.foodCostRatio!.get(soleil)).toBe("best");
    expect(g.ranks.foodCostRatio!.get(lune)).toBe("worst");
    const line = (id: string) => g.companies.flatMap((c) => c.establishments).find((e) => e.establishmentId === id)!;
    expect(line(soleil).reviews!.average.value).toBe("5.0");
    expect(line(etoile).reviews!.average.value).toBeNull();
    expect(g.companies.find((c) => c.id === coSoleil)!.subtotal!.reviews!.average.value).toBe("4.0");
    expect(g.total!.reviews!.count.value).toBe("2");
    // Aucune obligation validée par un professionnel : non vérifiable partout.
    expect(line(soleil).readiness!.value).toBeNull();
    expect(g.total!.readiness!.status).toBe("missing");
    expect(line(soleil).alerts!.danger.value).toMatch(/^\d+$/);
  });

  it("comparaison N-1 et droits : périmètre limité, rôle sans finance, autre organisation", async () => {
    const n1 = await groupDashboard(A.ctx, NOV, "n1", TODAY);
    expect(n1.previous).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    expect(n1.companies[1]!.establishments[1]!.finance!.revenueHt.previous.value).toBeNull();

    const manager = await groupDashboard(
      { ...A.ctx, role: "manager", establishmentIds: [lune] },
      NOV,
      "precedente",
      TODAY,
    );
    expect(manager.companies.flatMap((c) => c.establishments.map((e) => e.establishmentId))).toEqual([lune]);
    expect(manager.total).toBeNull();

    const chef = await groupDashboard({ ...A.ctx, role: "chef" }, NOV, "precedente", TODAY);
    expect(chef.access).toEqual({ finance: false, reviews: false, compliance: false, bank: false });
    expect(chef.companies[1]!.establishments[0]!.finance).toBeNull();
    expect(chef.total!.reviews).toBeNull();

    await expect(groupDashboard({ ...A.ctx, role: "staff" }, NOV, "precedente", TODAY)).rejects.toThrow(
      PermissionDeniedError,
    );
    const other = await groupDashboard(B.ctx, NOV, "precedente", TODAY);
    expect(other.companies.flatMap((c) => c.establishments.map((e) => e.name))).toEqual(["Ailleurs"]);
  });

  it("trésorerie (somme des soldes connus) et objectif de CA du mois (module Budget)", async () => {
    await saveAccount(A.ctx, null, {
      establishmentId: soleil,
      name: "Compte courant",
      openingBalance: "5000,00",
      openingDate: "2026-11-01",
    });
    await saveAccount(A.ctx, null, {
      establishmentId: lune,
      name: "Compte courant",
      openingBalance: "1200,50",
      openingDate: "2026-11-01",
    });
    await saveBudget(A.ctx, { establishmentId: soleil, month: "2026-11", revenueHt: "2500" });
    const g = await groupDashboard(A.ctx, NOV, "precedente", TODAY);
    const line = (id: string) => g.companies.flatMap((c) => c.establishments).find((e) => e.establishmentId === id)!;
    expect(line(soleil).treasury!.value).toBe("5000.00");
    expect(line(etoile).treasury!.value).toBeNull();
    const sub = g.companies.find((c) => c.id === coSoleil)!.subtotal!;
    expect(sub.treasury!.value).toBe("6200.50");
    expect(g.total!.treasury!.value).toBe("6200.50");
    expect(g.total!.treasury!.warnings[0]).toMatch(/1 établissement\(s\) sans compte/);
    // Novembre terminé le 30 : 2 000 € réalisés pour 2 500 € d'objectif.
    expect(line(soleil).budget!.value).toBe("80.0");
    expect(line(lune).budget!.value).toBeNull();
    expect(sub.budget!.value).toBeNull();
    expect(sub.budget!.warnings[0]).toMatch(/1 établissement\(s\) sur 2/);
    const chef = await groupDashboard({ ...A.ctx, role: "chef" }, NOV, "precedente", TODAY);
    expect(chef.access.bank).toBe(false);
    expect(chef.total!.treasury).toBeNull();
  });

  it("envoi programmé du résumé : jour et heure choisis, gérant autorisé, e-mail réel en file une seule fois", async () => {
    await expect(
      addSchedule(
        { ...A.ctx, role: "chef" },
        { kind: "groupe", frequency: "weekly", weekdays: [3], recipients: "a@example.com" },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      addSchedule(A.ctx, { kind: "groupe", frequency: "weekly", weekdays: [], recipients: "a@example.com" }),
    ).rejects.toThrow(/jour d'envoi/);
    const manager = { ...A.ctx, role: "manager" as const };
    const people = await summaryRecipientCandidates(manager);
    expect(people.length).toBeGreaterThan(0);
    expect(people.every((x) => x.email.includes("@"))).toBe(true);
    expect(await summaryRecipientCandidates({ ...A.ctx, role: "chef" })).toEqual([]);
    const [me] = await db
      .update(schema.users)
      .set({ notificationPhone: "+33612345678" })
      .where(eq(schema.users.id, A.ctx.userId))
      .returning({ email: schema.users.email });
    const sc = await addSchedule(manager, {
      kind: "groupe",
      frequency: "weekly",
      weekdays: [3],
      sendTime: "08:30",
      attachPdf: true,
      notifyInApp: false,
      recipients: `associe@example.com, ${me!.email}`,
    });
    expect(sc).toMatchObject({
      kind: "groupe",
      name: "Résumé du groupe",
      establishmentId: null,
      attachPdf: false,
      weekdays: [3],
      sendTime: "08:30",
    });
    expect((await listSchedules(manager, db, { kind: "groupe" })).map((x) => x.s.id)).toEqual([sc.id]);
    await expect(listSchedules(manager)).rejects.toThrow(PermissionDeniedError);
    await db.update(schema.memberships).set({ role: "manager" }).where(eq(schema.memberships.userId, A.ctx.userId));
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "groupe@example.com", senderName: "Groupe", appUrl: "http://localhost:3000" },
    });
    const mails = () =>
      db
        .select()
        .from(schema.emailOutbox)
        .where(
          and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, "rapport")),
        );
    // Lundi 30/11 : avant le mercredi choisi, rien ; mercredi 02/12 avant 08:30, rien ; à 08:30, la semaine du 23 au 29/11 part.
    await runDueSchedules("2026-11-30", null, db, { hhmm: "09:00", isoWeekday: 1 });
    await runDueSchedules("2026-12-02", null, db, { hhmm: "08:15", isoWeekday: 3 });
    expect(await mails()).toHaveLength(0);
    expect((await runDueSchedules("2026-12-02", null, db, { hhmm: "08:30", isoWeekday: 3 })).sent).toBe(1);
    const sent = await mails();
    expect(sent.map((m) => m.toEmail).sort()).toEqual(["associe@example.com", me!.email].sort());
    // SMS par le centre de notifications : seulement le membre destinataire qui a un numéro ; prestataire simulé, rien ne part.
    const sms = await db
      .select()
      .from(schema.notificationDeliveries)
      .where(
        and(
          eq(schema.notificationDeliveries.organizationId, A.ctx.organizationId),
          eq(schema.notificationDeliveries.channel, "sms"),
        ),
      );
    expect(sms).toHaveLength(1);
    expect(sms[0]).toMatchObject({
      userId: A.ctx.userId,
      category: "resume_groupe",
      status: "simule",
      provider: "simule",
      target: "+33 •• •• 78",
    });
    expect(sent.every((m) => m.subject === "Résumé du groupe : du 23/11/2026 au 29/11/2026")).toBe(true);
    expect(sent[0]!.subject).toBe("Résumé du groupe : du 23/11/2026 au 29/11/2026");
    expect(sent[0]!.text).toContain("Ensemble du groupe (3 établissements)");
    expect(sent[0]!.text).toContain("http://localhost:3000/groupe?from=2026-11-23&to=2026-11-29&cmp=precedente");
    expect(sent[0]!.attachmentId).toBeNull();
    await runDueSchedules("2026-12-03", null, db, { hhmm: "09:00", isoWeekday: 4 });
    expect(await mails()).toHaveLength(2);
    await db.update(schema.users).set({ notificationPhone: null }).where(eq(schema.users.id, A.ctx.userId));
    await removeSchedule(manager, sc.id);
    await db.update(schema.memberships).set({ role: "owner" }).where(eq(schema.memberships.userId, A.ctx.userId));
  });

  it("aperçu du résumé : semaine écoulée comparée à la précédente, sans mise en file", async () => {
    const { summary, dashboard } = await weeklyGroupSummary(A.ctx, "Groupe", "2026-11-12", "https://altair.example");
    expect(dashboard.period).toEqual({ from: "2026-11-02", to: "2026-11-08" });
    expect(dashboard.previous).toEqual({ from: "2026-10-26", to: "2026-11-01" });
    expect(summary.subject).toContain("du 02/11/2026 au 08/11/2026");
    expect(summary.text).toContain("Ensemble du groupe (3 établissements)");
    expect(summary.text).toContain("Le Soleil d'Or (SAS Soleil)");
    expect(summary.text).toContain("Donnée manquante");
    const { pool: p } = await import("@/lib/db/pool");
    const { rows } = await p.query("select count(*)::int as n from email_outbox where kind <> 'rapport'");
    expect(rows[0].n).toBe(0);
  });
});

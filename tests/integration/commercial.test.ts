import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createQuote, sendQuote, setDepositReceived, setQuoteStatus } from "@/lib/services/finance/quotes";
import {
  LeadError,
  type LeadInput,
  addActivity,
  attachQuote,
  createLead,
  dueFollowUps,
  getLead,
  listLeads,
  setStage,
  updateLead,
} from "@/lib/services/marketing/commercial";
import { quotePaymentFigures } from "@/lib/commercial/payments";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
let otherEst: string;
const TODAY = "2026-11-28";
const lead = (): LeadInput => ({
  establishmentId: est,
  title: "Séminaire d'équipe",
  eventKind: "seminaire",
  eventDate: "2026-12-15",
  guests: "30",
  budgetTtc: "2 500,00",
  contactName: "Julie Test",
  company: "Test SAS",
  email: "julie.test@example.com",
  source: "telephone",
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Commercial");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  otherEst = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("commercial", () => {
  it("création : budget lu en euros, droits et cloisonnement", async () => {
    const l = await createLead(A.ctx, lead());
    expect(l).toMatchObject({ stage: "nouveau", budgetTtc: "2500.0000", guests: 30 });
    await expect(createLead(A.ctx, { ...lead(), budgetTtc: "2,5,0" })).rejects.toThrow(/Budget invalide/);
    await expect(createLead({ ...A.ctx, role: "chef" }, lead())).rejects.toThrow(PermissionDeniedError);
    await expect(createLead(B.ctx, lead())).rejects.toThrow(PermissionDeniedError);
    await expect(getLead(B.ctx, l.id, TODAY)).rejects.toThrow(LeadError);
  });

  it("appel noté : passe en « Contacté », relance programmée et due", async () => {
    const l = await createLead(A.ctx, { ...lead(), title: "Anniversaire 50 ans" });
    await addActivity(A.ctx, l.id, {
      kind: "appel",
      text: "Rappelée, attend le menu",
      nextActionOn: "2026-11-27",
      nextAction: "Envoyer le menu",
    });
    const g = await getLead(A.ctx, l.id, TODAY);
    expect(g.lead.stage).toBe("contacte");
    expect(g.overdue).toBe(true);
    expect(g.activities.map((a) => a.kind)).toEqual(expect.arrayContaining(["appel", "etape"]));
    expect((await dueFollowUps(A.ctx, [est], TODAY)).map((d) => d.id)).toContain(l.id);
    const list = await listLeads(A.ctx, { selection: est, filter: "a_relancer" }, TODAY);
    expect(list.leads.map((x) => x.id)).toEqual([l.id]);
    expect(list.due).toBe(1);
  });

  it("devis lié : envoyé → « Devis envoyé », accepté → « Gagné »", async () => {
    const l = await createLead(A.ctx, { ...lead(), title: "Dîner de Noël" });
    const q = await createQuote(
      A.ctx,
      {
        establishmentId: est,
        title: "Dîner de Noël",
        eventKind: "seminaire",
        guests: 30,
        clientName: "Julie Test",
        clientEmail: "julie.test@example.com",
        validUntil: "2026-12-20",
        lines: [{ label: "Menu", quantity: "30", unitPriceTtc: "50", vatRate: "10" }],
      },
      TODAY,
    );
    await attachQuote(A.ctx, l.id, q.id);
    await sendQuote(A.ctx, q.id, "http://h", { email: false });
    expect((await getLead(A.ctx, l.id, TODAY)).lead.stage).toBe("devis");
    await setQuoteStatus(A.ctx, q.id, "accepte", { name: "Julie Test" });
    const g = await getLead(A.ctx, l.id, TODAY);
    expect(g.lead.stage).toBe("gagne");
    expect(g.lead.closedAt).not.toBeNull();
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, l.id));
    expect(audit.filter((a) => a.action === "lead.stage").map((a) => a.after)).toEqual(
      expect.arrayContaining([
        { stage: "devis", via: `quote:${q.id}` },
        { stage: "gagne", via: `quote:${q.id}` },
      ]),
    );
    expect(g.quotes).toHaveLength(1);
    const all = await listLeads(A.ctx, { selection: est, filter: "tous" }, TODAY);
    expect(all.stats.wonTtc).toBe("1500.00");
    await expect(attachQuote(B.ctx, l.id, q.id)).rejects.toThrow(LeadError);
  });

  it("encaissement : un devis accepté reste à vérifier après acompte déclaré, même si la demande a été gagnée", async () => {
    const title = "Suivi encaissement du séminaire";
    const l = await createLead(A.ctx, { ...lead(), title, eventDate: TODAY });
    const q = await createQuote(
      A.ctx,
      {
        establishmentId: est,
        title,
        clientName: "Julie Test",
        validUntil: "2026-12-20",
        depositPercent: "30",
        lines: [{ label: "Menu", quantity: "30", unitPriceTtc: "50", vatRate: "10" }],
      },
      TODAY,
    );
    await attachQuote(A.ctx, l.id, q.id);
    const paymentList = () => listLeads(A.ctx, { selection: est, filter: "encaissements", q: title }, TODAY);
    expect((await paymentList()).leads).toEqual([]);
    await sendQuote(A.ctx, q.id, "http://h", { email: false });
    await setQuoteStatus(A.ctx, q.id, "accepte", { name: "Julie Test" });

    expect((await paymentList()).leads).toMatchObject([
      { id: l.id, stage: "gagne", pendingDeposit: true, eventReachedWithPendingDeposit: true },
    ]);
    const [accepted] = (await getLead(A.ctx, l.id, TODAY)).quotes;
    expect(quotePaymentFigures(accepted!, TODAY, false).figures.map((f) => f.value)).toEqual([
      "1500.00",
      "450.00",
      "1050.00",
      null,
    ]);

    await setDepositReceived(A.ctx, q.id, TODAY);
    expect((await paymentList()).leads).toMatchObject([
      { id: l.id, stage: "gagne", pendingDeposit: false, eventReachedWithPendingDeposit: false },
    ]);
    const [recorded] = (await getLead(A.ctx, l.id, TODAY)).quotes;
    expect(quotePaymentFigures(recorded!, TODAY, false).figures.at(-1)).toMatchObject({
      value: null,
      status: "missing",
    });

    await setQuoteStatus(A.ctx, q.id, "annule", { reason: "Prestation annulée" });
    expect((await paymentList()).leads).toEqual([]);
  });

  it("encaissement : périmètre société et établissement, y compris si une demande liée a été déplacée", async () => {
    const title = "Suivi encaissement de la brasserie";
    const l = await createLead(A.ctx, { ...lead(), title, establishmentId: otherEst });
    const q = await createQuote(
      A.ctx,
      {
        establishmentId: otherEst,
        title,
        clientName: "Julie Test",
        validUntil: "2026-12-20",
        lines: [{ label: "Menu", quantity: "2", unitPriceTtc: "50", vatRate: "10" }],
      },
      TODAY,
    );
    await attachQuote(A.ctx, l.id, q.id);
    await sendQuote(A.ctx, q.id, "http://h", { email: false });
    await setQuoteStatus(A.ctx, q.id, "accepte", { name: "Julie Test" });
    const options = { selection: "all", filter: "encaissements", q: title } as const;
    const limited = { ...A.ctx, establishmentIds: [est] };
    expect((await listLeads(A.ctx, options, TODAY)).leads).toMatchObject([{ id: l.id, pendingDeposit: false }]);
    expect((await listLeads(limited, options, TODAY)).leads).toEqual([]);
    expect((await listLeads(B.ctx, options, TODAY)).leads).toEqual([]);
    await expect(listLeads({ ...A.ctx, role: "chef" }, options, TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(getLead(limited, l.id, TODAY)).rejects.toThrow(PermissionDeniedError);

    await updateLead(A.ctx, l.id, { ...lead(), title });
    expect((await listLeads(limited, options, TODAY)).leads).toEqual([]);
    expect((await getLead(limited, l.id, TODAY)).quotes).toEqual([]);
  });

  it("recherche : % et _ sont cherchés tels quels", async () => {
    await createLead(A.ctx, { ...lead(), title: "Remise 100% groupe" });
    expect(
      (await listLeads(A.ctx, { selection: est, filter: "tous", q: "%" }, TODAY)).leads.map((x) => x.title),
    ).toEqual(["Remise 100% groupe"]);
    expect((await listLeads(A.ctx, { selection: est, filter: "tous", q: "S_minaire" }, TODAY)).leads).toHaveLength(0);
  });

  it("perdue : raison obligatoire ; modification journalisée", async () => {
    const l = await createLead(A.ctx, { ...lead(), title: "Mariage" });
    await expect(setStage(A.ctx, l.id, "perdu")).rejects.toThrow(/pourquoi/);
    await setStage(A.ctx, l.id, "perdu", { lostReason: "prix", note: "Trop cher" });
    expect((await getLead(A.ctx, l.id, TODAY)).lead).toMatchObject({ stage: "perdu", lostReason: "prix" });
    await expect(setStage(A.ctx, l.id, "perdu", { lostReason: "prix" })).rejects.toThrow(/déjà/);
    await updateLead(A.ctx, l.id, { ...lead(), title: "Mariage (juin)" });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["lead.create", "lead.stage", "lead.update", "lead.activity", "lead.attach_quote"]),
    );
    const perdus = await listLeads(A.ctx, { selection: est, filter: "perdus", q: "juin" }, TODAY);
    expect(perdus.leads).toHaveLength(1);
  });
});

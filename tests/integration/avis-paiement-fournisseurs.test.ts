import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import {
  paymentNoticeLog,
  paymentNoticeSuppliers,
  runPaymentNoticesFor,
  runSupplierPaymentNotices,
  setPaymentNoticesEnabled,
  setSupplierPaymentNotice,
} from "@/lib/services/purchasing/supplier-payment-notices";
import { canResend } from "@/lib/services/core/mail-envoi";
import { dropPastMails, PAST_REASON } from "@/lib/services/core/mail-perimes";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

// Avis de paiement : factures et virements Pennylane fictifs posés directement. Transport « log » : aucun e-mail ne part.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, maree: string, martin: string;
const NOW = new Date();
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(NOW);
const CFG = { address: "resto@test.local", senderName: "Avis Paris", appUrl: "https://altair.paris" };
const base = () => ({ organizationId: A.org.id, establishmentId: est, kind: "supplier_invoice", raw: {} });
const outbox = () =>
  db
    .select()
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "avis_paiement")));
const run = () => runPaymentNoticesFor(A.org.id, NOW, db, CFG);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avis", "owner", ["achats", "finance"]);
  B = await makeTenant("Voisin", "owner", ["achats", "finance"]);
  const co = await createCompany(A.ctx, { legalName: "Avis SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Avis Paris" })).id;
  maree = (await createSupplier(A.ctx, { name: "Marée Durand", email: "compta@maree.test" })).id;
  martin = (await createSupplier(A.ctx, { name: "Boucherie Martin", email: "factures@martin.test" })).id;
  await createSupplier(A.ctx, { name: "Primeur Sans Mail" });
  // Déjà payée avant l'activation : jamais d'e-mail.
  await db.insert(schema.pennylaneRecords).values({
    ...base(),
    externalId: "old",
    number: "MD-OLD",
    thirdParty: "MAREE DURAND SAS",
    date: addDays(TODAY, -30),
    amount: "80.00",
    remaining: "0",
    paymentStatus: "paid",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Avis de paiement aux fournisseurs", () => {
  it("éteint par défaut : rien ; à l'activation, l'historique est rangé sans e-mail", async () => {
    expect(await run()).toEqual({ emails: 0, invoices: 0, archived: 0 });
    await setPaymentNoticesEnabled(A.ctx, true);
    expect(await run()).toMatchObject({ emails: 0, archived: 1 });
    expect(await outbox()).toHaveLength(0);
    const log = await paymentNoticeLog(A.ctx);
    expect(log.map((l) => [l.number, l.status])).toEqual([["MD-OLD", "historique"]]);
  });

  it("factures payées dans Pennylane : un seul e-mail au fournisseur qui les liste, jamais deux fois", async () => {
    await db.insert(schema.pennylaneRecords).values([
      {
        ...base(),
        externalId: "1",
        number: "MD-1",
        thirdParty: "MAREE DURAND",
        date: addDays(TODAY, -10),
        amount: "221.55",
        remaining: "0",
        paymentStatus: "paid",
      },
      {
        ...base(),
        externalId: "2",
        number: "MD-2",
        thirdParty: "Marée Durand",
        date: addDays(TODAY, -8),
        amount: "100.00",
        remaining: "0",
        paymentStatus: "paid",
      },
    ]);
    expect(await run()).toMatchObject({ emails: 1, invoices: 2 });
    const [m] = await outbox();
    expect(m!.toEmail).toBe("compta@maree.test");
    expect(m!.subject).toBe("Paiement de 2 factures : Avis Paris");
    expect(m!.text).toContain("Facture n° MD-1");
    expect(m!.text).toContain("221,55");
    expect(m!.text).toContain("Facture n° MD-2");
    expect(await run()).toMatchObject({ emails: 0, invoices: 0 });
    expect(await outbox()).toHaveLength(1);
  });

  it("ancienne fiche archivée au même nom : le fournisseur en service est prévenu quand même (C03-207)", async () => {
    const [old] = await db
      .insert(schema.suppliers)
      .values({
        organizationId: A.org.id,
        name: "Maree Durand SARL",
        email: "ancien@maree.test",
        archivedAt: NOW,
        createdBy: A.userId,
      })
      .returning({ id: schema.suppliers.id });
    await db.insert(schema.pennylaneRecords).values({
      ...base(),
      externalId: "jumeau",
      number: "MD-3",
      thirdParty: "MAREE DURAND",
      date: addDays(TODAY, -7),
      amount: "42.00",
      remaining: "0",
      paymentStatus: "paid",
    });
    expect(await run()).toMatchObject({ emails: 1, invoices: 1 });
    const m = (await outbox()).find((x) => x.text.includes("MD-3"))!;
    expect(m.toEmail).toBe("compta@maree.test");
    await db.delete(schema.emailOutbox).where(eq(schema.emailOutbox.id, m.id));
    await db.delete(schema.supplierPaymentNotices).where(eq(schema.supplierPaymentNotices.invoiceNumber, "MD-3"));
    await db.delete(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.externalId, "jumeau"));
    await db.delete(schema.suppliers).where(eq(schema.suppliers.id, old!.id));
  });

  it("Finance masquée puis remise : ce qui a été payé entre-temps est rangé sans e-mail (C07-184)", async () => {
    await setModulePacks(A.ctx, ["achats"]);
    await db.insert(schema.pennylaneRecords).values({
      ...base(),
      externalId: "masque",
      number: "MD-MASQUE",
      thirdParty: "MAREE DURAND",
      date: addDays(TODAY, -40),
      amount: "55.00",
      remaining: "0",
      paymentStatus: "paid",
    });
    await setModulePacks(A.ctx, ["achats", "finance"]);
    expect(await run()).toMatchObject({ emails: 0 });
    const status = async (number: string) => (await paymentNoticeLog(A.ctx)).find((l) => l.number === number)?.status;
    expect(await status("MD-MASQUE")).toBe("historique");
    // Payée après le retour du module : le fournisseur est prévenu comme avant.
    await db.insert(schema.pennylaneRecords).values({
      ...base(),
      externalId: "retour",
      number: "MD-RETOUR",
      thirdParty: "MAREE DURAND",
      date: addDays(TODAY, -1),
      amount: "56.00",
      remaining: "0",
      paymentStatus: "paid",
    });
    expect(await run()).toMatchObject({ emails: 1, invoices: 1 });
    const m = (await outbox()).find((x) => x.text.includes("MD-RETOUR"))!;
    expect(m.text).not.toContain("MD-MASQUE");
    await db.delete(schema.emailOutbox).where(eq(schema.emailOutbox.id, m.id));
  });

  it("paiement vu en pleine nuit : l'e-mail au fournisseur attend 7 h (audit notifications, tour 22)", async () => {
    await db.insert(schema.pennylaneRecords).values({
      ...base(),
      externalId: "nuit",
      number: "MD-NUIT",
      thirdParty: "MAREE DURAND",
      date: addDays(TODAY, -5),
      amount: "31.00",
      remaining: "0",
      paymentStatus: "paid",
    });
    process.env.ALTAIR_PUSH_NIGHT = "on";
    try {
      const night = new Date(`${TODAY}T01:00:00Z`);
      expect(await runPaymentNoticesFor(A.org.id, night, db, CFG)).toMatchObject({ emails: 1 });
    } finally {
      process.env.ALTAIR_PUSH_NIGHT = "off";
    }
    const m = (await outbox()).find((x) => x.text.includes("MD-NUIT"))!;
    expect(
      m.nextAttemptAt!.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }),
    ).toBe("07:00");
    await db.delete(schema.emailOutbox).where(eq(schema.emailOutbox.id, m.id));
  });

  it("facture dénotée avant 7 h : l'avis ne part pas, l'autre facture en reçoit un nouveau (C16-288)", async () => {
    const [kept, undone] = await db
      .insert(schema.pennylaneRecords)
      .values(
        ["MD-GARDE", "MD-ERREUR"].map((number, i) => ({
          ...base(),
          externalId: number,
          number,
          thirdParty: "MAREE DURAND",
          date: addDays(TODAY, -4),
          amount: `4${i}.00`,
          remaining: "0",
          paymentStatus: "paid",
        })),
      )
      .returning();
    expect(await run()).toMatchObject({ emails: 1, invoices: 2 });
    const first = (await outbox()).find((x) => x.text.includes("MD-ERREUR"))!;
    await db
      .update(schema.pennylaneRecords)
      .set({ paymentStatus: "unpaid", remaining: "41.00" })
      .where(eq(schema.pennylaneRecords.id, undone!.id));
    // Celui d'un autre fournisseur, toujours payé, n'est pas touché.
    await dropPastMails(A.org.id, db, new Date());
    const after = (await outbox()).find((x) => x.id === first.id)!;
    expect(after).toMatchObject({ status: "echec", lastError: PAST_REASON.payment });
    expect(canResend(after)).toBe(false);
    expect((await outbox()).filter((x) => x.lastError === PAST_REASON.payment)).toHaveLength(1);
    expect(await run()).toMatchObject({ emails: 1, invoices: 1 });
    const again = (await outbox()).filter((x) => x.status === "en_attente" && x.text.includes("MD-GARDE"));
    expect(again).toHaveLength(1);
    expect(again[0]!.text).not.toContain("MD-ERREUR");
    await dropPastMails(A.org.id, db, new Date());
    expect((await outbox()).find((x) => x.id === again[0]!.id)!.status).toBe("en_attente");
    for (const id of [first.id, again[0]!.id]) await db.delete(schema.emailOutbox).where(eq(schema.emailOutbox.id, id));
    for (const r of [kept!, undone!])
      await db.delete(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, r.id));
  });

  it("virement fait depuis la banque sans Pennylane : retrouvé dans les transactions, prévenu une fois, même quand Pennylane rapproche ensuite", async () => {
    const [inv] = await db
      .insert(schema.pennylaneRecords)
      .values([
        {
          ...base(),
          externalId: "3",
          number: "BM-77",
          thirdParty: "Boucherie Martin",
          date: addDays(TODAY, -6),
          amount: "450.00",
          remaining: "450.00",
          paymentStatus: "unpaid",
        },
        {
          ...base(),
          kind: "transaction",
          externalId: "t1",
          label: "VIR SEPA BOUCHERIE MARTIN FACT 77",
          date: addDays(TODAY, -1),
          amount: "-450.00",
        },
      ])
      .returning();
    expect(await run()).toMatchObject({ emails: 1, invoices: 1 });
    const mails = (await outbox()).filter((x) => x.toEmail === "factures@martin.test");
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe("Paiement de votre facture n° BM-77 : Avis Paris");
    expect(mails[0]!.text).toContain(`réglée le ${addDays(TODAY, -1).split("-").reverse().join("/")} par virement`);
    // Pennylane rapproche le virement : la facture passe « payée », aucun deuxième e-mail.
    await db
      .update(schema.pennylaneRecords)
      .set({ paymentStatus: "paid", remaining: "0" })
      .where(eq(schema.pennylaneRecords.id, inv!.id));
    expect(await run()).toMatchObject({ emails: 0 });
    const log = await paymentNoticeLog(A.ctx);
    expect(log.find((l) => l.number === "BM-77")).toMatchObject({ paidVia: "banque", status: "en_file" });
  });

  it("virement ambigu (deux factures du même montant) : on attend Pennylane", async () => {
    await db.insert(schema.pennylaneRecords).values([
      {
        ...base(),
        externalId: "4",
        number: "BM-80",
        thirdParty: "Boucherie Martin",
        date: addDays(TODAY, -5),
        amount: "99.00",
        remaining: "99.00",
        paymentStatus: "unpaid",
      },
      {
        ...base(),
        externalId: "5",
        number: "BM-81",
        thirdParty: "Boucherie Martin",
        date: addDays(TODAY, -4),
        amount: "99.00",
        remaining: "99.00",
        paymentStatus: "unpaid",
      },
      {
        ...base(),
        kind: "transaction",
        externalId: "t2",
        label: "VIREMENT BOUCHERIE MARTIN",
        date: TODAY,
        amount: "-99.00",
      },
    ]);
    expect(await run()).toMatchObject({ emails: 0, invoices: 0 });
  });

  it("fournisseur exclu, sans e-mail ou inconnu : rien ne part, la raison est au journal", async () => {
    await setSupplierPaymentNotice(A.ctx, maree, false);
    await db.insert(schema.pennylaneRecords).values([
      {
        ...base(),
        externalId: "6",
        number: "MD-3",
        thirdParty: "Marée Durand",
        date: addDays(TODAY, -2),
        amount: "50.00",
        remaining: "0",
        paymentStatus: "paid",
      },
      {
        ...base(),
        externalId: "7",
        number: "PS-1",
        thirdParty: "Primeur sans mail",
        date: addDays(TODAY, -2),
        amount: "30.00",
        remaining: "0",
        paymentStatus: "paid",
      },
      {
        ...base(),
        externalId: "8",
        number: "X-1",
        thirdParty: "EDF",
        date: addDays(TODAY, -2),
        amount: "60.00",
        remaining: "0",
        paymentStatus: "paid",
      },
    ]);
    expect(await run()).toMatchObject({ emails: 0, archived: 3 });
    const log = await paymentNoticeLog(A.ctx);
    expect(
      Object.fromEntries(
        log.filter((l) => ["MD-3", "PS-1", "X-1"].includes(l.number ?? "")).map((l) => [l.number, l.status]),
      ),
    ).toEqual({ "MD-3": "desactive", "PS-1": "sans_email", "X-1": "fournisseur_inconnu" });
    const sup = await paymentNoticeSuppliers(A.ctx);
    expect(sup.find((s) => s.id === maree)).toMatchObject({ enabled: false, to: "compta@maree.test" });
    expect(sup.find((s) => s.id === martin)).toMatchObject({ enabled: true });
  });

  it("droits et isolation : seule la direction allume ; un autre restaurant ne voit rien", async () => {
    const viewer = { ...A.ctx, role: "viewer" as const };
    await expect(setPaymentNoticesEnabled(viewer, false)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(setSupplierPaymentNotice(B.ctx, martin, false)).rejects.toThrow("Fournisseur introuvable.");
    expect(await paymentNoticeLog(B.ctx)).toEqual([]);
    await accesArrete(A.org.id, true);
    expect(await runSupplierPaymentNotices(NOW)).toMatchObject({ organizations: 0 });
    await accesArrete(A.org.id, false);
    expect(await runSupplierPaymentNotices(NOW)).toMatchObject({ organizations: 1 });
  });

  it("éteint puis rallumé : ce qui a été payé entre-temps est rangé sans e-mail", async () => {
    await setPaymentNoticesEnabled(A.ctx, false);
    await db.insert(schema.pennylaneRecords).values({
      ...base(),
      externalId: "9",
      number: "BM-90",
      thirdParty: "Boucherie Martin",
      date: addDays(TODAY, -1),
      amount: "70.00",
      remaining: "0",
      paymentStatus: "paid",
    });
    expect(await run()).toEqual({ emails: 0, invoices: 0, archived: 0 });
    await setPaymentNoticesEnabled(A.ctx, true);
    expect(await run()).toMatchObject({ emails: 0 });
    expect((await paymentNoticeLog(A.ctx)).find((l) => l.number === "BM-90")?.status).toBe("historique");
  });
});

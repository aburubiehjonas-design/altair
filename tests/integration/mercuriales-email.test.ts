import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import {
  applyPendingPriceLines,
  assignReceivedPriceList,
  groupReceivedPriceLists,
  dismissPendingPriceLines,
  receivedPriceListFile,
  receivedPriceLists,
} from "@/lib/services/purchasing/price-list-inbox-recues";
import { PENDING_MAX, type InboxMessage } from "@/lib/services/purchasing/price-list-inbox-commun";
import {
  createEstablishmentPriceListInbox,
  createGroupPriceListInbox,
  disableEstablishmentPriceListInbox,
  disableGroupPriceListInbox,
  groupPriceListInbox,
  establishmentPriceListInboxes,
} from "@/lib/services/purchasing/price-list-inbox";
import {
  processPriceListMail,
  INBOX_MAILS_PER_DAY,
  mailsToRead,
  runPriceListInbox,
} from "@/lib/services/purchasing/price-list-inbox-traitement";
import { awaitsReview } from "@/lib/purchasing/price-list-inbox";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let A: T, B: T, C: T;
let estA: string, estB: string, estC: string;
let supA: string, supB: string;
let saumonA: string, saumonB: string, barA: string;
let groupToken: string;

const enc = (s: string) => new TextEncoder().encode(s);
const csv = (s: string) => ({ fileName: "mercuriale.csv", mime: "text/csv", size: s.length, content: enc(s) });
let n = 0;
const mail = (to: string, over: Partial<InboxMessage> = {}): InboxMessage => ({
  messageId: `<m${++n}@martin-mer.fr>`,
  from: "Pêcherie Martin <commandes@martin-mer.fr>",
  senderVerified: true,
  subject: "Mercuriale semaine 52",
  date: new Date("2026-12-21T07:00:00Z"),
  recipients: [to],
  attachments: [],
  ...over,
});

async function offerPrice(orgId: string, itemId: string) {
  const [o] = await db
    .select({ p: schema.supplierOffers.priceHt })
    .from(schema.supplierOffers)
    .where(and(eq(schema.supplierOffers.organizationId, orgId), eq(schema.supplierOffers.itemId, itemId)));
  return o?.p ?? null;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MercuA");
  B = await makeTenant("MercuB");
  C = await makeTenant("MercuC");
  for (const [t, set] of [
    [A, (id: string) => (estA = id)],
    [B, (id: string) => (estB = id)],
    [C, (id: string) => (estC = id)],
  ] as const) {
    const co = await createCompany(t.ctx, { legalName: `${t.org.name} SAS` });
    set((await createEstablishment(t.ctx, { companyId: co.id, name: `${t.org.name} Paris` })).id);
  }
  supA = (await createSupplier(A.ctx, { name: "Pêcherie Martin", email: "contact@martin-mer.fr" })).id;
  supB = (await createSupplier(B.ctx, { name: "Pêcherie Martin" })).id;
  saumonA = (
    await createProduct(A.ctx, {
      name: "Saumon",
      unit: "kg",
      category: "food",
      defaultSupplierId: supA,
      catalogPriceHt: "20,00",
    })
  ).id;
  barA = (
    await createProduct(A.ctx, {
      name: "Bar de ligne",
      unit: "kg",
      category: "food",
      defaultSupplierId: supA,
      catalogPriceHt: "30,00",
    })
  ).id;
  saumonB = (
    await createProduct(B.ctx, {
      name: "Saumon",
      unit: "kg",
      category: "food",
      defaultSupplierId: supB,
      catalogPriceHt: "19,00",
    })
  ).id;
  // Prix de départ antérieurs aux mercuriales des tests.
  await db.update(schema.purchaseItems).set({ catalogPriceDate: "2026-11-01" });
  // Groupe de la plateforme (A et B, deux comptes clients) avec son adresse de mercuriales.
  const [g] = await db.insert(schema.establishmentGroups).values({ name: "Groupe Mer" }).returning();
  await db.insert(schema.establishmentGroupEstablishments).values([
    { groupId: g!.id, establishmentId: estA },
    { groupId: g!.id, establishmentId: estB },
  ]);
  groupToken = "grpmer23";
  await db.insert(schema.priceListInboxes).values({ groupId: g!.id, token: groupToken });
});
afterAll(async () => {
  await pool.end();
});

describe("Mercuriales reçues par e-mail", () => {
  it("met à jour les prix de chaque compte du groupe ; l'écart trop grand et l'inconnu restent à vérifier", async () => {
    const m = mail(`altair+m-${groupToken}@gmail.com`, {
      attachments: [
        { fileName: "logo.png", mime: "image/png", size: 4000, content: new Uint8Array(4000) },
        csv("Désignation;Prix HT\nSaumon;21,50\nBar de ligne;45,00\nTurbot;38,00\n"),
      ],
    });
    const r = await processPriceListMail(m, new Date("2026-12-21T08:00:00Z"));
    expect(r).toEqual({ accounts: 1 }); // B : rien appliqué seul (fournisseur reconnu au nom seulement)
    // A : fournisseur reconnu au domaine de son e-mail (prouvé par Gmail) : appliqué. B : reconnu seulement au nom
    // « Pêcherie Martin » dans l'expéditeur : rien ne s'applique seul (audit sécurité du 21/12/2026).
    expect(await offerPrice(A.org.id, saumonA)).toBe("21.500000");
    expect(await offerPrice(B.org.id, saumonB)).not.toBe("21.500000");
    expect(await offerPrice(A.org.id, barA)).toBeNull();
    const [ra] = await receivedPriceLists(A.ctx);
    expect(ra).toMatchObject({ status: "a_verifier", applied: 1, supplierId: supA, fileName: "mercuriale.csv" });
    expect(ra!.pending.map((p) => [p.name, p.reason])).toEqual([
      ["Bar de ligne", "ecart"],
      ["Turbot", "non_reconnu"],
    ]);
    const [rb] = await receivedPriceLists(B.ctx);
    expect(rb).toMatchObject({ status: "a_verifier", applied: 0, supplierId: supB });
    expect(rb!.pending.find((p) => p.name === "Saumon")?.reason).toBe("non_verifie");
    // Le même e-mail relu au passage suivant n'est pas traité deux fois.
    expect(await processPriceListMail(m)).toEqual({ accounts: 0 });
    expect(await receivedPriceLists(A.ctx)).toHaveLength(1);
    // Historique et audit : la mercuriale reçue est tracée.
    const audits = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.org.id));
    expect(audits.map((x) => x.action)).toEqual(expect.arrayContaining(["price_list.apply", "price_list.mail"]));
  });

  it("isole les comptes : C ne voit rien, et la pièce jointe ne sort que pour le compte visé", async () => {
    expect(await receivedPriceLists(C.ctx)).toEqual([]);
    const [ra] = await receivedPriceLists(A.ctx);
    expect((await receivedPriceListFile(A.ctx, ra!.id))?.fileName).toBe("mercuriale.csv");
    expect(await receivedPriceListFile(C.ctx, ra!.id)).toBeNull();
  });

  it("applique une ligne vérifiée, puis laisse le reste de côté", async () => {
    const [ra] = await receivedPriceLists(A.ctx);
    const bar = ra!.pending.find((p) => p.name === "Bar de ligne")!;
    await expect(applyPendingPriceLines({ ...A.ctx, role: "viewer" }, ra!.id, [bar.line])).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(await applyPendingPriceLines(A.ctx, ra!.id, [bar.line])).toEqual({ applied: 1, left: 1, outdated: 0 });
    expect(await offerPrice(A.org.id, barA)).toBe("45.000000");
    await dismissPendingPriceLines(A.ctx, ra!.id);
    const [after] = await receivedPriceLists(A.ctx);
    expect(after!.reviewedAt).not.toBeNull();
    expect(after!.applied).toBe(2);
    // Laissée de côté : elle n'attend plus de décision, même si une ligne n'a pas été appliquée (CMD-360).
    expect([after!.status, after!.pending.length]).toEqual(["a_verifier", 1]);
    expect([awaitsReview(ra!), awaitsReview(after!)]).toEqual([true, false]);
  });

  it("expéditeur usurpé (« De » tapé à la main, non prouvé par Gmail) : aucun prix ne change, tout reste à vérifier", async () => {
    const before = await offerPrice(A.org.id, saumonA);
    const r = await processPriceListMail(
      mail(`altair+m-${groupToken}@gmail.com`, {
        senderVerified: false,
        attachments: [csv("Désignation;Prix HT\nSaumon;27,00\n")],
      }),
      new Date("2026-12-21T08:00:00Z"),
    );
    expect(r).toEqual({ accounts: 0 });
    expect(await offerPrice(A.org.id, saumonA)).toBe(before);
    const last = (await receivedPriceLists(A.ctx)).find((x) => x.pending.some((p) => p.rawPrice.includes("27")));
    expect(last).toMatchObject({ status: "a_verifier", applied: 0 });
    expect(last!.pending.map((p) => p.reason)).toEqual(["non_verifie"]);
    await dismissPendingPriceLines(A.ctx, last!.id);
  });

  it("ligne vérifiée en retard : datée de sa réception, elle ne remplace pas un prix plus récent (C03-028)", async () => {
    await processPriceListMail(
      mail(`altair+m-${groupToken}@gmail.com`, {
        date: new Date("2026-12-01T07:00:00Z"),
        attachments: [csv("Désignation;Prix HT\nBar de ligne;80,00\n")],
      }),
      new Date("2026-12-01T08:00:00Z"),
    );
    const late = (await receivedPriceLists(A.ctx)).find((x) => x.pending.some((p) => p.rawPrice.includes("80")))!;
    expect(await applyPendingPriceLines(A.ctx, late.id, [late.pending[0]!.line])).toMatchObject({
      applied: 0,
      outdated: 1,
    });
    // Gardé dans l'historique, il n'est pas annoncé « mis à jour » (C03-337).
    expect((await receivedPriceLists(A.ctx)).find((x) => x.id === late.id)).toMatchObject({ applied: 0 });
    expect(await offerPrice(A.org.id, barA)).toBe("45.000000"); // prix de la mercuriale du 21 décembre
    const [it] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, barA));
    expect(it!.catalogPriceHt).toBe("45.000000");
    const history = await db
      .select({ p: schema.supplierOfferPrices.priceHt, d: schema.supplierOfferPrices.effectiveDate })
      .from(schema.supplierOfferPrices)
      .innerJoin(schema.supplierOffers, eq(schema.supplierOffers.id, schema.supplierOfferPrices.offerId))
      .where(eq(schema.supplierOffers.itemId, barA));
    expect(history).toContainEqual({ p: "80.000000", d: "2026-12-01" });
  });

  it("adresse d'un établissement : sans pièce jointe, illisible, fournisseur inconnu", async () => {
    const v = await createEstablishmentPriceListInbox(C.ctx, estC);
    expect(v.token).toMatch(/^[a-z0-9]{8}$/);
    expect((await createEstablishmentPriceListInbox(C.ctx, estC)).id).toBe(v.id);
    await expect(createEstablishmentPriceListInbox(C.ctx, estA)).rejects.toThrow();
    const seen = await establishmentPriceListInboxes(C.ctx, estC);
    expect(seen.own?.id).toBe(v.id);
    expect(seen.groups).toEqual([]);
    const to = `x+m-${v.token}@gmail.com`;
    await processPriceListMail(mail(to));
    await processPriceListMail(mail(to, { attachments: [csv("rien d'utile ici\n")] }));
    await processPriceListMail(
      mail(to, { from: "inconnu@exemple.fr", attachments: [csv("Désignation;Prix HT\nSaumon;20,00\n")] }),
    );
    const mails = await db
      .select({ status: schema.priceListMails.status })
      .from(schema.priceListMails)
      .where(eq(schema.priceListMails.inboxId, v.id));
    expect(mails.map((x) => x.status).sort()).toEqual(["illisible", "sans_piece", "traite"]);
    const seenC = await receivedPriceLists(C.ctx);
    // La pièce illisible est signalée (C03-199), l'e-mail sans pièce jointe ne dérange personne.
    expect(seenC.map((x) => x.status).sort()).toEqual(["erreur", "fournisseur_inconnu"]);
    expect(seenC.find((x) => x.status === "erreur")).toMatchObject({ mailStatus: "illisible", hasFile: true });
    // C16-243 : l'alerte dit que rien n'a changé et quoi faire, pas seulement « non appliquée ».
    const alertes = await db
      .select({ title: schema.notifications.title, body: schema.notifications.body })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.organizationId, C.org.id), eq(schema.notifications.kind, "mercuriale_recue")));
    const texte = (t: string) => alertes.find((n) => n.title.startsWith(t))?.body;
    expect(texte("Mercuriale reçue non appliquée")).toContain("Aucun prix n'a changé : ouvrez-la");
    expect(texte("Mercuriale reçue d'un expéditeur inconnu")).toContain("ajoutez cette adresse sur la fiche");
    // Les établissements du groupe voient l'adresse du groupe.
    expect((await establishmentPriceListInboxes(A.ctx, estA)).groups.map((g) => g.label)).toEqual(["Groupe Mer"]);
  });

  it("un alias inconnu ou désactivé n'est pas lu ; sans boîte reliée, le passage planifié ne fait rien", async () => {
    expect(await processPriceListMail(mail("altair+m-zzzzzzzz@gmail.com"))).toEqual({ accounts: 0 });
    expect(await processPriceListMail(mail("altair@gmail.com"))).toBeNull();
    let called = false;
    const r = await runPriceListInbox(new Date(), async () => {
      called = true;
      return [];
    });
    expect(r.skipped).toBe("boîte non reliée");
    expect(called).toBe(false);
  });

  it("administration : adresse d'un groupe créée une seule fois, mails du groupe, désactivation ; refusée hors admin", async () => {
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, C.userId));
    const [mer] = await db
      .select({ id: schema.establishmentGroups.id })
      .from(schema.establishmentGroups)
      .where(eq(schema.establishmentGroups.name, "Groupe Mer"));
    expect((await groupPriceListInbox(C.userId, mer!.id))?.token).toBe(groupToken);
    const mails = await groupReceivedPriceLists(C.userId, mer!.id);
    expect(mails.length).toBeGreaterThan(0);
    await expect(groupPriceListInbox(A.userId, mer!.id)).rejects.toThrow();

    const [g] = await db.insert(schema.establishmentGroups).values({ name: "Groupe Terre" }).returning();
    await db.insert(schema.establishmentGroupEstablishments).values({ groupId: g!.id, establishmentId: estC });
    expect(await groupPriceListInbox(C.userId, g!.id)).toBeNull();
    const first = await createGroupPriceListInbox(C.userId, g!.id);
    const again = await createGroupPriceListInbox(C.userId, g!.id);
    expect(again.token).toBe(first.token);
    expect((await establishmentPriceListInboxes(C.ctx, estC)).groups).toHaveLength(1);
    await disableGroupPriceListInbox(C.userId, g!.id);
    expect(await groupPriceListInbox(C.userId, g!.id)).toBeNull();

    await createEstablishmentPriceListInbox(C.ctx, estC);
    expect((await establishmentPriceListInboxes(C.ctx, estC)).own).not.toBeNull();
    await disableEstablishmentPriceListInbox(C.ctx, estC);
    expect((await establishmentPriceListInboxes(C.ctx, estC)).own).toBeNull();
  });

  it("C13-073 : e-mail déjà traité ou adresse inondée, plus rien n'est téléchargé ; en-tête illisible rangé quand même", async () => {
    const token = "flotmer2";
    const [inbox] = await db
      .insert(schema.priceListInboxes)
      .values({ establishmentId: estC, token })
      .onConflictDoNothing()
      .returning();
    const to = `boite+m-${token}@gmail.com`;
    const now = new Date();
    const first = mail(to, { messageId: `<${"x".repeat(600)}@test.local>`, subject: "Tarifs\0piégés" });
    const entete = (messageId: string, tokens = [token]) => ({ messageId, tokens });
    expect(await mailsToRead([entete(first.messageId), entete("<a>", []), entete("<b>", ["inconnu2"])], now)).toEqual([
      true,
      false,
      false,
    ]);
    await processPriceListMail(first, now);
    expect(await mailsToRead([entete(first.messageId), entete("<neuf>")], now)).toEqual([false, true]);

    for (let i = 1; i < INBOX_MAILS_PER_DAY + 2; i++) await processPriceListMail(mail(to), now);
    const rows = await db
      .select({ subject: schema.priceListMails.subject })
      .from(schema.priceListMails)
      .where(eq(schema.priceListMails.inboxId, inbox!.id));
    expect(rows).toHaveLength(INBOX_MAILS_PER_DAY);
    expect(rows.map((r) => r.subject)).toContain("Tarifspiégés");
    expect(await mailsToRead([entete("<neuf>")], now)).toEqual([false]);
    // Le lendemain, l'adresse reçoit de nouveau.
    expect(await mailsToRead([entete("<neuf>")], new Date(now.getTime() + 25 * 3_600_000))).toEqual([true]);
  });

  it("arrêt au milieu d'un groupe : les restaurants restants reçoivent leurs prix à la reprise, une seule fois (C12-086)", async () => {
    const M = schema.priceListMails,
      R = schema.priceListMailResults;
    await db.update(schema.suppliers).set({ email: "contact@martin-mer.fr" }).where(eq(schema.suppliers.id, supB));
    const m = mail(`boite+m-${groupToken}@gmail.com`, { attachments: [csv("Produit;Prix HT\nSaumon;20,40\n")] });
    const t0 = new Date();
    // Le serveur s'arrête quand vient le tour du deuxième restaurant.
    await pool.query(`CREATE FUNCTION essai_arret() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN
      IF (SELECT count(*) FROM price_list_mail_results WHERE mail_id = NEW.mail_id) >= 1 THEN RAISE EXCEPTION 'arrêt simulé'; END IF;
      RETURN NEW; END $$`);
    await pool.query(
      "CREATE TRIGGER essai_arret BEFORE INSERT ON price_list_mail_results FOR EACH ROW EXECUTE FUNCTION essai_arret()",
    );
    try {
      await expect(processPriceListMail(m, t0)).rejects.toThrow();
    } finally {
      await pool.query("DROP TRIGGER essai_arret ON price_list_mail_results; DROP FUNCTION essai_arret()");
    }
    const [row] = await db.select().from(M).where(eq(M.messageId, m.messageId));
    const faits = () => db.select({ org: R.organizationId }).from(R).where(eq(R.mailId, row!.id));
    expect(await faits()).toHaveLength(1);
    expect(row!.status).toBe("erreur");

    // Tout de suite après, il peut encore tourner ailleurs ; une demi-heure plus tard, il est repris.
    const entete = [{ messageId: m.messageId, tokens: [groupToken] }];
    expect(await mailsToRead(entete, new Date(t0.getTime() + 60_000))).toEqual([false]);
    const plusTard = new Date(t0.getTime() + 31 * 60_000);
    expect(await mailsToRead(entete, plusTard)).toEqual([true]);
    await processPriceListMail(m, plusTard);
    expect(new Set((await faits()).map((r) => r.org))).toEqual(new Set([A.org.id, B.org.id]));
    expect(await faits()).toHaveLength(2);
    expect((await db.select().from(M).where(eq(M.id, row!.id)))[0]).toMatchObject({ status: "traite", error: null });
    expect(await mailsToRead(entete, new Date(plusTard.getTime() + 3_600_000))).toEqual([false]);
  });

  it("plusieurs pièces : toutes les mercuriales lues, une par pièce, une seule fois (C03-198)", async () => {
    await db.update(schema.suppliers).set({ email: "contact@martin-mer.fr" }).where(eq(schema.suppliers.id, supA));
    const before = (await receivedPriceLists(A.ctx, 200)).length;
    const file = (fileName: string, text: string) => ({ ...csv(text), fileName });
    const m = mail(`boite+m-${groupToken}@gmail.com`, {
      date: new Date("2026-12-22T07:00:00Z"),
      attachments: [
        file("conditions.csv", "Conditions générales de vente\n"),
        file("saumons.csv", "Produit;Prix HT\nSaumon;22,10\n"),
        file("bars.csv", "Produit;Prix HT\nBar de ligne;46,00\n"),
      ],
    });
    const now = new Date("2026-12-22T08:00:00Z");
    await processPriceListMail(m, now);
    expect(await offerPrice(A.org.id, saumonA)).toBe("22.100000");
    expect(await offerPrice(A.org.id, barA)).toBe("46.000000");
    const seen = await receivedPriceLists(A.ctx, 200);
    expect(seen).toHaveLength(before + 2);
    expect(
      seen
        .filter((x) => x.receivedAt.getTime() === m.date.getTime())
        .map((x) => x.fileName)
        .sort(),
    ).toEqual(["bars.csv", "saumons.csv"]);
    await processPriceListMail(m, now);
    expect(await receivedPriceLists(A.ctx, 200)).toHaveLength(before + 2);
  });

  it("deuxième pièce en cours ailleurs : l'e-mail reste à relire tant qu'elle n'est pas finie (C03-198)", async () => {
    const M = schema.priceListMails;
    const m = mail(`boite+m-${groupToken}@gmail.com`, {
      attachments: [
        { ...csv("Produit;Prix HT\nSaumon;22,20\n"), fileName: "a.csv" },
        { ...csv("Produit;Prix HT\nBar de ligne;46,20\n"), fileName: "b.csv" },
      ],
    });
    const t0 = new Date();
    const [grp] = await db.select().from(schema.priceListInboxes).where(eq(schema.priceListInboxes.token, groupToken));
    const inboxId = grp!.id;
    await db.insert(M).values({
      inboxId,
      messageId: `${m.messageId}#2`,
      receivedAt: t0,
      status: "erreur",
      error: "essai 1",
      createdAt: t0,
    });
    const entete = [{ messageId: m.messageId, tokens: [groupToken] }];
    await processPriceListMail(m, new Date(t0.getTime() + 60_000));
    expect(await mailsToRead(entete, new Date(t0.getTime() + 60_000))).toEqual([true]);
    const plusTard = new Date(t0.getTime() + 31 * 60_000);
    await processPriceListMail(m, plusTard);
    const rows = await db.select().from(M).where(eq(M.inboxId, inboxId));
    expect(rows.filter((r) => r.messageId.startsWith(m.messageId)).map((r) => r.status)).toEqual(["traite", "traite"]);
    expect(await mailsToRead(entete, plusTard)).toEqual([false]);
  });

  it("tarif de plus de 300 lignes : celles des produits du restaurant sont gardées d'abord (C03-200)", async () => {
    const unknown = Array.from({ length: PENDING_MAX + 20 }, (_, i) => `Article inconnu ${i + 1};5,00`);
    await processPriceListMail(
      mail(`boite+m-${groupToken}@gmail.com`, {
        senderVerified: false,
        date: new Date("2026-12-23T07:00:00Z"),
        attachments: [csv(`Produit;Prix HT\n${unknown.join("\n")}\nSaumon;23,00\n`)],
      }),
      new Date("2026-12-23T08:00:00Z"),
    );
    const r = (await receivedPriceLists(A.ctx, 200)).find((x) => x.pending.length === PENDING_MAX)!;
    expect(r.pending[0]).toMatchObject({ itemId: saumonA, reason: "non_verifie" });
  });

  it("pièce trop lourde signalée ; image de signature ou simple réponse, non (C03-199)", async () => {
    const [box] = await db
      .insert(schema.priceListInboxes)
      .values({ establishmentId: estB, token: "lourd234" })
      .returning();
    const to = "boite+m-lourd234@gmail.com";
    const count = async () => (await receivedPriceLists(B.ctx, 200)).filter((x) => x.status === "erreur").length;
    const before = await count();
    await processPriceListMail(mail(to));
    const logo = { fileName: "logo.png", mime: "image/png", size: 30_000, content: new Uint8Array(30_000) };
    await processPriceListMail(mail(to, { attachments: [logo] }));
    expect(await count()).toBe(before);
    await processPriceListMail(
      mail(to, { date: new Date("2026-12-24T07:00:00Z"), tooHeavy: { fileName: "catalogue.pdf" } }),
    );
    expect(await count()).toBe(before + 1);
    expect((await receivedPriceLists(B.ctx, 200)).find((x) => x.mailError === "trop_lourd")).toMatchObject({
      fileName: "catalogue.pdf",
      hasFile: false,
    });
    await db.delete(schema.priceListInboxes).where(eq(schema.priceListInboxes.id, box!.id));
  });

  it("lecture jamais finie : trois essais comptés en base, puis rangée illisible et signalée (C13-172)", async () => {
    const inbox = await createEstablishmentPriceListInbox(C.ctx, estC);
    const M = schema.priceListMails;
    const piece = csv("Désignation;Prix HT\nSaumon;21,60\n");
    const m = mail(`altair+m-${inbox.token}@gmail.com`, {
      messageId: "<coupee@martin-mer.fr>",
      attachments: [
        {
          fileName: piece.fileName,
          mime: piece.mime,
          size: piece.size,
          get content(): Uint8Array<ArrayBuffer> {
            throw new Error("serveur arrêté");
          },
        },
      ],
    });
    const le = new Date(Date.now() + 14 * 86_400_000); // deux semaines plus tard : l'adresse n'est plus « inondée »
    const rows = (messageId: string) =>
      db
        .select({ messageId: M.messageId, status: M.status, error: M.error, fileName: M.fileName, content: M.content })
        .from(M)
        .where(like(M.messageId, `${messageId}%`));
    for (const essai of [1, 2, 3]) {
      await expect(processPriceListMail(m, le)).rejects.toThrow("serveur arrêté");
      expect(await rows(m.messageId)).toMatchObject([
        { messageId: `${m.messageId}#lecture`, error: `essai ${essai}`, content: null },
      ]);
    }
    expect(await processPriceListMail(m, le)).toEqual({ accounts: 0 });
    expect(await rows(m.messageId)).toMatchObject([
      { messageId: m.messageId, status: "illisible", fileName: "mercuriale.csv", content: null },
    ]);
    expect(await receivedPriceLists(C.ctx)).toContainEqual(
      expect.objectContaining({ status: "erreur", mailStatus: "illisible", fileName: "mercuriale.csv" }),
    );
    // Une interruption passagère n'empêche rien : lue au passage suivant, la marque s'efface.
    const reprise = mail(`altair+m-${inbox.token}@gmail.com`, {
      messageId: "<reprise@martin-mer.fr>",
      attachments: [piece],
    });
    await db.insert(M).values({
      inboxId: inbox.id,
      messageId: `${reprise.messageId}#lecture`,
      receivedAt: le,
      status: "erreur",
      error: "essai 2",
    });
    await processPriceListMail(reprise, le);
    expect(await rows(reprise.messageId)).toMatchObject([{ messageId: reprise.messageId, status: "traite" }]);
  });
  it("e-mail trop long à lire : la suite est signalée, puis l'adresse attend sans gêner les autres (C13-125)", async () => {
    const [box] = await db
      .insert(schema.priceListInboxes)
      .values({ establishmentId: estB, token: "lent2345" })
      .returning();
    const now = new Date("2027-01-10T08:00:00Z");
    const tarif = (fileName: string) => ({ ...csv(`Produit;Prix HT\nArticle ${fileName};5,00\n`), fileName });
    // Chaque regard sur l'horloge avance de deux minutes : trois pièces dépassent les cinq minutes d'un e-mail.
    let t = 0;
    const horloge = vi.spyOn(performance, "now").mockImplementation(() => (t += 120_000));
    let lus = 0;
    try {
      for (; lus < 20; lus++) {
        const m = mail("boite+m-lent2345@gmail.com", {
          date: now,
          attachments: ["1.csv", "2.csv", "3.csv", "4.csv"].map(tarif),
        });
        if (!(await mailsToRead([{ messageId: m.messageId, tokens: ["lent2345"] }], now))[0]) break;
        await processPriceListMail(m, now);
      }
    } finally {
      horloge.mockRestore();
    }
    expect(lus).toBeGreaterThan(1);
    expect(lus).toBeLessThan(5);
    const seen = (await receivedPriceLists(B.ctx, 200)).filter((x) => x.receivedAt.getTime() === now.getTime());
    // Rien ne se perd en silence : la première pièce laissée de côté est signalée, avec son fichier.
    expect(seen.filter((x) => x.mailError === "trop_long")).toHaveLength(lus);
    expect(seen.find((x) => x.mailError === "trop_long")).toMatchObject({ status: "erreur", hasFile: true });
    // L'e-mail suivant n'est pas enregistré : il sera lu le lendemain. L'autre adresse n'attend pas.
    const suite = [
      { messageId: "<suite@x>", tokens: ["lent2345"] },
      { messageId: "<autre@x>", tokens: [groupToken] },
    ];
    expect(await mailsToRead(suite, now)).toEqual([false, true]);
    expect(await mailsToRead(suite, new Date(now.getTime() + 25 * 3_600_000))).toEqual([true, true]);
    await db.delete(schema.priceListInboxes).where(eq(schema.priceListInboxes.id, box!.id));
  });

  it("fournisseur inconnu : choisi à la main, le fichier déjà reçu est relu et attend une vérification (C03-201)", async () => {
    const supC = (await createSupplier(C.ctx, { name: "Marée Bleue" })).id;
    await createProduct(C.ctx, { name: "Saumon", unit: "kg", category: "food", defaultSupplierId: supC });
    const r = (await receivedPriceLists(C.ctx, 200)).find((x) => x.status === "fournisseur_inconnu")!;
    await expect(assignReceivedPriceList({ ...C.ctx, role: "viewer" }, r.id, supC)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(assignReceivedPriceList(C.ctx, r.id, supA)).rejects.toThrow("Fournisseur introuvable");
    await expect(assignReceivedPriceList(A.ctx, r.id, supA)).rejects.toThrow("introuvable");
    expect(await assignReceivedPriceList(C.ctx, r.id, supC)).toEqual({ pending: 1 });
    const after = (await receivedPriceLists(C.ctx, 200)).find((x) => x.id === r.id)!;
    expect(after).toMatchObject({ status: "a_verifier", supplierName: "Marée Bleue", applied: 0 });
    expect(after.pending).toMatchObject([{ itemName: "Saumon", reason: "non_verifie" }]);
    await expect(assignReceivedPriceList(C.ctx, r.id, supC)).rejects.toThrow("déjà connu");
    expect(await applyPendingPriceLines(C.ctx, r.id, [after.pending[0]!.line])).toMatchObject({ applied: 1, left: 0 });
  });

  it("une mercuriale à vérifier reste sur la page après beaucoup d'autres, jusqu'à la décision (C16-305)", async () => {
    const [box] = await db.select().from(schema.priceListInboxes).where(eq(schema.priceListInboxes.token, groupToken));
    const put = async (day: number, status: string) => {
      const [m] = await db
        .insert(schema.priceListMails)
        .values({
          inboxId: box!.id,
          messageId: `<longue-${day}-${status}@x>`,
          receivedAt: new Date(Date.UTC(2027, 0, day)),
          status: "traite",
        })
        .returning();
      const [r] = await db
        .insert(schema.priceListMailResults)
        .values({ organizationId: B.org.id, mailId: m!.id, status })
        .returning();
      return r!.id;
    };
    const waiting = await put(1, "a_verifier");
    const old = await put(2, "appliquee");
    for (const day of [3, 4, 5]) await put(day, "appliquee");
    const ids = async () => (await receivedPriceLists(B.ctx, 3)).map((r) => r.id);
    expect(await ids()).toContain(waiting);
    expect(await ids()).not.toContain(old);
    await db
      .update(schema.priceListMailResults)
      .set({ reviewedAt: new Date() })
      .where(eq(schema.priceListMailResults.id, waiting));
    expect(await ids()).not.toContain(waiting);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { todayParis } from "@/lib/web/scope";
import { addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { endContract } from "@/lib/services/team/team-contrats";
import { transferEmployee } from "@/lib/services/team/employee-transfer";
import { createShift, deleteShift, updateShift } from "@/lib/services/team/planning";
import { ShiftChangedError } from "@/lib/services/team/planning-shifts-commun";
import { restoreShifts, shiftStates } from "@/lib/services/team/planning-retablir";
import { unvalidateShift, validateShift } from "@/lib/services/team/planning-validation";
import { shiftVu } from "@/lib/team/planning";
import { validateEmargement } from "@/lib/services/team/emargement";
import { deleteShiftsById, moveShift } from "@/lib/services/team/planning-rapide";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { CHAMPS_LUS, champsInchanges, champsLus } from "@/lib/web/saisie-fusion";
import { deleteImport, importStatement } from "@/lib/services/finance/bank-releves";
import { listTransactions, matchInvoice, setInvoicePaid } from "@/lib/services/finance/bank-mouvements";
import { saveAccount } from "@/lib/services/finance/bank";
import { addReview } from "@/lib/services/marketing/reputation";
import { saveNote } from "@/lib/services/marketing/reputation-reponses";
import { makeTenant, resetTestDatabase } from "./helpers";

// Contre-audit indépendant du 24/12/2026 (audit 360°, chantier 12, tour 21) : deux personnes sur la même donnée, un écran
// resté ouvert, deux gestes dans un ordre opposé. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, nice: string, metro: string, compte: string;
const LUNDI = "2026-11-23";
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "13",
};
const embauche = async (firstName: string, establishmentId = paris) =>
  (await createEmployee(A.ctx, { establishmentId, team: "Salle", firstName, birthName: "Exemple", contract })).id;
const fiche = async (id: string) => (await db.select().from(schema.employees).where(eq(schema.employees.id, id)))[0]!;

/** `geste` commence pendant que `tenir` garde sa ligne ; `puis` touche la seconde ligne avant de rendre la première. */
async function croise(
  tenir: (tx: DB) => Promise<unknown>,
  geste: () => Promise<unknown>,
  puis?: (tx: DB) => Promise<unknown>,
) {
  let encours: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx) => {
    await tenir(tx as unknown as DB);
    encours = Promise.allSettled([geste()]);
    await pause();
    await puis?.(tx as unknown as DB);
  });
  return (await encours!)[0]!;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Croises");
  const co = await createCompany(A.ctx, { legalName: "Croisés SAS" });
  const est = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  paris = await est("Paris");
  lyon = await est("Lyon");
  nice = await est("Nice");
  // La mutation se fait entre restaurants d'un même groupe.
  const [groupe] = await db.insert(schema.establishmentGroups).values({ name: "Groupe fictif" }).returning();
  await db
    .insert(schema.establishmentGroupEstablishments)
    .values([paris, lyon, nice].map((establishmentId) => ({ groupId: groupe!.id, establishmentId })));
  metro = (await createSupplier(A.ctx, { name: "Metro France", paymentTermsDays: 30 })).id;
  compte = (
    await saveAccount(A.ctx, null, {
      establishmentId: paris,
      name: "Compte courant",
      openingBalance: "5000",
      openingDate: "2026-12-01",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("fiche salarié restée ouverte pendant un transfert (C12-069)", () => {
  const values = (firstName: string, establishmentId: string, phone = "") => ({
    team: "Salle",
    firstName,
    birthName: "Exemple",
    establishmentId,
    phone,
  });

  it("établissement non touché : la saisie est enregistrée, le transfert reste", async () => {
    const id = await embauche("Nadia");
    await transferEmployee(A.ctx, id, { targetEstablishmentId: lyon, date: todayParis() });
    const r = await updateEmployee(A.ctx, id, values("Nadia", paris, "0600000000"), undefined, paris);
    expect(r).toMatchObject({ movedSince: true, movedAccess: null });
    expect(await fiche(id)).toMatchObject({ establishmentId: lyon, phone: "+33600000000" });
  });

  it("autre établissement choisi : refusé, rien n'est enregistré", async () => {
    const id = await embauche("Omar");
    await transferEmployee(A.ctx, id, { targetEstablishmentId: lyon, date: todayParis() });
    await expect(updateEmployee(A.ctx, id, values("Omar", nice, "0611111111"), undefined, paris)).rejects.toThrow(
      /vient de changer d'établissement/,
    );
    expect(await fiche(id)).toMatchObject({ establishmentId: lyon, phone: null });
    // Page rechargée : le retour voulu passe.
    await updateEmployee(A.ctx, id, values("Omar", paris), undefined, lyon);
    expect((await fiche(id)).establishmentId).toBe(paris);
  });

  it("transfert enregistré pendant l'enregistrement de la fiche : le second part de l'établissement réel", async () => {
    const id = await embauche("Paul");
    const r = await croise(
      (tx) => transferEmployee(A.ctx, id, { targetEstablishmentId: lyon, date: todayParis() }, tx),
      () => updateEmployee(A.ctx, id, values("Paul", nice), undefined, paris),
    );
    expect(r).toMatchObject({ status: "rejected", reason: { code: "conflit" } });
    expect((await fiche(id)).establishmentId).toBe(lyon);
  });
});

describe("cases non touchées d'un formulaire resté ouvert", () => {
  /** Formulaire envoyé tel qu'affiché, avec seulement `change` tapé par la personne. */
  const envoi = <T extends Record<string, string>>(affiche: T, change: Partial<T>) => {
    const f = new FormData();
    f.set(CHAMPS_LUS, champsLus(affiche));
    for (const [k, v] of Object.entries({ ...affiche, ...change })) f.set(k, String(v));
    return { saisie: { ...affiche, ...change }, inchanges: champsInchanges(f) };
  };

  it("téléphone et adresse changés par le salarié entre-temps : gardés (C12-077)", async () => {
    const id = await embauche("Yann");
    const affiche = {
      team: "Salle",
      firstName: "Yann",
      birthName: "Exemple",
      phone: "",
      city: "",
      emergencyContact: "",
    };
    // Depuis « Mon espace », pendant que la fiche est ouverte chez la direction.
    await db.update(schema.employees).set({ phone: "+33611223344", city: "Lyon" }).where(eq(schema.employees.id, id));
    const { saisie, inchanges } = envoi(affiche, { emergencyContact: "Lou, sœur" });
    await updateEmployee(A.ctx, id, { ...saisie, establishmentId: paris }, undefined, paris, inchanges);
    expect(await fiche(id)).toMatchObject({ phone: "+33611223344", city: "Lyon", emergencyContact: "Lou, sœur" });
    // Une case touchée l'emporte, même pour la vider.
    const autre = envoi({ ...affiche, phone: "+33611223344", city: "Lyon" }, { city: "" });
    await updateEmployee(A.ctx, id, { ...autre.saisie, establishmentId: paris }, undefined, paris, autre.inchanges);
    expect(await fiche(id)).toMatchObject({ phone: "+33611223344", city: null });
  });

  it("franco et jours de livraison changés depuis le planning de commande : gardés (C12-078)", async () => {
    const { id } = await createSupplier(A.ctx, { name: "Maraîcher fictif", deliveryDays: [1, 3] });
    const affiche = { name: "Maraîcher fictif", minOrderHt: "", minOrderUnit: "eur", leadTimeDays: "", notes: "" };
    const F = schema.suppliers;
    await db
      .update(F)
      .set({ minOrderQuantity: "12", minOrderUnit: "bouteille", leadTimeDays: 2, deliveryDays: [2, 5] })
      .where(eq(F.id, id));
    const lire = async () => (await db.select().from(F).where(eq(F.id, id)))[0]!;
    const { saisie, inchanges } = envoi(affiche, { notes: "Sonner fort" });
    const jours = new Set([...inchanges, "deliveryDays"]);
    await updateSupplier(A.ctx, id, { ...saisie, deliveryDays: [1, 3] } as never, undefined, jours);
    expect(await lire()).toMatchObject({
      notes: "Sonner fort",
      minOrderHt: null,
      minOrderUnit: "bouteille",
      leadTimeDays: 2,
      deliveryDays: [2, 5],
    });
    expect(Number((await lire()).minOrderQuantity)).toBe(12);
    // Montant tapé : il va avec l'unité affichée, pas avec celle du collègue.
    const autre = envoi(affiche, { minOrderHt: "200" });
    await updateSupplier(A.ctx, id, autre.saisie as never, undefined, autre.inchanges);
    expect(await lire()).toMatchObject({ minOrderHt: "200.0000", minOrderQuantity: null, minOrderUnit: null });
    // Fiche rouverte, une autre case changée : le montant lu en base est accepté tel quel.
    const rouverte = envoi({ ...affiche, minOrderHt: "200" }, { notes: "Quai arrière" });
    await updateSupplier(A.ctx, id, rouverte.saisie as never, undefined, rouverte.inchanges);
    expect(await lire()).toMatchObject({ minOrderHt: "200.0000", notes: "Quai arrière" });
  });

  it("produit converti en litres pendant que sa fiche est ouverte : refusé, l'unité reste (C12-079)", async () => {
    const fut = { name: "Fût bière blonde 30L", unit: "fût" as const, category: "beverage" as const };
    const { id } = await createProduct(A.ctx, fut);
    const r = await croise(
      (tx) => convertItemToContentUnit(A.ctx, id, tx),
      () => updateProduct(A.ctx, id, { ...fut, storageZone: "Cave" }, undefined, "fût"),
    );
    expect(r).toMatchObject({ status: "rejected", reason: { code: "conflit" } });
    await expect(updateProduct(A.ctx, id, { ...fut, storageZone: "Cave" }, undefined, "fût")).rejects.toThrow(
      /maintenant en L/,
    );
    const [p] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, id));
    expect(p).toMatchObject({ unit: "L", storageZone: null });
    // Page rechargée : enregistré. Changer l'unité à la main reste possible.
    await updateProduct(A.ctx, id, { ...fut, unit: "L", storageZone: "Cave" }, undefined, "L");
  });
});

describe("planning à deux", () => {
  const etats = (id: string) => shiftStates(A.ctx, paris, LUNDI, LUNDI).then((l) => l.filter((s) => s.id === id));
  const shift = (employeeId: string) =>
    createShift(A.ctx, { establishmentId: paris, employeeId, date: LUNDI, startTime: "11:00", endTime: "15:00" });
  const lu = async (id: string) => (await db.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0]!;
  const horaires = (employeeId: string, startTime: string, endTime: string) => ({
    establishmentId: paris,
    employeeId,
    date: LUNDI,
    startTime,
    endTime,
  });

  it("« Annuler » n'efface pas les heures validées depuis par un collègue (C12-076)", async () => {
    const eva = await embauche("Eva");
    const s = await shift(eva);
    const before = await etats(s.id);
    await updateShift(A.ctx, s.id, horaires(eva, "12:00", "16:00"));
    const after = await etats(s.id);
    await validateShift(A.ctx, s.id, { actualStart: "12:10", actualEnd: "16:40", actualBreakMinutes: "0", meals: "1" });
    const valide = await etats(s.id);
    await expect(restoreShifts(A.ctx, paris, { put: before, remove: [], expect: after })).rejects.toMatchObject({
      code: "conflit",
    });
    expect(await etats(s.id)).toEqual(valide);
    // Même règle quand « Annuler » retire le shift.
    await expect(restoreShifts(A.ctx, paris, { put: [], remove: [s.id], expect: before })).rejects.toMatchObject({
      code: "conflit",
    });
    expect(await etats(s.id)).toEqual(valide);
  });

  it("« Annuler » puis « Rétablir » sans collègue ; demande répétée après une coupure : sans effet ni erreur", async () => {
    const lou = await embauche("Lou");
    const s = await shift(lou);
    const before = await etats(s.id);
    await updateShift(A.ctx, s.id, horaires(lou, "12:00", "16:00"));
    const after = await etats(s.id);
    await restoreShifts(A.ctx, paris, { put: before, remove: [], expect: after });
    expect(await etats(s.id)).toEqual(before);
    expect(await restoreShifts(A.ctx, paris, { put: before, remove: [], expect: after })).toEqual({ changed: 0 });
    await restoreShifts(A.ctx, paris, { put: after, remove: [], expect: before });
    expect(await etats(s.id)).toEqual(after);
    // Suppression annulée : le shift n'existe pas, c'est ce qui est attendu.
    await deleteShift(A.ctx, s.id);
    await restoreShifts(A.ctx, paris, { put: after, remove: [], expect: [] });
    expect(await etats(s.id)).toEqual(after);
  });

  it("supprimer, déplacer, dévalider : le changement ou la validation d'un collègue n'est pas effacé sans le voir (tour 171)", async () => {
    const ana = await embauche("Ana");
    const s = await shift(ana);
    const vu = shiftVu({ ...s, validated: false });
    await updateShift(A.ctx, s.id, horaires(ana, "11:00", "18:00"));
    for (const geste of [
      () => deleteShift(A.ctx, s.id, undefined, vu),
      () => deleteShiftsById(A.ctx, [s.id], undefined, { [s.id]: vu }),
      () => moveShift(A.ctx, s.id, { startTime: "09:00" }, undefined, vu),
    ])
      await expect(geste()).rejects.toThrow(ShiftChangedError);
    expect(await lu(s.id)).toMatchObject({ startTime: "11:00", endTime: "18:00" });
    // Mêmes horaires, mais validé entre-temps : la suppression emporterait des heures de paie.
    const avant = await lu(s.id);
    const affiche = shiftVu({ ...avant, validated: false });
    await validateShift(A.ctx, s.id, { meals: "0" });
    const refus = await deleteShift(A.ctx, s.id, undefined, affiche).catch((e: unknown) => e);
    expect(refus).toBeInstanceOf(ShiftChangedError);
    expect((refus as ShiftChangedError).message).toContain("validé");
    await updateShift(A.ctx, s.id, horaires(ana, "12:00", "18:00"));
    await expect(unvalidateShift(A.ctx, s.id, null, undefined, affiche)).rejects.toThrow(ShiftChangedError);
    expect((await lu(s.id)).validatedAt).not.toBeNull();
    // Deuxième demande, en connaissance de cause.
    const dernier = await deleteShift(A.ctx, s.id, undefined, affiche).catch(
      (e: unknown) => (e as ShiftChangedError).vu,
    );
    await deleteShift(A.ctx, s.id, undefined, dernier as string);
    expect(await lu(s.id)).toBeUndefined();
  });

  it("suppression groupée : un shift déjà parti n'empêche pas les autres ; changé au même instant, rien ne part", async () => {
    const eva = await embauche("Eva");
    const a = await shift(eva),
      b = await createShift(A.ctx, { ...horaires(eva, "18:00", "22:00") });
    await deleteShift(A.ctx, a.id);
    expect(await deleteShiftsById(A.ctx, [a.id, b.id])).toMatchObject({ deleted: 1, ids: [b.id] });
    await expect(deleteShiftsById(A.ctx, [a.id, b.id])).rejects.toMatchObject({ code: "introuvable" });
    const c = await shift(eva);
    const r = await croise(
      (tx) => updateShift(A.ctx, c.id, horaires(eva, "11:00", "17:00"), tx),
      () => deleteShiftsById(A.ctx, [c.id]),
    );
    expect(r.status).toBe("rejected");
    expect(await lu(c.id)).toMatchObject({ endTime: "17:00" });
  });

  it("shift prolongé pendant la validation : les anciens horaires ne partent pas en paie (C12-075)", async () => {
    const max = await embauche("Max");
    const s = await shift(max);
    const vu = shiftVu({ startTime: s.startTime, endTime: s.endTime, breakMinutes: s.breakMinutes });
    const heures = { actualStart: "11:00", actualEnd: "15:00", actualBreakMinutes: "0", meals: "0" };
    // Au même instant : la validation a lu le shift, le collègue le prolonge avant qu'elle n'écrive.
    const r = await croise(
      (tx) => updateShift(A.ctx, s.id, horaires(max, "11:00", "18:00"), tx),
      () => validateShift(A.ctx, s.id, heures, undefined, vu),
    );
    expect(r).toMatchObject({ status: "rejected", reason: expect.any(ShiftChangedError) });
    // Page d'émargement ouverte avant le changement : la ligne est refusée et reste à faire.
    const e = await validateEmargement(A.ctx, [
      { shiftId: s.id, actualStart: "11:00", actualEnd: "15:00", actualBreakMinutes: 0, meals: 0, vu },
    ]);
    expect(e).toMatchObject({ validated: 0, failed: [s.id] });
    expect((await etats(s.id))[0]!.validatedAt).toBeNull();
  });

  it("heures corrigées pendant qu'un collègue retire la validation : la correction reste (C12-075)", async () => {
    const ugo = await embauche("Ugo");
    const s = await shift(ugo);
    const heures = { actualStart: "11:00", actualEnd: "15:00", actualBreakMinutes: "0", meals: "0" };
    await validateShift(A.ctx, s.id, heures);
    const r = await croise(
      (tx) => validateShift(A.ctx, s.id, { ...heures, actualEnd: "16:30", reason: "Départ oublié" }, tx),
      () => unvalidateShift(A.ctx, s.id, null),
    );
    expect(r).toMatchObject({ status: "rejected", reason: { code: "conflit" } });
    expect((await etats(s.id))[0]).toMatchObject({ actualEnd: "16:30", validatedAt: expect.any(String) });
  });

  it("validation renvoyée après une coupure : déjà faite ; d'autres heures demandent toujours un motif", async () => {
    const zoe = await embauche("Zoé");
    const s = await shift(zoe);
    const heures = { actualStart: "11:05", actualEnd: "15:00", actualBreakMinutes: "0", meals: "1" };
    await validateShift(A.ctx, s.id, heures);
    await validateShift(A.ctx, s.id, heures);
    const traces = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, s.id), eq(schema.auditLog.action, "shift.validate")));
    expect(traces).toHaveLength(1);
    await expect(validateShift(A.ctx, s.id, { ...heures, actualEnd: "16:00" })).rejects.toThrow(/motif/i);
  });
});

describe("banque", () => {
  const facture = async (invoiceNumber: string, prix: string) =>
    (
      await createInvoice(A.ctx, {
        establishmentId: paris,
        supplierId: metro,
        invoiceNumber,
        invoiceDate: "2026-11-20",
        dueDate: "2026-12-05",
        lines: [
          {
            label: "Saumon",
            category: "food",
            quantity: "10",
            unit: "kg",
            unitPriceHt: prix,
            vatRate: "5,5",
            trackPrice: true,
          },
        ],
      })
    ).id;
  const releve = (fileName: string, ligne: string) =>
    importStatement(A.ctx, {
      accountId: compte,
      fileName,
      content: ["Date;Libellé;Montant;Solde", ligne].join("\n"),
    });
  const F = schema.purchaseInvoices,
    T = schema.bankTransactions;
  const lue = async (id: string) => (await db.select().from(F).where(eq(F.id, id)))[0]!;

  it("facture réglée pendant l'import du relevé : sa date de paiement n'est pas remplacée (C12-072)", async () => {
    const f = await facture("C-1", "20.00"); // 211,00 TTC
    const r = await croise(
      (tx) => tx.update(F).set({ paidAt: "2026-12-01" }).where(eq(F.id, f)),
      () => releve("regle.csv", "03/12/2026;VIR METRO FRANCE C-1;-211,00;4789,00"),
    );
    expect(r).toMatchObject({ status: "fulfilled", value: { inserted: 1, matched: 0 } });
    expect((await lue(f)).paidAt).toBe("2026-12-01");
  });

  it("relevé supprimé pendant un rapprochement retiré : pas de blocage (C12-070)", async () => {
    const f = await facture("C-2", "30.00"); // 316,50 TTC
    expect(await releve("suite.csv", "04/12/2026;VIREMENT 316,50 SANS NOM;-316,50;")).toMatchObject({ matched: 0 });
    const op = (await listTransactions(A.ctx, { establishmentId: paris, q: "SANS NOM" })).rows[0]!;
    await matchInvoice(A.ctx, op.id, f);
    const [{ importId }] = (await db.select({ importId: T.importId }).from(T).where(eq(T.id, op.id))) as [
      { importId: string },
    ];
    const r = await croise(
      (tx) => tx.select().from(F).where(eq(F.id, f)).for("no key update"),
      () => deleteImport(A.ctx, importId),
      (tx) => tx.update(T).set({ purchaseInvoiceId: null }).where(eq(T.id, op.id)),
    );
    expect(r.status).toBe("fulfilled");
    expect(await db.select().from(T).where(eq(T.id, op.id))).toHaveLength(0);
  });

  it("facture annulée au même moment : elle n'est pas marquée payée", async () => {
    const f = await facture("C-3", "40.00");
    const r = await croise(
      (tx) => tx.update(F).set({ cancelledAt: new Date() }).where(eq(F.id, f)),
      () => setInvoicePaid(A.ctx, f, "2026-12-04"),
    );
    expect(r.status).toBe("rejected");
    expect((await lue(f)).paidAt).toBeNull();
  });
});

it("fin de contrat pendant un transfert : pas de blocage (C12-074)", async () => {
  const id = await embauche("Rita");
  const C = schema.employeeContracts;
  const [c] = await db.select().from(C).where(eq(C.employeeId, id));
  const r = await croise(
    (tx) => tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("no key update"),
    () => endContract(A.ctx, c!.id, { endDate: addDays(todayParis(), -1), endReason: "demission" }),
    (tx) => tx.update(C).set({ position: "Chef de rang" }).where(eq(C.id, c!.id)),
  );
  expect(r.status).toBe("fulfilled");
});

it("note d'un avis sur plusieurs lignes : enregistrée comme la zone de saisie la montre (C12-071)", async () => {
  const avis = await addReview(
    A.ctx,
    {
      establishmentId: paris,
      source: "google",
      reviewedOn: "2026-11-20",
      rating: 4,
      author: "Client fictif",
      text: "Bien",
    },
    "2026-11-28",
  );
  await saveNote(A.ctx, avis.id, "Rappeler le client\r\nProposer un café");
  const [r] = await db.select().from(schema.reviews).where(eq(schema.reviews.id, avis.id));
  expect(r!.internalNote).toBe("Rappeler le client\nProposer un café");
});

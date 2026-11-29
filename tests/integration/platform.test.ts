import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, createHolding, listEstablishments } from "@/lib/services/structure";
import { importSalesFile, listSales, revertImport } from "@/lib/services/sales";
import { createExpense, deleteExpense, listExpenses } from "@/lib/services/expenses";
import { getOperatingResult } from "@/lib/services/reporting";
import { login, getSession, MAX_FAILED_LOGINS } from "@/lib/services/auth";
import { resolveEstablishmentScope } from "@/lib/services/scope";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

const period = { from: "2026-11-01", to: "2026-11-30" };
const csv = (ref: string, ttc = "110,00") => `date;reference;categorie;montant_ttc;taux_tva;couverts\n2026-11-02;${ref};Cuisine;${ttc};10;2\n2026-11-03;${ref}-b;Boissons;24,00;20;\n`;

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estA2: string, estB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alpha");
  B = await makeTenant("Beta");
  const coA = await createCompany(A.ctx, { legalName: "Alpha SAS", siren: "123 456 789" });
  const holdA = await createCompany(A.ctx, { legalName: "Alpha Holding", isHolding: true });
  await createHolding(A.ctx, { parentCompanyId: holdA.id, childCompanyId: coA.id, ownershipPct: "75,5" });
  estA = (await createEstablishment(A.ctx, { companyId: coA.id, name: "Alpha Paris" })).id;
  estA2 = (await createEstablishment(A.ctx, { companyId: coA.id, name: "Alpha Lyon" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Beta SARL" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Beta Nice" })).id;
});
afterAll(async () => { await pool.end(); });

describe("Structure multi-sociétés", () => {
  it("valide le SIREN et interdit l'autodétention", async () => {
    await expect(createCompany(A.ctx, { legalName: "X", siren: "12" })).rejects.toThrow();
    const [c] = await db.select().from(schema.companies).where(eq(schema.companies.legalName, "Alpha SAS"));
    expect(c!.siren).toBe("123456789");
    await expect(createHolding(A.ctx, { parentCompanyId: c!.id, childCompanyId: c!.id, ownershipPct: "10" })).rejects.toThrow();
  });
  it("refuse de rattacher un établissement à la société d'un autre tenant", async () => {
    const [coB] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, B.org.id));
    await expect(createEstablishment(A.ctx, { companyId: coB!.id, name: "Intrus" })).rejects.toThrow(/introuvable/);
  });
});

describe("Isolation multi-tenant", () => {
  it("un tenant ne voit jamais les établissements d'un autre", async () => {
    const ids = (await listEstablishments(A.ctx)).map((r) => r.e.id);
    expect(ids).toContain(estA);
    expect(ids).not.toContain(estB);
    await expect(resolveEstablishmentScope(A.ctx, estB)).rejects.toThrow(PermissionDeniedError);
  });
  it("un tenant ne peut ni importer ni saisir dans l'établissement d'un autre", async () => {
    await expect(importSalesFile(A.ctx, { establishmentId: estB, fileName: "x.csv", content: csv("X"), today: "2026-11-27" })).rejects.toThrow(PermissionDeniedError);
    await expect(createExpense(A.ctx, { establishmentId: estB, category: "rent", label: "Loyer", periodStart: "2026-11-01", periodEnd: "2026-11-30", amountHt: "100", vatRate: "0.2", dataStatus: "real_unvalidated" })).rejects.toThrow(PermissionDeniedError);
  });
  it("les listes filtrent par organisation même si un id étranger est fourni", async () => {
    await importSalesFile(B.ctx, { establishmentId: estB, fileName: "b.csv", content: csv("B1"), today: "2026-11-27" });
    expect(await listSales(A.ctx, [estB], period)).toEqual([]);
  });
  it("un membre restreint ne voit que ses établissements", async () => {
    const restricted = { ...A.ctx, role: "manager" as const, establishmentIds: [estA2] };
    expect((await listEstablishments(restricted)).map((r) => r.e.id)).toEqual([estA2]);
    await expect(resolveEstablishmentScope(restricted, estA)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("Import des ventes", () => {
  it("importe, calcule HT/TVA et trace l'opération", async () => {
    const r = await importSalesFile(A.ctx, { establishmentId: estA, fileName: "nov.csv", content: csv("T1"), today: "2026-11-27" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.totals).toMatchObject({ ttc: "134.00", ht: "120.00", vat: "14.00" });
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, r.batchId));
    expect(audit[0]!.action).toBe("sales.import");
  });
  it("refuse le même fichier une seconde fois", async () => {
    const r = await importSalesFile(A.ctx, { establishmentId: estA, fileName: "nov-bis.csv", content: csv("T1"), today: "2026-11-27" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]!.message).toMatch(/déjà été importé/);
  });
  it("refuse des ventes déjà présentes dans un autre fichier (sans import partiel)", async () => {
    const content = csv("T1") + "2026-11-04;NOUVEAU;Cuisine;10;10;1\n";
    const before = (await listSales(A.ctx, [estA], period)).length;
    const r = await importSalesFile(A.ctx, { establishmentId: estA, fileName: "mix.csv", content, today: "2026-11-27" });
    expect(r.ok).toBe(false);
    expect((await listSales(A.ctx, [estA], period)).length).toBe(before);
  });
  it("interdit l'import au rôle lecture seule", async () => {
    await expect(importSalesFile({ ...A.ctx, role: "viewer" }, { establishmentId: estA, fileName: "v.csv", content: csv("V"), today: "2026-11-27" })).rejects.toThrow(PermissionDeniedError);
  });
  it("les ventes fiscales importées sont immuables en base", async () => {
    await expect(db.update(schema.salesEntries).set({ amountTtc: "0" }).where(eq(schema.salesEntries.establishmentId, estA))).rejects.toThrow();
  });
  it("annule un import avec motif : lignes retirées, lot gardé, trace, réimport possible", async () => {
    const before = (await listSales(A.ctx, [estA], period)).length;
    const content = "date;reference;categorie;montant_ttc;taux_tva;couverts\n2026-11-05;ERR1;Cuisine;55,00;10;1\n";
    const r = await importSalesFile(A.ctx, { establishmentId: estA, fileName: "erreur.csv", content, today: "2026-11-27" });
    if (!r.ok) throw new Error("import attendu");
    expect((await listSales(A.ctx, [estA], period)).length).toBe(before + 1);
    await expect(revertImport(A.ctx, r.batchId, "")).rejects.toThrow(/motif/);
    await expect(revertImport({ ...A.ctx, role: "viewer" }, r.batchId, "erreur")).rejects.toThrow(PermissionDeniedError);
    await expect(revertImport(B.ctx, r.batchId, "erreur")).rejects.toThrow(/introuvable/);
    expect(await revertImport(A.ctx, r.batchId, "Mauvais établissement")).toEqual({ removed: 1 });
    expect((await listSales(A.ctx, [estA], period)).length).toBe(before);
    await expect(revertImport(A.ctx, r.batchId, "encore")).rejects.toThrow(/déjà annulé/);
    const [b] = await db.select().from(schema.salesImportBatches).where(eq(schema.salesImportBatches.id, r.batchId));
    expect(b).toMatchObject({ status: "reverted", revertedBy: A.ctx.userId });
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "sales.revert"));
    expect(audit!.after).toMatchObject({ removed: 1, reason: "Mauvais établissement" });
    // Le même fichier peut être réimporté.
    expect((await importSalesFile(A.ctx, { establishmentId: estA, fileName: "erreur.csv", content, today: "2026-11-27" })).ok).toBe(true);
    const again = await db.select().from(schema.salesImportBatches).where(eq(schema.salesImportBatches.fileName, "erreur.csv"));
    const live = again.find((x) => x.status === "completed")!;
    await revertImport(A.ctx, live.id, "Test terminé");
    expect((await listSales(A.ctx, [estA], period)).length).toBe(before);
  });
});

describe("Charges et résultat estimé", () => {
  let expenseId: string;
  it("enregistre une charge avec TVA calculée", async () => {
    const e = await createExpense(A.ctx, { establishmentId: estA, category: "rent", label: "Loyer", periodStart: "2026-11-01", periodEnd: "2026-11-30", amountHt: "60,00", vatRate: "20", dataStatus: "real_unvalidated" });
    expect([e.amountHt, e.vatAmount, e.amountTtc]).toEqual(["60.0000", "12.0000", "72.0000"]);
    expenseId = e.id;
  });
  it("rejette une période inversée et un montant invalide", async () => {
    await expect(createExpense(A.ctx, { establishmentId: estA, category: "rent", label: "Loyer", periodStart: "2026-11-30", periodEnd: "2026-11-01", amountHt: "60", vatRate: "20", dataStatus: "real_unvalidated" })).rejects.toThrow();
    await expect(createExpense(A.ctx, { establishmentId: estA, category: "rent", label: "Loyer", periodStart: "2026-11-01", periodEnd: "2026-11-30", amountHt: "-5", vatRate: "20", dataStatus: "real_unvalidated" })).rejects.toThrow();
  });
  it("calcule le résultat opérationnel estimé de bout en bout", async () => {
    const r = await getOperatingResult(A.ctx, [estA], period);
    expect(r.revenueHt.value).toBe("120.00");
    expect(r.chargesHt.value).toBe("60.00");
    expect(r.operatingResult.value).toBe("60.00");
    expect(r.operatingResult.status).toBe("estimated");
    expect(r.revenueHt.isDemo).toBe(false);
  });
  it("le gérant ne peut pas supprimer ; la suppression comptable est tracée avec motif", async () => {
    await expect(deleteExpense({ ...A.ctx, role: "manager" }, { id: expenseId, reason: "erreur" })).rejects.toThrow(PermissionDeniedError);
    await expect(deleteExpense(A.ctx, { id: expenseId, reason: "" })).rejects.toThrow(/motif/);
    await deleteExpense(A.ctx, { id: expenseId, reason: "Doublon de saisie" });
    expect(await listExpenses(A.ctx, [estA], period)).toEqual([]);
    const [row] = await db.select().from(schema.expenseEntries).where(eq(schema.expenseEntries.id, expenseId));
    expect(row!.deletionReason).toBe("Doublon de saisie");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, expenseId));
    expect(audit.map((a) => a.action).sort()).toEqual(["expense.create", "expense.delete"]);
  });
  it("le montant d'une charge ne peut pas être modifié en base", async () => {
    await expect(db.update(schema.expenseEntries).set({ amountHt: "1" }).where(eq(schema.expenseEntries.id, expenseId))).rejects.toThrow();
  });
  it("le journal d'audit est en ajout seul", async () => {
    await expect(db.delete(schema.auditLog)).rejects.toThrow();
    await expect(db.update(schema.auditLog).set({ action: "x" })).rejects.toThrow();
  });
});

describe("Authentification", () => {
  it("connecte, stocke uniquement l'empreinte du jeton, refuse un mauvais mot de passe", async () => {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, A.userId));
    const ok = await login(u!.email.toUpperCase(), "MotDePasseTest-123", { ip: null, userAgent: null });
    expect(ok.ok).toBe(true);
    if (ok.ok !== true) return;
    const stored = await db.select().from(schema.sessions).where(eq(schema.sessions.userId, A.userId));
    expect(stored.some((s) => s.id === ok.token)).toBe(false);
    expect((await getSession(ok.token))?.user.id).toBe(A.userId);
    expect(await getSession("jeton-invalide")).toBeNull();
    expect((await login(u!.email, "faux", { ip: null, userAgent: null })).ok).toBe(false);
    expect((await login("inconnu@test.local", "x", { ip: null, userAgent: null })).ok).toBe(false);
  });
  it(`verrouille le compte après ${MAX_FAILED_LOGINS} échecs, même avec le bon mot de passe ensuite`, async () => {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, B.userId));
    let last;
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) last = await login(u!.email, "mauvais", { ip: null, userAgent: null });
    expect(last).toEqual({ ok: false, reason: "locked" });
    expect(await login(u!.email, "MotDePasseTest-123", { ip: null, userAgent: null })).toEqual({ ok: false, reason: "locked" });
  });
  it("hache les mots de passe en argon2id", async () => {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, A.userId));
    expect(u!.passwordHash.startsWith("$argon2id$")).toBe(true);
  });
});

describe("Installation initiale", () => {
  it("refuse de créer un premier propriétaire quand des comptes existent déjà", async () => {
    const { createFirstOwner, hasAnyUser } = await import("@/lib/services/setup");
    expect(await hasAnyUser()).toBe(true);
    const r = await createFirstOwner({ orgName: "Intrus", email: "intrus@example.test", displayName: "Intrus", password: "motdepasse-solide-42" });
    expect(r.ok).toBe(false);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "intrus@example.test"));
    expect(u).toBeUndefined();
  });
  it("le script d'administration peut créer une organisation supplémentaire, avec audit", async () => {
    const { createFirstOwner } = await import("@/lib/services/setup");
    const r = await createFirstOwner({ orgName: "Groupe Été", email: "owner@example.test", displayName: "Owner", password: "motdepasse-solide-42" }, db, { allowExisting: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, r.organizationId));
    expect(org!.slug).toBe("groupe-ete");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, r.organizationId));
    expect(audit.length).toBe(1);
  });
});

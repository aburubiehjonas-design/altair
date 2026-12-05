import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createUser, hashToken } from "@/lib/services/auth";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { addDocument } from "@/lib/services/business-docs";
import { ComplianceError } from "@/lib/services/compliance";
import { MAX_ACTIVE_SHARES, ShareUnavailableError, createInspectionShare, listInspectionShares, publicShareDossier, publicShareView, revokeInspectionShare } from "@/lib/services/compliance-share";
import { sosDossier } from "@/lib/services/compliance-sos";
import { collectStream, zipStream } from "@/lib/files/zip";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const file = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n`);
const H = 3_600_000;

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, estB: string;
let manager: AccessContext, managerMembership: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Partage");
  B = await makeTenant("PartageVoisin");
  const co = await createCompany(A.ctx, { legalName: "Partage SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Lyon" })).id;
  estB = (await createEstablishment(B.ctx, { companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id, name: "Voisin" })).id;
  await addDocument(A.ctx, { establishmentId: paris, category: "controle", title: "Vérification extincteurs (fictif)" }, { fileName: "ext.pdf", bytes: file("ext") });
  await addDocument(A.ctx, { establishmentId: lyon, category: "controle", title: "Contrôle Lyon (fictif)" }, { fileName: "lyon.pdf", bytes: file("lyon") });
  const uid = await createUser({ email: "gerant-partage@test.local", displayName: "Gérant Paris", password: "MotDePasseTest-123" });
  const [m] = await db.insert(schema.memberships).values({ userId: uid, organizationId: A.org.id, role: "manager", allEstablishments: false }).returning();
  await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: paris });
  manager = { userId: uid, organizationId: A.org.id, role: "manager", establishmentIds: [paris] };
  managerMembership = m!.id;
});
afterAll(async () => { await pool.end(); });

const create = (ctx: AccessContext, over: Partial<Parameters<typeof createInspectionShare>[1]> = {}, now?: Date) =>
  createInspectionShare(ctx, { establishmentId: paris, inspector: "commission_securite", hours: 4, label: "Commission du 12 (fictif)", authorName: "Dirigeant", ...over }, now);

describe("lien temporaire pour le contrôleur (§15.6)", () => {
  it("crée un lien dont seul l'empreinte est conservée, avec trace", async () => {
    const r = await create(A.ctx);
    expect(r.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = await db.select().from(schema.inspectionShares).where(eq(schema.inspectionShares.id, r.id));
    expect(row!.tokenHash).toBe(hashToken(r.token));
    expect(JSON.stringify(row)).not.toContain(r.token);
    const audits = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "compliance.share_create"), eq(schema.auditLog.entityId, r.id)));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0])).not.toContain(r.token);
  });

  it("refuse durée hors liste, organisme inconnu, autre organisation, rôle sans droit", async () => {
    await expect(create(A.ctx, { hours: 1000 })).rejects.toThrow(ComplianceError);
    await expect(create(A.ctx, { inspector: "inconnu" })).rejects.toThrow(ComplianceError);
    await expect(create(A.ctx, { establishmentId: estB })).rejects.toThrow(PermissionDeniedError);
    await expect(create({ ...A.ctx, role: "viewer" })).rejects.toThrow(PermissionDeniedError);
    await expect(create(manager, { establishmentId: lyon })).rejects.toThrow(PermissionDeniedError);
  });

  it("le contrôleur voit les pièces de l'organisme et télécharge le ZIP sans suivi interne ; chaque accès est compté et tracé", async () => {
    const r = await create(A.ctx);
    const v = await publicShareView(r.token, T, "203.0.113.7");
    expect(v).toMatchObject({ establishment: "Brasserie Paris", label: "Commission du 12 (fictif)" });
    expect(v.documents.map((d) => d.title)).toEqual(["Vérification extincteurs (fictif)"]);
    const out = await publicShareDossier(r.token, T, "203.0.113.7");
    const zip = unzipSync(await collectStream(zipStream(out.entries)));
    expect(Object.keys(zip).some((k) => k.includes("extincteurs"))).toBe(true);
    expect(Object.keys(zip).some((k) => k.includes("Lyon"))).toBe(false);
    // Sommaire sans suivi interne : nettement plus court que celui du responsable (sections « obligations » et « référentiel » absentes).
    const internal = unzipSync(await collectStream(zipStream((await sosDossier(A.ctx, paris, "commission_securite", { today: T, author: "Dirigeant" })).entries)));
    expect(strFromU8(zip["00-sommaire.pdf"]!.slice(0, 5))).toBe("%PDF-");
    expect(zip["00-sommaire.pdf"]!.length).toBeLessThan(internal["00-sommaire.pdf"]!.length);
    const [row] = await db.select().from(schema.inspectionShares).where(eq(schema.inspectionShares.id, r.id));
    expect(row!.accessCount).toBe(2);
    expect(row!.lastAccessAt).not.toBeNull();
    const access = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "compliance.share_access"), eq(schema.auditLog.entityId, r.id)));
    expect(access).toHaveLength(2);
    expect(access[0]!.ip).toBe("203.0.113.7");
  });

  it("jeton faux, expiré ou révoqué : même réponse, aucun détail", async () => {
    await expect(publicShareView("x".repeat(43), T, null)).rejects.toThrow(ShareUnavailableError);
    await expect(publicShareView("court", T, null)).rejects.toThrow(ShareUnavailableError);
    const old = await create(A.ctx, { hours: 1 }, new Date(Date.now() - 2 * H));
    await expect(publicShareView(old.token, T, null)).rejects.toThrow(ShareUnavailableError);
    const r = await create(A.ctx);
    await revokeInspectionShare(A.ctx, paris, r.id);
    await expect(publicShareDossier(r.token, T, null)).rejects.toThrow(ShareUnavailableError);
    await expect(revokeInspectionShare(A.ctx, paris, r.id)).rejects.toThrow(ComplianceError);
    await expect(revokeInspectionShare(B.ctx, paris, r.id)).rejects.toThrow(PermissionDeniedError);
    const list = await listInspectionShares(A.ctx, paris);
    expect(list.find((x) => x.id === r.id)?.state).toBe("revoque");
    expect(list.find((x) => x.id === old.id)?.state).toBe("expire");
  });

  it("les droits de l'auteur sont relus : auteur retiré de l'établissement, lien inopérant", async () => {
    const r = await create(manager);
    await expect(publicShareView(r.token, T, null)).resolves.toMatchObject({ establishment: "Brasserie Paris" });
    await db.delete(schema.membershipEstablishments).where(eq(schema.membershipEstablishments.membershipId, managerMembership));
    await expect(publicShareView(r.token, T, null)).rejects.toThrow(ShareUnavailableError);
    await db.insert(schema.membershipEstablishments).values({ membershipId: managerMembership, establishmentId: paris });
  });

  it("titres de travail : figés à la création, seulement si l'organisme y a droit et si l'auteur a team.sensitive (contrôle du lot 9)", async () => {
    const owner = await create(A.ctx, { inspector: "urssaf" });
    expect((await publicShareView(owner.token, T, null)).generated).toContain("Registre unique du personnel (titres de travail compris, accès tracé)");
    const mgr = await create(manager, { inspector: "urssaf" });
    expect((await publicShareView(mgr.token, T, null)).generated).toContain("Registre unique du personnel (sans titres de travail)");
    // Lien créé avant cette règle (colonne à faux) : le registre reste sans titres, même pour un auteur qui y a droit.
    await db.update(schema.inspectionShares).set({ workPermits: false }).where(eq(schema.inspectionShares.id, owner.id));
    expect((await publicShareView(owner.token, T, null)).generated).toContain("Registre unique du personnel (sans titres de travail)");
    // Liste des liens : « transmis » seulement si l'auteur a encore team.sensitive (drapeau à vrai, auteur sans ce droit : non transmis).
    await db.update(schema.inspectionShares).set({ workPermits: true }).where(eq(schema.inspectionShares.id, mgr.id));
    const list = await listInspectionShares(A.ctx, paris);
    expect(list.find((x) => x.id === mgr.id)?.workPermits).toBe(false);
    await db.update(schema.inspectionShares).set({ workPermits: true }).where(eq(schema.inspectionShares.id, owner.id));
    expect((await listInspectionShares(A.ctx, paris)).find((x) => x.id === owner.id)?.workPermits).toBe(true);
  });

  it(`au plus ${MAX_ACTIVE_SHARES} liens actifs par établissement`, async () => {
    const active = (await listInspectionShares(A.ctx, paris)).filter((x) => x.state === "actif").length;
    for (let i = active; i < MAX_ACTIVE_SHARES; i++) await create(A.ctx);
    await expect(create(A.ctx)).rejects.toThrow(/liens actifs au plus/);
    await expect(create(A.ctx, { establishmentId: lyon })).resolves.toBeTruthy();
  });
});

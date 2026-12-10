import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { updateEmployer } from "@/lib/services/hr-documents";
import { DpaeError, dpaeOverview, dpaeTestReturns, sendDpaeTest } from "@/lib/services/dpae";
import { DPAE_API } from "@/lib/integrations/dpae";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives et URSSAF simulée : aucun appel réseau, aucune vraie DPAE.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, contractId: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const CREDS = { DPAE_URSSAF_SIRET: "12345678900007", DPAE_URSSAF_NOM: "Exemple", DPAE_URSSAF_PRENOM: "Alex", DPAE_URSSAF_MOTDEPASSE: "motdepasse-fictif" };
const sent: { url: string; body: string }[] = [];
const fakeUrssaf = (async (url: string, init?: RequestInit) => {
  sent.push({ url, body: init?.body instanceof Uint8Array ? new TextDecoder("latin1").decode(init.body) : String(init?.body ?? "") });
  if (url === DPAE_API.authUrl) return new Response("JETON-FICTIF", { status: 200 });
  if (url === DPAE_API.depositUrl) return new Response("<aee><idflux>FLUXTEST1</idflux></aee>", { status: 200 });
  if (url.startsWith(`${DPAE_API.consultationUrl}/lister-retours-flux/1.0/FLUXTEST1`))
    return new Response("<retours><flux><id>FLUXTEST1</id><retour><nature>10</nature><statut>OK</statut><id>1</id></retour><retour><nature>41</nature><statut>OK</statut><id>2</id></retour></flux></retours>");
  return new Response("", { status: 404 });
}) as unknown as typeof fetch;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("DpaeApi");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Dpae Restauration SAS", legalForm: "SAS", siren: "123456789" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Dpae Paris", addressLine: "1 rue Exemple", postalCode: "75011", city: "Paris" })).id;
  await updateEmployer(A.ctx, est, { representativeName: "Alex Exemple", siret: "123 456 789 00007", apeCode: "56.10A", occupationalHealth: "Service de santé Exemple", addressLine: "1 rue Exemple", postalCode: "75011", city: "Paris" });
  const emp = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", gender: "F", firstName: "Léa", birthName: "Fictive", birthDate: "1995-03-01", birthPlace: "Lyon", birthDepartment: "69",
    contract: { kind: "cdi", startDate: inDays(3), trialEndDate: inDays(62), position: "Serveuse", weeklyHours: "35", hourlyRateGross: "12,5" } })).id;
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp));
  contractId = c!.id;
  await db.update(schema.employeeContracts).set({ hireTime: "09:30" }).where(eq(schema.employeeContracts.id, contractId));
});
afterAll(async () => { for (const k of Object.keys(CREDS)) delete process.env[k]; await pool.end(); });

describe("DPAE de test par l'API URSSAF (simulée)", () => {
  it("sans identifiants sur le serveur : pas d'envoi possible", async () => {
    expect((await dpaeOverview(A.ctx, contractId)).transport.mode).toBe("preparation");
    await expect(sendDpaeTest(A.ctx, contractId, db, fakeUrssaf)).rejects.toThrow(/non reliée/);
    expect(sent).toHaveLength(0);
  });

  it("codes URSSAF et santé au travail manquants : listés, envoi refusé avant tout appel", async () => {
    Object.assign(process.env, CREDS);
    const o = await dpaeOverview(A.ctx, contractId);
    expect(o.transport.mode).toBe("test");
    expect(o.xmlMissing.join("|")).toMatch(/Code URSSAF/);
    expect(o.xmlMissing.join("|")).toMatch(/santé au travail/);
    await expect(sendDpaeTest(A.ctx, contractId, db, fakeUrssaf)).rejects.toThrow(DpaeError);
    expect(sent).toHaveLength(0);
    await expect(updateEmployer(A.ctx, est, { representativeName: "Alex Exemple", urssafCode: "12", occupationalHealthCode: "1" }, db, { keepEstablishment: true })).rejects.toThrow();
  });

  it("fiche complète : fichier de TEST (indicateur 1) déposé, journalisé, retours lisibles ; permissions et isolation", async () => {
    await updateEmployer(A.ctx, est, { representativeName: "Alex Exemple", apeCode: "56.10A", occupationalHealth: "Service de santé Exemple", urssafCode: "999", occupationalHealthCode: "123" }, db, { keepEstablishment: true });
    expect((await dpaeOverview(A.ctx, contractId)).xmlMissing).toEqual([]);
    await expect(sendDpaeTest(as("chef"), contractId, db, fakeUrssaf)).rejects.toThrow(PermissionDeniedError);
    await expect(sendDpaeTest(B.ctx, contractId, db, fakeUrssaf)).rejects.toThrow();
    const r = await sendDpaeTest(A.ctx, contractId, db, fakeUrssaf);
    expect(r).toEqual({ accepted: true, fluxId: "FLUXTEST1" });
    const file = sent.find((s) => s.url === DPAE_API.depositUrl)!.body;
    expect(file).toContain("<FR_DUE_Upload.Test.Indicator>1</FR_DUE_Upload.Test.Indicator>");
    expect(file).not.toContain(">120<");
    expect(file).toContain("<FR_Employer.URSSAF.Code>999</FR_Employer.URSSAF.Code>");
    expect(sent.find((s) => s.url === DPAE_API.authUrl)!.body).toContain("<service>25</service>");
    const [audit] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "dpae.test_send")));
    expect(audit!.after).toMatchObject({ test: true, fluxId: "FLUXTEST1", accepted: true });
    expect(JSON.stringify(audit!.after)).not.toContain("motdepasse");
    const o = await dpaeOverview(A.ctx, contractId);
    expect(o.lastTest).toMatchObject({ fluxId: "FLUXTEST1", accepted: true });
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.id, contractId));
    expect(c!.dpaeStatus).toBeNull(); // un test n'enregistre jamais la DPAE
    const returns = await dpaeTestReturns(A.ctx, contractId, db, fakeUrssaf);
    expect(returns.map((x) => x.label)).toEqual(["Accusé d'enregistrement électronique (ou avis de rejet)", "Accusé de réception de la DPAE"]);
  });
});

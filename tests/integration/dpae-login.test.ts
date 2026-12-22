import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { dpaeOverview, runDpaeReceipts, sendDpae } from "@/lib/services/team/dpae";
import { DPAE_PROVIDER, deleteDpaeLogin, getDpaeLogin, saveDpaeLogin } from "@/lib/services/team/dpae-login";
import { DPAE_API } from "@/lib/integrations/dpae";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives et URSSAF simulée : aucun appel réseau, aucune vraie DPAE.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const inDays = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const sent: { url: string; body: string }[] = [];
let arReady = false;
const AR_URL = `${DPAE_API.downloadUrl}/telecharger-retour/1.0/FLUX1/2`;
const fakeUrssaf = (async (url: string, init?: RequestInit) => {
  sent.push({
    url,
    body: init?.body instanceof Uint8Array ? gunzipSync(init.body).toString("latin1") : String(init?.body ?? ""),
  });
  if (url === DPAE_API.authUrl) return new Response("JETON-FICTIF", { status: 200 });
  if (url === DPAE_API.depositUrl) return new Response("<aee><idflux>FLUX1</idflux></aee>", { status: 200 });
  if (url === `${DPAE_API.consultationUrl}/lister-retours-flux/1.0/FLUX1`)
    return new Response(
      `<retours><flux><id>FLUX1</id><retour><nature>10</nature><statut>OK</statut><id>1</id></retour>${arReady ? `<retour><nature>41</nature><statut>OK</statut><id>2</id><url>${AR_URL}</url></retour>` : ""}</flux></retours>`,
    );
  if (url === AR_URL)
    return new Response(
      "<FR_Contract.Error1.Text>00</FR_Contract.Error1.Text><FR_Contract.Error2.Text>0</FR_Contract.Error2.Text><FR_Contract.FileReference.Text>REF0001</FR_Contract.FileReference.Text>",
    );
  return new Response("", { status: 404 });
}) as unknown as typeof fetch;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("DpaeSociete");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Dpae Restauration SAS", legalForm: "SAS", siren: "123456789" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Dpae Paris",
      addressLine: "1 rue Exemple",
      postalCode: "75011",
      city: "Paris",
    })
  ).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    siret: "123 456 789 00007",
    apeCode: "56.10A",
    occupationalHealth: "Service de santé Exemple",
    addressLine: "1 rue Exemple",
    postalCode: "75011",
    city: "Paris",
    urssafCode: "999",
    occupationalHealthCode: "123",
  });
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      gender: "F",
      firstName: "Léa",
      birthName: "Fictive",
      birthDate: "1995-03-01",
      birthPlace: "Lyon",
      birthDepartment: "69",
      contract: {
        kind: "cdi",
        startDate: inDays(3),
        trialEndDate: inDays(62),
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    })
  ).id;
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp));
  contractId = c!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("Identifiants urssaf.fr de chaque société (mot de passe chiffré)", () => {
  const LOGIN = {
    siret: "123 456 789 00007",
    nom: "Fictif",
    prenom: "Sam",
    password: "mdp-societe-fictif",
    mode: "essai",
  };

  it("enregistrés chiffrés, jamais renvoyés ni journalisés ; permissions et isolation", async () => {
    expect((await dpaeOverview(A.ctx, contractId)).transport).toMatchObject({ mode: "preparation" });
    expect((await dpaeOverview(A.ctx, contractId)).transport.reason).toMatch(/espace urssaf\.fr/);
    await expect(saveDpaeLogin(as("chef"), est, LOGIN)).rejects.toThrow(PermissionDeniedError);
    await expect(saveDpaeLogin(B.ctx, est, LOGIN)).rejects.toThrow();
    await expect(saveDpaeLogin(A.ctx, est, { ...LOGIN, password: "" })).rejects.toThrow(/Mot de passe/);
    await expect(saveDpaeLogin(A.ctx, est, { ...LOGIN, siret: "123" })).rejects.toThrow();
    const v = await saveDpaeLogin(A.ctx, est, LOGIN);
    expect(v).toEqual({
      configured: true,
      siret: "12345678900007",
      nom: "Fictif",
      prenom: "Sam",
      mode: "essai",
      updatedAt: expect.any(Date),
    });
    expect(JSON.stringify(await getDpaeLogin(A.ctx, est))).not.toContain("mdp-societe");
    const [row] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.provider, DPAE_PROVIDER));
    expect(row!.secretEnc).toBeTruthy();
    expect(row!.secretEnc).not.toContain("mdp-societe");
    expect(JSON.stringify(row!.publicConfig)).not.toContain("mdp-societe");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "dpae.login.save")));
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain("mdp-societe");
  });

  it("envoi avec les identifiants de la société, en essai par défaut (indicateur 1)", async () => {
    const o = await dpaeOverview(A.ctx, contractId);
    expect(o.transport).toMatchObject({ mode: "api", test: true });
    const r = await sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, fakeUrssaf);
    expect(r).toMatchObject({ accepted: true, test: true });
    const auth = sent.find((s) => s.url === DPAE_API.authUrl)!.body;
    expect(auth).toContain("12345678900007");
    expect(auth).toContain("Fictif");
    expect(auth).toContain("mdp-societe-fictif");
    expect(sent.find((s) => s.url === DPAE_API.depositUrl)!.body).toContain(
      "<FR_DUE_Upload.Test.Indicator>1</FR_DUE_Upload.Test.Indicator>",
    );
    sent.length = 0;
  });

  it("passage en réel sans retaper le mot de passe, accusé lu par le planificateur, puis suppression", async () => {
    await saveDpaeLogin(A.ctx, est, { ...LOGIN, password: "", mode: "reel" });
    expect((await dpaeOverview(A.ctx, contractId)).transport).toMatchObject({ mode: "api", test: false });
    const r = await sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, fakeUrssaf);
    expect(r).toMatchObject({ accepted: true, test: false, fluxId: "FLUX1" });
    expect(sent.find((s) => s.url === DPAE_API.authUrl)!.body).toContain("mdp-societe-fictif");
    expect(sent.find((s) => s.url === DPAE_API.depositUrl)!.body).toContain(
      "<FR_DUE_Upload.Test.Indicator>120</FR_DUE_Upload.Test.Indicator>",
    );
    arReady = true;
    expect(await runDpaeReceipts(new Date(Date.UTC(2026, 11, 11, 10, 10)), db, fakeUrssaf)).toMatchObject({ filed: 1 });
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.id, contractId));
    expect(c!).toMatchObject({ dpaeStatus: "enregistree", dpaeReference: "REF0001" });
    await deleteDpaeLogin(A.ctx, est);
    expect((await getDpaeLogin(A.ctx, est)).configured).toBe(false);
    expect((await dpaeOverview(A.ctx, contractId)).transport.mode).toBe("preparation");
  });
});

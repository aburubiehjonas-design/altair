import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addContract } from "@/lib/services/team/team-contrats";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { DpaeError, dpaeOverview, runDpaeReceipts, sendDpae } from "@/lib/services/team/dpae";
import { listEmployeeFiles } from "@/lib/services/team/employee-fichiers";
import { acceptDpaeMandate, getDpaeMandate, revokeDpaeMandate, testDpaeLink } from "@/lib/services/team/dpae-login";
import { DPAE_API } from "@/lib/integrations/dpae";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives et URSSAF simulée : aucun appel réseau, aucune vraie DPAE.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const inDays = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const CREDS = {
  DPAE_URSSAF_SIRET: "12345678900007",
  DPAE_URSSAF_NOM: "Exemple",
  DPAE_URSSAF_PRENOM: "Alex",
  DPAE_URSSAF_MOTDEPASSE: "motdepasse-fictif",
};
const sent: { url: string; body: string }[] = [];
let arReady = false;
let refused = false;
let ccoReady = false;
// Concentrateur : port 8443 partout sauf l'authentification.
const port = (u: string) => u.replace(".urssaf.fr", ".urssaf.fr:8443");
const DEPOT = port(DPAE_API.depositUrl);
const AR_URL = `${port(DPAE_API.downloadUrl)}/telecharger-retour/1.0/FLUX1/2`;
const fakeUrssaf = (async (url: string, init?: RequestInit) => {
  sent.push({
    url,
    body: init?.body instanceof Uint8Array ? gunzipSync(init.body).toString("latin1") : String(init?.body ?? ""),
  });
  if (url === DPAE_API.authUrl) return new Response("JETON-FICTIF", { status: 200 });
  if (url === DEPOT) return new Response("<aee><idflux>FLUX1</idflux></aee>", { status: 200 });
  if (url === `${port(DPAE_API.consultationUrl)}/lister-retours-flux/1.0/FLUX1`)
    return new Response(
      `<retours><flux><id>FLUX1</id><retour><nature>10</nature><statut>OK</statut><id>1</id></retour>${ccoReady ? "<retour><nature>11</nature><statut>OK</statut><id>3</id></retour>" : ""}${refused ? "<retour><nature>11</nature><statut>KO</statut><id>4</id></retour>" : ""}${arReady ? `<retour><nature>41</nature><statut>OK</statut><id>2</id><url>${AR_URL}</url></retour>` : ""}</flux></retours>`,
    );
  if (url === AR_URL)
    return new Response(
      "<FR_Contract.Error1.Text>00</FR_Contract.Error1.Text><FR_Contract.Error2.Text>0</FR_Contract.Error2.Text><FR_Contract.FileReference.Text>REF0001</FR_Contract.FileReference.Text>",
    );
  return new Response("", { status: 404 });
}) as unknown as typeof fetch;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("DpaeApi");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Dpae Restauration SAS", legalForm: "SAS", siren: "123456782" });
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
  for (const k of [...Object.keys(CREDS), "DPAE_URSSAF_TEST"]) delete process.env[k];
  await pool.end();
});

describe("« Envoyer la DPAE » par l'API URSSAF (simulée)", () => {
  it("sans identifiants sur le serveur : pas d'envoi possible", async () => {
    expect((await dpaeOverview(A.ctx, contractId)).transport.mode).toBe("preparation");
    await expect(sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, fakeUrssaf)).rejects.toThrow(
      /pas encore relié/,
    );
    expect(sent).toHaveLength(0);
  });

  it("compte ALTAIR sur le serveur : rien ne part sans l'autorisation du restaurant ; test de connexion sans dépôt", async () => {
    await expect(
      acceptDpaeMandate(A.ctx, est, { nom: "Resto", prenom: "Zoé", mode: "reel", accepted: true }),
    ).rejects.toThrow(/pas encore ouvert/);
    Object.assign(process.env, CREDS);
    const o = await dpaeOverview(A.ctx, contractId);
    expect(o.transport.mode).toBe("preparation");
    expect(o.transport.reason).toMatch(/autorisez ALTAIR/);
    await expect(sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, fakeUrssaf)).rejects.toThrow(/autorisez/);
    await expect(testDpaeLink(A.ctx, est, db, fakeUrssaf)).rejects.toThrow(/autorisez/);
    expect(sent).toHaveLength(0);
    const M = { nom: "Resto", prenom: "Zoé", mode: "reel", accepted: true };
    await expect(acceptDpaeMandate(A.ctx, est, { ...M, accepted: false })).rejects.toThrow(/Cochez/);
    await expect(acceptDpaeMandate(as("chef"), est, M)).rejects.toThrow(PermissionDeniedError);
    await expect(acceptDpaeMandate(B.ctx, est, M)).rejects.toThrow();
    expect(await acceptDpaeMandate(A.ctx, est, M)).toMatchObject({
      active: true,
      siret: "12345678900007",
      mode: "reel",
      serverTest: true,
    });
    expect(await testDpaeLink(A.ctx, est, db, fakeUrssaf)).toEqual({ via: "concentrateur" });
    expect(sent.map((s) => s.url)).toEqual([DPAE_API.authUrl]);
    const refused = (async () => new Response("", { status: 401 })) as unknown as typeof fetch;
    await expect(testDpaeLink(A.ctx, est, db, refused)).rejects.toThrow(/Identifiants URSSAF refusés/);
    await expect(testDpaeLink(B.ctx, est, db, fakeUrssaf)).rejects.toThrow();
    sent.length = 0;
  });

  it("SIRET corrigé après l'autorisation : dit dans Réglages et à l'essai de connexion, pas le jour de l'embauche (C07-111)", async () => {
    const E = schema.establishments;
    const siret = (v: string) => db.update(E).set({ siret: v }).where(eq(E.id, est));
    expect((await getDpaeMandate(A.ctx, est)).outdated).toBe(false);
    await siret("73282932000074");
    expect(await getDpaeMandate(A.ctx, est)).toMatchObject({ active: true, outdated: true, siret: "12345678900007" });
    await expect(testDpaeLink(A.ctx, est, db, fakeUrssaf)).rejects.toThrow(/autorisez à nouveau/);
    await siret("12345678900007");
    expect((await getDpaeMandate(A.ctx, est)).outdated).toBe(false);
  });
  it("codes URSSAF et santé au travail manquants : listés, envoi refusé avant tout appel", async () => {
    Object.assign(process.env, CREDS);
    // RHP-21 (v0.597) : sans réglage, essai ; le déploiement pose DPAE_URSSAF_TEST=non pour l'envoi réel.
    expect((await dpaeOverview(A.ctx, contractId)).transport).toMatchObject({ mode: "api", test: true });
    process.env.DPAE_URSSAF_TEST = "non";
    const o = await dpaeOverview(A.ctx, contractId);
    expect(o.transport).toMatchObject({ mode: "api", test: false });
    expect(o.xmlMissing.join("|")).toMatch(/Code URSSAF/);
    expect(o.xmlMissing.join("|")).not.toMatch(/Heure/);
    await expect(sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, fakeUrssaf)).rejects.toThrow(DpaeError);
    expect(sent).toHaveLength(0);
    await updateEmployer(
      A.ctx,
      est,
      {
        representativeName: "Alex Exemple",
        apeCode: "56.10A",
        occupationalHealth: "Service de santé Exemple",
        urssafCode: "999",
        occupationalHealthCode: "123",
      },
      db,
      { keepEstablishment: true },
    );
  });

  it("essai (DPAE_URSSAF_TEST=oui) : indicateur 1, jamais enregistrée", async () => {
    process.env.DPAE_URSSAF_TEST = "oui";
    // Un essai ne reçoit que le certificat de conformité (11), jamais l'accusé 41.
    ccoReady = true;
    const r = await sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, fakeUrssaf);
    expect(r).toMatchObject({ accepted: true, test: true });
    expect(sent.find((s) => s.url === DEPOT)!.body).toContain(
      "<FR_DUE_Upload.Test.Indicator>1</FR_DUE_Upload.Test.Indicator>",
    );
    expect((await dpaeOverview(A.ctx, contractId)).lastSend).toMatchObject({ test: true, result: "enregistree" });
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.id, contractId));
    expect(c!.dpaeStatus).toBeNull();
    expect((await listEmployeeFiles(A.ctx, emp)).filter((f) => f.category === "dpae")).toHaveLength(0);
    // RHP-21 (v0.597) : l'essai est le défaut ; l'envoi réel demande DPAE_URSSAF_TEST=non (posé par deploy.sh).
    process.env.DPAE_URSSAF_TEST = "non";
    ccoReady = false;
    sent.length = 0;
  });

  it("CDD prolongé par un avenant avant la DPAE : le terme déclaré est celui du contrat entier (C02-196)", async () => {
    process.env.DPAE_URSSAF_TEST = "oui";
    ccoReady = true;
    const cdd = {
      kind: "cdd" as const,
      cddReason: "accroissement" as const,
      position: "Serveuse",
      weeklyHours: "35",
      hourlyRateGross: "12,5",
    };
    const zoe = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        gender: "F",
        firstName: "Zoé",
        birthName: "Fictive",
        birthDate: "1996-04-02",
        birthPlace: "Lyon",
        birthDepartment: "69",
        contract: { ...cdd, startDate: inDays(2), endDate: inDays(40) },
      })
    ).id;
    const C = schema.employeeContracts;
    const [first] = await db.select().from(C).where(eq(C.employeeId, zoe));
    await addContract(A.ctx, zoe, { ...cdd, startDate: inDays(20), endDate: inDays(90), amendsId: first!.id });
    // L'avenant a bien clos la première version la veille de son effet.
    const [closed] = await db.select().from(C).where(eq(C.id, first!.id));
    expect(closed).toMatchObject({ endDate: inDays(19), endReason: "avenant" });
    sent.length = 0;
    await sendDpae(A.ctx, first!.id, { hireTime: "09:30" }, db, fakeUrssaf);
    expect(sent.find((s) => s.url === DEPOT)!.body).toContain(
      `<FR_Contract.EndContract.Date>${inDays(90)}</FR_Contract.EndContract.Date>`,
    );
    // La fiche garde ses propres dates : seule la déclaration lit le contrat entier.
    const [after] = await db.select().from(C).where(eq(C.id, first!.id));
    expect(after).toMatchObject({ endDate: inDays(19), hireTime: "09:30" });
    process.env.DPAE_URSSAF_TEST = "non";
    ccoReady = false;
    sent.length = 0;
  });

  it("C16-228 : DPAE sans réponse depuis un jour, puis refusée : celui qui l'a envoyée l'apprend, une fois chacune", async () => {
    const N = schema.notifications;
    const bell = async (kind: string) => (await db.select().from(N).where(eq(N.kind, kind))).filter((n) => !n.readAt);
    const at = (ms: number) => new Date(Math.floor((Date.now() + ms) / 600_000) * 600_000);
    const run = (ms = 600_000) => runDpaeReceipts(at(ms), db, fakeUrssaf);
    const first = await sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, fakeUrssaf);
    expect(first).toMatchObject({ registered: false, refused: false });
    await run();
    expect(await bell("dpae_sans_reponse")).toHaveLength(0);
    await run(26 * 3_600_000);
    await run(27 * 3_600_000);
    expect(await bell("dpae_sans_reponse")).toMatchObject([
      { userId: A.userId, title: "DPAE sans réponse de l'URSSAF : Léa Fictive" },
    ]);
    refused = true;
    await run();
    await run();
    const [no, ...more] = await bell("dpae_refusee");
    expect(more).toHaveLength(0);
    expect(no).toMatchObject({ userId: A.userId, title: "DPAE refusée par l'URSSAF : Léa Fictive" });
    expect(no!.href).toContain(`/equipe/${emp}?onglet=contrats`);
    expect(no!.body).toContain("n'est pas déclarée");
    await settleSolvedAlerts();
    expect(await bell("dpae_refusee")).toHaveLength(1);

    // Renvoyée et refusée tout de suite : l'écran le dit, pas de seconde alerte, l'ancienne est réglée.
    const again = await sendDpae(A.ctx, contractId, {}, db, fakeUrssaf);
    expect(again).toMatchObject({ accepted: true, registered: false, refused: true });
    await run();
    await settleSolvedAlerts();
    expect(await bell("dpae_refusee")).toHaveLength(0);
    expect(await bell("dpae_sans_reponse")).toHaveLength(0);
    refused = false;
    sent.length = 0;
  });

  it("envoi réel : indicateur 120, DPAE rangée, accusé rangé par le planificateur, DPAE enregistrée ; permissions et isolation", async () => {
    await expect(sendDpae(as("chef"), contractId, {}, db, fakeUrssaf)).rejects.toThrow(PermissionDeniedError);
    await expect(sendDpae(B.ctx, contractId, {}, db, fakeUrssaf)).rejects.toThrow();
    // RH-12 : double clic = un seul envoi (l'autre est refusé), même si les deux partent en même temps.
    const occupees: number[] = [];
    const slow = (async (url: string, init?: RequestInit) => {
      if (url === DEPOT) await new Promise((ok) => setTimeout(ok, 300));
      // L'URSSAF peut mettre 50 secondes à répondre : aucune connexion des pages n'est gardée pendant ce temps (C12-052).
      if (url === DEPOT) occupees.push(pool.totalCount - pool.idleCount);
      return fakeUrssaf(url, init);
    }) as unknown as typeof fetch;
    const both = await Promise.allSettled([
      sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, slow),
      sendDpae(A.ctx, contractId, { hireTime: "09:30" }, db, slow),
    ]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(String((both.find((x) => x.status === "rejected") as PromiseRejectedResult).reason)).toMatch(
      /en cours d'envoi|déjà partie/,
    );
    expect(Math.max(...occupees)).toBe(0);
    expect(sent.filter((x) => x.url === DEPOT)).toHaveLength(1);
    const r = (
      both.find((x) => x.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof sendDpae>>>
    ).value;
    expect(r).toEqual({ accepted: true, test: false, fluxId: "FLUX1", registered: false, refused: false });
    const file = sent.find((s) => s.url === DEPOT)!.body;
    expect(file).toContain("<FR_DUE_Upload.Test.Indicator>120</FR_DUE_Upload.Test.Indicator>");
    expect(sent.find((s) => s.url === DPAE_API.authUrl)!.body).toContain("<service>98</service>");
    expect((await dpaeOverview(A.ctx, contractId)).lastSend).toMatchObject({
      result: "en_attente",
      test: false,
      fluxId: "FLUX1",
    });
    await expect(sendDpae(A.ctx, contractId, {}, db, fakeUrssaf)).rejects.toThrow(/déjà partie/);
    const files1 = await listEmployeeFiles(A.ctx, emp);
    expect(files1.some((f) => f.category === "dpae_preparee" && /envoyée à l'URSSAF/.test(f.title))).toBe(true);

    // Autorisation retirée après l'envoi : plus d'envoi possible, mais l'accusé de la DPAE déjà partie est quand même rangé.
    await revokeDpaeMandate(A.ctx, est);
    expect((await getDpaeMandate(A.ctx, est)).active).toBe(false);
    expect((await dpaeOverview(A.ctx, contractId)).transport.mode).toBe("preparation");
    arReady = true;
    expect(await runDpaeReceipts(new Date("2026-12-11T10:05:00Z"), db, fakeUrssaf)).toEqual({ checked: 0, filed: 0 }); // hors créneau de 10 minutes
    expect(await runDpaeReceipts(new Date(Date.UTC(2026, 11, 11, 10, 10)), db, fakeUrssaf)).toEqual({
      checked: 1,
      filed: 1,
    });
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.id, contractId));
    expect(c!).toMatchObject({ dpaeStatus: "enregistree", dpaeReference: "REF0001" });
    const ar = (await listEmployeeFiles(A.ctx, emp)).find((f) => f.category === "dpae")!;
    expect(ar).toMatchObject({ mime: "application/pdf", visibleToEmployee: true });
    expect((await dpaeOverview(A.ctx, contractId)).lastSend).toMatchObject({ result: "enregistree" });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "dpae.send")));
    expect(JSON.stringify(audit.map((x) => x.after))).not.toContain("motdepasse");
    await expect(sendDpae(A.ctx, contractId, {}, db, fakeUrssaf)).rejects.toThrow(/déjà enregistrée/);
  });
});

/** v0.394 : RH › Contrôle URSSAF (dossier ZIP, lien contrôleur RH, affichage obligatoire salariés). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { hashToken } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { createShift } from "@/lib/services/team/planning";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { loadAccessContext } from "@/lib/services/core/access";
import { ShareUnavailableError, publicShareView } from "@/lib/services/compliance/compliance-share";
import {
  fillPostingFields,
  harassmentContacts,
  listPostings,
  myEstablishmentPostings,
  savePosting,
} from "@/lib/services/compliance/compliance-postings";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import {
  RhInspectionError,
  createRhShare,
  listRhShares,
  publicRhShareDossier,
  publicRhShareView,
  revokeRhShare,
  rhInspectionCheck,
  rhInspectionDossier,
} from "@/lib/services/team/rh-inspection";
import { collectStream, zipStream } from "@/lib/files/zip";
import { addMonths } from "@/lib/team/inspection-pack";
import { listPayslips } from "@/lib/services/administratif/administratif-paie";
import { abimer, makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const CUR = T.slice(0, 7),
  PREV = addMonths(CUR, -1);
const pdf = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n`);

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, ana: string, karim: string, anaCtx: AccessContext;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const unzip = async (s: ReadableStream<Uint8Array>) => unzipSync(await collectStream(s));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ControleRh");
  B = await makeTenant("ControleRhVoisin");
  const co = await createCompany(A.ctx, { legalName: "Controle SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
  const contract = {
    kind: "cdi",
    startDate: `${PREV}-01`,
    position: "Serveur",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  ana = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Ana",
      birthName: "Exemple",
      email: "ana-ctrl@exemple.test",
      gender: "F",
      birthDate: "1995-04-02",
      nationality: "française",
      contract,
    })
  ).id;
  karim = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Karim",
      birthName: "Fictif",
      nationality: "marocaine",
      workPermits: [
        {
          type: "Carte de résident",
          number: "FICTIF-1",
          validFrom: null,
          expiry: "2031-01-01",
          authorizationDate: null,
          pending: false,
        },
      ],
      contract: { ...contract, position: "Commis" },
    })
  ).id;
  await uploadEmployeeFile(A.ctx, ana, {
    category: "dpae",
    title: "Accusé DPAE fictif",
    fileName: "dpae.pdf",
    bytes: pdf("dpae"),
  });
  await uploadEmployeeFile(A.ctx, ana, {
    category: "contrat",
    title: "Contrat signé fictif",
    fileName: "contrat.pdf",
    bytes: pdf("contrat"),
  });
  await uploadEmployeeFile(A.ctx, karim, {
    category: "identite",
    title: "Titre fictif",
    fileName: "titre.xyz",
    bytes: pdf("titre"),
  });
  await uploadEmployeeFile(A.ctx, ana, {
    category: "bulletin",
    title: "Bulletin fictif",
    period: PREV,
    fileName: "bulletin.pdf",
    bytes: pdf("bulletin"),
  });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: ana,
    date: `${PREV}-03`,
    startTime: "11:00",
    endTime: "15:00",
  });
  const g = await grantEmployeeAccess(A.ctx, ana);
  anaCtx = (await loadAccessContext(
    (await acceptInvite(g.token!, "MotDePasse-Ana-1", { ip: null, userAgent: null })).userId,
    A.org.id,
  ))!;
});
afterAll(async () => {
  await pool.end();
});

describe("dossier contrôle URSSAF", () => {
  it("état du dossier : pièces prêtes et manquantes, droits et périmètre", async () => {
    const c = await rhInspectionCheck(A.ctx, est, { from: PREV, to: CUR });
    expect(c.rows.map((r) => r.name)).toEqual(["Ana EXEMPLE", "Karim FICTIF"]);
    const ana_ = Object.fromEntries(c.rows[0]!.pieces.map((p) => [p.code, p.status]));
    expect(ana_).toMatchObject({
      registre: "ok",
      dpae: "ok",
      contrat: "ok",
      planning: "manquant",
      presence: "alerte",
      titre: "na",
    });
    const k = Object.fromEntries(c.rows[1]!.pieces.map((p) => [p.code, p.status]));
    expect(k).toMatchObject({ registre: "alerte", dpae: "manquant", contrat: "manquant", titre: "ok", planning: "na" });
    expect(c.gaps.length).toBeGreaterThan(0);
    // Sans team.sensitive : titre et visite réservés.
    const m = await rhInspectionCheck(as("manager"), est, { from: PREV, to: CUR });
    expect(m.rows[1]!.pieces.find((p) => p.code === "titre")!.status).toBe("reserve");
    await expect(rhInspectionCheck(A.ctx, estB, { from: PREV, to: CUR })).rejects.toThrow(PermissionDeniedError);
    await expect(rhInspectionCheck(as("viewer"), est, { from: PREV, to: CUR })).rejects.toThrow(PermissionDeniedError);
    await expect(rhInspectionCheck(A.ctx, est, { from: CUR, to: addMonths(CUR, 1) })).rejects.toThrow(
      RhInspectionError,
    );
  });

  it("ZIP : registre, DPAE, contrats, feuille de présence, titre ; jamais de bulletin ; tracé", async () => {
    const out = await rhInspectionDossier(
      A.ctx,
      est,
      "inspection_travail",
      { from: PREV, to: CUR },
      { author: "Dirigeant" },
    );
    const z = await unzip(zipStream(out.entries));
    const names = Object.keys(z);
    expect(names).toContain("00-sommaire.pdf");
    expect(names.some((n) => n.startsWith("01 Registre du personnel/") && n.endsWith(".csv"))).toBe(true);
    expect(names).toContain(`04 Feuilles de presence/feuille-de-presence-${PREV}.pdf`);
    expect(names.some((n) => n.startsWith("02 DPAE/Ana EXEMPLE/"))).toBe(true);
    expect(names.some((n) => n.startsWith("03 Contrats signes/Ana EXEMPLE/"))).toBe(true);
    // Déposé sous « titre.xyz » : l'extension remise dit le vrai type (C13-154).
    expect(names).toContain("05 Titres de travail/Karim FICTIF/Titre fictif.pdf");
    expect(names).toContain("06 Affichage obligatoire/affiches-salaries.pdf");
    expect(names.join(" ")).not.toMatch(/bulletin/i);
    const csv = strFromU8(z[names.find((n) => n.endsWith(".csv"))!]!);
    expect(csv).toContain("FICTIF-1");
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "rh.inspection_dossier")));
    expect(audit).toBeTruthy();
    const logs = await db
      .select()
      .from(schema.fileDownloads)
      .where(and(eq(schema.fileDownloads.organizationId, A.org.id), eq(schema.fileDownloads.disposition, "zip")));
    expect(logs.length).toBe(3);
    // Sans team.sensitive : pas de copie de titre, titre masqué dans le registre ; URSSAF : pas d'affiches.
    const m = await rhInspectionDossier(as("manager"), est, "urssaf", { from: PREV, to: CUR }, { author: "Gérant" });
    const zm = await unzip(zipStream(m.entries));
    expect(Object.keys(zm).some((n) => n.startsWith("05 "))).toBe(false);
    expect(Object.keys(zm).some((n) => n.startsWith("06 "))).toBe(false);
    expect(strFromU8(zm[Object.keys(zm).find((n) => n.endsWith(".csv"))!]!)).not.toContain("FICTIF-1");
    await expect(
      rhInspectionDossier(as("chef"), est, "urssaf", { from: PREV, to: CUR }, { author: "x" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(rhInspectionDossier(A.ctx, est, "police", { from: PREV, to: CUR }, { author: "x" })).rejects.toThrow(
      RhInspectionError,
    );
  });

  it("un contrat illisible (clé changée) ne coupe pas le dossier du contrôleur (C13-153)", async () => {
    const F = schema.employeeFiles;
    const cond = and(eq(F.employeeId, ana), eq(F.category, "contrat"))!;
    const avant = await db.select({ id: F.id, data: F.data }).from(F).where(cond);
    await abimer(cond);
    const out = await rhInspectionDossier(A.ctx, est, "urssaf", { from: PREV, to: CUR }, { author: "Dirigeant" });
    const names = Object.keys(await unzip(zipStream(out.entries)));
    for (const a of avant) await db.update(F).set({ data: a.data }).where(eq(F.id, a.id));
    expect(names.filter((n) => n.startsWith("03 Contrats") && n.endsWith("-illisible.txt"))).toHaveLength(1);
    expect(names.some((n) => n.startsWith("02 DPAE/Ana EXEMPLE/"))).toBe(true);
  });

  it("lien contrôleur : empreinte seule, vue et dossier sans suivi interne, coupé, autre portée refusée", async () => {
    const r = await createRhShare(A.ctx, {
      establishmentId: est,
      inspector: "urssaf",
      from: PREV,
      to: CUR,
      hours: 24,
      label: "Contrôle fictif",
      authorName: "Dirigeant",
    });
    const [row] = await db.select().from(schema.inspectionShares).where(eq(schema.inspectionShares.id, r.id));
    expect(row!.tokenHash).toBe(hashToken(r.token));
    expect(row!.scope).toBe("rh");
    const v = await publicRhShareView(r.token, "203.0.113.9");
    expect(v.inspector).toBe("URSSAF");
    expect(v.employees.map((e) => e.name)).toEqual(["Ana EXEMPLE", "Karim FICTIF"]);
    expect(JSON.stringify(v)).not.toMatch(/Manquant|daysMissing|detail/);
    const d = await publicRhShareDossier(r.token, "203.0.113.9");
    const z = await unzip(zipStream(d.entries));
    expect(Object.keys(z)).toContain("00-sommaire.pdf");
    // Le lien RH n'ouvre pas le dossier du module Conformité.
    await expect(publicShareView(r.token, T, null)).rejects.toThrow(ShareUnavailableError);
    const list = await listRhShares(A.ctx, est);
    expect(list[0]).toMatchObject({ accessCount: 2, state: "actif" });
    // C16-254 : la personne qui a donné le lien est partie, la liste ne dit plus « Actif » à côté d'un lien mort.
    const [gone] = await db
      .insert(schema.users)
      .values({ email: "partie-rh@example.test", displayName: "Partie", passwordHash: "x" })
      .returning();
    await db.update(schema.inspectionShares).set({ createdBy: gone!.id }).where(eq(schema.inspectionShares.id, r.id));
    expect((await listRhShares(A.ctx, est))[0]!.state).toBe("sans_auteur");
    await expect(publicRhShareView(r.token, null)).rejects.toThrow(ShareUnavailableError);
    await revokeRhShare(A.ctx, est, r.id);
    await expect(publicRhShareView(r.token, null)).rejects.toThrow(ShareUnavailableError);
    await expect(
      createRhShare(A.ctx, {
        establishmentId: est,
        inspector: "urssaf",
        from: PREV,
        to: CUR,
        hours: 999,
        authorName: "x",
      }),
    ).rejects.toThrow(RhInspectionError);
    await expect(
      createRhShare(as("chef"), {
        establishmentId: est,
        inspector: "urssaf",
        from: PREV,
        to: CUR,
        hours: 4,
        authorName: "x",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      createRhShare(A.ctx, {
        establishmentId: estB,
        inspector: "urssaf",
        from: PREV,
        to: CUR,
        hours: 4,
        authorName: "x",
      }),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("lien expiré ou jeton inconnu : indisponible", async () => {
    // Mois du jour du partage : les 1er et 2 du mois, le mois en cours n'existait pas encore 48 h plus tôt (CA02-15).
    const past = new Date(Date.now() - 48 * 3_600_000);
    const month = past.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7);
    const r = await createRhShare(
      A.ctx,
      {
        establishmentId: est,
        inspector: "inspection_travail",
        from: month,
        to: month,
        hours: 1,
        authorName: "Dirigeant",
      },
      past,
    );
    await expect(publicRhShareView(r.token, null)).rejects.toThrow(ShareUnavailableError);
    await expect(publicRhShareView("x".repeat(43), null)).rejects.toThrow(ShareUnavailableError);
  });
});

describe("affichage obligatoire (RH) et affichage numérique pour le salarié", () => {
  it("droits RH, affiches salariés seulement, lues dans Mon espace", async () => {
    const l = await listPostings(as("rh"), est, undefined, { rh: true });
    expect(l.postings.every((p) => p.model.audience === "salaries")).toBe(true);
    await expect(listPostings(as("rh"), est)).resolves.toBeTruthy(); // le rôle RH garde compliance.view
    await expect(
      savePosting(as("rh"), { establishmentId: est, code: "licence", values: {} }, undefined, { rh: true }),
    ).rejects.toThrow(ComplianceError);
    await expect(
      savePosting(as("chef"), { establishmentId: est, code: "inspection_travail", values: {} }, undefined, {
        rh: true,
      }),
    ).rejects.toThrow(PermissionDeniedError);
    // v0.409 : les affiches remplies toutes seules sont lisibles sans rien enregistrer (numéros d'urgence, égalité…).
    const before = await myEstablishmentPostings(anaCtx);
    expect(before.map((p) => p.code)).toEqual(
      expect.arrayContaining(["secours", "egalite", "harcelement", "discriminations"]),
    );
    expect(before.find((p) => p.code === "inspection_travail")).toBeUndefined(); // annuaire coupé en test : rien d'inventé
    expect(before.find((p) => p.code === "cse")).toBeUndefined();
    expect(before.find((p) => p.code === "harcelement")!.links).toHaveLength(2);
    await savePosting(
      as("rh"),
      {
        establishmentId: est,
        code: "inspection_travail",
        values: { service: "Unité de contrôle fictive", telephone: "01 00 00 00 00" },
      },
      undefined,
      { rh: true },
    );
    const mine = (await myEstablishmentPostings(anaCtx)).find((p) => p.code === "inspection_travail")!;
    expect(mine.lines).toEqual(["Unité de contrôle fictive", "Téléphone : 01 00 00 00 00"]);
    // « À compléter » s'adresse au responsable : le salarié ne lit que ce qui est rempli (tour 251).
    await savePosting(
      as("rh"),
      { establishmentId: est, code: "convention", values: { lieu: "Bureau du responsable" } },
      undefined,
      { rh: true },
    );
    const lines = (await myEstablishmentPostings(anaCtx)).flatMap((p) => p.lines);
    expect(lines).toContain("Consultable : Bureau du responsable");
    expect(lines.filter((l) => l.includes("À compléter"))).toEqual([]);
  });

  it("v0.409 : « À compléter » en un envoi, sans rien effacer ; contacts harcèlement composés ; effectif lu", async () => {
    await expect(
      fillPostingFields(as("chef"), est, [{ code: "incendie", key: "rassemblement", value: "x" }], undefined, {
        rh: true,
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      fillPostingFields(as("rh"), est, [{ code: "licence", key: "numero", value: "x" }], undefined, { rh: true }),
    ).rejects.toThrow(/Rien à enregistrer/);
    const done = await fillPostingFields(
      as("rh"),
      est,
      [
        { code: "inspection_travail", key: "adresse", value: "1 rue Fictive, 00000 Exempleville" },
        { code: "inspection_travail", key: "agent", value: "Agent fictif" },
        { code: "medecine_travail", key: "service", value: "Service fictif" },
        { code: "medecine_travail", key: "adresse", value: "2 rue Fictive" },
        { code: "medecine_travail", key: "telephone", value: "01 00 00 00 01" },
        { code: "incendie", key: "rassemblement", value: "" },
      ],
      undefined,
      { rh: true },
    );
    expect(done).toEqual({ saved: 2, kept: [] });
    const l = await listPostings(as("rh"), est, undefined, { rh: true });
    const get = (c: string) => l.postings.find((p) => p.model.code === c)!;
    expect(get("inspection_travail").values).toMatchObject({
      service: "Unité de contrôle fictive",
      telephone: "01 00 00 00 00",
      agent: "Agent fictif",
    });
    expect(get("inspection_travail").state).toBe("prete");
    expect(get("harcelement").values.contacts).toContain(
      "Inspection du travail : Unité de contrôle fictive, 1 rue Fictive, 00000 Exempleville, tél. 01 00 00 00 00 (Agent fictif)",
    );
    expect(get("harcelement").state).toBe("prete");
    expect(harassmentContacts({ service: "S" }, {})).toBe("");
    expect(l.employed).toBeGreaterThanOrEqual(0);
  });
});

describe("dossier de contrôle : tout le personnel de la période (C02-059, C02-060)", () => {
  const contract = { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" } as const;
  const person = async (firstName: string, c: object) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Test",
        gender: "F",
        birthDate: "1995-04-02",
        nationality: "marocaine",
        contract: { ...contract, ...c } as never,
      })
    ).id;
  const file = (id: string, category: string, tag: string) =>
    uploadEmployeeFile(A.ctx, id, { category, title: tag, fileName: `${tag}.pdf`, bytes: pdf(tag) });
  const row = async (ctx: AccessContext, e: string, id: string) =>
    (await rhInspectionCheck(ctx, e, { from: PREV, to: CUR })).rows.find((r) => r.id === id);

  it("un salarié muté reste au dossier du restaurant quitté, sans ce qui a été ajouté depuis", async () => {
    const [{ companyId } = { companyId: "" }] = await db
      .select({ companyId: schema.establishments.companyId })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, est));
    const est2 = (await createEstablishment(A.ctx, { companyId, name: "Bistrot Deux" })).id;
    const nora = await person("Nora", { startDate: `${addMonths(PREV, -2)}-01` });
    await file(nora, "dpae", "dpae-nora");
    await db
      .update(schema.employeeFiles)
      .set({ createdAt: new Date(`${PREV}-02T10:00:00Z`) })
      .where(eq(schema.employeeFiles.employeeId, nora));
    await db.transaction(async (tx) => {
      await moveEmployee(tx, A.ctx, { id: nora, userId: null, establishmentId: est }, est2, `${PREV}-15`);
      await tx.update(schema.employees).set({ establishmentId: est2 }).where(eq(schema.employees.id, nora));
    });
    await file(nora, "contrat", "contrat-nora-apres");
    const left = await row(A.ctx, est, nora);
    expect(left).toMatchObject({ leftOn: `${PREV}-14`, filesUntil: null });
    expect(await row(A.ctx, est2, nora)).toMatchObject({ hiredOn: `${PREV}-15`, leftOn: null });
    // Visite à refaire après la mutation : en retard dans le nouveau restaurant, pas dans celui qu'elle a quitté (C12-244).
    await db
      .update(schema.employees)
      .set({ medicalVisitDate: `${addMonths(PREV, -2)}-02`, medicalVisitNextDue: `${PREV}-20` })
      .where(eq(schema.employees.id, nora));
    const visite = async (e: string) => (await row(A.ctx, e, nora))!.pieces.find((p) => p.code === "visite")!.status;
    expect([await visite(est), await visite(est2)]).toEqual(["ok", "alerte"]);
    // Responsable du seul restaurant quitté : ni les fichiers d'après, ni titre, ni visite.
    const here: AccessContext = { ...A.ctx, role: "admin", establishmentIds: [est] };
    const seen = (await row(here, est, nora))!;
    const st = Object.fromEntries(seen.pieces.map((p) => [p.code, p.status]));
    expect(st).toMatchObject({ dpae: "ok", contrat: "manquant", titre: "reserve", visite: "reserve" });
    const zip = await rhInspectionDossier(here, est, "inspection_travail", { from: PREV, to: CUR }, { author: "Test" });
    const names = zip.files.join();
    expect(names).toContain("dpae-nora");
    expect(names).not.toContain("contrat-nora-apres");
  });

  it("deux embauches dans la période : un seul accusé ne suffit pas", async () => {
    const lou = await person("Lou", { kind: "extra", startDate: `${PREV}-04`, endDate: `${PREV}-05`, weeklyHours: "" });
    await addContract(A.ctx, lou, {
      ...contract,
      kind: "extra",
      startDate: `${PREV}-18`,
      endDate: `${PREV}-19`,
      weeklyHours: "",
    } as never);
    const dpae = async () => (await row(A.ctx, est, lou))!.pieces.find((p) => p.code === "dpae")!;
    expect(await dpae()).toMatchObject({ status: "manquant", detail: expect.stringContaining("2 embauches") });
    await file(lou, "dpae", "dpae-lou-1");
    expect(await dpae()).toMatchObject({ status: "alerte" });
    await file(lou, "dpae", "dpae-lou-2");
    expect(await dpae()).toMatchObject({ status: "ok" });
    // Une seule ligne par personne dans le dossier.
    const all = (await rhInspectionCheck(A.ctx, est, { from: PREV, to: CUR })).rows.filter((r) => r.id === lou);
    expect(all).toHaveLength(1);
  });
});

describe("bulletins de paie du dossier Administratif (C05-071)", () => {
  it("un bulletin suit le restaurant du mois travaillé, pas celui d'aujourd'hui", async () => {
    const [{ companyId } = { companyId: "" }] = await db
      .select({ companyId: schema.establishments.companyId })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, est));
    const arrivee = (await createEstablishment(A.ctx, { companyId, name: "Bistrot Trois" })).id;
    const M = addMonths(CUR, -3);
    const mois = [M, addMonths(M, 1), addMonths(M, 2)] as const;
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Mina",
      birthName: "Mutée",
      gender: "F",
      birthDate: "1995-04-02",
      nationality: "française",
      contract: {
        kind: "cdi",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
        startDate: `${addMonths(M, -2)}-01`,
      } as never,
    });
    for (const period of mois)
      await uploadEmployeeFile(A.ctx, id, {
        category: "bulletin",
        title: `Bulletin ${period}`,
        period,
        fileName: `bulletin-${period}.pdf`,
        bytes: pdf(period),
      });
    const lus = async (e: string) =>
      (await listPayslips(A.ctx, e, { from: mois[0], to: mois[2] }))
        .filter((x) => x.employee.includes("Mina"))
        .map((x) => x.period);
    expect(await lus(est)).toEqual([...mois]);
    await db.transaction(async (tx) => {
      await moveEmployee(tx, A.ctx, { id, userId: null, establishmentId: est }, arrivee, `${mois[1]}-15`);
      await tx.update(schema.employees).set({ establishmentId: arrivee }).where(eq(schema.employees.id, id));
    });
    // Le mois de la mutation compte des deux côtés.
    expect(await lus(est)).toEqual([mois[0], mois[1]]);
    expect(await lus(arrivee)).toEqual([mois[1], mois[2]]);
  });
});

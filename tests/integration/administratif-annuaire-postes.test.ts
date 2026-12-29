/** v0.801 : module Administratif, annuaire et fiches de poste (droits, liens avec les autres modules, signature). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { siretStillFits } from "@/lib/administratif/directory";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  archiveContact,
  restoreContact,
  retiredContacts,
  contactDirectory,
  directorySummary,
  emergencySheet,
  findCompanies,
  saveContact,
  type ContactInput,
} from "@/lib/services/administratif/administratif-annuaire";
import {
  JobSheetError,
  archiveJobSheet,
  restoreJobSheet,
  retiredSheets,
  createMissingSheets,
  getJobSheet,
  importJobSheet,
  jobSheetPdf,
  listJobSheets,
  saveJobSheet,
  sendJobSheet,
  sendJobSheetToAll,
  sendSheetWithContract,
} from "@/lib/services/administratif/administratif-postes";
import { saveMailSettings } from "@/lib/services/core/mail";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { createEmployee } from "@/lib/services/team/team";
import { NotFoundError } from "@/lib/errors";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, realPdf: Uint8Array;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const contact = (o: Partial<ContactInput> = {}): ContactInput => ({
  establishmentId: est,
  name: "Froid Exemple",
  trade: "froid",
  phone: "0199004510",
  urgent: true,
  ...o,
});
const hire = async (firstName: string, position: string, email: string | null, startDate = "2026-01-05") => {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName,
    birthName: "Fictif",
    contract: { kind: "cdi", startDate, position, weeklyHours: "35", hourlyRateGross: "13" },
  });
  if (email) await db.update(schema.employees).set({ email }).where(eq(schema.employees.id, id));
  return id;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Annuaire");
  B = await makeTenant("AnnuaireVoisin");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Fiches SAS" })).id,
      name: "Bistrot Fiches",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
  const d = await PDFDocument.create();
  d.addPage([200, 200]);
  realPdf = await d.save();
});
afterAll(async () => {
  await pool.end();
});

describe("annuaire", () => {
  it("ajoute, corrige, retire ; téléphone mis en forme ; saisies refusées", async () => {
    const { id } = await saveContact(A.ctx, contact());
    expect((await contactDirectory(A.ctx, est)).contacts).toMatchObject([
      { id, phone: "01 99 00 45 10", urgent: true },
    ]);
    await saveContact(A.ctx, contact({ phone: "01 99 00 45 11", note: "24h/24" }), id);
    expect(await directorySummary(A.ctx, est)).toEqual({ contacts: 1, urgent: 1 });
    expect((await emergencySheet(A.ctx, est)).contacts).toMatchObject([{ phone: "01 99 00 45 11", note: "24h/24" }]);
    // CA05-06 : établissement créé sans adresse, l'annuaire et la fiche le disent.
    expect((await emergencySheet(A.ctx, est)).missing).toEqual(["Rue", "Code postal", "Ville"]);
    expect((await contactDirectory(A.ctx, est)).sheetGaps).toEqual({
      address: ["Rue", "Code postal", "Ville"],
      phones: [],
    });
    for (const bad of [
      { phone: "", email: "" },
      { phone: "abc" },
      { phone: "+33 1 42 68 00" },
      { trade: "licorne" as never },
      { phone: "", email: "a@exemple.test", urgent: true },
      { siret: "12345678901234" },
    ])
      await expect(saveContact(A.ctx, contact(bad))).rejects.toThrow();
    await archiveContact(A.ctx, id);
    expect((await contactDirectory(A.ctx, est)).contacts).toEqual([]);
    await expect(archiveContact(A.ctx, id)).rejects.toThrow(NotFoundError);
    // Retiré par erreur : il revient tel qu'il était (C05-034).
    expect((await retiredContacts(A.ctx, est)).map((c) => c.id)).toEqual([id]);
    await expect(restoreContact(B.ctx, id)).rejects.toThrow(NotFoundError);
    await expect(restoreContact(as("viewer"), id)).rejects.toThrow(PermissionDeniedError);
    await expect(retiredContacts(as("viewer"), est)).rejects.toThrow(PermissionDeniedError);
    await restoreContact(A.ctx, id);
    expect((await contactDirectory(A.ctx, est)).contacts.map((c) => c.id)).toEqual([id]);
    await expect(restoreContact(A.ctx, id)).rejects.toThrow(NotFoundError);
    await archiveContact(A.ctx, id);
  });
  it("lit les fournisseurs et la dératisation dans leur module, propose les sociétés déjà citées une seule fois", async () => {
    const org = A.ctx.organizationId;
    await db
      .insert(schema.suppliers)
      .values({ organizationId: org, name: "Primeur Exemple", phone: "0199004520", createdBy: A.ctx.userId });
    await db.insert(schema.pestControlContracts).values({
      organizationId: org,
      establishmentId: est,
      providerName: "Net Nuisibles",
      contactPhone: "0199004514",
      visitsPerYear: 6,
      createdBy: A.ctx.userId,
    });
    // La tuile Annuaire compte comme la page : prestataires saisis et dératisation, sans les fournisseurs (C11-097).
    const page = await contactDirectory(A.ctx, est);
    expect((await directorySummary(A.ctx, est)).contacts).toBe(
      page.contacts.length + page.linked.filter((x) => x.source !== "Achats").length,
    );
    const doc = (party: string, sensitivity = "normal", category = "assurance") => ({
      organizationId: org,
      establishmentId: est,
      category,
      title: party,
      party,
      sensitivity,
      createdBy: A.ctx.userId,
    });
    await db
      .insert(schema.businessDocuments)
      .values([
        doc("Assurances Exemple"),
        doc("ASSURANCES EXEMPLE SA"),
        doc("Banque Secrète", "restreint", "banque"),
        doc("Net nuisibles"),
      ] as never);
    const d = await contactDirectory(A.ctx, est);
    expect(d.linked.map((l) => [l.name, l.source, l.phone])).toEqual([
      ["Net Nuisibles", "HACCP", "01 99 00 45 14"],
      ["Primeur Exemple", "Achats", "01 99 00 45 20"],
    ]);
    expect(d.leads.map((l) => l.name).sort()).toHaveLength(2);
    expect(d.leads.find((l) => /assurances/i.test(l.name))?.trade).toBe("assurance");
    // Module Achats fermé : ses fournisseurs disparaissent de l'annuaire.
    await db
      .update(schema.organizations)
      .set({ modulePacks: ["haccp"] })
      .where(eq(schema.organizations.id, org));
    expect((await contactDirectory(A.ctx, est)).linked.map((l) => l.source)).toEqual(["HACCP"]);
    await db
      .update(schema.organizations)
      .set({ modulePacks: ["haccp", "rh", "achats"] })
      .where(eq(schema.organizations.id, org));
  });
  it("la même société avec le même numéro n'entre qu'une fois, ni à l'ajout ni au retour (C05-062)", async () => {
    const one = { name: "S.A.R.L. Doublon", phone: "01 99 00 45 30", urgent: false };
    const { id } = await saveContact(A.ctx, contact(one));
    await expect(saveContact(A.ctx, contact({ ...one, name: "doublon", phone: "+33199004530" }))).rejects.toThrow(
      /déjà dans l'annuaire avec ce numéro/,
    );
    // Se modifier soi-même et noter un second numéro restent permis.
    await saveContact(A.ctx, contact({ ...one, note: "Contrat" }), id);
    const second = await saveContact(A.ctx, contact({ ...one, phone: "01 99 00 45 31" }));
    await archiveContact(A.ctx, id);
    const again = await saveContact(A.ctx, contact(one));
    await expect(restoreContact(A.ctx, id)).rejects.toThrow(/déjà dans l'annuaire/);
    for (const x of [second.id, again.id]) await archiveContact(A.ctx, x);
    const both = await Promise.allSettled([saveContact(A.ctx, contact(one)), saveContact(A.ctx, contact(one))]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    for (const r of both) if (r.status === "fulfilled") await archiveContact(A.ctx, r.value.id);
  });
  it("le SIRET ne suit pas un autre nom (C05-063)", () => {
    expect(siretStillFits("Dupont Froid", "SARL DUPONT")).toBe(true);
    expect(siretStillFits("Martin Plomberie", "SARL DUPONT")).toBe(false);
    expect(siretStillFits("", "SARL DUPONT")).toBe(false);
  });
  it("droits et isolation", async () => {
    const { id } = await saveContact(A.ctx, contact());
    await expect(saveContact(as("viewer"), contact())).rejects.toThrow(PermissionDeniedError);
    await expect(contactDirectory(as("staff"), est)).rejects.toThrow(PermissionDeniedError);
    await expect(contactDirectory(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
    await expect(saveContact(B.ctx, contact({ establishmentId: estB }), id)).rejects.toThrow(NotFoundError);
    await expect(archiveContact({ ...A.ctx, establishmentIds: [estB] }, id)).rejects.toThrow(PermissionDeniedError);
  });
  it("recherche publique : métier déduit, établissements fermés écartés", async () => {
    const e = (siret: string, etat: string) => ({
      siren: siret.slice(0, 9),
      nom_complet: "FROID EXEMPLE",
      siege: {
        siret,
        etat_administratif: etat,
        activite_principale: "43.22B",
        code_postal: "75000",
        libelle_commune: "PARIS",
      },
    });
    const rows = await findCompanies(A.ctx, "froid exemple", async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [e("00000000000001", "A"), e("00000000100001", "F")] }),
    }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ trade: "froid", city: "Paris" });
  });
});

describe("fiches de poste", () => {
  let serveuse: string, chef: string, sheet: string;
  it("crée d'un clic les fiches des postes de l'équipe, une seule fois", async () => {
    serveuse = await hire("Lina", "Serveuse", "lina@exemple.test");
    chef = await hire("Noa", "Chef de rang", null);
    await hire("Sacha", "Sommelier", null);
    const before = await listJobSheets(A.ctx, est);
    expect(before.without.map((w) => w.position).sort()).toEqual(["Chef de rang", "Serveuse", "Sommelier"]);
    // Deux personnes au même instant : chaque fiche n'est créée qu'une fois (C05-033).
    const both = await Promise.all([createMissingSheets(A.ctx, est), createMissingSheets(A.ctx, est)]);
    expect(both.flat().sort()).toEqual(["Chef de rang", "Serveur"]);
    expect(await createMissingSheets(A.ctx, est)).toEqual([]);
    const after = await listJobSheets(A.ctx, est);
    expect(after.without.map((w) => w.position)).toEqual(["Sommelier"]);
    const s = after.sheets.find((x) => x.title === "Serveur")!;
    sheet = s.id;
    expect(s.holders).toMatchObject([{ id: serveuse, state: "a_envoyer", hasEmail: true }]);
  });
  it("la même fiche enregistrée deux fois au même instant : une seule est gardée (C05-033)", async () => {
    const f = { establishmentId: est, title: "Voiturier", team: "Salle", mission: "Garer.", positions: ["Voiturier"] };
    const done = await Promise.allSettled([saveJobSheet(A.ctx, f), saveJobSheet(A.ctx, f)]);
    expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
    const made = (await listJobSheets(A.ctx, est)).sheets.filter((x) => x.title === "Voiturier");
    expect(made).toHaveLength(1);
    await archiveJobSheet(A.ctx, made[0]!.id);
  });
  it("même version, même date : l'équipe changée ou une fiche retirée puis remise ne la bougent pas (C05-074)", async () => {
    const f = { establishmentId: est, title: "Écailler", team: "Cuisine", mission: "Ouvrir les huîtres." };
    const { id } = await saveJobSheet(A.ctx, f);
    const old = new Date("2026-03-02T10:00:00Z");
    await db.update(schema.jobSheets).set({ updatedAt: old }).where(eq(schema.jobSheets.id, id));
    await saveJobSheet(A.ctx, { ...f, team: "Salle" }, id);
    await archiveJobSheet(A.ctx, id);
    await restoreJobSheet(A.ctx, id);
    expect(await getJobSheet(A.ctx, id)).toMatchObject({ team: "Salle", version: 1, updatedAt: old });
    await saveJobSheet(A.ctx, { ...f, mission: "Ouvrir et dresser les huîtres." }, id);
    const s = await getJobSheet(A.ctx, id);
    expect(s.version).toBe(2);
    expect(s.updatedAt.getTime()).toBeGreaterThan(old.getTime());
    await archiveJobSheet(A.ctx, id);
  });
  it("un poste ne va qu'à une fiche, une fiche vide est refusée", async () => {
    const f = { establishmentId: est, title: "Voiturier", team: "Salle", mission: "Porter les plats." };
    await expect(saveJobSheet(A.ctx, { ...f, positions: ["serveur"] })).rejects.toThrow(/déjà rattaché/);
    await expect(saveJobSheet(A.ctx, { ...f, title: "SERVEUSE" })).rejects.toThrow(/existe déjà/);
    await expect(saveJobSheet(A.ctx, { ...f, mission: "" })).rejects.toThrow(JobSheetError);
  });
  it("signature : envoi, version suivante à renvoyer, salarié d'un autre poste refusé", async () => {
    expect((await getJobSheet(A.ctx, sheet)).mailReady).toBe(false);
    await expect(sendJobSheet(A.ctx, sheet, serveuse)).rejects.toThrow(SignatureError);
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Bistrot Fiches", appPassword: "abcdabcdabcdabcd" },
      "https://altair.exemple.test",
    );
    expect((await getJobSheet(A.ctx, sheet)).mailReady).toBe(true);
    await sendJobSheet(A.ctx, sheet, serveuse);
    const S = schema.signatureRequests;
    const [r] = await db.select().from(S).where(eq(S.jobSheetId, sheet));
    expect(r).toMatchObject({ kind: "fiche_poste", jobSheetVersion: 1, status: "en_attente", employeeId: serveuse });
    expect((await getJobSheet(A.ctx, sheet)).holders).toMatchObject([{ state: "a_signer" }]);
    // Lien expiré sans réponse : la fiche redevient à envoyer, seule comme en groupe.
    await db
      .update(S)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(S.id, r!.id));
    expect((await getJobSheet(A.ctx, sheet)).holders).toMatchObject([{ state: "a_envoyer" }]);
    await db.update(S).set({ expiresAt: r!.expiresAt }).where(eq(S.id, r!.id));
    await expect(sendJobSheet(A.ctx, sheet, chef)).rejects.toThrow(/n'a pas ce poste/);
    await db.update(S).set({ status: "signe", signedAt: new Date() }).where(eq(S.id, r!.id));
    expect((await getJobSheet(A.ctx, sheet)).holders).toMatchObject([{ state: "signee", signedVersion: 1 }]);
    // Changer l'équipe ne change pas le texte ; changer une ligne ouvre la version 2.
    const s = await getJobSheet(A.ctx, sheet);
    const input = {
      establishmentId: est,
      title: s.title,
      team: "Bar",
      positions: s.positions,
      mission: s.mission,
      sections: s.sections,
    };
    expect((await saveJobSheet(A.ctx, input as never, sheet)).version).toBe(1);
    expect((await saveJobSheet(A.ctx, { ...input, mission: "Nouvelle mission." } as never, sheet)).version).toBe(2);
    expect((await getJobSheet(A.ctx, sheet)).holders).toMatchObject([{ state: "ancienne", signedVersion: 1 }]);
    const all = { sent: 1, left: [], why: null, noMail: [] };
    expect(await sendJobSheetToAll(A.ctx, sheet)).toEqual(all);
    // Fiche retirée : plus rien à signer ni à relancer, la version signée reste au dossier (C05-061).
    const states = async () =>
      (await db.select({ s: S.status }).from(S).where(eq(S.jobSheetId, sheet))).map((x) => x.s).sort();
    expect(await states()).toEqual(["en_attente", "signe"]);
    const N = schema.notifications;
    await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, serveuse));
    await db.insert(N).values({
      organizationId: A.ctx.organizationId,
      userId: A.ctx.userId,
      kind: "document_a_signer",
      title: "Document à signer : Fiche de poste",
      href: "/mon-planning/documents",
    });
    await archiveJobSheet(A.ctx, sheet);
    const [bell] = await db.select({ readAt: N.readAt }).from(N).where(eq(N.kind, "document_a_signer"));
    expect(bell!.readAt).not.toBeNull();
    await db.update(schema.employees).set({ userId: null }).where(eq(schema.employees.id, serveuse));
    expect(await states()).toEqual(["annule", "signe"]);
    await restoreJobSheet(A.ctx, sheet);
    expect(await sendJobSheetToAll(A.ctx, sheet)).toEqual(all);
  });
  it("à l'embauche, la fiche part avec le contrat, une seule fois", async () => {
    const id = await hire("Alex", "Serveur", "alex@exemple.test", `${new Date().getFullYear() + 1}-01-01`);
    expect(await sendSheetWithContract(A.ctx, id)).toBe("Serveur");
    expect(await sendSheetWithContract(A.ctx, id)).toBeNull();
    expect(await sendSheetWithContract(A.ctx, chef).catch((e) => e)).toBeInstanceOf(SignatureError);
  });
  it("nouveau poste à venir : la fiche du contrat envoyé part, pas celle d'aujourd'hui (C05-101)", async () => {
    const id = await hire("Mona", "Serveur", "mona@exemple.test");
    await saveJobSheet(A.ctx, {
      establishmentId: est,
      title: "Caviste",
      team: "Salle",
      positions: ["Caviste"],
      mission: "Tenir la cave.",
    });
    const K = schema.employeeContracts;
    const [now] = await db.select().from(K).where(eq(K.employeeId, id));
    const { id: _id, ...rest } = now!;
    const [next] = await db
      .insert(K)
      .values({ ...rest, position: "Caviste", startDate: "2031-01-01" })
      .returning({ id: K.id });
    expect(await sendSheetWithContract(A.ctx, id, db, next!.id)).toBe("Caviste");
    expect(await sendSheetWithContract(A.ctx, id, db, next!.id)).toBeNull();
    expect(await sendSheetWithContract(A.ctx, id, db, now!.id)).toBe("Serveur");
  });
  it("avenant : la fiche part si le poste change, pas pour un changement d'heures (C05-103)", async () => {
    const id = await hire("Lou", "Serveur", "lou@exemple.test");
    const K = schema.employeeContracts;
    const [first] = await db.select().from(K).where(eq(K.employeeId, id));
    const amend = async (from: typeof first, change: Partial<NonNullable<typeof first>>) => {
      const { id: amendsId, ...rest } = from!;
      const [row] = await db
        .insert(K)
        .values({ ...rest, ...change, amendsId })
        .returning();
      return row!;
    };
    const hours = await amend(first, { startDate: "2031-01-01", weeklyHours: "30" });
    expect(await sendSheetWithContract(A.ctx, id, db, hours.id)).toBeNull();
    const post = await amend(hours, { startDate: "2031-02-01", position: "Caviste" });
    expect(await sendSheetWithContract(A.ctx, id, db, post.id)).toBe("Caviste");
    // C05-153 : la fiche d'un poste à venir est attendue ; le poste abandonné, l'ancienne demande est montrée.
    const caviste = (await listJobSheets(A.ctx, est)).sheets.find((x) => x.title === "Caviste")!.id;
    const moved = async () => (await getJobSheet(A.ctx, caviste)).moved.map((m) => m.id);
    expect(await moved()).not.toContain(id);
    await db.update(K).set({ position: "Barman" }).where(eq(K.id, post.id));
    expect(await moved()).toEqual([id]);
  });
  it("envoi groupé : une adresse refusée n'arrête pas les autres et ne passe pas pour envoyée (C05-044)", async () => {
    const f = {
      establishmentId: est,
      title: "Voiturier",
      team: "Salle",
      positions: ["Voiturier"],
      mission: "Porter les plats.",
    };
    const id = (await saveJobSheet(A.ctx, f)).id;
    const [bad, good] = [
      await hire("Abel", "Voiturier", "abel@exemple.test"),
      await hire("Zoe", "Voiturier", "zoe@exemple.test"),
    ];
    await db.update(schema.employees).set({ email: "abel@exemple" }).where(eq(schema.employees.id, bad));
    const r = await sendJobSheetToAll(A.ctx, id);
    expect(r).toMatchObject({
      sent: 1,
      left: [expect.stringContaining("Abel")],
      why: expect.stringContaining("mal écrit"),
    });
    const S = schema.signatureRequests;
    const asked = () => db.select().from(S).where(eq(S.jobSheetId, id));
    expect((await asked()).map((x) => [x.employeeId, x.status])).toEqual([[good, "en_attente"]]);
    // C05-151 : l'équipe changée garde la demande, un texte changé retire l'ancien de la signature.
    expect((await saveJobSheet(A.ctx, { ...f, team: "Bar" }, id)).cancelled).toBe(0);
    expect((await asked()).map((x) => x.status)).toEqual(["en_attente"]);
    expect((await saveJobSheet(A.ctx, { ...f, mission: "Garer les voitures." }, id)).cancelled).toBe(1);
    expect((await asked()).map((x) => x.status)).toEqual(["annule"]);
    expect((await getJobSheet(A.ctx, id)).holders?.find((h) => h.id === good)?.state).toBe("a_envoyer");
    expect(await sendJobSheetToAll(A.ctx, id)).toMatchObject({ sent: 1 });
    // Plus personne à qui l'envoyer sauf l'adresse refusée : l'erreur s'affiche.
    await expect(sendJobSheetToAll(A.ctx, id)).rejects.toThrow(/mal écrit/);
  });
  it("deux enregistrements au même instant : deux numéros de version (C05-045)", async () => {
    const f = { establishmentId: est, title: "Écailler", team: "Cuisine", positions: ["Écailler"], mission: "Un." };
    const id = (await saveJobSheet(A.ctx, f)).id;
    const made = await Promise.all(["Deux.", "Trois."].map((mission) => saveJobSheet(A.ctx, { ...f, mission }, id)));
    expect(made.map((x) => x.version).sort()).toEqual([2, 3]);
  });
  it("PDF importé rendu tel quel ; fichier illisible refusé ; retrait", async () => {
    const f = { establishmentId: est, title: "Sommelier", team: "Salle", positions: ["Sommelier"] };
    await expect(
      importJobSheet(A.ctx, f, { fileName: "x.pdf", bytes: new TextEncoder().encode("bonjour") }),
    ).rejects.toThrow(/abîmé ou protégé/);
    const { id } = await importJobSheet(A.ctx, f, { fileName: "fiche/sommelier.pdf", bytes: realPdf });
    expect(Buffer.from((await jobSheetPdf(A.ctx, id)).bytes).equals(Buffer.from(realPdf))).toBe(true);
    expect((await listJobSheets(A.ctx, est)).without).toEqual([]);
    await archiveJobSheet(A.ctx, id);
    await expect(getJobSheet(A.ctx, id)).rejects.toThrow(NotFoundError);
    // Remise en place avec son PDF, sauf si une autre fiche tient le poste depuis (C05-034).
    expect((await retiredSheets(A.ctx, est)).map((x) => x.id)).toContain(id);
    await expect(restoreJobSheet(B.ctx, id)).rejects.toThrow(NotFoundError);
    await expect(restoreJobSheet(as("viewer"), id)).rejects.toThrow(PermissionDeniedError);
    const other = await saveJobSheet(A.ctx, { ...f, title: "Chef sommelier", mission: "Tenir la cave." });
    await expect(restoreJobSheet(A.ctx, id)).rejects.toThrow(/déjà rattaché/);
    await archiveJobSheet(A.ctx, other.id);
    await restoreJobSheet(A.ctx, id);
    expect(Buffer.from((await jobSheetPdf(A.ctx, id)).bytes).equals(Buffer.from(realPdf))).toBe(true);
    await archiveJobSheet(A.ctx, id);
  });
  it("droits et isolation : pas de salariés sans team.view, pas d'écriture en lecture seule", async () => {
    expect((await PDFDocument.load((await jobSheetPdf(A.ctx, sheet)).bytes)).getPageCount()).toBe(1);
    await expect(getJobSheet(B.ctx, sheet)).rejects.toThrow(NotFoundError);
    await expect(sendJobSheet(as("viewer"), sheet, serveuse)).rejects.toThrow(PermissionDeniedError);
    await expect(archiveJobSheet(as("viewer"), sheet)).rejects.toThrow(PermissionDeniedError);
    const noTeam: AccessContext = {
      ...A.ctx,
      role: "viewer",
      permissions: new Set(["compliance.view"]),
    };
    expect((await listJobSheets(noTeam, est)).sheets.every((x) => x.holders === null)).toBe(true);
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.entityType, "job_sheet")),
      );
    expect(audits.length).toBeGreaterThan(4);
  });
});

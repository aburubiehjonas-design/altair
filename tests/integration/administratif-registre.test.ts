/** Audit 360°, chantier 06 : registre de sécurité, moyens de secours, accidents bénins. Données fictives. */
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { isSealedText } from "@/lib/db/sealed-text";
import { CONTROLS } from "@/lib/administratif/catalogue";
import { collectStream, zipStream } from "@/lib/files/zip";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { adminBoard, lastMonths } from "@/lib/services/administratif/administratif-board";
import { depositPiece, setDocumentDates } from "@/lib/services/administratif/administratif-documents";
import { adminDossier } from "@/lib/services/administratif/administratif-dossier";
import { accidentsPdf, safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre-pdf";
import {
  accidentsToErase,
  eraseOldAccidents,
  addAccident,
  cancelAccident,
  listAccidents,
  correctAccident,
  restoreAccident,
} from "@/lib/services/administratif/administratif-registre-accidents";
import {
  addSafetyDevice,
  archiveSafetyDevice,
  restoreSafetyDevice,
  retiredSafetyDevices,
  updateSafetyDevice,
} from "@/lib/services/administratif/administratif-registre-equipements";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { runSafetyReminders, safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import {
  cancelRegisterEntry,
  correctRegisterEntry,
  restoreRegisterEntry,
} from "@/lib/services/compliance/registers-corrections";
import { noteDepositedControls } from "@/lib/services/compliance/registers-controles";
import { hasRegisterLine } from "@/lib/services/compliance/registers-lecture";
import { getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { setDocumentArchived } from "@/lib/services/finance/business-docs";
import { exportEmployeeData } from "@/lib/services/compliance/privacy-export-salarie";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { createEmployee } from "@/lib/services/team/team";
import { extractText, getDocumentProxy } from "unpdf";
import { strFromU8, unzipSync } from "fflate";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const lastYear = `${Number(T.slice(0, 4)) - 1}-01-10`;
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, company: string;
const secu = async () => (await adminBoard(A.ctx, est, { only: ["secu"] })).pieces.find((p) => p.code === "secu")!;
const accident = {
  personName: "Camille Fictif",
  occurredOn: T,
  occurredTime: "00:00",
  place: "Cuisine, poste froid",
  circumstances: "Coupure en taillant des légumes",
  injury: "Coupure légère, index gauche",
  care: "Désinfection et pansement",
};
const pdf = (b: Uint8Array) => strFromU8(b.slice(0, 5));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registre");
  B = await makeTenant("RegistreVoisin");
  const make = async (t: typeof A, name: string) => {
    const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
    company ??= co.id;
    return (await createEstablishment(t.ctx, { companyId: co.id, name })).id;
  };
  est = await make(A, "Bistrot Registre");
  estB = await make(B, "Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("registre de sécurité", () => {
  it("vide : chaque contrôle attendu est « jamais noté », la pièce reste à déposer", async () => {
    const r = await safetyRegister(A.ctx, est, T);
    expect(r.entries).toEqual([]);
    expect(r.due.length).toBeGreaterThan(4);
    expect(r.due.every((d) => d.state === "never")).toBe(true);
    expect(r.due.some((d) => d.topic === "deratisation")).toBe(false);
    expect(await secu()).toMatchObject({ state: "manquant", source: "document" });
    expect(pdf(await safetyRegisterPdf(A.ctx, est, T))).toBe("%PDF-");
  });

  it("contrôle et exercice notés : la pièce « Registre de sécurité » est prête et part dans le dossier", async () => {
    await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "controle", topic: "extincteurs", performedOn: T, organism: "Contrôleur Fictif" },
      T,
    );
    const drill = await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "exercice_incendie", topic: "evacuation", performedOn: lastYear, participants: 8 },
      T,
    );
    const r = await safetyRegister(A.ctx, est, T);
    expect(r.due.find((d) => d.topic === "extincteurs")!.state).toBe("ok");
    expect(r.due.find((d) => d.topic === "evacuation")!.state).toBe("expired");
    // Exercice en retard : la pièce part dans le dossier, mais n'est pas annoncée « Prête » (C06-042).
    expect(await secu()).toMatchObject({
      state: "verifier",
      detail: "Exercice d'évacuation : à refaire",
      source: "registre",
      available: true,
    });
    const o = { rh: false, multi: false, today: T };
    const todo = await safetyTodos(A.ctx, { id: est, name: "Bistrot Registre" }, o);
    expect(todo.map((t) => t.title)).toEqual(["Exercice d'évacuation : à refaire"]);
    expect(todo[0]!.href).toBe(`/administratif/securite?e=${est}&noter=evacuation#noter`);
    const dossier = await adminDossier(A.ctx, {
      establishmentId: est,
      pieces: ["secu"],
      period: lastMonths(3, T),
      control: CONTROLS.find((c) => c.code === "securite")!,
      author: "Direction Fictive",
    });
    const zip = unzipSync(await collectStream(zipStream(dossier.entries)));
    const name = Object.keys(zip).find((n) => n.endsWith("registre-de-securite.pdf"))!;
    expect(pdf(zip[name]!)).toBe("%PDF-");
    // L'inspection du travail demande aussi le suivi des contrôles : le registre est dans son dossier (C06-146).
    expect(CONTROLS.find((c) => c.code === "travail")!.pieces).toContain("secu");
    await cancelRegisterEntry(A.ctx, drill.id, "Erreur de saisie");
    expect(await safetyTodos(A.ctx, { id: est, name: "Bistrot Registre" }, o)).toEqual([]);
    expect(await secu()).toMatchObject({ state: "pret", available: true });
  });

  it("contrôle non conforme ou avec réserves : jamais « à jour », rappelé jusqu'au contrôle conforme suivant", async () => {
    const o = { rh: false, multi: false, today: T };
    const add = (result: "conforme" | "reserves" | "non_conforme") =>
      addRegisterEntry(A.ctx, { establishmentId: est, kind: "controle", topic: "gaz", performedOn: T, result }, T);
    const gaz = async () => (await safetyRegister(A.ctx, est, T)).due.find((d) => d.topic === "gaz")!;
    const todo = async () =>
      (await safetyTodos(A.ctx, { id: est, name: "Bistrot Registre" }, o)).map((t) => [t.title, t.level]);
    await add("non_conforme");
    expect(await gaz()).toMatchObject({ state: "ok", rework: "non_conforme" });
    expect(await todo()).toEqual([["Vérification des installations de gaz : non conforme, à reprendre", "urgent"]]);
    expect(await secu()).toMatchObject({
      state: "verifier",
      detail: "Vérification des installations de gaz : non conforme",
    });
    await add("reserves");
    expect(await todo()).toEqual([["Vérification des installations de gaz : réserves à lever", "semaine"]]);
    await add("conforme");
    expect(await gaz()).toMatchObject({ state: "ok", rework: null });
    expect(await todo()).toEqual([]);
  });

  it("prochaine date impossible refusée avec un message, pas une erreur technique", async () => {
    const o = { establishmentId: est, kind: "controle" as const, topic: "gaz", performedOn: T };
    await expect(addRegisterEntry(A.ctx, { ...o, nextDueOn: "2027-02-31" }, T)).rejects.toThrow(/Date incomplète/);
  });

  it("la cloche rappelle aussi un restaurant qui n'a que des lignes saisies, sans document ni DUERP", async () => {
    const co = await createCompany(A.ctx, { legalName: "Cloche SAS" });
    const e2 = await createEstablishment(A.ctx, { companyId: co.id, name: "Cloche" });
    await addRegisterEntry(
      A.ctx,
      {
        establishmentId: e2.id,
        kind: "exercice_incendie",
        topic: "evacuation",
        performedOn: lastYear,
        participants: 4,
      },
      T,
    );
    const now = new Date(`${T}T10:00:00Z`);
    expect(await runSafetyReminders(now, 11)).toBeGreaterThan(0);
    const bells = await db
      .select({ body: schema.notifications.body })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "securite_a_jour"));
    expect(bells.map((b) => b.body).join()).toContain("Exercice d'évacuation : à refaire");
  });

  it("nouveau rapport déposé : le rappel « à refaire » tombe sans ouvrir le registre (C06-136)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Dépôt SAS" });
    const ici = (await createEstablishment(A.ctx, { companyId: co.id, name: "Dépôt" })).id;
    const old = `${Number(T.slice(0, 4)) - 2}-01-10`;
    const said = { establishmentId: ici, kind: "controle" as const, topic: "extincteurs", performedOn: old };
    await addRegisterEntry(A.ctx, said, T);
    const todo = async () =>
      (await safetyTodos(A.ctx, { id: ici, name: "Dépôt" }, { rh: false, multi: false, today: T })).map((t) => t.title);
    expect(await todo()).toEqual([expect.stringMatching(/extincteurs : à refaire$/)]);
    const { id } = await depositPiece(
      A.ctx,
      { establishmentId: ici, piece: "ext" },
      { fileName: "ext.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% extincteurs dépôt\n") },
    );
    const lines = () =>
      db
        .select({ on: schema.registerEntries.performedOn })
        .from(schema.registerEntries)
        .where(eq(schema.registerEntries.documentId, id));
    // Sans date, rien n'est supposé ; la date ajoutée ensuite suffit.
    expect(await lines()).toEqual([]);
    // Le contrôle reste à refaire, et l'accueil dit quoi faire : donner sa date au rapport (C05-091).
    expect(await todo()).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/extincteurs : à refaire$/),
        expect.stringMatching(/date à indiquer$/),
      ]),
    );
    await setDocumentDates(A.ctx, id, { issuedOn: T });
    expect(await lines()).toEqual([{ on: T }]);
    expect(await todo()).toEqual([]);
    await expect(noteDepositedControls(B.ctx, ici)).rejects.toThrow();
  });

  it("un registre déposé en PDF l'emporte sur celui d'ALTAIR", async () => {
    await depositPiece(
      A.ctx,
      { establishmentId: est, piece: "secu", issuedOn: T },
      { fileName: "registre.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% registre\n") },
    );
    expect(await secu()).toMatchObject({ state: "pret", source: "document" });
    // Il ne cache pas pour autant un défaut noté dans ALTAIR (C06-098).
    const gaz = { establishmentId: est, kind: "controle" as const, topic: "gaz", performedOn: T };
    await addRegisterEntry(A.ctx, { ...gaz, result: "non_conforme" }, T);
    expect(await secu()).toMatchObject({
      state: "verifier",
      source: "document",
      available: true,
      detail: "Vérification des installations de gaz : non conforme",
      // Le défaut se lève dans le registre, pas en déposant un autre PDF (C06-106).
      href: `/administratif/securite?e=${est}`,
    });
    await addRegisterEntry(A.ctx, { ...gaz, result: "conforme" }, T);
    expect(await secu()).toMatchObject({
      state: "pret",
      detail: expect.stringMatching(/avec le registre tenu dans ALTAIR$/),
      href: `/administratif/documents?e=${est}&piece=secu#deposer`,
    });
    // Les lignes notées depuis partent aussi dans le dossier, à côté du PDF déposé (C06-105).
    const out = await adminDossier(A.ctx, {
      establishmentId: est,
      pieces: ["secu"],
      period: lastMonths(3, T),
      control: CONTROLS.find((c) => c.code === "securite")!,
      author: "Test",
    });
    expect(out.files.filter((f) => f.startsWith("01 "))).toHaveLength(2);
    expect(out.files.some((f) => f.endsWith("/registre-de-securite.pdf"))).toBe(true);
  });

  it("moyens de secours : ajout, date impossible refusée, retrait", async () => {
    const d = await addSafetyDevice(A.ctx, { establishmentId: est, kind: "extincteur", location: "Cuisine" });
    await expect(
      addSafetyDevice(A.ctx, { establishmentId: est, kind: "alarme", location: "Salle", installedOn: "2026-02-30" }),
    ).rejects.toThrow();
    expect((await safetyRegister(A.ctx, est, T)).devices).toHaveLength(1);
    // Un éclairage de sécurité inscrit fait attendre son contrôle.
    const light = async () => (await safetyRegister(A.ctx, est, T)).due.filter((x) => x.topic === "eclairage_securite");
    expect(await light()).toEqual([]);
    const l = await addSafetyDevice(A.ctx, { establishmentId: est, kind: "eclairage", location: "Escalier" });
    expect(await light()).toMatchObject([{ state: "never", last: null }]);
    await archiveSafetyDevice(A.ctx, l.id);
    await expect(archiveSafetyDevice(B.ctx, d.id)).rejects.toThrow(/introuvable/);
    await archiveSafetyDevice(A.ctx, d.id);
    expect((await safetyRegister(A.ctx, est, T)).devices).toHaveLength(0);
    // Rangés par numéro, comme on les rencontre dans le restaurant (C06-122).
    const zones = [];
    for (const location of ["Zone 10", "Zone 2", "Zone 1"])
      zones.push(await addSafetyDevice(A.ctx, { establishmentId: est, kind: "extincteur", location }));
    expect((await safetyRegister(A.ctx, est, T)).devices.map((x) => x.location)).toEqual([
      "Zone 1",
      "Zone 2",
      "Zone 10",
    ]);
    for (const z of zones) await archiveSafetyDevice(A.ctx, z.id);
    await expect(archiveSafetyDevice(A.ctx, d.id)).rejects.toThrow(/introuvable/);
  });
});

describe("accidents bénins", () => {
  it("numéros sans doublon même à deux en même temps, textes chiffrés en base, rien dans le journal", async () => {
    const emp = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Alex",
      birthName: "Fictif",
      lastName: "Fictif",
    });
    const [x, y] = await Promise.all([
      addAccident(A.ctx, { ...accident, establishmentId: est }, T),
      addAccident(A.ctx, { ...accident, establishmentId: est, personName: "", employeeId: emp.id }, T),
    ]);
    expect([x.recordNo, y.recordNo].sort()).toEqual([1, 2]);
    expect(y.personName).toBe("Alex Fictif");
    const raw = await db.execute<{ person_name: string; injury: string }>(
      sql`select person_name, injury from accident_records where id = ${x.id}`,
    );
    expect(isSealedText(raw.rows[0]!.person_name)).toBe(true);
    expect(isSealedText(raw.rows[0]!.injury)).toBe(true);
    const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "accident.add"));
    expect(JSON.stringify(log)).not.toContain("Camille");
    expect(JSON.stringify(log)).not.toContain("Coupure");
    expect((await listAccidents(A.ctx, est)).map((a) => a.recordNo)).toEqual([2, 1]);
    expect(pdf(await accidentsPdf(A.ctx, est, T))).toBe("%PDF-");
  });

  it("PDF des accidents : chaque accident reste sur la même page que ses signatures", async () => {
    const co = await createCompany(A.ctx, { legalName: "Annexe SAS" });
    const e2 = await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe" });
    for (let i = 0; i < 7; i++)
      await addAccident(
        A.ctx,
        { ...accident, establishmentId: e2.id, circumstances: "Glissade au sol. ".repeat(1 + i * 8) },
        T,
      );
    const { text } = await extractText(await getDocumentProxy(await accidentsPdf(A.ctx, e2.id, T)));
    expect(text.length).toBeGreaterThan(1);
    const count = (t: string, w: RegExp) => (t.match(w) ?? []).length;
    for (const t of text) expect(count(t, /Personne blessée :/g)).toBe(count(t, /Signature de la personne blessée/g));
    expect(text.reduce((n, t) => n + count(t, /N° \d+ ·/g), 0)).toBe(7);
  });

  it("refus : futur, heure impossible, personne absente, double annulation", async () => {
    const add = (o: object) => addAccident(A.ctx, { ...accident, establishmentId: est, ...o }, T);
    await expect(add({ occurredOn: "2099-01-01" })).rejects.toThrow(/futur/);
    await expect(add({ occurredTime: "25:00" })).rejects.toThrow();
    const noon = new Date("2026-06-10T10:00:00Z"); // 12 h à Paris
    const at = (occurredTime: string) =>
      addAccident(
        A.ctx,
        { ...accident, establishmentId: est, occurredOn: "2026-06-10", occurredTime },
        "2026-06-10",
        db,
        noon,
      );
    await expect(at("12:01")).rejects.toThrow(/pas encore passée/);
    await expect(add({ personName: "" })).rejects.toThrow(/personne blessée/);
    const [first] = await listAccidents(A.ctx, est);
    await expect(cancelAccident(A.ctx, first!.id, " ")).rejects.toThrow(/motif/);
    await cancelAccident(A.ctx, first!.id, "Saisi deux fois");
    await expect(cancelAccident(A.ctx, first!.id, "Encore")).rejects.toThrow(/déjà annulée/);
    // Un motif d'annulation peut citer la blessure : gardé chiffré sur la ligne, jamais dans le journal.
    const second = await add({});
    await cancelAccident(A.ctx, second.id, "Brûlure notée deux fois");
    const raw = await db.execute<{ r: string }>(
      sql`select cancel_reason as r from accident_records where id = ${second.id}`,
    );
    expect(raw.rows[0]!.r).not.toContain("Brûlure");
    expect((await listAccidents(A.ctx, est)).find((x) => x.id === second.id)?.cancelReason).toContain("Brûlure");
    const journal = await db.execute<{ t: string }>(
      sql`select coalesce(string_agg(after::text, ' '), '') as t from audit_log where entity_type = 'accident_record'`,
    );
    expect(journal.rows[0]!.t).not.toContain("Brûlure");
  });

  it("droits et isolation : la lecture seule ne voit pas les accidents, un autre compte ne voit rien", async () => {
    const viewer = { ...A.ctx, role: "viewer" as const };
    expect((await safetyRegister(viewer, est, T)).accidents).toBeNull();
    await expect(listAccidents(viewer, est)).rejects.toThrow(PermissionDeniedError);
    await expect(accidentsPdf(viewer, est, T)).rejects.toThrow(PermissionDeniedError);
    await expect(
      addSafetyDevice(viewer, { establishmentId: est, kind: "extincteur", location: "Bar" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(safetyRegister(B.ctx, est, T)).rejects.toThrow(PermissionDeniedError);
    await expect(addAccident(A.ctx, { ...accident, establishmentId: estB }, T)).rejects.toThrow(PermissionDeniedError);
    const [a] = await listAccidents(A.ctx, est);
    await expect(cancelAccident(B.ctx, a!.id, "Intrusion")).rejects.toThrow(/introuvable/);
  });
});

describe("accident et document unique", () => {
  it("un accident noté depuis la dernière version propose de relire le DUERP, jamais après une nouvelle version", async () => {
    const co = await createCompany(A.ctx, { legalName: "Accident DUERP SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Accident" })).id;
    const before = async () => (await safetyRegister(A.ctx, e, T)).duerpBefore;
    await addAccident(A.ctx, { ...accident, establishmentId: e }, T);
    expect(await before()).toBeNull();
    const u = await saveDuerpUnit(A.ctx, { establishmentId: e, name: "Cuisine" });
    const couteaux = { hazard: "coupure", situation: "Couteaux", gravity: "2", probability: "2" };
    await saveDuerpRisk(A.ctx, { unitId: u.id, ...couteaux });
    const v = await publishDuerp(A.ctx, e, { note: "Création", authorName: "Direction Fictive" });
    expect(await before()).toBeNull();
    // Le même jour, mais noté après la publication : à relire (C06-150).
    const after = await addAccident(A.ctx, { ...accident, establishmentId: e, circumstances: "Le soir (fictif)" }, T);
    expect(await before()).toBe(T);
    // « version du 25, avant l'accident » du 25 ne se comprenait pas (C06-194).
    const relire = (await safetyPoints(A.ctx, e, { rh: true, today: T })).find((r) => r.key === "duerp-accident");
    expect(relire?.detail).toMatch(/^accident noté le .*, après la version publiée le même jour$/);
    await cancelAccident(A.ctx, after.id, "Essai");
    expect(await before()).toBeNull();
    const piece = async () => (await adminBoard(A.ctx, e, { only: ["duerp"] })).pieces[0]!;
    expect((await piece()).state).toBe("pret");
    await saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "brulure", situation: "Friteuse" });
    expect(await piece()).toMatchObject({ state: "verifier", available: true });
    expect((await piece()).detail).toMatch(/^Modifié depuis la version du /);
    const old = new Date(Date.now() - 10 * 86_400_000);
    await db.execute(sql`SET session_replication_role = replica`);
    await db.execute(
      sql`UPDATE duerp_versions SET published_at = ${old.toISOString()}::timestamptz WHERE id = ${v.id}`,
    );
    await db.execute(sql`SET session_replication_role = DEFAULT`);
    expect(await before()).toBe(old.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }));
  });

  it("un arrêt « accident du travail » fait aussi relire le document unique, rappelé à l'accueil (C06-139)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Arrêt DUERP SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Arrêt" })).id;
    const back = (n: number) => new Date(Date.now() - n * 86_400_000);
    const day = (n: number) => back(n).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    const u = await saveDuerpUnit(A.ctx, { establishmentId: e, name: "Cuisine" });
    await saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "coupure", situation: "Couteaux" });
    const v = await publishDuerp(A.ctx, e, { note: "Création", authorName: "Direction Fictive" });
    await db.execute(
      sql`UPDATE duerp_risks SET updated_at = ${back(40).toISOString()}::timestamptz WHERE unit_id = ${u.id}`,
    );
    await db.execute(
      sql`UPDATE duerp_units SET updated_at = ${back(40).toISOString()}::timestamptz WHERE id = ${u.id}`,
    );
    await db.execute(sql`SET session_replication_role = replica`);
    await db.execute(
      sql`UPDATE duerp_versions SET published_at = ${back(30).toISOString()}::timestamptz WHERE id = ${v.id}`,
    );
    await db.execute(sql`SET session_replication_role = DEFAULT`);
    const p = await createEmployee(A.ctx, {
      establishmentId: e,
      team: "Cuisine",
      firstName: "Sacha",
      birthName: "Fictif",
      lastName: "Fictif",
    });
    const stop = (kind: "accident_travail" | "accident_trajet", from: number, to: number) =>
      setAbsence(A.ctx, { employeeId: p.id, date: day(from), until: day(to), kind });
    const todo = async () =>
      (await safetyTodos(A.ctx, { id: e, name: "Bistrot Arrêt" }, { rh: true, multi: false, today: T })).map(
        (t) => `${t.title} ${t.detail}`,
      );
    // Accident d'avant la version et sa prolongation, trajet : rien à relire.
    await stop("accident_travail", 35, 25);
    await stop("accident_travail", 23, 20);
    await stop("accident_trajet", 10, 8);
    // Notés il y a longtemps : la déclaration n'est plus rappelée.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(
        sql`UPDATE planning_absences SET created_at = ${back(12).toISOString()}::timestamptz WHERE employee_id = ${p.id}`,
      );
      // L'accident d'avant la version était déjà noté quand elle a été publiée (C06-384).
      await tx.execute(
        sql`UPDATE planning_absences SET created_at = ${back(34).toISOString()}::timestamptz WHERE employee_id = ${p.id} AND kind = 'accident_travail'`,
      );
    });
    expect(await todo()).toEqual([]);
    expect((await safetyRegister(A.ctx, e, T)).duerpBefore).toBeNull();
    await stop("accident_travail", 5, 2);
    const list = await todo();
    // Les arrêts viennent d'être notés : le délai de 48 heures se rappelle en premier (C06-151).
    expect(list).toEqual([
      expect.stringMatching(/à déclarer sous 48 h/),
      expect.stringMatching(/à relire après un accident/),
    ]);
    // Donnée de santé : ni le nom ni la date de l'arrêt.
    expect(list.join()).not.toMatch(/Sacha|Fictif/);
    expect((await safetyRegister(A.ctx, e, T)).duerpBefore).toBe(day(30));
    await publishDuerp(A.ctx, e, { note: "Relu après accident", authorName: "Direction Fictive" });
    expect(await todo()).toEqual([expect.stringMatching(/à déclarer sous 48 h/)]);
  });
});

describe("registre de sécurité, tour 4", () => {
  let bistro: string;
  const file = (n: string) => ({
    bytes: new TextEncoder().encode(`%PDF-1.4 ${n}\n%%EOF`),
    fileName: `${n}.pdf`,
    mime: "application/pdf",
  });
  const lines = async (topic: string) =>
    (await safetyRegister(A.ctx, bistro, T)).entries
      .filter((e) => e.topic === topic && !e.cancelledAt)
      .map((e) => e.performedOn);
  const dueOf = async (topic: string) => (await safetyRegister(A.ctx, bistro, T)).due.filter((d) => d.topic === topic);
  const note = (topic: string, performedOn: string, more: Partial<Parameters<typeof addRegisterEntry>[1]> = {}) =>
    addRegisterEntry(A.ctx, { establishmentId: bistro, kind: "controle", topic, performedOn, ...more }, T);
  beforeAll(async () => {
    const co = await createCompany(A.ctx, { legalName: "Tour quatre SAS" });
    bistro = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Quatre" })).id;
  });

  it("le rapport de l'année suivante ajoute une ligne, une date corrigée corrige la ligne", async () => {
    const put = (name: string, issuedOn: string) =>
      depositPiece(A.ctx, { establishmentId: bistro, piece: "elec", issuedOn }, file(name));
    const { id } = await put("rapport-2025", "2025-02-10");
    expect(await lines("electricite")).toEqual(["2025-02-10"]);
    await setDocumentDates(A.ctx, id, { issuedOn: "2025-02-12" });
    expect(await lines("electricite")).toEqual(["2025-02-12"]);
    expect((await put("rapport-2026", "2026-02-20")).id).toBe(id);
    // Deux pages ouvertes en même temps : une seule ligne.
    await Promise.all([lines("electricite"), lines("electricite")]);
    expect(await lines("electricite")).toEqual(["2026-02-20", "2025-02-12"]);
    expect((await dueOf("electricite"))[0]!.last!.nextDueOn).toBe("2027-02-20");
    const files = (await safetyRegister(A.ctx, bistro, T)).entries.map((e) => [e.performedOn, e.file]);
    expect(files).toEqual([
      ["2026-02-20", id],
      ["2025-02-12", null],
    ]);
    // Une ligne annulée ne revient pas seule ; une date corrigée ensuite la fait revenir.
    const last = (await safetyRegister(A.ctx, bistro, T)).entries[0]!;
    await cancelRegisterEntry(A.ctx, last.id, "mauvaise date");
    expect(await lines("electricite")).toEqual(["2025-02-12"]);
    await setDocumentDates(A.ctx, id, { issuedOn: "2026-02-25" });
    expect(await lines("electricite")).toEqual(["2026-02-25", "2025-02-12"]);
  });

  it("un rapport déposé ne cache pas une non-conformité ; « Conforme » la lève", async () => {
    await note("gaz", lastYear, { result: "non_conforme" });
    await depositPiece(A.ctx, { establishmentId: bistro, piece: "gaz", issuedOn: lastYear }, file("gaz"));
    expect((await dueOf("gaz"))[0]).toMatchObject({ rework: "non_conforme", reworkOn: lastYear });
    const todo = async () =>
      (await safetyTodos(A.ctx, { id: bistro, name: "Q" }, { rh: false, multi: false, today: T })).map((t) => t.title);
    expect((await todo()).some((t) => t.startsWith("Vérification des installations de gaz : non conforme"))).toBe(true);
    await note("gaz", T, { result: "conforme" });
    expect((await dueOf("gaz"))[0]).toMatchObject({ rework: null, state: "ok" });
  });

  it("commission de sécurité et « autres contrôles » suivis chacun de leur côté", async () => {
    expect(await dueOf("commission_securite")).toEqual([]);
    await note("commission_securite", T, { result: "non_conforme" });
    expect((await dueOf("commission_securite"))[0]!.rework).toBe("non_conforme");
    await note("autre", lastYear, { title: "Monte-charge", nextDueOn: lastYear });
    await note("autre", T, { title: "Rideau métallique", nextDueOn: addDays(T, 3000) });
    const rows = await dueOf("autre");
    expect(rows.map((x) => [x.label, x.state]).sort()).toEqual([
      ["Monte-charge", "expired"],
      ["Rideau métallique", "ok"],
    ]);
  });

  it("moyen de secours corrigé sur place ; droits et isolation", async () => {
    const d = await addSafetyDevice(A.ctx, { establishmentId: bistro, kind: "extincteur", location: "Bar" });
    await updateSafetyDevice(A.ctx, d.id, { kind: "extincteur", location: "Cuisine", detail: "CO2" });
    expect((await safetyRegister(A.ctx, bistro, T)).devices).toMatchObject([{ location: "Cuisine", detail: "CO2" }]);
    await expect(updateSafetyDevice(B.ctx, d.id, { kind: "autre", location: "Vol" })).rejects.toThrow(/introuvable/);
    await expect(
      updateSafetyDevice({ ...A.ctx, role: "viewer" }, d.id, { kind: "autre", location: "Vol" }),
    ).rejects.toThrow(PermissionDeniedError);
  });
});

describe("registre de sécurité, tour 13", () => {
  const file = (name: string) => ({ fileName: name, bytes: Buffer.from(`%PDF-1.4 ${name}`) });
  const day = (n: number) => new Date(Date.parse(T) + n * 86_400_000).toISOString().slice(0, 10);
  let e: string;
  beforeAll(async () => {
    const co = await createCompany(A.ctx, { legalName: "Tour Treize SAS" });
    e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Treize" })).id;
  });
  const lines = async () => (await safetyRegister(A.ctx, e, T)).entries;
  const note = (topic: string, performedOn: string, more: object = {}) =>
    addRegisterEntry(A.ctx, { establishmentId: e, kind: "controle", topic, performedOn, ...more }, T);

  it("C06-072 : un rapport ajouté à côté du premier compte pour le même contrôle", async () => {
    await depositPiece(A.ctx, { establishmentId: e, piece: "ext", issuedOn: lastYear }, file("salle.pdf"));
    await depositPiece(
      A.ctx,
      { establishmentId: e, piece: "ext", issuedOn: day(-3), mode: "ajouter" },
      file("cuisine.pdf"),
    );
    const ext = (await lines()).filter((x) => x.source === "document");
    expect(ext.map((x) => x.topic)).toEqual(["extincteurs", "extincteurs"]);
    // Ligne rangée par une version précédente sous « Autre contrôle », sans échéance : corrigée toute seule.
    const R = schema.registerEntries;
    await db.update(R).set({ topic: "autre", nextDueOn: null }).where(eq(R.id, ext[0]!.id));
    const r = await safetyRegister(A.ctx, e, T);
    expect(r.due.some((d) => d.topic === "autre")).toBe(false);
    expect(r.due.find((d) => d.topic === "extincteurs")).toMatchObject({
      state: "ok",
      last: { performedOn: day(-3), nextDueOn: ext[0]!.nextDueOn },
    });
  });

  it("C06-073 : un contrôle daté du futur est refusé, et n'entre jamais au registre", async () => {
    const drop = (issuedOn: string) =>
      depositPiece(A.ctx, { establishmentId: e, piece: "gaz", issuedOn }, file("gaz.pdf"));
    await expect(drop(day(1))).rejects.toThrow(/dans le futur/);
    const { id } = await drop(lastYear);
    await expect(setDocumentDates(A.ctx, id, { issuedOn: day(1) })).rejects.toThrow(/dans le futur/);
    const { id: old } = await depositPiece(A.ctx, { establishmentId: e, piece: "elec" }, file("elec.pdf"));
    // Date future enregistrée avant cette règle.
    await db
      .update(schema.businessDocuments)
      .set({ issuedOn: day(300) })
      .where(eq(schema.businessDocuments.id, old));
    const topics = (await lines()).map((x) => x.topic);
    expect(topics).toContain("gaz");
    expect(topics).not.toContain("electricite");
  });

  it("C06-137 : archiver un rapport garde son contrôle au registre, et le dit tant que la ligne n'est pas annulée", async () => {
    const { id } = await depositPiece(
      A.ctx,
      { establishmentId: e, piece: "alarme", issuedOn: lastYear },
      file("alarme-par-erreur.pdf"),
    );
    await safetyRegister(A.ctx, e, T);
    await setDocumentArchived(A.ctx, id, true);
    expect(await hasRegisterLine(A.ctx, id)).toBe(true);
    expect(await hasRegisterLine(B.ctx, id)).toBe(false);
    const line = (await safetyRegister(A.ctx, e, T)).entries.find((x) => x.documentId === id)!;
    await cancelRegisterEntry(A.ctx, line.id, "Rapport rangé par erreur");
    expect(await hasRegisterLine(A.ctx, id)).toBe(false);
    // L'ouverture suivante du registre ne remet pas la ligne annulée.
    const after = (await safetyRegister(A.ctx, e, T)).entries.filter((x) => x.documentId === id);
    expect(after.map((x) => !!x.cancelledAt)).toEqual([true]);
  });

  it("C06-074 : un nom écrit sous un autre choix est signalé, jamais perdu", async () => {
    await expect(note("hotte", T, { title: "Monte-charge" })).rejects.toThrow(/Monte-charge.*Autre contrôle/);
    await expect(note("autre", T)).rejects.toThrow(/nom de ce contrôle/);
    const p = await createEmployee(A.ctx, {
      establishmentId: e,
      team: "Cuisine",
      firstName: "Alix",
      birthName: "Fictif",
      lastName: "Fictif",
    });
    await expect(addAccident(A.ctx, { ...accident, establishmentId: e, employeeId: p.id }, T)).rejects.toThrow(
      /pas les deux/,
    );
  });

  it("C06-075 : une ligne ou un accident annulé par erreur se remet, sans doublon et avec les mêmes droits", async () => {
    const a = await note("alarme", day(-2), { result: "non_conforme" });
    await expect(restoreRegisterEntry(A.ctx, a.id)).rejects.toThrow(/pas annulée/);
    await cancelRegisterEntry(A.ctx, a.id, "Erreur de ligne");
    await expect(restoreRegisterEntry(B.ctx, a.id)).rejects.toThrow(/introuvable/);
    await expect(restoreRegisterEntry({ ...A.ctx, role: "viewer" }, a.id)).rejects.toThrow(PermissionDeniedError);
    const again = await note("alarme", day(-2), { result: "conforme" });
    await expect(restoreRegisterEntry(A.ctx, a.id)).rejects.toThrow(/même date/);
    await cancelRegisterEntry(A.ctx, again.id, "Doublon");
    await restoreRegisterEntry(A.ctx, a.id);
    expect((await lines()).find((x) => x.id === a.id)).toMatchObject({ cancelledAt: null, cancelReason: null });

    const acc = await addAccident(A.ctx, { ...accident, establishmentId: e }, T);
    await expect(restoreAccident(A.ctx, acc.id)).rejects.toThrow(/pas annulée/);
    await cancelAccident(A.ctx, acc.id, "Mauvaise personne");
    await expect(restoreAccident(B.ctx, acc.id)).rejects.toThrow(/introuvable/);
    await expect(restoreAccident({ ...A.ctx, role: "viewer" }, acc.id)).rejects.toThrow(PermissionDeniedError);
    await restoreAccident(A.ctx, acc.id);
    expect(await listAccidents(A.ctx, e)).toMatchObject([
      { recordNo: acc.recordNo, cancelledAt: null, circumstances: accident.circumstances },
    ]);
  });

  it("C06-076 : un risque modifié pendant une publication est dans la version, ou signalé à publier", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: e, name: "Cuisine" });
    const k = await saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "chute", situation: "Sol mouillé" });
    // Une autre publication tient le verrou : la nôtre attend, et le risque change pendant ce temps.
    const other = await pool.connect();
    await other.query("begin");
    await other.query("select pg_advisory_xact_lock(hashtext($1))", [`duerp:${e}`]);
    const mine = publishDuerp(A.ctx, e, { note: "Création", authorName: "Alix" });
    await new Promise((r) => setTimeout(r, 300));
    await saveDuerpRisk(A.ctx, { id: k.id, unitId: u.id, hazard: "chute", situation: "Sol gras" });
    await other.query("commit");
    other.release();
    const v = await mine;
    expect(JSON.stringify(v.snapshot)).toContain("Sol gras");
    expect((await getDuerp(A.ctx, e)).versions).toHaveLength(1);
  });
});

describe("registre de sécurité, tour 16", () => {
  let e: string;
  beforeAll(async () => {
    const co = await createCompany(A.ctx, { legalName: "Tour Seize SAS" });
    e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Seize" })).id;
  });

  it("C06-086 : un moyen de secours retiré par erreur se remet tel quel", async () => {
    const d = await addSafetyDevice(A.ctx, {
      establishmentId: e,
      kind: "extincteur",
      location: "Cuisine",
      detail: "Eau 6 litres",
      installedOn: "2025-02-03",
    });
    await archiveSafetyDevice(A.ctx, d.id);
    await expect(archiveSafetyDevice(A.ctx, d.id)).rejects.toThrow(/introuvable/);
    expect((await safetyRegister(A.ctx, e, T)).devices).toEqual([]);
    expect((await retiredSafetyDevices(A.ctx, e)).map((x) => x.id)).toEqual([d.id]);
    await expect(restoreSafetyDevice(B.ctx, d.id)).rejects.toThrow(/introuvable/);
    await restoreSafetyDevice(A.ctx, d.id);
    expect((await safetyRegister(A.ctx, e, T)).devices).toMatchObject([
      { id: d.id, location: "Cuisine", detail: "Eau 6 litres", installedOn: "2025-02-03" },
    ]);
    expect(await retiredSafetyDevices(A.ctx, e)).toEqual([]);
    await expect(restoreSafetyDevice(A.ctx, d.id)).rejects.toThrow(/introuvable/);
  });

  it("C06-087 : un accident se corrige sans rien effacer ni tout ressaisir", async () => {
    const said = {
      personName: "Camille Fictif",
      occurredOn: lastYear,
      occurredTime: "11:20",
      place: "Cuisine",
      circumstances: "Coupure en épluchant",
      injury: "Main gauche",
    };
    const first = await addAccident(A.ctx, { establishmentId: e, ...said }, T);
    await expect(correctAccident(A.ctx, first.id, said, T)).rejects.toThrow(/Rien n'a changé/);
    await expect(correctAccident(B.ctx, first.id, { ...said, injury: "Main droite" }, T)).rejects.toThrow(
      /introuvable/,
    );
    const next = await correctAccident(A.ctx, first.id, { ...said, injury: "Main droite" }, T);
    expect(next).toMatchObject({ recordNo: first.recordNo + 1, injury: "Main droite", place: "Cuisine" });
    const rows = await listAccidents(A.ctx, e);
    expect(rows.find((x) => x.id === first.id)).toMatchObject({
      injury: "Main gauche",
      cancelReason: `Corrigé, voir le n° ${next.recordNo}`,
    });
    // L'ancienne ligne ne revient pas tant que sa correction est au registre.
    await expect(restoreAccident(A.ctx, first.id)).rejects.toThrow(/corrigé sous le n°/);
    // Deux corrections de la même ligne : la seconde est refusée et ne laisse pas de ligne en trop.
    await expect(correctAccident(A.ctx, first.id, { ...said, injury: "Pied" }, T)).rejects.toThrow(/annulée/);
    const both = await Promise.allSettled(
      ["Pied", "Bras"].map((injury) => correctAccident(A.ctx, next.id, { ...said, injury }, T)),
    );
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await listAccidents(A.ctx, e)).filter((x) => !x.cancelledAt)).toHaveLength(1);
    // Le journal ne dit ni le nom ni la blessure.
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "accident.correct"));
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toMatch(/Fictif|droite/);
  });

  it("C06-109 : un accident corrigé deux fois ne revient jamais en double", async () => {
    const ici = await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Versions" });
    const said = {
      personName: "Camille Fictif",
      occurredOn: lastYear,
      occurredTime: "11:20",
      place: "Cuisine",
      circumstances: "Coupure en épluchant",
      injury: "Main gauche",
    };
    const one = await addAccident(A.ctx, { establishmentId: ici.id, ...said }, T);
    const two = await correctAccident(A.ctx, one.id, { ...said, injury: "Main droite" }, T);
    const three = await correctAccident(A.ctx, two.id, { ...said, injury: "Bras droit" }, T);
    // La première renvoie à la deuxième, annulée : seule la troisième compte.
    await expect(restoreAccident(A.ctx, one.id)).rejects.toThrow(/corrigé sous le n° 3/);
    await cancelAccident(A.ctx, three.id, "Saisi sur le mauvais restaurant");
    await restoreAccident(A.ctx, one.id);
    await expect(restoreAccident(A.ctx, two.id)).rejects.toThrow(/corrigé sous le n° 1/);
    await expect(restoreAccident(A.ctx, three.id)).rejects.toThrow(/corrigé sous le n° 1/);
    expect((await listAccidents(A.ctx, ici.id)).filter((x) => !x.cancelledAt)).toHaveLength(1);
  });

  it("C06-110 : l'accident d'un salarié parti dans un autre établissement se corrige encore", async () => {
    const from = await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Départ" });
    const to = await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Arrivée" });
    const person = await createEmployee(A.ctx, {
      establishmentId: from.id,
      team: "cuisine",
      firstName: "Lou",
      birthName: "Fictif",
    });
    const said = {
      employeeId: person.id,
      occurredOn: lastYear,
      occurredTime: "11:20",
      place: "Cuisine",
      circumstances: "Glissade",
      injury: "Genou",
    };
    const row = await addAccident(A.ctx, { establishmentId: from.id, ...said }, T);
    await db.update(schema.employees).set({ establishmentId: to.id }).where(eq(schema.employees.id, person.id));
    const next = await correctAccident(A.ctx, row.id, { ...said, injury: "Genou gauche" }, T);
    expect(next).toMatchObject({ employeeId: person.id, personName: "Lou Fictif", injury: "Genou gauche" });
    // L'export remis au salarié dit aussi pourquoi la première ligne est annulée (C06-129).
    const files = unzipSync(await collectStream(zipStream((await exportEmployeeData(A.ctx, person.id)).entries)));
    const csv = strFromU8(files["accidents_benins.csv"]!);
    expect(csv).toContain("Motif d'annulation");
    expect(csv).toContain(`Corrigé, voir le n° ${next.recordNo}`);
    // Un nouvel accident demande toujours un salarié de l'établissement.
    await expect(addAccident(A.ctx, { establishmentId: from.id, ...said }, T)).rejects.toThrow(/introuvable/);
  });

  it("C06-111 : une ligne du registre se corrige sans tout ressaisir", async () => {
    const ici = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Lignes" })).id;
    const said = {
      topic: "extincteurs",
      organism: "Contrôle Fictif",
      performedOn: lastYear,
      result: "conforme" as const,
    };
    const first = await addRegisterEntry(A.ctx, { establishmentId: ici, kind: "controle", ...said }, T);
    const kept = { ...said, nextDueOn: first.nextDueOn };
    await expect(correctRegisterEntry(A.ctx, first.id, kept, T)).rejects.toThrow(/Rien n'a changé/);
    await expect(correctRegisterEntry(B.ctx, first.id, { ...kept, organism: "X" }, T)).rejects.toThrow(/introuvable/);
    // Une saisie refusée ne laisse pas l'ancienne ligne annulée.
    await expect(
      correctRegisterEntry(A.ctx, first.id, { ...kept, performedOn: `${Number(T.slice(0, 4)) + 1}-01-10` }, T),
    ).rejects.toThrow(/futur/);
    const day = lastYear.replace("-10", "-20");
    const next = await correctRegisterEntry(A.ctx, first.id, { ...kept, performedOn: day }, T);
    // L'échéance proposée suit la date corrigée.
    expect(next).toMatchObject({ performedOn: day, organism: "Contrôle Fictif", result: "conforme" });
    expect(next.nextDueOn).toBe(first.nextDueOn!.replace("-10", "-20"));
    const { entries } = await safetyRegister(A.ctx, ici, T);
    expect(entries.map((x) => [x.id, !!x.cancelledAt, x.typed])).toEqual([
      [next.id, false, true],
      [first.id, true, true],
    ]);
    await expect(restoreRegisterEntry(A.ctx, first.id)).rejects.toThrow(/déjà au registre, corrigée/);
    const last = await correctRegisterEntry(A.ctx, next.id, { ...kept, performedOn: day, organism: "Autre" }, T);
    await expect(restoreRegisterEntry(A.ctx, first.id)).rejects.toThrow(/déjà au registre, corrigée/);
    // Tout annulé, la première revient et se corrige de nouveau.
    await cancelRegisterEntry(A.ctx, last.id, "Mauvais établissement");
    await restoreRegisterEntry(A.ctx, first.id);
    await expect(restoreRegisterEntry(A.ctx, last.id)).rejects.toThrow(/déjà au registre, corrigée/);
    await correctRegisterEntry(A.ctx, first.id, { ...kept, organism: "Encore un autre" }, T);
  });
});

describe("accidents gardés 5 ans puis effacés à la demande (C06-161)", () => {
  it("les années finies seulement, sans rien laisser sur la personne, et les numéros continuent", async () => {
    const e = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Archives" })).id;
    const note = (occurredOn: string, personName: string) =>
      addAccident(
        A.ctx,
        {
          establishmentId: e,
          employeeId: "",
          personName,
          occurredOn,
          occurredTime: "10:00",
          place: "Cuisine",
          circumstances: "Glissade fictive",
          injury: "Genou fictif",
          care: "Glace",
          caregiver: "Alix",
          witness: "Noa",
        },
        // Noté le jour même : cinq ans après, il ne pourrait plus l'être (C06-359).
        occurredOn,
        db,
      );
    const [old, cancelled, kept] = [
      await note("2022-12-31", "Personne Une"),
      await note("2021-05-04", "Personne Deux"),
      await note("2023-01-01", "Personne Trois"),
    ];
    await cancelAccident(A.ctx, cancelled.id, "Genou fictif de Personne Deux");
    expect(await accidentsToErase(A.ctx, e, "2027-12-31", db)).toBe(1); // 2022 se garde jusqu'à fin 2027
    expect((await safetyRegister(A.ctx, e, "2028-01-02")).accidentsToErase).toBe(2);
    await expect(eraseOldAccidents({ ...A.ctx, role: "viewer" as const }, e, "2028-01-02")).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(await eraseOldAccidents(A.ctx, e, "2028-01-02")).toBe(2);
    const rows = await db.select().from(schema.accidentRecords).where(eq(schema.accidentRecords.establishmentId, e));
    expect(rows).toHaveLength(3);
    expect(JSON.stringify(rows.filter((r) => r.id !== kept.id))).not.toMatch(
      /Personne|Genou|Glissade|Cuisine|Alix|Noa|Glace/,
    );
    expect((await listAccidents(A.ctx, e)).map((r) => r.recordNo)).toEqual([3]);
    await expect(eraseOldAccidents(A.ctx, e, "2028-01-02")).rejects.toThrow(/Aucun accident/);
    await expect(cancelAccident(A.ctx, old.id, "Essai")).rejects.toThrow(/effacé/);
    await expect(restoreAccident(A.ctx, cancelled.id)).rejects.toThrow(/effacé/);
    expect((await note("2026-01-05", "Personne Quatre")).recordNo).toBe(4);
  });
});

/** Audit 360°, chantier 06, tour 8 : un passage ne se note qu'une fois (rapport, intervention, panne, registre). Données fictives. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { cancelIntervention, recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { addDocument } from "@/lib/services/finance/business-docs";
import { depositPiece } from "@/lib/services/administratif/administratif-documents";
import { maintenanceTodos } from "@/lib/services/administratif/administratif-entretien";
import { addSafetyDevice } from "@/lib/services/administratif/administratif-registre-equipements";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, company: string, est: string;
const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const o = { rh: false, multi: false, today: T };
const note = (topic: string, performedOn: string, more: object = {}) =>
  addRegisterEntry(A.ctx, { establishmentId: est, kind: "controle", topic, performedOn, ...more }, T);
const report = (piece: string, issuedOn: string) =>
  depositPiece(
    A.ctx,
    { establishmentId: est, piece, issuedOn },
    {
      fileName: `${piece}.pdf`,
      bytes: new TextEncoder().encode(`%PDF-1.4 ${piece} ${issuedOn}\n%%EOF`),
    },
  );
const lines = async (topic: string) =>
  (await safetyRegister(A.ctx, est, T)).entries.filter((e) => e.topic === topic && !e.cancelledAt);
const todos = async () => (await safetyTodos(A.ctx, { id: est, name: "B" }, o)).map((t) => t.title);
const equipment = async (name: string, kind: "hotte" | "four") =>
  (await saveEquipment(A.ctx, null, { establishmentId: est, name, kind, tempTracked: false })).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Geste");
  company = (await createCompany(A.ctx, { legalName: "Geste SAS" })).id;
});
let n = 0;
beforeEach(async () => {
  est = (await createEstablishment(A.ctx, { companyId: company, name: `Bistrot ${++n}` })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("registre de sécurité : une seule ligne par passage (C06-054)", () => {
  it("contrôle noté, puis rapport déposé : le rapport rejoint la ligne, résultat et organisme gardés", async () => {
    await note("extincteurs", day(-10), {
      organism: "Contrôleur Fictif",
      result: "reserves",
      observations: "Un extincteur à changer",
      nextDueOn: day(20),
    });
    const { id } = await report("ext", day(-10));
    const [line, ...more] = await lines("extincteurs");
    expect(more).toEqual([]);
    expect(line).toMatchObject({
      result: "reserves",
      organism: "Contrôleur Fictif",
      observations: "Un extincteur à changer",
      nextDueOn: day(20),
      file: id,
    });
    // Relire la page ne défait rien.
    expect(await lines("extincteurs")).toEqual([line]);
    // La date notée à la main reste rappelée : le rapport n'en porte pas.
    await note("extincteurs", day(-9), { result: "conforme", nextDueOn: day(15) });
    expect(await todos()).toEqual(["Vérification des extincteurs : à prévoir"]);
  });

  it("la date notée reste rappelée même quand le rapport a rejoint la ligne", async () => {
    await note("gaz", day(-10), { nextDueOn: day(20) });
    await report("gaz", day(-10));
    expect((await lines("gaz")).map((x) => x.source)).toEqual(["document"]);
    expect(await todos()).toEqual(["Vérification des installations de gaz : à prévoir"]);
  });

  it("rapport déposé, puis résultat noté le même jour : la ligne du rapport est complétée", async () => {
    await report("gaz", day(-3));
    expect(await lines("gaz")).toHaveLength(1);
    await note("gaz", day(-3), { result: "non_conforme", organism: "Gaz Fictif", observations: "Flexible périmé" });
    const [line, ...more] = await lines("gaz");
    expect(more).toEqual([]);
    expect(line).toMatchObject({ result: "non_conforme", organism: "Gaz Fictif", observations: "Flexible périmé" });
    // Une seconde visite le même jour, une fois le défaut réparé, est bien une autre ligne.
    await note("gaz", day(-3), { result: "conforme" });
    expect(await lines("gaz")).toHaveLength(2);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, line!.id), eq(schema.auditLog.action, "register.complete")));
    expect(audit).toHaveLength(1);
  });

  it("deux « autres contrôles » du même jour ne se confondent pas", async () => {
    await note("autre", day(-2), { title: "Monte-charge" });
    await addDocument(
      A.ctx,
      { establishmentId: est, category: "controle", title: "Rideau métallique", issuedOn: day(-2) },
      null,
    );
    expect((await lines("autre")).map((x) => x.title).sort()).toEqual(["Monte-charge", "Rideau métallique"]);
  });
});

describe("intervention, panne et registre notés ensemble", () => {
  it("réparateur passé sans finir : la panne n'est plus « à prendre en charge » (C06-056)", async () => {
    const four = await equipment("Four", "four");
    const { id } = await reportIssue(A.ctx, { equipmentId: four, title: "Ne chauffe plus", severity: "genant" }, null);
    const home = async () => (await maintenanceTodos(A.ctx, { id: est, name: "B" }, o)).map((t) => t.title);
    expect(await home()).toEqual(["Panne à prendre en charge : Four"]);
    const visit = { equipmentId: four, issueId: id, performedOn: T, kind: "curative" as const };
    await recordIntervention(A.ctx, { ...visit, description: "Résistance à commander" });
    expect((await getIssue(A.ctx, id)).status).toBe("en_cours");
    expect(await home()).toEqual([]);
    await recordIntervention(A.ctx, { ...visit, description: "Résistance changée", resolveIssue: true });
    expect((await getIssue(A.ctx, id)).status).toBe("resolu");
  });

  it("nettoyage de la hotte : noté aussi au registre, rappelé une fois, annulé avec l'intervention (C06-057)", async () => {
    const hood = await equipment("Hotte", "hotte");
    const input = {
      equipmentId: hood,
      performedOn: day(-5),
      kind: "preventive" as const,
      provider: "Dégraissage Fictif",
      description: "Hotte et conduits nettoyés",
      nextDueOn: day(20),
      registerTopic: "hotte",
    };
    const row = await recordIntervention(A.ctx, input);
    expect((await lines("hotte"))[0]).toMatchObject({
      organism: "Dégraissage Fictif",
      performedOn: day(-5),
      nextDueOn: day(20),
      observations: "Hotte : Hotte et conduits nettoyés",
    });
    expect((await maintenanceTodos(A.ctx, { id: est, name: "B" }, o)).map((t) => t.title)).toEqual([
      "Entretien à prévoir : Hotte",
    ]);
    expect(await todos()).toEqual([]);
    await cancelIntervention(A.ctx, row.id, "Mauvaise date");
    expect(await lines("hotte")).toEqual([]);
    await expect(recordIntervention(A.ctx, { ...input, registerTopic: "inconnu" })).rejects.toThrow("Contrôle inconnu");
    const chef = {
      ...A.ctx,
      role: "manager",
      permissions: new Set(["maintenance.manage", "maintenance.view"]),
    } as typeof A.ctx;
    await expect(recordIntervention(chef, input)).rejects.toThrow(PermissionDeniedError);
  });

  it("trousse de secours et défibrillateur : attendus, puis rappelés à la date notée (C06-058)", async () => {
    await addSafetyDevice(A.ctx, { establishmentId: est, kind: "secours", location: "Office" });
    await addSafetyDevice(A.ctx, { establishmentId: est, kind: "defibrillateur", location: "Entrée" });
    const due = (await safetyRegister(A.ctx, est, T)).due.filter((d) => /trousse|defib/.test(d.topic));
    expect(due.map((d) => d.state)).toEqual(["never", "never"]);
    await note("trousse_secours", T, { nextDueOn: day(10) });
    expect(await todos()).toEqual(["Contenu de la trousse de secours : à prévoir"]);
    await expect(
      addSafetyDevice(A.ctx, { establishmentId: est, kind: "extincteur", location: "Bar", installedOn: day(3) }),
    ).rejects.toThrow("futur");
  });
});

/** Audit 360°, chantier 06, tour 37 : équipements remis aux salariés et attestations de vigilance. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  handoversDue,
  supplierVigilance,
  workGear,
  workGearPdf,
} from "@/lib/services/administratif/administratif-remises";
import { markGearReturned } from "@/lib/services/administratif/administratif-rendus";
import { safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { addHandover, addRegisterEntry } from "@/lib/services/compliance/registers";
import { cancelRegisterEntry, correctRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const ago = (months: number) => addMonthsClamped(T, -months);
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: string;
const supplier = async (name: string) =>
  (
    await db
      .insert(schema.suppliers)
      .values({ organizationId: A.ctx.organizationId, name, createdBy: A.ctx.userId })
      .returning()
  )[0]!.id;
const viewer = () => ({ ...A.ctx, role: "viewer" as const });
const attest = (supplierId: string, performedOn: string) =>
  addRegisterEntry(A.ctx, { establishmentId: est, kind: "vigilance", topic: "urssaf", supplierId, performedOn }, T);
const todos = () => safetyTodos(A.ctx, { id: est, name: "Bistrot" }, { rh: false, multi: false, today: T });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Remises");
  B = await makeTenant("RemisesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Remises SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  cook = (
    await createEmployee(A.ctx, { establishmentId: est, team: "cuisine", firstName: "Camille", birthName: "Fictif" })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("équipements remis", () => {
  it("C06-140 : une remise se note, s'imprime, et le remplacement est rappelé sans nommer personne", async () => {
    const gear = { establishmentId: est, kind: "epi" as const, employeeId: cook };
    await expect(addRegisterEntry(A.ctx, { ...gear, topic: "autre", performedOn: T }, T)).rejects.toThrow(/nom de cet/);
    const old = await addRegisterEntry(
      A.ctx,
      { ...gear, topic: "chaussures", performedOn: ago(14), nextDueOn: ago(2), size: "42", quantity: 1 },
      T,
    );
    await addRegisterEntry(A.ctx, { ...gear, topic: "gants_coupure", performedOn: ago(1), quantity: 2 }, T);
    expect((await workGear(A.ctx, est, T)).map((g) => [g.employeeName, g.size, g.quantity])).toEqual([
      ["Camille Fictif", null, 2],
      ["Camille Fictif", "42", 1],
    ]);
    const { text } = await extractText(await getDocumentProxy(await workGearPdf(A.ctx, est, T)), { mergePages: true });
    expect(text).toContain("Camille Fictif");
    expect(text).toContain("Signature du salarié");
    const todo = (await todos()).find((t) => t.key.startsWith("securite-equipements"))!;
    expect(todo).toMatchObject({ title: "1 équipement de protection à remplacer", level: "urgent" });
    expect(JSON.stringify(todo)).not.toContain("Camille");
    // La paire suivante remplace le rappel.
    const next = await addRegisterEntry(A.ctx, { ...gear, topic: "chaussures", performedOn: T, size: "42" }, T);
    expect((await handoversDue(A.ctx.organizationId, est, T, db)).gear).toEqual([]);
    await cancelRegisterEntry(A.ctx, next.id, "Mauvaise personne");
    expect((await handoversDue(A.ctx.organizationId, est, T, db)).gear).toEqual([old.nextDueOn]);
    // Salarié parti : plus rien à remplacer.
    await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, cook));
    expect((await handoversDue(A.ctx.organizationId, est, T, db)).gear).toEqual([]);
  });

  it("C06-162 : corriger seulement la pointure, même si le salarié a changé d'établissement", async () => {
    const [co] = await db
      .select({ id: schema.establishments.companyId })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, est));
    const other = (await createEstablishment(A.ctx, { companyId: co!.id, name: "Annexe" })).id;
    const lou = (
      await createEmployee(A.ctx, { establishmentId: est, team: "salle", firstName: "Lou", birthName: "Fictif" })
    ).id;
    const line = { topic: "chaussures", employeeId: lou, performedOn: ago(1), size: "41", quantity: 1 };
    const g = await addRegisterEntry(A.ctx, { ...line, establishmentId: est, kind: "epi" }, T);
    await expect(correctRegisterEntry(A.ctx, g.id, line, T)).rejects.toThrow(/Rien n'a changé/);
    await db.update(schema.employees).set({ establishmentId: other }).where(eq(schema.employees.id, lou));
    const fixed = await correctRegisterEntry(A.ctx, g.id, { ...line, size: "42" }, T);
    const again = await correctRegisterEntry(A.ctx, fixed.id, { ...line, size: "42", quantity: 2 }, T);
    const rows = (await workGear(A.ctx, est, T)).filter((x) => x.employeeId === lou);
    expect(rows.filter((x) => !x.cancelledAt)).toMatchObject([{ id: again.id, size: "42", quantity: 2 }]);
    expect(rows).toHaveLength(3);
    // Une nouvelle remise reste refusée : ce salarié n'est plus ici.
    await expect(addRegisterEntry(A.ctx, { ...line, establishmentId: est, kind: "epi" }, T)).rejects.toThrow();
    await expect(correctRegisterEntry(B.ctx, again.id, line, T)).rejects.toThrow(/introuvable/);
  });

  it("noms réservés à la gestion de la conformité, jamais lus par une autre organisation", async () => {
    await expect(workGear(viewer(), est, T)).rejects.toThrow(PermissionDeniedError);
    await expect(workGearPdf(viewer(), est, T)).rejects.toThrow(PermissionDeniedError);
    await expect(supplierVigilance(viewer(), est, T)).rejects.toThrow(PermissionDeniedError);
    await expect(workGear(B.ctx, est, T)).rejects.toThrow();
    await expect(supplierVigilance(B.ctx, est, T)).rejects.toThrow();
  });
});

describe("attestations de vigilance", () => {
  it("C06-141 : un prestataire suivi sans facture est montré, l'attestation dépassée est rappelée", async () => {
    const cleaning = await supplier("Nettoyage Fictif");
    const big = await supplier("Grossiste Fictif");
    await db.insert(schema.purchaseInvoices).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      supplierId: big,
      invoiceNumber: "F-1",
      invoiceDate: ago(1),
      totalHt: "6000",
      totalVat: "1200",
      totalTtc: "7200",
      createdBy: A.ctx.userId,
    });
    await attest(cleaning, ago(7));
    const v = (await supplierVigilance(A.ctx, est, T))!;
    expect(v.rows.map((r) => [r.name, r.concerned, r.state])).toEqual([
      ["Grossiste Fictif", true, "manquante"],
      ["Nettoyage Fictif", false, "echue"],
    ]);
    // Aucun montant d'achats ne sort d'ici.
    expect(JSON.stringify(v)).not.toContain("6000");
    // Jamais demandée : montrée sur la page, pas rappelée.
    expect((await todos()).find((t) => t.key.startsWith("securite-vigilance"))).toMatchObject({
      title: "1 attestation de vigilance à redemander",
    });
    await attest(cleaning, T);
    expect((await handoversDue(A.ctx.organizationId, est, T, db)).vigilance).toEqual([]);
    // Prestataire archivé : il quitte le suivi.
    await db.update(schema.suppliers).set({ archivedAt: new Date() }).where(eq(schema.suppliers.id, big));
    expect((await supplierVigilance(A.ctx, est, T))!.rows.map((r) => r.name)).toEqual(["Nettoyage Fictif"]);
  });

  it("C06-147 : une attestation redemandée dans un autre établissement vaut aussi ici, et rien n'est rappelé sans les Achats", async () => {
    const guard = await supplier("Gardiennage Fictif");
    const [company] = await db
      .select()
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, A.ctx.organizationId));
    const other = (await createEstablishment(A.ctx, { companyId: company!.id, name: "Annexe" })).id;
    const due = async (id: string) => (await handoversDue(A.ctx.organizationId, id, T, db)).vigilance;
    await attest(guard, ago(7));
    expect(await due(est)).toHaveLength(1);
    // L'annexe n'a jamais suivi ce prestataire : rien ne lui est rappelé.
    expect(await due(other)).toEqual([]);
    const packs = (modulePacks: string[]) =>
      db.update(schema.organizations).set({ modulePacks }).where(eq(schema.organizations.id, A.ctx.organizationId));
    const [org] = await db
      .select({ modulePacks: schema.organizations.modulePacks })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    await packs(["haccp"]);
    expect(await due(est)).toEqual([]);
    await packs(org!.modulePacks);
    await addRegisterEntry(
      A.ctx,
      { establishmentId: other, kind: "vigilance", topic: "urssaf", supplierId: guard, performedOn: T },
      T,
    );
    expect(await due(est)).toEqual([]);
    const row = async (id: string) =>
      (await supplierVigilance(A.ctx, id, T))!.rows.find((r) => r.name === "Gardiennage Fictif");
    // Le prestataire reste suivi ici ; sa nouvelle attestation s'annule dans l'établissement qui l'a notée.
    expect(await row(est)).toMatchObject({ state: "a_jour", elsewhere: true, entryId: null });
    expect(await row(other)).toMatchObject({ state: "a_jour", elsewhere: false, entryId: expect.any(String) });
  });

  it("une attestation dépassée depuis plus de six mois n'est plus rappelée", async () => {
    await attest(await supplier("Ancien Prestataire Fictif"), ago(14));
    expect((await handoversDue(A.ctx.organizationId, est, T, db)).vigilance).toEqual([]);
  });
});

describe("équipements remis ensemble", () => {
  it("C06-189 : tout l'équipement d'une arrivée en une saisie, toutes les lignes ou aucune", async () => {
    const employeeId = (
      await createEmployee(A.ctx, { establishmentId: est, team: "salle", firstName: "Max", birthName: "Fictif" })
    ).id;
    const mine = async () => (await workGear(A.ctx, est, T)).filter((g) => g.employeeId === employeeId);
    const o = { establishmentId: est, employeeId, topic: "chaussures", performedOn: T, size: "41", nextDueOn: null };
    await expect(addHandover(A.ctx, o, ["tenue", "inconnu"], T)).rejects.toThrow(/Type inconnu/);
    await expect(addHandover(A.ctx, o, ["autre"], T)).rejects.toThrow(/à part/);
    await expect(addHandover(viewer(), o, ["tenue"], T)).rejects.toThrow(PermissionDeniedError);
    await expect(addHandover(B.ctx, o, ["tenue"], T)).rejects.toThrow();
    expect(await mine()).toEqual([]);
    const rows = await addHandover(A.ctx, o, ["tenue", "chaussures", "tablier"], T);
    // La taille reste sur les chaussures.
    expect(rows.map((r) => [r.topic, r.size])).toEqual([
      ["chaussures", "41"],
      ["tenue", null],
      ["tablier", null],
    ]);
  });
});

describe("équipement rendu", () => {
  it("C06-213 : le retour termine la ligne et son rappel, s'imprime, et s'annule", async () => {
    const employeeId = (
      await createEmployee(A.ctx, { establishmentId: est, team: "salle", firstName: "Lise", birthName: "Fictif" })
    ).id;
    const o = { establishmentId: est, kind: "epi" as const, employeeId, topic: "tenue" };
    const g = await addRegisterEntry(A.ctx, { ...o, performedOn: ago(6), nextDueOn: ago(1) }, T);
    const line = async () => (await workGear(A.ctx, est, T)).find((x) => x.id === g.id)!;
    const due = async () => (await handoversDue(A.ctx.organizationId, est, T, db)).gear;
    expect(await due()).toEqual([ago(1)]);
    await expect(markGearReturned(viewer(), g.id, T, T)).rejects.toThrow(PermissionDeniedError);
    await expect(markGearReturned(B.ctx, g.id, T, T)).rejects.toThrow(/introuvable/);
    await expect(markGearReturned(A.ctx, "pas-un-id", T, T)).rejects.toThrow(/introuvable/);
    await expect(markGearReturned(A.ctx, g.id, "", T)).rejects.toThrow(/incomplète/);
    await expect(markGearReturned(A.ctx, g.id, ago(-1), T)).rejects.toThrow(/futur/);
    await expect(markGearReturned(A.ctx, g.id, ago(7), T)).rejects.toThrow(/avant la remise/);
    expect((await line()).returnedOn).toBeNull();
    await markGearReturned(A.ctx, g.id, T, T);
    expect((await line()).returnedOn).toBe(T);
    expect(await due()).toEqual([]);
    const { text } = await extractText(await getDocumentProxy(await workGearPdf(A.ctx, est, T)), { mergePages: true });
    expect(text).toContain("Rendu le");
    await markGearReturned(A.ctx, g.id, null, T);
    expect((await line()).returnedOn).toBeNull();
    expect(await due()).toEqual([ago(1)]);
    await cancelRegisterEntry(A.ctx, g.id, "Mauvaise personne");
    await expect(markGearReturned(A.ctx, g.id, T, T)).rejects.toThrow(/annulée/);
  });
});

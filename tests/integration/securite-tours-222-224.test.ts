/** Audit 360°, chantier 06, tours 222 à 224 : résultat d'un rapport déposé. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { pdfText } from "@/lib/business-docs/date-detect";
import { renderPdf } from "@/lib/documents/pdf";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addDocumentDetailed } from "@/lib/services/finance/business-docs";
import { depositPiece } from "@/lib/services/administratif/administratif-documents";
import { readDeposit } from "@/lib/services/administratif/administratif-lecture";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre-pdf";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { noteReportResult } from "@/lib/services/compliance/registers-corrections";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const R = schema.registerEntries;
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, est: string;

const pdf = async (text: string, name = "rapport.pdf") => ({
  fileName: name,
  bytes: new Uint8Array(await renderPdf([{ kind: "para", text }], { title: "Rapport", author: "Société fictive" })),
});
const lines = (topic: string) =>
  db
    .select()
    .from(R)
    .where(and(eq(R.establishmentId, est), eq(R.topic, topic)))
    .orderBy(desc(R.performedOn));
const rework = async (topic: string) =>
  (await safetyRegister(A.ctx, est, T)).due.find((c) => c.topic === topic)?.rework ?? null;
const deposit = async (piece: string, issuedOn: string | null, result: string | null, text = piece + issuedOn) =>
  depositPiece(A.ctx, { establishmentId: est, piece, issuedOn, result }, await pdf(text));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rapports");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Rapports SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du Port" })).id;
});
afterAll(() => pool.end());

it("C06-423 : le résultat choisi au dépôt va au registre, et le défaut est rappelé", async () => {
  expect((await deposit("hotte", day(-3), "reserves")).noted).toBe("reserves");
  expect((await lines("hotte"))[0]).toMatchObject({ result: "reserves", source: "document" });
  expect(await rework("hotte")).toBeTruthy();
  // Sans résultat choisi, rien n'est inventé.
  expect((await deposit("ext", day(-3), null)).noted).toBeUndefined();
  expect((await lines("extincteurs"))[0]!.result).toBeNull();
  // Un résultat inconnu ne fait pas perdre le fichier : il reste à noter.
  expect((await deposit("elec", day(-3), "parfait")).noted).toBeNull();
  expect(await lines("electricite")).toHaveLength(1);
});

it("C06-423 : le contrôle déjà tapé ce jour-là reçoit le rapport et son résultat, sur une seule ligne", async () => {
  await addRegisterEntry(
    A.ctx,
    { establishmentId: est, kind: "controle", topic: "gaz", performedOn: day(-5), observations: "Flexible à suivre" },
    T,
  );
  expect((await deposit("gaz", day(-5), "non_conforme")).noted).toBe("non_conforme");
  const found = await lines("gaz");
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ result: "non_conforme", observations: "Flexible à suivre" });
});

it("C06-423 : la lecture propose les défauts, jamais « conforme »", async () => {
  const read = async (t: string) => (await readDeposit(A.ctx, await pdf(t))).result;
  expect(await read("Vérification annuelle des extincteurs. 2 anomalies constatées.")).toBe("reserves");
  expect(await read("Vérification annuelle des extincteurs. Installation conforme.")).toBeNull();
});

it("C06-422 : le registre imprimé dit qu'un résultat n'est pas noté", async () => {
  const text = (await pdfText(await safetyRegisterPdf(A.ctx, est, T))).replace(/\s+/g, " ");
  expect(text).toContain("Résultat non noté");
  expect(text).toContain("Avec réserves");
});

it("C06-424 : le résultat d'un rapport déjà rangé se note, se corrige, et laisse une trace", async () => {
  const [line] = await lines("extincteurs");
  const id = line!.id;
  expect(await noteReportResult(A.ctx, id, { result: "reserves", observations: "Un appareil à changer" })).toBe(true);
  expect(await rework("extincteurs")).toBeTruthy();
  expect(await noteReportResult(A.ctx, id, { result: "reserves", observations: "Un appareil à changer" })).toBe(false);
  expect(await noteReportResult(A.ctx, id, { result: "conforme", observations: "" })).toBe(true);
  expect((await lines("extincteurs"))[0]).toMatchObject({ result: "conforme", observations: null });
  expect(await rework("extincteurs")).toBeNull();
  const J = schema.auditLog;
  const trace = await db
    .select({ before: J.before, after: J.after })
    .from(J)
    .where(and(eq(J.entityId, id), eq(J.action, "register.complete")));
  expect(trace).toHaveLength(2);
});

it("C06-424 : refus d'un résultat vide, d'une ligne tapée, d'une ligne annulée et d'un autre compte", async () => {
  const id = (await lines("extincteurs"))[0]!.id;
  await expect(noteReportResult(A.ctx, id, { result: "" })).rejects.toThrow("Choisissez le résultat");
  await expect(noteReportResult(B.ctx, id, { result: "conforme" })).rejects.toThrow("introuvable");
  await expect(noteReportResult(A.ctx, "x", { result: "conforme" })).rejects.toThrow("introuvable");
  const typed = await addRegisterEntry(
    A.ctx,
    { establishmentId: est, kind: "controle", topic: "alarme", performedOn: day(-1) },
    T,
  );
  await expect(noteReportResult(A.ctx, typed.id, { result: "conforme" })).rejects.toThrow("Corriger");
  await db
    .update(R)
    .set({ cancelledAt: new Date(), cancelledBy: A.ctx.userId, cancelReason: "Essai" })
    .where(eq(R.id, id));
  await expect(noteReportResult(A.ctx, id, { result: "reserves" })).rejects.toThrow("annulée");
});

it("C06-431 : le résultat d'un contrôle rangé en document libre va aussi au registre", async () => {
  const add = async (category: "controle" | "autre", title: string) =>
    addDocumentDetailed(
      A.ctx,
      { establishmentId: est, category, title, sensitivity: "normal", issuedOn: day(-400), expiresOn: day(-35) },
      await pdf(`${title} ancien`),
      db,
    );
  const renew = async (id: string, text: string) =>
    depositPiece(
      A.ctx,
      { establishmentId: est, piece: `doc:${id}`, issuedOn: day(-2), result: "non_conforme" },
      await pdf(text),
    );
  expect((await renew((await add("controle", "Monte-charge")).id, "Monte-charge neuf")).noted).toBe("non_conforme");
  expect((await lines("autre"))[0]).toMatchObject({ title: "Monte-charge", result: "non_conforme" });
  // Un papier qui n'est pas un contrôle n'écrit rien.
  expect((await renew((await add("autre", "Bail")).id, "Bail neuf")).noted).toBeUndefined();
});

it("C06-429 : le résultat noté par une autre personne pendant la saisie est signalé", async () => {
  const id = (await lines("autre"))[0]!.id;
  const user = await db
    .insert(schema.users)
    .values({ email: "collegue@example.test", displayName: "Collègue Fictif", passwordHash: "x" } as never)
    .returning({ id: schema.users.id });
  const other = { ...A.ctx, userId: user[0]!.id };
  const form = new FormData();
  form.set("ouvertDepuis", "60000");
  const what = { entityType: "register_entry", entityId: id, action: "register.complete", label: "ce résultat" };
  // Son propre enregistrement, fait au dépôt, ne bloque pas.
  expect(await changedByOther(A.ctx, what, form)).toBeNull();
  await noteReportResult(other, id, { result: "reserves" });
  expect(await changedByOther(A.ctx, what, form)).toContain("Collègue Fictif a modifié ce résultat");
});

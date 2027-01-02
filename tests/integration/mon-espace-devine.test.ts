import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { saveMailSettings } from "@/lib/services/core/mail";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { cancelAbsenceRequest, requestAbsence } from "@/lib/services/team/employee-demandes";
import { readEmployeeFile, uploadMyFile, withdrawMyFile } from "@/lib/services/team/employee-fichiers";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { cancelMyAdvance, myAdvances, requestAdvance } from "@/lib/services/team/payroll-deductions";
import { requestSignature } from "@/lib/services/team/signatures";
import {
  mySignatures,
  refuseSignature,
  sendSignatureCode,
  signWithMySignature,
  signatureDocument,
  signatureView,
} from "@/lib/services/team/signatures-signataire";
import { createEmployee } from "@/lib/services/team/team";
import { tellMissingOut } from "@/lib/services/team/tell-missing-out";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Appli Planning, tour 256 : un salarié envoie l'identifiant, bien réel, d'un document ou d'une demande de sa collègue du
 * même restaurant. Rien ne se lit, rien ne bouge. Données fictives.
 */
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
const meta = { ip: "203.0.113.9", userAgent: "vitest" };
const day = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, autre: string, lou: string;
let louCtx: AccessContext, inesCtx: AccessContext;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Devine");
  const co = await createCompany(A.ctx, { legalName: "Devine SAS", legalForm: "SAS", siren: "123456782" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Devine Paris" })).id;
  autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Devine Lyon" })).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    representativeTitle: "Gérant",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
  });
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Devine", appPassword: "abcdabcdabcdabcd" },
    "https://altair.test",
  );
  const person = async (firstName: string) => {
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Exemple",
      lastName: "Exemple",
      email: `${firstName.toLowerCase()}@test.local`,
      birthDate: "1995-03-01",
      addressLine: "2 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    });
    const g = await grantEmployeeAccess(A.ctx, id);
    const s = await acceptInvite(g.token!, "Planning-Secret-2026", meta);
    return { id, ctx: (await loadAccessContext(s.userId, A.org.id))! };
  };
  const l = await person("Lou");
  lou = l.id;
  louCtx = l.ctx;
  inesCtx = (await person("Ines")).ctx;
});
afterAll(async () => {
  await pool.end();
});

describe("l'identifiant d'une collègue ne donne rien", () => {
  it("document déposé", async () => {
    await uploadMyFile(louCtx, { category: "autre", fileName: "titre.pdf", bytes: PDF });
    const F = schema.employeeFiles;
    const [f] = await db.select({ id: F.id }).from(F).where(eq(F.employeeId, lou));
    await expect(readEmployeeFile(inesCtx, f!.id)).rejects.toThrow("Fichier introuvable.");
    // La réponse ne dit pas qu'un document existe sous cet identifiant : la même que pour un numéro inventé.
    const dit = (id: string) => withdrawMyFile(inesCtx, id).then(String, (e: Error) => e.message);
    expect(await dit(f!.id)).toBe(await dit(randomUUID()));
    expect(await db.select({ id: F.id }).from(F).where(eq(F.employeeId, lou))).toHaveLength(1);
  });

  it("demande de congé et acompte", async () => {
    await requestAbsence(louCtx, { kind: "conge_paye", startDate: day(40), endDate: day(42) });
    const R = schema.absenceRequests;
    const [r] = await db.select().from(R).where(eq(R.employeeId, lou));
    await cancelAbsenceRequest(inesCtx, r!.id).catch(() => null);
    expect((await db.select().from(R).where(eq(R.id, r!.id)))[0]!.status).toBe("en_attente");
    await requestAdvance(louCtx, { month: day(0).slice(0, 7), amount: "50", note: "" });
    const [a] = await myAdvances(louCtx);
    await cancelMyAdvance(inesCtx, a!.id).catch(() => null);
    expect(await myAdvances(louCtx)).toHaveLength(1);
    expect(await myAdvances(inesCtx)).toEqual([]);
  });

  it("contrat à signer : ni lu, ni signé, ni refusé, aucun code envoyé", async () => {
    const C = schema.employeeContracts;
    const [c] = await db.select().from(C).where(eq(C.employeeId, lou));
    const { id } = await requestSignature(A.ctx, lou, "contrat", c!.id);
    const loc = { ctx: inesCtx, id };
    expect(await mySignatures(inesCtx)).toEqual([]);
    expect(await signatureView(loc, meta)).toBeNull();
    const gestes: (() => Promise<unknown>)[] = [
      () => signatureDocument(loc, meta),
      () => sendSignatureCode(loc, meta),
      () => signWithMySignature(inesCtx, id, meta),
      () => refuseSignature(loc, "Non", meta),
    ];
    for (const geste of gestes) await expect(geste()).rejects.toThrow("Document introuvable.");
    expect((await signatureView({ ctx: louCtx, id }, meta))?.status).toBe("en_attente");
  });

  it("départ oublié dit pour un restaurant où elle ne travaille pas", async () => {
    await expect(tellMissingOut(inesCtx, { establishmentId: autre, day: day(-1), time: "23:00" })).rejects.toThrow();
  });
});

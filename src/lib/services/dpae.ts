/**
 * DPAE en un clic (v0.134) : la déclaration est préparée depuis la fiche salarié et le contrat initial, sans ressaisie,
 * puis rangée dans le dossier du salarié ; l'accusé de réception déposé est classé dans le dossier et la DPAE passe
 * à « enregistrée ». Aucun envoi à l'URSSAF : le connecteur « API DPAE » n'est pas habilité (src/lib/integrations/dpae.ts).
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { open as openSecret } from "@/lib/auth/secret-box";
import { renderPdf } from "@/lib/documents/pdf";
import { DPAE_NOT_APPLICABLE, dpaeBlocking, dpaeDoc, dpaeMissing, type DpaeContract, type DpaePerson } from "@/lib/team/dpae";
import { dpaeTransportStatus, type DpaeTransportStatus } from "@/lib/integrations/dpae";
import { loadEmployer } from "./hr-documents";
import { recordDpae } from "./team";
import { uploadEmployeeFileDetailed } from "./employee-space";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export class DpaeError extends Error {}
const todayParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const day = (iso: string) => iso.split("-").reverse().join("/");

async function loadContract(ctx: AccessContext, contractId: string, dbx: DB) {
  if (!isUuid(contractId)) throw new DpaeError("Contrat introuvable.");
  const [c] = await dbx.select().from(schema.employeeContracts)
    .where(and(eq(schema.employeeContracts.id, contractId), eq(schema.employeeContracts.organizationId, ctx.organizationId)));
  if (!c) throw new DpaeError("Contrat introuvable.");
  const [e] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.id, c.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new DpaeError("Contrat introuvable.");
  await requireEstablishment(ctx, e.establishmentId, dbx);
  if (c.amendsId) throw new DpaeError("La DPAE se rattache au contrat initial, pas à un avenant.");
  return { c, e };
}

type Emp = typeof schema.employees.$inferSelect;
/** NIR : en clair seulement pour le document préparé ; ailleurs, on sait seulement s'il est renseigné. */
function personOf(e: Emp, nir: "clair" | "presence"): DpaePerson {
  let socialSecurity: string | null = null;
  if (e.socialSecurityEnc) {
    if (nir === "presence") socialSecurity = "renseigné";
    else try { socialSecurity = openSecret(e.socialSecurityEnc).replace(/^(\d)(\d{2})(\d{2})(\w{2})(\d{3})(\d{3})(\d{2})$/, "$1 $2 $3 $4 $5 $6 $7"); } catch { socialSecurity = null; }
  }
  return {
    gender: e.gender, firstName: e.firstName, lastName: e.lastName, birthName: e.birthName, birthDate: e.birthDate, birthPlace: e.birthPlace, birthCountry: e.birthCountry,
    birthDepartment: e.birthDepartment, nationality: e.nationality, address: [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
    workPermitType: null, workPermitNumber: null, workPermitExpiry: null, socialSecurity,
  };
}

export interface DpaeOverview {
  contractId: string;
  notApplicable: string | null;
  missing: string[];
  blocking: string[];
  transport: DpaeTransportStatus;
  prepared: { id: string; title: string; createdAt: Date } | null;
  receipt: { id: string; title: string; createdAt: Date } | null;
}

/** État de la DPAE d'un contrat initial : rubriques manquantes, document préparé, accusé rangé. Lecture seule. */
export async function dpaeOverview(ctx: AccessContext, contractId: string, dbx: DB = defaultDb): Promise<DpaeOverview> {
  assertPermission(ctx, "team.view");
  const { c, e } = await loadContract(ctx, contractId, dbx);
  const { employer } = await loadEmployer(ctx, e.establishmentId, dbx);
  const missing = dpaeMissing(employer, personOf(e, "presence"), c as DpaeContract);
  const F = schema.employeeFiles;
  const files = await dbx.select({ id: F.id, title: F.title, category: F.category, createdAt: F.createdAt }).from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.employeeId, e.id), inArray(F.category, ["dpae", "dpae_preparee"]))).orderBy(desc(F.createdAt));
  const pick = (cat: string) => files.find((f) => f.category === cat) ?? null;
  const strip = (f: (typeof files)[number] | null) => (f ? { id: f.id, title: f.title, createdAt: f.createdAt } : null);
  return { contractId: c.id, notApplicable: DPAE_NOT_APPLICABLE[c.kind] ?? null, missing, blocking: dpaeBlocking(missing), transport: dpaeTransportStatus(), prepared: strip(pick("dpae_preparee")), receipt: strip(pick("dpae")) };
}

/**
 * « Déclarer la DPAE » : complète l'heure d'embauche si elle est fournie, prépare la déclaration (PDF) depuis la fiche
 * et le contrat, et la range dans le dossier du salarié (catégorie « DPAE préparée », non visible du salarié).
 * Rien n'est transmis à l'URSSAF.
 */
export async function declareDpae(ctx: AccessContext, contractId: string, input: { hireTime?: string | null } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  let { c, e } = await loadContract(ctx, contractId, dbx);
  if (DPAE_NOT_APPLICABLE[c.kind]) throw new DpaeError(DPAE_NOT_APPLICABLE[c.kind]);
  const hireTime = input.hireTime?.trim() || null;
  if (hireTime && hireTime !== c.hireTime) {
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(hireTime)) throw new DpaeError("Heure d'embauche invalide (HH:MM).");
    const before = c.hireTime;
    [c] = await dbx.transaction(async (tx) => {
      const rows = await tx.update(schema.employeeContracts).set({ hireTime, updatedAt: new Date() })
        .where(and(eq(schema.employeeContracts.id, c.id), eq(schema.employeeContracts.organizationId, ctx.organizationId))).returning();
      await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "contract.hire_time", entityType: "employee_contract", entityId: c.id, before: { hireTime: before }, after: { hireTime } });
      return rows;
    }) as [typeof c];
  }
  const { employer } = await loadEmployer(ctx, e.establishmentId, dbx);
  const person = personOf(e, "clair");
  const blocking = dpaeBlocking(dpaeMissing(employer, person, c as DpaeContract));
  if (blocking.length) throw new DpaeError(`Informations manquantes : ${blocking.join(" ; ")}.`);
  const transport = dpaeTransportStatus();
  const bytes = await renderPdf(dpaeDoc(employer, person, c as DpaeContract, new Date()), {
    title: `DPAE · ${e.firstName} ${e.lastName}`, author: employer.companyName, footer: `${employer.companyName} · DPAE préparée par ALTAIR · ${e.firstName} ${e.lastName}`,
  });
  const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const file = await uploadEmployeeFileDetailed(ctx, e.id, {
    category: "dpae_preparee", title: `DPAE prête à déposer · embauche le ${day(c.startDate)}`, fileName: `dpae-${slug(`${e.firstName}-${e.lastName}`)}-${c.startDate}.pdf`,
    bytes, visibleToEmployee: false,
  }, dbx);
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "dpae.prepare", entityType: "employee_contract", entityId: c.id,
    after: { fileId: file.id, mode: transport.mode, sentToUrssaf: false } });
  return { fileId: file.id, transport };
}

/**
 * Range l'accusé de réception de la DPAE dans le dossier du salarié (catégorie « DPAE ») et enregistre la DPAE
 * sur le contrat initial (date de l'accusé, aujourd'hui par défaut ; n° facultatif).
 */
export async function attachDpaeReceipt(ctx: AccessContext, contractId: string, input: { fileName: string; bytes: Uint8Array; declaredOn?: string | null; reference?: string | null }, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const { c, e } = await loadContract(ctx, contractId, dbx);
  if (DPAE_NOT_APPLICABLE[c.kind]) throw new DpaeError(DPAE_NOT_APPLICABLE[c.kind]);
  const declaredOn = input.declaredOn?.trim() || todayParis();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(declaredOn) || declaredOn > todayParis()) throw new DpaeError("Date de l'accusé invalide (passée ou du jour).");
  const file = await uploadEmployeeFileDetailed(ctx, e.id, {
    category: "dpae", title: `Accusé de réception DPAE · embauche le ${day(c.startDate)}`, fileName: input.fileName, bytes: input.bytes, visibleToEmployee: true,
  }, dbx);
  await recordDpae(ctx, c.id, { status: "enregistree", declaredOn, reference: input.reference ?? c.dpaeReference, note: c.dpaeNote }, dbx);
  return { fileId: file.id, duplicate: file.duplicate };
}

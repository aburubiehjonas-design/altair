/**
 * Documents RH générés (lot 4, étape 4) : contrat, avenant, attestation employeur, certificat de travail.
 * Générés à la demande depuis la fiche salarié, sans saisie supplémentaire ; génération tracée dans l'audit.
 */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { open as openSecret } from "@/lib/auth/secret-box";
import { D } from "@/lib/finance";
import { WARNING_KINDS, advanceRequestDoc, cdiDoc, extraDoc, hoursAmendmentDoc, titleAmendmentDoc, trialEndDoc, trialRenewalDoc, warningDoc, workAttestationDoc } from "@/lib/team/templates";
import { categoryLabel, contractChains } from "@/lib/team/hr";
import { HR_DOC_INPUTS, HR_DOC_LABELS, NOT_GENERATED, amendmentDoc, attestationDoc, certificateDoc, contractDoc, missingFor, type ContractData, type Employer, type HrDocKind, type Person } from "@/lib/team/documents";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export class HrDocumentError extends Error {}
const todayParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;

export async function getEmployer(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  return loadEmployer(ctx, establishmentId, dbx);
}

async function loadEmployer(ctx: AccessContext, establishmentId: string, dbx: DB) {
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx.select({ e: schema.establishments, c: schema.companies }).from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)));
  if (!r) throw new HrDocumentError("Établissement introuvable.");
  const h = r.c.hrSettings ?? {};
  const address = [r.e.addressLine, [r.e.postalCode, r.e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
  const employer: Employer = {
    companyName: r.c.legalName, legalForm: r.c.legalForm, siren: r.c.siren, siret: r.e.siret, apeCode: r.e.apeCode, establishmentName: r.e.name, address, city: r.e.city,
    representativeName: h.representativeName ?? null, representativeTitle: h.representativeTitle ?? null, representativeCivility: h.representativeCivility ?? null,
    rcsCity: h.rcsCity ?? null, urssafNumber: h.urssafNumber ?? null, mobilityArea: h.mobilityArea ?? null, urssaf: h.urssaf ?? null, pensionFund: h.pensionFund ?? null,
    healthInsurer: h.healthInsurer ?? null, welfareFund: h.welfareFund ?? null, occupationalHealth: h.occupationalHealth ?? null,
  };
  return { employer, establishment: r.e, company: r.c };
}

const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
export const employerSchema = z.object({
  representativeName: opt(120), representativeTitle: opt(80), urssaf: opt(80),
  representativeCivility: z.enum(["Monsieur", "Madame", ""]).optional().nullable().transform((v) => v || null), rcsCity: opt(60), urssafNumber: opt(40), mobilityArea: opt(200), pensionFund: opt(120), healthInsurer: opt(120), welfareFund: opt(120), occupationalHealth: opt(160),
  siret: z.string().optional().nullable().transform((v) => (v ? v.replace(/\s/g, "") : null)).refine((v) => v === null || /^\d{14}$/.test(v), "SIRET : 14 chiffres"),
  apeCode: z.string().optional().nullable().transform((v) => (v ? v.replace(/[\s.]/g, "").toUpperCase() : null)).refine((v) => v === null || /^\d{4}[A-Z]$/.test(v), "Code APE : 4 chiffres et une lettre (ex. 5610A)"),
  addressLine: opt(160), postalCode: opt(10), city: opt(80),
});

/** Mentions employeur : représentant et caisses (société), SIRET, APE et adresse (établissement). */
export async function updateEmployer(ctx: AccessContext, establishmentId: string, input: z.input<typeof employerSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const { establishment, company } = await getEmployer(ctx, establishmentId, dbx);
  const v = employerSchema.parse(input);
  const { siret, apeCode, addressLine, postalCode, city, ...hr } = v;
  const hrSettings = Object.fromEntries(Object.entries(hr).filter(([, x]) => x !== null)) as NonNullable<typeof company.hrSettings>;
  await dbx.transaction(async (tx) => {
    await tx.update(schema.companies).set({ hrSettings }).where(eq(schema.companies.id, company.id));
    await tx.update(schema.establishments).set({ siret, apeCode, addressLine, postalCode, city }).where(eq(schema.establishments.id, establishment.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "employer.update", entityType: "establishment", entityId: establishment.id,
      before: { hrSettings: company.hrSettings, siret: establishment.siret, apeCode: establishment.apeCode }, after: v });
  });
}

async function load(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!isUuid(employeeId)) throw new HrDocumentError("Salarié introuvable.");
  const [e] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new HrDocumentError("Salarié introuvable.");
  const { employer } = await loadEmployer(ctx, e.establishmentId, dbx);
  const contracts = await dbx.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, e.id));
  const person: Person = {
    gender: e.gender, firstName: e.firstName, lastName: e.lastName, birthName: e.birthName, birthDate: e.birthDate, birthPlace: e.birthPlace, birthCountry: e.birthCountry,
    nationality: e.nationality, address: [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
    workPermitType: e.workPermitType, workPermitNumber: e.workPermitNumber, workPermitExpiry: e.workPermitExpiry,
  };
  return { e, employer, person, contracts, chains: contractChains(contracts) };
}

/** NIR en clair pour les documents contractuels (jamais affiché ailleurs sans team.sensitive). */
function withNir(person: Person, enc: string | null): Person {
  if (!enc) return person;
  try { return { ...person, socialSecurity: openSecret(enc).replace(/^(\d)(\d{2})(\d{2})(\w{2})(\d{3})(\d{3})(\d{2})$/, "$1 $2 $3 $4 $5 $6 $7") }; } catch { return person; }
}

export interface AvailableDoc { kind: HrDocKind; contractId: string | null; label: string; detail: string; missing: string[]; blocked: string | null; needsInput?: boolean }

/** Documents proposés sur la fiche : un contrat par embauche, un avenant par version modifiée, attestation, certificat si sorti. */
export async function availableDocuments(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb): Promise<AvailableDoc[]> {
  assertPermission(ctx, "team.view");
  const { employer, person, chains } = await load(ctx, employeeId, dbx);
  const out: AvailableDoc[] = [];
  const t = todayParis();
  for (const { root, versions } of chains) {
    out.push({ kind: "contrat", contractId: root.id, label: HR_DOC_LABELS.contrat, detail: `${root.kind.toUpperCase()} du ${root.startDate.split("-").reverse().join("/")}`, missing: missingFor("contrat", employer, person, root), blocked: NOT_GENERATED[root.kind] ?? null });
    versions.slice(1).forEach((v, i) => out.push({ kind: "avenant", contractId: v.id, label: `${HR_DOC_LABELS.avenant} n° ${i + 1}`, detail: `effet au ${v.startDate.split("-").reverse().join("/")}`, missing: missingFor("avenant", employer, person, v), blocked: NOT_GENERATED[root.kind] ?? null }));
  }
  if (chains.length) {
    out.push({ kind: "attestation", contractId: null, label: HR_DOC_LABELS.attestation, detail: "datée du jour", missing: missingFor("attestation", employer, person, null), blocked: null });
    const last = chains[0]!;
    const end = last.versions[last.versions.length - 1]!.endDate;
    if (end && end <= t) out.push({ kind: "certificat", contractId: last.root.id, label: HR_DOC_LABELS.certificat, detail: `sortie le ${end.split("-").reverse().join("/")}`, missing: missingFor("certificat", employer, person, null), blocked: null });
    const current = last.versions.find((v) => v.startDate <= t && (!v.endDate || v.endDate >= t));
    const base = missingFor("attestation", employer, person, null);
    if (current) {
      const trialEnd = last.root.trialEndDate;
      if (trialEnd && trialEnd >= t) {
        out.push({ kind: "renouvellement_essai", contractId: last.root.id, label: HR_DOC_LABELS.renouvellement_essai, detail: `essai jusqu'au ${trialEnd.split("-").reverse().join("/")}`, missing: base, blocked: null });
        out.push({ kind: "fin_essai", contractId: last.root.id, label: HR_DOC_LABELS.fin_essai, detail: "date de fin à choisir", missing: base, blocked: null, needsInput: true });
      }
      out.push({ kind: "avertissement", contractId: null, label: HR_DOC_LABELS.avertissement, detail: "retard, vol ou autre manquement", missing: base, blocked: null, needsInput: true });
      out.push({ kind: "acompte", contractId: null, label: HR_DOC_LABELS.acompte, detail: "montant et mois", missing: base, blocked: null, needsInput: true });
    }
  }
  return out;
}

const toData = (c: typeof schema.employeeContracts.$inferSelect): ContractData => c;

/** Saisies des documents qui en demandent (avertissement, fin d'essai, acompte) et durée de vacation d'un extra. */
export interface DocOptions { warningKind?: string; rank?: string; date?: string; detail?: string; endDate?: string; amount?: string; month?: string; vacationHours?: string }

export async function generateHrDocument(ctx: AccessContext, employeeId: string, kind: HrDocKind, contractId: string | null, dbx: DB = defaultDb, options: DocOptions = {}) {
  assertPermission(ctx, "team.manage");
  return generate(ctx, employeeId, kind, contractId, dbx, options);
}

/**
 * Espace salarié : le salarié télécharge lui-même son attestation employeur (et son certificat de travail après son départ).
 * Le contrat et les avenants lui sont remis signés par la direction (fichiers de sa fiche).
 */
export async function generateOwnDocument(ctx: AccessContext, kind: "attestation" | "certificat" | "acompte", dbx: DB = defaultDb, options: DocOptions = {}) {
  assertPermission(ctx, "self.view");
  const [me] = await dbx.select({ id: schema.employees.id }).from(schema.employees)
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.userId, ctx.userId))).orderBy(desc(schema.employees.createdAt)).limit(1);
  if (!me) throw new HrDocumentError("Votre compte n'est relié à aucune fiche salarié.");
  let contractId: string | null = null;
  if (kind === "certificat") {
    const { chains } = await load(ctx, me.id, dbx);
    contractId = chains[0]?.root.id ?? null;
  }
  return generate(ctx, me.id, kind, contractId, dbx, options);
}

const isoDay = /^\d{4}-\d{2}-\d{2}$/;

async function generate(ctx: AccessContext, employeeId: string, kind: HrDocKind, contractId: string | null, dbx: DB, options: DocOptions = {}) {
  const loaded = await load(ctx, employeeId, dbx);
  const { e, employer, chains } = loaded;
  const person = kind === "contrat" || kind === "avenant" ? withNir(loaded.person, e.socialSecurityEnc) : loaded.person;
  const t = todayParis();
  const now = new Date();
  let blocks: Block[];
  if (HR_DOC_INPUTS[kind] || kind === "renouvellement_essai") {
    const missing = missingFor("attestation", employer, person, null);
    if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
    const chain = chains[0];
    if (!chain) throw new HrDocumentError("Aucun contrat pour ce salarié.");
    const current = chain.versions.find((v) => v.startDate <= t && (!v.endDate || v.endDate >= t)) ?? chain.versions[chain.versions.length - 1]!;
    if (kind === "avertissement") {
      const wk = WARNING_KINDS.find((w) => w.code === options.warningKind)?.code ?? "retard";
      const rank = options.rank === "2" ? 2 : options.rank === "3" ? 3 : 1;
      if (!options.date || !isoDay.test(options.date) || options.date > t) throw new HrDocumentError("Date des faits obligatoire (passée ou du jour).");
      const detail = (options.detail ?? "").trim().slice(0, 1500);
      if (wk !== "retard" && detail.length < 10) throw new HrDocumentError("Décrivez précisément les faits constatés.");
      blocks = warningDoc(employer, person, { kind: wk, rank, date: options.date, detail }, now);
    } else if (kind === "fin_essai" || kind === "renouvellement_essai") {
      const root = chain.root;
      if (!root.trialEndDate) throw new HrDocumentError("Le contrat ne prévoit pas de période d'essai.");
      if (root.trialEndDate < t) throw new HrDocumentError("La période d'essai est déjà terminée.");
      if (kind === "fin_essai") {
        if (!options.endDate || !isoDay.test(options.endDate) || options.endDate < t || options.endDate > root.trialEndDate) throw new HrDocumentError("Date de fin : entre aujourd'hui et la fin de la période d'essai.");
        blocks = trialEndDoc(employer, person, toData(root), options.endDate, now);
      } else blocks = trialRenewalDoc(employer, person, toData(root), now);
    } else {
      const amount = options.amount ? options.amount.replace(/[\s€]/g, "").replace(",", ".") : "";
      if (amount && !/^\d{1,6}(\.\d{1,2})?$/.test(amount)) throw new HrDocumentError("Montant invalide.");
      const month = options.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(options.month) ? options.month : null;
      blocks = advanceRequestDoc(employer, person, { position: current.position, hiredOn: chain.root.startDate, amount: amount ? new D(amount) : null, month }, now);
    }
  } else
  if (kind === "contrat" || kind === "avenant" || kind === "certificat") {
    const chain = chains.find((ch) => ch.versions.some((v) => v.id === contractId));
    if (!chain) throw new HrDocumentError("Contrat introuvable.");
    if (NOT_GENERATED[chain.root.kind] && kind !== "certificat") throw new HrDocumentError(NOT_GENERATED[chain.root.kind]!);
    const target = chain.versions.find((v) => v.id === contractId)!;
    const missing = missingFor(kind, employer, person, target);
    if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
    const extras = { team: e.team, mobilityArea: employer.mobilityArea };
    if (kind === "contrat") blocks = chain.root.kind === "cdi" ? cdiDoc(employer, person, toData(chain.root), extras, now)
      : chain.root.kind === "extra" ? extraDoc(employer, person, toData(chain.root), { ...extras, vacationHours: options.vacationHours }, now)
      : contractDoc(employer, person, toData(chain.root));
    else if (kind === "avenant") {
      const i = chain.versions.findIndex((v) => v.id === contractId);
      if (i < 1) throw new HrDocumentError("Ce contrat n'est pas un avenant.");
      const prev = toData(chain.versions[i - 1]!), next = toData(target);
      const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");
      const payOrHours = !same(prev.weeklyHours, next.weeklyHours) || !same(prev.hourlyRateGross, next.hourlyRateGross) || !same(prev.monthlyGross, next.monthlyGross);
      const otherTerms = !same(prev.kind, next.kind) || !same(prev.level, next.level) || !same(prev.step, next.step) || !same(prev.category, next.category) || !same(prev.mealBenefit, next.mealBenefit) || (next.kind !== "cdi" && !same(prev.endDate, next.endDate));
      blocks = !otherTerms && payOrHours && prev.position === next.position ? hoursAmendmentDoc(employer, person, toData(chain.root), prev, next, now)
        : !otherTerms && !payOrHours && prev.position !== next.position ? titleAmendmentDoc(employer, person, toData(chain.root), prev, next, now)
        : amendmentDoc(employer, person, toData(chain.root), prev, next, i);
    } else {
      const last = chain.versions[chain.versions.length - 1]!;
      if (!last.endDate || last.endDate > t) throw new HrDocumentError("Le certificat de travail se remet à la fin du contrat.");
      blocks = certificateDoc(employer, person, chain.versions.map((v) => ({ from: v.startDate, to: v.endDate ?? last.endDate!, position: v.position, classification: `${v.level ? `niveau ${v.level}${v.step ? ` échelon ${v.step}` : ""}, ` : ""}${categoryLabel(v.category).toLowerCase()}` })), last.endDate, t, last.endReason !== "faute_lourde");
    }
  } else {
    const missing = missingFor("attestation", employer, person, null);
    if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
    const chain = chains[0];
    if (!chain) throw new HrDocumentError("Aucun contrat : impossible d'attester l'emploi.");
    const last = chain.versions[chain.versions.length - 1]!;
    blocks = workAttestationDoc(employer, person, { hiredOn: chain.root.startDate, position: last.position, trialEndDate: chain.root.trialEndDate, endDate: last.endDate }, t, now);
  }
  const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const fileName = `${slug(HR_DOC_LABELS[kind])}-${slug(`${e.firstName}-${e.lastName}`)}-${t}.pdf`;
  const bytes = await renderPdf(blocks, { title: `${HR_DOC_LABELS[kind]} · ${e.firstName} ${e.lastName}`, author: employer.companyName, footer: `${employer.companyName} · ${HR_DOC_LABELS[kind]} · ${e.firstName} ${e.lastName}` });
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "document.generate", entityType: "employee", entityId: e.id, after: { kind, contractId, fileName, ...(kind === "avertissement" ? { warningKind: options.warningKind, rank: options.rank, date: options.date } : {}) } });
  return { bytes, fileName, info: { title: `${HR_DOC_LABELS[kind]} · ${e.firstName} ${e.lastName}`, companyName: employer.companyName, representative: employer.representativeName || employer.companyName, establishmentId: e.establishmentId, email: e.email, firstName: e.firstName, lastName: e.lastName } };
}

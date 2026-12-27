/**
 * Navigo et transports (audit RH du 20/12, §16 à §18 et §33) : titres de transport des salariés, justificatifs, vérification,
 * demandes ciblées et montant de la paie. Le calcul est pur (`src/lib/team/transport.ts`) ; ce service lit et écrit la base.
 *
 * Droits : lire le tableau = team.view (montants seulement avec team.sensitive) ; ajouter, vérifier, supprimer, relancer =
 * team.manage. Le salarié dépose son propre justificatif depuis son espace. Chaque écriture est tracée (writeAudit).
 * « Transmis » et « À régulariser » viennent de la dernière fin de mois envoyée (payroll_month_closings) : une validation
 * faite après l'envoi ne réécrit rien, elle apparaît comme une correction à transmettre.
 */
import { chacun } from "@/lib/ops/chacun";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { establishmentStaff } from "@/lib/services/team/employee-homes";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { sealFileData } from "@/lib/team/file-crypt";
import { MAX_FILE_BYTES, sniffMime } from "@/lib/services/team/employee-commun";
import {
  PASS_KIND_CODES,
  TRANSPORT_STATUSES,
  employeeMonthState,
  holderMatches,
  monthAmount,
  monthFirst,
  monthLast,
  monthName,
  monthTouched,
  passKindLabel,
  payrollText,
  validatePassInput,
  type EmployeeMonthState,
  type PassReview,
  type TransportPass,
  type TransportStatus,
  sentState,
} from "@/lib/team/transport";
import { toDecimal } from "@/lib/finance";
import { contractKindLabel } from "@/lib/team/hr";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";

export class TransportError extends DomainError {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
const P = schema.employeeTransportPasses;
const R = schema.employeeTransportRequests;

type PassRow = typeof P.$inferSelect;
const toPass = (r: PassRow, hash?: string | null): TransportPass => ({
  id: r.id,
  employeeId: r.employeeId,
  kind: r.kind,
  amount: r.amount,
  coverStart: r.coverStart,
  coverEnd: r.coverEnd,
  employerRatePct: r.employerRatePct,
  review: r.review as PassReview,
  fileHash: hash ?? null,
});

/**
 * Empreintes des justificatifs déposés. Tableau, paie et espace du salarié écartent le même fichier déposé deux fois : la paie
 * lisait les titres sans l'empreinte et remboursait ce que le tableau écartait (C02-185).
 */
async function passFileHashes(organizationId: string, employeeIds: string[], dbx: DB) {
  const F = schema.employeeFiles;
  const files = await dbx
    .select({ id: F.id, sha256: F.sha256 })
    .from(F)
    .where(and(eq(F.organizationId, organizationId), inArray(F.employeeId, employeeIds), eq(F.category, "transport")));
  const hashOf = new Map(files.map((f) => [f.id, f.sha256]));
  return (p: PassRow) => toPass(p, p.fileId ? hashOf.get(p.fileId) : null);
}

/** Minutes hebdomadaires du contrat (« 24.00 » → 1 440), null si inconnues (extra). */
export function weekMinutes(weeklyHours: string | null): number | null {
  if (!weeklyHours) return null;
  const m = toDecimal(weeklyHours, "heures").times(60).toDecimalPlaces(0);
  return m.isZero() ? null : Number(m.toString());
}

export const passInput = z.object({
  kind: z.enum(PASS_KIND_CODES),
  operator: z.string().trim().max(80).optional().nullable(),
  amount: z
    .string()
    .trim()
    .transform((v) => typedNumber(v, ""))
    .pipe(z.string().regex(/^\d{1,5}(\.\d{1,2})?$/, "Prix illisible (ex. 14,50).")),
  coverStart: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de début incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date de début incomplète : choisissez le jour, le mois et l'année."),
  coverEnd: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de fin incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date de fin incomplète : choisissez le jour, le mois et l'année."),
  employerRatePct: z
    .string()
    .trim()
    .default("50")
    .transform((v) => v.replace(",", ".").replace("%", "").trim() || "50"),
});
export type PassInput = z.input<typeof passInput>;

function parsePass(input: PassInput) {
  const d = passInput.safeParse(input);
  if (!d.success) throw new TransportError(d.error.issues[0]?.message ?? "Saisie invalide.");
  const errors = validatePassInput(d.data);
  if (errors.length) throw new TransportError(errors[0]!);
  return d.data;
}

async function loadEmployee(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!UUID.test(employeeId)) throw new TransportError("Salarié introuvable.");
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new TransportError("Salarié introuvable.");
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

async function storeFile(
  tx: DB,
  ctx: AccessContext,
  employeeId: string,
  file: { fileName: string; bytes: Uint8Array },
  title: string,
) {
  if (!file.bytes.length) throw new TransportError("Fichier vide.");
  if (file.bytes.length > MAX_FILE_BYTES) throw new TransportError("Fichier trop lourd : 5 Mo au maximum.");
  const mime = sniffMime(file.bytes);
  if (!mime) throw new TransportError("Format accepté : PDF ou photo (JPEG, PNG, WebP).");
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const F = schema.employeeFiles;
  const [dup] = await tx
    .select({ id: F.id })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.sha256, sha256)))
    .orderBy(asc(F.createdAt))
    .limit(1);
  const [row] = await tx
    .insert(F)
    .values({
      organizationId: ctx.organizationId,
      employeeId,
      category: "transport",
      title: title.slice(0, 120),
      period: null,
      fileName: file.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "justificatif",
      mime,
      size: file.bytes.length,
      data: sealFileData(file.bytes),
      sha256,
      duplicateOfId: dup?.id ?? null,
      visibleToEmployee: true,
      uploadedBy: ctx.userId,
    })
    .returning({ id: F.id });
  return { id: row!.id, sha256, duplicateOf: dup?.id ?? null };
}

/* ------------------------------------------------------------------ Tableau de l'établissement */

export interface BoardRow {
  employeeId: string;
  name: string;
  team: string;
  contract: string;
  status: TransportStatus;
  statusLabel: string;
  issues: string[];
  needsUpload: boolean;
  coveredUntil: string | null;
  passes: {
    id: string;
    kind: string;
    label: string;
    coverStart: string;
    coverEnd: string;
    review: PassReview;
    refusalReason: string | null;
    amount: string | null;
    rate: string | null;
    fileId: string | null;
    source: string;
    holderOk: boolean | null;
  }[];
  /** Montant à mettre sur la paie du mois (null sans team.sensitive). */
  payroll: string | null;
  payrollDetail: string | null;
  lastRequest: { month: string; sentAt: Date; answer: string | null } | null;
}

/**
 * Tous les salariés actifs de l'établissement pour le mois, avec l'état de leur dossier transport. Les salariés prêtés
 * par un autre établissement restent sur leur établissement d'origine (un seul remboursement, R3261-10).
 */
export async function transportBoard(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH.test(month)) throw new TransportError("Mois invalide.");
  const sensitive = hasPermission(ctx, "team.sensitive");
  const first = monthFirst(month),
    last = monthLast(month);
  const K = schema.employeeContracts;
  // Après une mutation, un mois passé reste au restaurant de l'époque, comme dans l'export de paie (C02-186).
  const { employees, homeAt } = await establishmentStaff(ctx.organizationId, establishmentId, dbx);
  const staff = employees.filter((e) => homeAt(e, last) === establishmentId);
  const ids = staff.map((s) => s.id);
  if (!ids.length) return { month, sensitive, rows: [] as BoardRow[], totals: emptyTotals(), sent: false };
  const [contracts, passes, requests, asPass, closing] = await Promise.all([
    dbx
      .select({
        employeeId: K.employeeId,
        kind: K.kind,
        weeklyHours: K.weeklyHours,
        startDate: K.startDate,
        endDate: K.endDate,
      })
      .from(K)
      .where(and(eq(K.organizationId, ctx.organizationId), inArray(K.employeeId, ids), lte(K.startDate, last)))
      .orderBy(asc(K.startDate)),
    dbx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.employeeId, ids)))
      .orderBy(asc(P.coverStart), asc(P.createdAt)),
    dbx
      .select()
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.employeeId, ids)))
      .orderBy(desc(R.sentAt)),
    passFileHashes(ctx.organizationId, ids, dbx),
    dbx
      .select({ snapshot: schema.payrollMonthClosings.snapshot })
      .from(schema.payrollMonthClosings)
      .where(
        and(
          eq(schema.payrollMonthClosings.organizationId, ctx.organizationId),
          eq(schema.payrollMonthClosings.establishmentId, establishmentId),
          eq(schema.payrollMonthClosings.month, month),
        ),
      )
      .orderBy(desc(schema.payrollMonthClosings.version))
      .limit(1),
  ]);
  const sentRows = closing[0]
    ? new Map(
        (closing[0].snapshot as { employeeId: string; values: Record<string, string> }[]).map((r) => [
          r.employeeId,
          r.values.transport ?? "",
        ]),
      )
    : null;

  const rows: BoardRow[] = [];
  for (const s of staff) {
    const own = contracts.filter((c) => c.employeeId === s.id);
    const current = own.filter((c) => c.startDate <= last && (!c.endDate || c.endDate >= first)).at(-1) ?? null;
    if (!current) continue;
    const mine = passes.filter((p) => p.employeeId === s.id);
    const tp = mine.map(asPass);
    const myRequests = requests.filter((r) => r.employeeId === s.id);
    const optOut = myRequests.find(
      (r) => r.answer === "sans_abonnement" && !mine.some((p) => p.createdAt > (r.answeredAt ?? r.sentAt)),
    );
    const state: EmployeeMonthState = employeeMonthState({
      passes: tp,
      month,
      today,
      active: true,
      optedOutFrom: optOut ? monthFirst(optOut.month) : null,
    });
    const amount = monthAmount(tp, month, weekMinutes(current.weeklyHours));
    const text = payrollText(amount, tp);
    let status: TransportStatus = state.status;
    if (sentRows && (status === "valide" || status === "expire_bientot" || status === "non_concerne")) {
      const sent = sentRows.get(s.id) ?? "";
      const st = sentState(sent, text);
      if (st) status = st;
    }
    const name = `${s.firstName} ${s.lastName || s.birthName || ""}`.trim();
    const issues = [...state.issues];
    if (status === "a_regulariser") issues.push("Changé après l'envoi à la comptable");
    rows.push({
      employeeId: s.id,
      name,
      team: s.team,
      contract: `${contractKindLabel(current.kind)}${current.weeklyHours ? ` ${current.weeklyHours.replace(/\.00$/, "").replace(".", ",")} h` : ""}`,
      status,
      statusLabel: TRANSPORT_STATUSES[status].label,
      issues,
      needsUpload: state.needsUpload,
      coveredUntil: state.coveredUntil,
      passes: mine.map((p) => ({
        id: p.id,
        kind: p.kind,
        label: passKindLabel(p.kind),
        coverStart: p.coverStart,
        coverEnd: p.coverEnd,
        review: p.review as PassReview,
        refusalReason: p.refusalReason,
        amount: sensitive ? p.amount : null,
        rate: sensitive ? p.employerRatePct : null,
        fileId: p.fileId,
        source: p.source,
        holderOk: null,
      })),
      payroll: sensitive ? amount.employer.toFixed() : null,
      payrollDetail: sensitive ? text || null : null,
      lastRequest: myRequests[0]
        ? { month: myRequests[0].month, sentAt: myRequests[0].sentAt, answer: myRequests[0].answer }
        : null,
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const totals = emptyTotals();
  for (const r of rows) totals[r.status]++;
  const sum = sensitive
    ? rows.reduce((t, r) => t.plus(toDecimal(r.payroll ?? "0", "montant")), toDecimal("0", "montant")).toFixed(2)
    : null;
  return { month, sensitive, rows, totals, payrollTotal: sum, sent: Boolean(closing[0]) };
}

function emptyTotals(): Record<TransportStatus, number> {
  return Object.fromEntries(Object.keys(TRANSPORT_STATUSES).map((k) => [k, 0])) as Record<TransportStatus, number>;
}

/** Ce qui demande une action (filtre « seulement ceux qui demandent une action »). */
export const needsAction = (s: TransportStatus) =>
  s === "a_verifier" || s === "manquant" || s === "expire" || s === "expire_bientot" || s === "a_regulariser";

/* ------------------------------------------------------------------ Direction : ajouter, vérifier, supprimer */

/**
 * Ajoute un abonnement depuis la direction. Avec un justificatif vu par la personne habilitée, il peut être enregistré
 * directement « vérifié » (`verified`) ; sinon il reste « à vérifier ».
 */
export async function addPass(
  ctx: AccessContext,
  employeeId: string,
  input: PassInput & { verified?: boolean },
  file: { fileName: string; bytes: Uint8Array } | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const d = parsePass(input);
  return dbx.transaction(async (tx) => {
    const f = file
      ? await storeFile(
          tx as unknown as DB,
          ctx,
          e.id,
          file,
          `${passKindLabel(d.kind)} ${frRange(d.coverStart, d.coverEnd)}`,
        )
      : null;
    const verified = Boolean(input.verified);
    const [row] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        kind: d.kind,
        operator: d.operator || null,
        amount: d.amount,
        coverStart: d.coverStart,
        coverEnd: d.coverEnd,
        employerRatePct: d.employerRatePct,
        fileId: f?.id ?? null,
        review: verified ? "valide" : "a_verifier",
        reviewedBy: verified ? ctx.userId : null,
        reviewedAt: verified ? new Date() : null,
        source: "direction",
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.pass_add",
      entityType: "employee",
      entityId: e.id,
      after: {
        passId: row!.id,
        ...d,
        review: verified ? "valide" : "a_verifier",
        fileId: f?.id ?? null,
        duplicateOf: f?.duplicateOf ?? null,
      },
    });
    return { id: row!.id, duplicateFile: Boolean(f?.duplicateOf) };
  });
}

/** Vérifie un justificatif : valider (avec corrections éventuelles du prix, des dates ou du taux) ou refuser avec motif. */
export async function reviewPass(
  ctx: AccessContext,
  passId: string,
  decision: { accept: true; changes?: Partial<PassInput> } | { accept: false; reason: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!UUID.test(passId)) throw new TransportError("Abonnement introuvable.");
  return dbx.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(P)
      .where(and(eq(P.id, passId), eq(P.organizationId, ctx.organizationId)))
      // Deux responsables décident au même moment : la deuxième décision part de la première, jamais d'un état périmé.
      .for("no key update");
    if (!p) throw new TransportError("Abonnement introuvable.");
    const e = await loadEmployee(ctx, p.employeeId, tx as unknown as DB);
    if (!decision.accept) {
      const reason = decision.reason.trim().slice(0, 300);
      if (!reason) throw new TransportError("Indiquez le motif du refus : le salarié le verra.");
      await tx
        .update(P)
        .set({ review: "refuse", refusalReason: reason, reviewedBy: ctx.userId, reviewedAt: new Date() })
        .where(eq(P.id, p.id));
      // Refusé, il ne répond plus à la demande : le salarié est de nouveau relancé (C02-105).
      await reopenRequests(tx, p);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "transport.pass_refuse",
        entityType: "employee",
        entityId: e.id,
        before: { review: p.review },
        after: { passId: p.id, review: "refuse", reason },
      });
      if (e.userId)
        await dispatchNotification(tx, ctx.organizationId, [e.userId], {
          category: "documents_rh",
          kind: "justificatif_transport",
          title: "Justificatif de transport refusé",
          body: `${passKindLabel(p.kind)} : ${reason}`,
          href: "/mon-planning/transport",
          email: false,
        });
      return;
    }
    const merged = parsePass({
      kind: (decision.changes?.kind ?? p.kind) as PassInput["kind"],
      operator: decision.changes?.operator ?? p.operator,
      amount: decision.changes?.amount ?? p.amount.replace(/0+$/, "").replace(/\.$/, ""),
      coverStart: decision.changes?.coverStart ?? p.coverStart,
      coverEnd: decision.changes?.coverEnd ?? p.coverEnd,
      // Le taux enregistré n'est montré qu'avec team.sensitive : un rôle qui ne le voit pas ne le remplace pas (C02-136).
      employerRatePct:
        (hasPermission(ctx, "team.sensitive") ? decision.changes?.employerRatePct : undefined) ??
        p.employerRatePct.replace(/\.00$/, ""),
    });
    await tx
      .update(P)
      .set({
        kind: merged.kind,
        operator: merged.operator || null,
        amount: merged.amount,
        coverStart: merged.coverStart,
        coverEnd: merged.coverEnd,
        employerRatePct: merged.employerRatePct,
        review: "valide",
        refusalReason: null,
        reviewedBy: ctx.userId,
        reviewedAt: new Date(),
      })
      .where(eq(P.id, p.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.pass_validate",
      entityType: "employee",
      entityId: e.id,
      before: {
        review: p.review,
        amount: p.amount,
        coverStart: p.coverStart,
        coverEnd: p.coverEnd,
        rate: p.employerRatePct,
      },
      after: { passId: p.id, review: "valide", ...merged },
    });
    // Le remboursement suit ce prix et ces dates : le salarié apprend que ce qu'il avait envoyé a été corrigé.
    const fixed = [
      merged.kind !== p.kind && "le type de titre",
      !toDecimal(merged.amount).eq(toDecimal(p.amount)) && "le prix",
      (merged.coverStart !== p.coverStart || merged.coverEnd !== p.coverEnd) && "les dates",
    ].filter((x) => x !== false);
    if (fixed.length && p.source === "salarie" && e.userId)
      await dispatchNotification(tx, ctx.organizationId, [e.userId], {
        category: "documents_rh",
        kind: "justificatif_transport",
        title: "Justificatif de transport validé et corrigé",
        body: `${passKindLabel(merged.kind)} : votre responsable a corrigé ${fixed.join(" et ").replace(/ et (?=.* et )/, ", ")}. Vérifiez-le dans Transport.`,
        href: "/mon-planning/transport",
        email: false,
      });
  });
}

/** Supprime un abonnement saisi par erreur (le justificatif reste dans le dossier du salarié). */
export async function deletePass(ctx: AccessContext, passId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!UUID.test(passId)) throw new TransportError("Abonnement introuvable.");
  return dbx.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(P)
      .where(and(eq(P.id, passId), eq(P.organizationId, ctx.organizationId)));
    if (!p) throw new TransportError("Abonnement introuvable.");
    await loadEmployee(ctx, p.employeeId, tx as unknown as DB);
    await tx.delete(P).where(eq(P.id, p.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.pass_delete",
      entityType: "employee",
      entityId: p.employeeId,
      before: {
        passId: p.id,
        kind: p.kind,
        amount: p.amount,
        coverStart: p.coverStart,
        coverEnd: p.coverEnd,
        review: p.review,
      },
    });
  });
}

/* ------------------------------------------------------------------ Demandes ciblées */

/**
 * Envoie une demande de justificatif aux salariés qui en ont besoin pour `month` (manquant, expiré, expire bientôt), une
 * seule fois par salarié et par mois, jamais si un titre valable existe. `employeeIds` limite l'envoi (bouton « Relancer »).
 * `opts.auto` : relance automatique du planificateur (personne n'est noté comme expéditeur).
 */
export async function sendTransportRequests(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  employeeIds?: string[],
  dbx: DB = defaultDb,
  opts: { auto?: boolean; reasons?: readonly ("manquant" | "expire" | "expire_bientot")[]; now?: Date } = {},
) {
  assertPermission(ctx, "team.manage");
  const board = await transportBoard(ctx, establishmentId, month, today, dbx);
  const reasons = opts.reasons ?? (["manquant", "expire", "expire_bientot"] as const);
  const actor = opts.auto ? null : ctx.userId;
  const targets = board.rows.filter(
    (r) =>
      r.needsUpload &&
      (reasons as readonly string[]).includes(r.status) &&
      (!employeeIds || employeeIds.includes(r.employeeId)),
  );
  let sent = 0,
    skipped = 0,
    noAccess = 0;
  const reachable = await withAccess(
    ctx.organizationId,
    targets.map((t) => t.employeeId),
    dbx,
  );
  for (const t of targets) {
    if (!reachable.has(t.employeeId)) {
      noAccess++;
      continue;
    }
    const done = await dbx.transaction(async (tx) => {
      const inserted = await tx
        .insert(R)
        .values({
          organizationId: ctx.organizationId,
          employeeId: t.employeeId,
          month,
          reason: t.status as "manquant" | "expire" | "expire_bientot",
          sentBy: actor,
          // Passe automatique : l'heure du planificateur, base du délai de la seconde relance.
          ...(opts.now ? { sentAt: opts.now } : {}),
        })
        .onConflictDoNothing()
        .returning({ id: R.id });
      if (!inserted.length) return false;
      const [e] = await tx
        .select({ userId: schema.employees.userId })
        .from(schema.employees)
        .where(eq(schema.employees.id, t.employeeId));
      if (e?.userId)
        await dispatchNotification(tx, ctx.organizationId, [e.userId], {
          category: "documents_rh",
          kind: "justificatif_transport",
          title:
            t.status === "expire_bientot"
              ? "Votre abonnement de transport arrive à échéance"
              : `Justificatif de transport pour ${monthName(month)}`,
          // « Votre abonnement arrive à échéance. Déposez-le » : on ne savait pas s'il fallait renvoyer l'ancien ou le suivant.
          body: `${t.status === "expire_bientot" ? "Déposez le nouveau" : "Déposez-le"} en photo ou en PDF pour être remboursé sur votre paie.`,
          href: "/mon-planning/transport",
          email: false,
        });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: actor,
        action: "transport.request",
        entityType: "employee",
        entityId: t.employeeId,
        after: { month, reason: t.status, auto: Boolean(opts.auto) },
      });
      return true;
    });
    if (done) sent++;
    else skipped++;
  }
  return { sent, skipped, noAccess };
}

/**
 * Salariés qui ouvrent Mon espace. Pour les autres, rien n'est noté comme demandé (C16-215) : la page disait « Demande envoyée »
 * alors que personne n'avait rien reçu, et la demande ne repartait plus du mois.
 */
async function withAccess(organizationId: string, employeeIds: string[], dbx: DB): Promise<Set<string>> {
  if (!employeeIds.length) return new Set();
  const E = schema.employees,
    M = schema.memberships;
  const rows = await dbx
    .select({ id: E.id })
    .from(E)
    .innerJoin(M, and(eq(M.userId, E.userId), eq(M.organizationId, E.organizationId)))
    .innerJoin(schema.users, and(eq(schema.users.id, M.userId), isNull(schema.users.disabledAt)))
    .where(and(eq(E.organizationId, organizationId), inArray(E.id, employeeIds)));
  return new Set(rows.map((r) => r.id));
}

/** Délai avant la seconde relance automatique d'une demande restée sans réponse (audit RH du 21/12, RH-15). */
export const SECOND_REMINDER_AFTER_DAYS = 7;

/**
 * Seconde relance (audit RH du 21/12, RH-15) : une demande du mois envoyée il y a au moins 7 jours, sans réponse du
 * salarié, alors qu'aucun titre valable n'est arrivé depuis, est rappelée une seule fois. Pas de nouvelle demande (une
 * seule par salarié et par mois) : un rappel dans son espace, noté au journal (`transport.request_again`), qui empêche
 * un troisième envoi.
 */
export async function sendTransportSecondReminders(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  now: Date,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const board = await transportBoard(ctx, establishmentId, month, today, dbx);
  const missing = board.rows.filter((r) => r.needsUpload).map((r) => r.employeeId);
  if (!missing.length) return { sent: 0 };
  const limit = new Date(now.getTime() - SECOND_REMINDER_AFTER_DAYS * 86_400_000);
  const old = await dbx
    .select({ employeeId: R.employeeId })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.month, month),
        inArray(R.employeeId, missing),
        isNull(R.answer),
        lte(R.sentAt, limit),
      ),
    );
  if (!old.length) return { sent: 0 };
  const A = schema.auditLog;
  const already = new Set(
    (
      await dbx
        .select({ entityId: A.entityId, after: A.after })
        .from(A)
        .where(
          and(
            eq(A.organizationId, ctx.organizationId),
            eq(A.action, "transport.request_again"),
            inArray(
              A.entityId,
              old.map((o) => o.employeeId),
            ),
          ),
        )
    )
      .filter((a) => (a.after as { month?: string } | null)?.month === month)
      .map((a) => a.entityId),
  );
  let sent = 0;
  const reachable = await withAccess(
    ctx.organizationId,
    old.map((o) => o.employeeId),
    dbx,
  );
  for (const o of old) {
    if (already.has(o.employeeId) || !reachable.has(o.employeeId)) continue;
    await dbx.transaction(async (tx) => {
      const [e] = await tx
        .select({ userId: schema.employees.userId })
        .from(schema.employees)
        .where(eq(schema.employees.id, o.employeeId));
      if (e?.userId)
        await dispatchNotification(tx, ctx.organizationId, [e.userId], {
          category: "documents_rh",
          kind: "justificatif_transport",
          title: `Rappel : justificatif de transport pour ${monthName(month)}`,
          body: "Il manque toujours. Déposez-le en photo ou en PDF pour être remboursé sur votre paie.",
          href: "/mon-planning/transport",
          email: false,
        });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: null,
        action: "transport.request_again",
        entityType: "employee",
        entityId: o.employeeId,
        after: { month, auto: true },
      });
    });
    sent++;
  }
  return { sent };
}

/** Jour du mois à partir duquel un justificatif mensuel manquant est demandé seul (le Navigo du mois s'achète au début du mois). */
export const AUTO_REQUEST_FROM_DAY = 5;

/**
 * Relance automatique (v0.656) : une fois par jour entre 9 h et 20 h (heure de Paris), chaque établissement dont au moins
 * un salarié a déjà eu un titre validé reçoit la même demande ciblée que le bouton « Relancer » : justificatif du mois
 * manquant (à partir du 5), abonnement annuel terminé (à partir du 5) ou qui finit dans 30 jours (tous les jours). Une
 * seule demande par salarié et par mois (clé unique), jamais si un titre valable existe ou si le salarié a répondu « Je
 * n'ai plus d'abonnement ». Organisations de démonstration exclues. Audit RH du 21/12 : une demande restée sans réponse
 * 7 jours est rappelée une seule fois (`sendTransportSecondReminders`).
 */
let lastRunDay: string | null = null;
/** Après un échec : pas de nouvelle passe avant cette heure (C12-035). */
let retryAt = 0;
const RETRY_AFTER_MS = 3_600_000;
export async function runTransportReminders(
  now: Date,
  parisHourNow: number,
  dbx: DB = defaultDb,
  opts: { force?: boolean } = {},
) {
  if (parisHourNow < 9 || parisHourNow >= 20) return { sent: 0, establishments: 0 };
  const today = todayParis(now);
  // Une passe par jour suffit (le planificateur tourne toutes les minutes) ; un redémarrage relance sans doublon (clé unique).
  if (lastRunDay === today && !opts.force) return { sent: 0, establishments: 0 };
  if (now.getTime() < retryAt && !opts.force) return { sent: 0, establishments: 0 };
  lastRunDay = today;
  const month = today.slice(0, 7);
  const reasons =
    Number(today.slice(8, 10)) >= AUTO_REQUEST_FROM_DAY
      ? (["manquant", "expire", "expire_bientot"] as const)
      : (["expire_bientot"] as const);
  const E = schema.employees,
    O = schema.organizations,
    M = schema.memberships;
  const places = await dbx
    .selectDistinct({ organizationId: E.organizationId, establishmentId: E.establishmentId })
    .from(P)
    .innerJoin(E, eq(E.id, P.employeeId))
    .innerJoin(O, eq(O.id, P.organizationId))
    .where(
      and(
        eq(P.review, "valide"),
        eq(O.isDemo, false),
        // Accès arrêté ou société suspendue : personne ne serait prévenu, et ce serait pourtant noté comme fait (C16-161).
        organisationOuverte(P.organizationId),
        isNull(E.archivedAt),
      ),
    );
  let sent = 0,
    establishments = 0;
  const suite = chacun("relances transport");
  for (const p of places) {
    // Contexte du propriétaire pour lire le tableau (droits complets) ; la demande, elle, est notée « automatique ».
    const [owner] = await dbx
      .select({ userId: M.userId })
      .from(M)
      .where(and(eq(M.organizationId, p.organizationId), eq(M.role, "owner")))
      .limit(1);
    if (!owner) continue;
    const ctx: AccessContext = {
      userId: owner.userId,
      organizationId: p.organizationId,
      role: "owner",
      establishmentIds: null,
    };
    try {
      const r = await sendTransportRequests(ctx, p.establishmentId, month, today, undefined, dbx, {
        auto: true,
        reasons,
        now,
      });
      const again = await sendTransportSecondReminders(ctx, p.establishmentId, month, today, now, dbx);
      sent += r.sent + again.sent;
      establishments++;
    } catch (e) {
      suite.rater(`établissement ${p.establishmentId}`, e);
    }
  }
  // En échec : reprise une heure plus tard plutôt que demain, ni à chaque minute (les demandes déjà parties ne repartent pas, clé unique).
  if (suite.rates()) {
    lastRunDay = null;
    retryAt = now.getTime() + RETRY_AFTER_MS;
  }
  suite.conclure();
  return { sent, establishments };
}

/* ------------------------------------------------------------------ Côté salarié */

async function me(ctx: AccessContext, dbx: DB) {
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.userId, ctx.userId)))
    // Ancien contrat archivé puis réembauche : la fiche active, comme partout dans Mon espace.
    .orderBy(sql`${schema.employees.archivedAt} IS NULL DESC`, desc(schema.employees.createdAt))
    .limit(1);
  if (!e) throw new TransportError("Votre fiche salarié n'est pas reliée à ce compte.");
  return e;
}

/** « Mon transport » : titres, état du mois en cours et demande ouverte. Sans montant d'autres salariés, évidemment. */
export async function myTransport(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  const e = await me(ctx, dbx);
  const month = today.slice(0, 7);
  const [asPass, passes, requests, contracts] = await Promise.all([
    passFileHashes(ctx.organizationId, [e.id], dbx),
    dbx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.employeeId, e.id)))
      .orderBy(desc(P.coverStart), asc(P.createdAt)),
    dbx
      .select()
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.employeeId, e.id)))
      .orderBy(desc(R.sentAt)),
    dbx
      .select({
        weeklyHours: schema.employeeContracts.weeklyHours,
        startDate: schema.employeeContracts.startDate,
        endDate: schema.employeeContracts.endDate,
      })
      .from(schema.employeeContracts)
      .where(
        and(
          eq(schema.employeeContracts.organizationId, ctx.organizationId),
          eq(schema.employeeContracts.employeeId, e.id),
          lte(schema.employeeContracts.startDate, monthLast(month)),
        ),
      )
      .orderBy(asc(schema.employeeContracts.startDate)),
  ]);
  const tp = passes.map(asPass);
  const optOut = requests.find(
    (r) => r.answer === "sans_abonnement" && !passes.some((p) => p.createdAt > (r.answeredAt ?? r.sentAt)),
  );
  const state = employeeMonthState({
    passes: tp,
    month,
    today,
    active: true,
    optedOutFrom: optOut ? monthFirst(optOut.month) : null,
  });
  // Même contrat que le tableau de la direction et la paie : le dernier du mois, pas celui du jour (C02-197).
  const current = contracts.filter((c) => !c.endDate || c.endDate >= monthFirst(month)).at(-1) ?? contracts.at(-1);
  const perMonth = monthAmount(tp, month, weekMinutes(current?.weeklyHours ?? null)).employer.toFixed();
  // Demande encore utile (C02-121) : pas celle d'un mois déjà couvert (justificatif ajouté par la direction), ni celle d'un
  // abonnement bientôt fini, que l'état du mois suit seul.
  const open =
    requests.find(
      (r) =>
        !r.answer &&
        r.reason !== "expire_bientot" &&
        !tp.some((p) => p.review !== "refuse" && monthTouched(p, r.month)),
    ) ?? null;
  return {
    state,
    statusLabel: TRANSPORT_STATUSES[state.status].label,
    perMonth,
    openRequest: open ? { month: open.month, reason: open.reason, sentAt: open.sentAt } : null,
    /**
     * Mois demandé au salarié, proposé dans le formulaire (C02-121) : celui de la demande ouverte, ou celui qui suit la fin de
     * l'abonnement. Une demande de décembre remplie le 2 janvier partait avec les dates de janvier et restait ouverte.
     */
    askedMonth:
      state.status === "expire_bientot" && state.coveredUntil
        ? addDays(state.coveredUntil, 1).slice(0, 7)
        : (open?.month ?? month),
    passes: passes.map((p) => ({
      id: p.id,
      label: passKindLabel(p.kind),
      amount: p.amount,
      coverStart: p.coverStart,
      coverEnd: p.coverEnd,
      review: p.review as PassReview,
      refusalReason: p.refusalReason,
      /** Son propre envoi, pas encore vérifié : il peut le retirer. */
      canWithdraw: p.review === "a_verifier" && p.source === "salarie",
    })),
  };
}

/**
 * Le salarié dépose son justificatif (R3261-5 : remise du titre). Le titre reste « à vérifier » jusqu'à la vérification par
 * la direction ; le nom lu sur un PDF texte est comparé au sien pour aider, jamais pour valider.
 */
export async function submitMyPass(
  ctx: AccessContext,
  input: PassInput,
  file: { fileName: string; bytes: Uint8Array },
  extractedHolder?: string | null,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new TransportError(m));
  const e = await me(ctx, dbx);
  if (e.archivedAt)
    throw new TransportError("Votre fiche n'est plus active : remettez le justificatif à votre responsable.");
  const d = parsePass({ ...input, employerRatePct: "50" });
  const holderOk = holderMatches(extractedHolder ?? undefined, e.firstName, e.lastName || e.birthName || "");
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `transport:${e.id}`);
    // Renvoyé après une coupure, ou justificatif du mois suivant envoyé avec les dates de l'ancien : deux titres identiques
    // attendaient le responsable (tour 61). Un prix corrigé reste un nouvel envoi.
    const [same] = await tx
      .select({ review: P.review })
      .from(P)
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          eq(P.employeeId, e.id),
          eq(P.kind, d.kind),
          eq(P.amount, d.amount),
          eq(P.coverStart, d.coverStart),
          eq(P.coverEnd, d.coverEnd),
          eq(P.source, "salarie"),
          ne(P.review, "refuse"),
        ),
      )
      .limit(1);
    if (same)
      throw new TransportError(
        `Vous avez déjà envoyé ce justificatif, du ${frRange(d.coverStart, d.coverEnd)}. Pour un autre mois, changez les dates${same.review === "a_verifier" ? " ; pour changer la photo, retirez d'abord le premier" : ""}.`,
      );
    const f = await storeFile(
      tx as unknown as DB,
      ctx,
      e.id,
      file,
      `${passKindLabel(d.kind)} ${frRange(d.coverStart, d.coverEnd)}`,
    );
    // Le taux d'entreprise s'il y en a un : celui du dernier titre validé de ce salarié (jamais moins de 50 %).
    const [prev] = await tx
      .select({ rate: P.employerRatePct })
      .from(P)
      .where(and(eq(P.employeeId, e.id), eq(P.review, "valide")))
      .orderBy(desc(P.coverStart))
      .limit(1);
    const [row] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        kind: d.kind,
        operator: d.operator || null,
        amount: d.amount,
        coverStart: d.coverStart,
        coverEnd: d.coverEnd,
        employerRatePct: prev?.rate ?? "50",
        fileId: f.id,
        review: "a_verifier",
        source: "salarie",
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await tx
      .update(R)
      .set({ answer: "depose", answeredAt: new Date() })
      .where(and(eq(R.employeeId, e.id), gte(R.month, d.coverStart.slice(0, 7)), lte(R.month, d.coverEnd.slice(0, 7))));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.self_submit",
      entityType: "employee",
      entityId: e.id,
      after: { passId: row!.id, ...d, fileId: f.id, duplicateOf: f.duplicateOf, holderOk },
    });
    const managers = await membersWith(tx, ctx.organizationId, "team.manage", e.establishmentId, ctx.userId);
    if (managers.length)
      await dispatchNotification(tx, ctx.organizationId, managers, {
        category: "documents_rh",
        kind: "transport_depose",
        ...passNotice(e, d),
        body: `${passKindLabel(d.kind)} à vérifier${f.duplicateOf ? " (même fichier déjà déposé)" : ""}.`,
        email: false,
      });
    return { id: row!.id, duplicateFile: Boolean(f.duplicateOf), holderOk, amount: d.amount };
  });
}

/**
 * Titre retiré ou refusé : la demande de justificatif à laquelle il répondait redevient ouverte, sauf si un autre titre couvre
 * les mêmes dates. Renvoie ces autres titres. À appeler une fois le titre supprimé ou marqué refusé.
 */
async function reopenRequests(
  tx: Pick<DB, "select" | "update">,
  p: { employeeId: string; coverStart: string; coverEnd: string },
) {
  const others = await tx
    .select({ review: P.review })
    .from(P)
    .where(
      and(
        eq(P.employeeId, p.employeeId),
        ne(P.review, "refuse"),
        lte(P.coverStart, p.coverEnd),
        gte(P.coverEnd, p.coverStart),
      ),
    );
  if (!others.length)
    await tx
      .update(R)
      .set({ answer: null, answeredAt: null })
      .where(
        and(
          eq(R.employeeId, p.employeeId),
          eq(R.answer, "depose"),
          gte(R.month, p.coverStart.slice(0, 7)),
          lte(R.month, p.coverEnd.slice(0, 7)),
        ),
      );
  return others;
}

/**
 * Le salarié retire son propre envoi tant qu'il n'est pas vérifié (prix, dates ou photo erronés). Même règle que
 * `deletePass` : le fichier reste au dossier. La demande de justificatif à laquelle il répondait redevient ouverte.
 */
export async function withdrawMyPass(ctx: AccessContext, passId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new TransportError(m));
  if (!UUID.test(passId)) throw new TransportError("Justificatif introuvable.");
  const e = await me(ctx, dbx);
  await dbx.transaction(async (tx) => {
    const [p] = await tx
      .delete(P)
      .where(
        and(
          eq(P.id, passId),
          eq(P.organizationId, ctx.organizationId),
          eq(P.employeeId, e.id),
          eq(P.review, "a_verifier"),
          eq(P.source, "salarie"),
        ),
      )
      .returning();
    if (!p) throw new TransportError("Seul un justificatif en vérification peut être retiré.");
    const others = await reopenRequests(tx, p);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.self_withdraw",
      entityType: "employee",
      entityId: e.id,
      before: { passId: p.id, kind: p.kind, amount: p.amount, coverStart: p.coverStart, coverEnd: p.coverEnd },
    });
    if (!others.some((o) => o.review === "a_verifier"))
      await settleNotifications(tx, ctx.organizationId, { kinds: ["transport_depose"], ...passNotice(e, p) });
  });
}

/** Alerte d'un justificatif déposé : même titre et même lien à l'envoi et quand il est retiré. */
const passNotice = (
  e: { firstName: string; lastName: string; establishmentId: string },
  p: { coverStart: string },
) => ({
  title: `Justificatif de transport déposé par ${e.firstName} ${e.lastName}`.trim(),
  href: `/rh/transports?e=${e.establishmentId}&mois=${p.coverStart.slice(0, 7)}`,
});

/** « Je n'ai plus d'abonnement » : plus de demande pour ce mois et les suivants, jusqu'au prochain dépôt. */
export async function declareNoPass(ctx: AccessContext, month: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new TransportError(m));
  if (!MONTH.test(month)) throw new TransportError("Mois invalide.");
  const e = await me(ctx, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        month,
        reason: "manquant",
        sentBy: null,
        answer: "sans_abonnement",
        answeredAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [R.employeeId, R.month],
        set: { answer: "sans_abonnement", answeredAt: new Date() },
      });
    // « Plus aucun justificatif ne vous sera demandé » : les autres demandes restées ouvertes s'arrêtent aussi (C02-121).
    await tx
      .update(R)
      .set({ answer: "sans_abonnement", answeredAt: new Date() })
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.employeeId, e.id), isNull(R.answer)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "transport.no_pass",
      entityType: "employee",
      entityId: e.id,
      after: { month },
    });
  });
}

/* ------------------------------------------------------------------ Fin de mois */

/**
 * Colonne Transport de la fin de mois pour des salariés : texte lisible par la comptable, calculé à partir des seuls titres
 * vérifiés, plus les contrôles « justificatif manquant / à vérifier ». Lu sans contrôle de droit : l'appelant (fin de mois)
 * a déjà vérifié la lecture de la paie et l'établissement.
 */
export async function transportForPayroll(
  organizationId: string,
  employees: { id: string; weeklyHours: string | null }[],
  month: string,
  today: string,
  dbx: DB = defaultDb,
) {
  const out = new Map<string, { text: string; status: TransportStatus }>();
  if (!employees.length) return out;
  const ids = employees.map((e) => e.id);
  const [asPass, passes, requests] = await Promise.all([
    passFileHashes(organizationId, ids, dbx),
    dbx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, organizationId), inArray(P.employeeId, ids)))
      // Même ordre que le tableau : sans lui, le titre gardé d'un doublon pouvait changer d'une lecture à l'autre.
      .orderBy(asc(P.coverStart), asc(P.createdAt)),
    dbx
      .select()
      .from(R)
      .where(and(eq(R.organizationId, organizationId), inArray(R.employeeId, ids)))
      .orderBy(desc(R.sentAt)),
  ]);
  for (const e of employees) {
    const mine = passes.filter((p) => p.employeeId === e.id);
    const tp = mine.map(asPass);
    const optOut = requests.find(
      (r) =>
        r.employeeId === e.id &&
        r.answer === "sans_abonnement" &&
        !mine.some((p) => p.createdAt > (r.answeredAt ?? r.sentAt)),
    );
    const state = employeeMonthState({
      passes: tp,
      month,
      today,
      active: true,
      optedOutFrom: optOut ? monthFirst(optOut.month) : null,
    });
    const text = payrollText(monthAmount(tp, month, weekMinutes(e.weeklyHours)), tp);
    out.set(e.id, { text, status: state.status });
  }
  return out;
}

const frRange = (a: string, b: string) =>
  `${a.slice(8, 10)}/${a.slice(5, 7)}/${a.slice(0, 4)} au ${b.slice(8, 10)}/${b.slice(5, 7)}/${b.slice(0, 4)}`;

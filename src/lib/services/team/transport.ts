/**
 * Navigo et transports (audit RH du 20/12, §16 à §18 et §33) : titres de transport des salariés, justificatifs, vérification,
 * demandes ciblées et montant de la paie. Le calcul est pur (`src/lib/team/transport.ts`) ; ce service lit et écrit la base.
 *
 * Droits : lire le tableau = team.view (montants seulement avec team.sensitive) ; ajouter, vérifier, supprimer, relancer =
 * team.manage. Le salarié dépose son propre justificatif depuis son espace. Chaque écriture est tracée (writeAudit).
 * « Transmis » et « À régulariser » viennent de la dernière fin de mois envoyée (payroll_month_closings) : une validation
 * faite après l'envoi ne réécrit rien, elle apparaît comme une correction à transmettre.
 */
import { and, eq, inArray, lte, asc, desc } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { establishmentStaff } from "@/lib/services/team/employee-homes";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import {
  type TransportStatus,
  type PassReview,
  monthFirst,
  monthLast,
  type EmployeeMonthState,
  employeeMonthState,
  monthAmount,
  payrollText,
  sentState,
  TRANSPORT_STATUSES,
  passKindLabel,
} from "@/lib/team/transport";
import { toDecimal } from "@/lib/finance";
import { contractKindLabel } from "@/lib/team/hr";
import {
  UUID,
  TransportError,
  MONTH,
  P,
  R,
  passFileHashes,
  weekMinutes,
  type PassInput,
  parsePass,
  storeFile,
  frRange,
  reopenRequests,
} from "@/lib/services/team/transport-commun";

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
      if (e.userId && e.userId !== ctx.userId)
        await dispatchNotification(tx, ctx.organizationId, [e.userId], {
          category: "documents_rh",
          kind: "justificatif_transport",
          title: "Justificatif de transport refusé",
          body: `${passKindLabel(p.kind)} : ${reason}`,
          href: "/mon-planning/transport",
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
    if (fixed.length && p.source === "salarie" && e.userId && e.userId !== ctx.userId)
      await dispatchNotification(tx, ctx.organizationId, [e.userId], {
        category: "documents_rh",
        kind: "justificatif_transport",
        title: "Justificatif de transport validé et corrigé",
        body: `${passKindLabel(merged.kind)} : votre responsable a corrigé ${fixed.join(" et ").replace(/ et (?=.* et )/, ", ")}. Vérifiez-le dans Transport.`,
        href: "/mon-planning/transport",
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
    const e = await loadEmployee(ctx, p.employeeId, tx as unknown as DB);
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
    // Supprimé, il ne répond plus à la demande de ce mois : le salarié est de nouveau relancé, comme après un refus (C16-261).
    const others = await reopenRequests(tx, p);
    // Envoyé par le salarié : il attendait son remboursement et n'en savait rien. Rien pour un envoi en double ou déjà refusé.
    if (others.length || p.source !== "salarie" || p.review === "refuse" || !e.userId || e.userId === ctx.userId)
      return;
    await dispatchNotification(tx, ctx.organizationId, [e.userId], {
      category: "documents_rh",
      kind: "justificatif_transport",
      title: "Justificatif de transport supprimé",
      body: `${passKindLabel(p.kind)} : votre responsable l'a retiré. Envoyez-en un autre, ou voyez avec lui si vous ne savez pas pourquoi.`,
      href: "/mon-planning/transport",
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

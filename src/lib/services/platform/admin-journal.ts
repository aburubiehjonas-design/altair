/**
 * Admin ALTAIR › Technique › Journal (audit 360° chantier 14, v0.901) : chaque geste fait depuis l'administration, sur
 * tous les clients, du plus récent au plus ancien ; et la liste des administrateurs ALTAIR. Lecture seule : le journal
 * d'audit est en ajout seul et chaîné. Super-administrateur seulement, lu hors cloisonnement (withoutTenant).
 */
import { uneLigne } from "@/lib/platform/texte";
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { fmtDateTime, isCalendarDay } from "@/lib/format/date-heure";
import { contient } from "@/lib/db/contient";
import { withoutTenant } from "@/lib/db/tenant";
import { describeAction } from "@/lib/compliance/journal-labels";
import {
  ADMIN_JOURNAL_OTHERS,
  adminJournalDetail,
  inAdminJournalKind,
  type AdminJournalKind,
} from "@/lib/platform/admin-journal";
import { csvTable, exportCutLine } from "@/lib/web/csv";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";

export const ADMIN_JOURNAL_PER_PAGE = 30;
/** Lignes au plus dans le fichier : au-delà, sa dernière ligne le dit. */
const ADMIN_JOURNAL_EXPORT_MAX = 10_000;

export type AdminJournalLine = {
  id: string;
  at: Date;
  label: string;
  admin: string;
  client: { id: string; name: string; deleted: boolean } | null;
  detail: string | null;
  /** Ce que le geste a touché, s'il a sa page : la demande, le groupe ou le fichier de prélèvements. */
  href: string | null;
};

/**
 * Les noms de gestes présents au journal, lus en sautant d'un nom au suivant dans l'index (quelques millisecondes). Chercher
 * « commence par platform. » relisait tout le journal, deux fois par page (C12-043).
 */
async function actionNames(dbx: DB): Promise<string[]> {
  const r = await dbx.execute<{ action: string }>(sql`
    WITH RECURSIVE names AS (
      (SELECT action FROM audit_log ORDER BY action LIMIT 1)
      UNION ALL
      SELECT (SELECT l.action FROM audit_log l WHERE l.action > names.action ORDER BY l.action LIMIT 1)
      FROM names WHERE names.action IS NOT NULL
    ) SELECT action FROM names WHERE action IS NOT NULL`);
  return r.rows.map((x) => x.action);
}

/** Mêmes gestes faits par un restaurant dans son propre compte : l'adresse d'un établissement n'est pas un geste d'ALTAIR. */
const others = (actions: readonly string[]) =>
  and(
    inArray(schema.auditLog.action, [...actions]),
    sql`(starts_with(${schema.auditLog.action}, 'feedback.') OR ${schema.auditLog.entityType} = 'establishment_group')`,
  )!;

type JournalInput = { kind?: AdminJournalKind; q?: string; since?: string; until?: string };

export async function adminJournal(
  adminUserId: string,
  input: JournalInput & { page?: number } = {},
  dbx: DB = defaultDb,
  perPage = ADMIN_JOURNAL_PER_PAGE,
): Promise<{ lines: AdminJournalLine[]; total: number; page: number; pages: number }> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const l = schema.auditLog,
      o = schema.organizations,
      u = schema.users;
    const conds: SQL[] = [];
    const kind = input.kind ?? "actions";
    // Ouvrir une page de la base de données s'écrit aussi au journal : rangé à part, pour ne pas noyer les vrais gestes.
    const autres = kind === "actions" ? Object.values(ADMIN_JOURNAL_OTHERS).flat() : ADMIN_JOURNAL_OTHERS[kind];
    const famille = inArray(
      l.action,
      (await actionNames(dbx)).filter((a) => inAdminJournalKind(a, kind)),
    );
    conds.push(autres ? or(famille, others(autres))! : famille);
    const q = uneLigne(input.q ?? "").slice(0, 100);
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
      // Groupe : cherché sous son nom actuel, et sous le nom écrit au journal (groupe renommé ou supprimé depuis, C14-070).
      const group = sql`(${l.entityType} = 'establishment_group' AND (${contient(sql`coalesce(${l.after}->>'name', '')`, like)} OR ${contient(sql`coalesce(${l.before}->>'name', '')`, like)} OR EXISTS (SELECT 1 FROM ${schema.establishmentGroups} g WHERE g.id::text = ${l.entityId} AND ${contient(sql`g.name`, like)})))`;
      const person = sql`(${l.entityType} = 'user' AND EXISTS (SELECT 1 FROM users p WHERE p.id::text = ${l.entityId} AND ${contient(sql`p.display_name`, like)}))`;
      conds.push(
        sql`(${contient(sql`coalesce(${o.name}, '')`, like)} OR ${contient(sql`coalesce(${u.displayName}, '')`, like)} OR ${group} OR ${person})`,
      );
    }
    // Jours de Paris, comme les dates affichées : un geste de 0 h 30 est bien rangé à son jour.
    if (input.since && isCalendarDay(input.since))
      conds.push(sql`${l.createdAt} >= (${input.since}::date::timestamp AT TIME ZONE 'Europe/Paris')`);
    if (input.until && isCalendarDay(input.until))
      conds.push(sql`${l.createdAt} < ((${input.until}::date + 1)::timestamp AT TIME ZONE 'Europe/Paris')`);
    const where = and(...conds);
    const [c] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(l)
      .leftJoin(o, eq(o.id, l.organizationId))
      .leftJoin(u, eq(u.id, l.userId))
      .where(where);
    const total = c?.n ?? 0;
    const pages = Math.max(1, Math.ceil(total / perPage));
    const page = Math.min(pages, Math.max(1, Math.trunc(input.page ?? 1) || 1));
    const rows = await dbx
      .select({
        id: l.id,
        at: l.createdAt,
        action: l.action,
        entityId: l.entityId,
        reason: l.reason,
        before: l.before,
        after: l.after,
        admin: u.displayName,
        orgId: o.id,
        orgName: o.name,
        orgDeletedAt: o.deletedAt,
      })
      .from(l)
      .leftJoin(o, eq(o.id, l.organizationId))
      .leftJoin(u, eq(u.id, l.userId))
      .where(where)
      .orderBy(desc(l.createdAt), desc(l.id))
      .limit(perPage)
      .offset((page - 1) * perPage);
    // Le journal d'un groupe ne garde que son identifiant : son nom est relu, pour que la ligne se comprenne seule.
    const g = schema.establishmentGroups;
    const groupIds = rows
      .filter(
        (r) =>
          (r.action.startsWith("platform.group_") || r.action.startsWith("price_list_inbox.")) &&
          z.string().uuid().safeParse(r.entityId).success,
      )
      .map((r) => r.entityId!);
    const groups = groupIds.length
      ? await dbx.select({ id: g.id, name: g.name }).from(g).where(inArray(g.id, groupIds))
      : [];
    // Un accès dépanné ne disait pas de qui : le nom de la personne est relu, et mène à son compte (C14-258).
    const personIds = rows
      .filter((r) => r.action.startsWith("platform.account_") && z.string().uuid().safeParse(r.entityId).success)
      .map((r) => r.entityId!);
    const people = personIds.length
      ? await dbx.select({ id: u.id, name: u.displayName }).from(u).where(inArray(u.id, personIds))
      : [];
    // Lecture d'un fichier de prélèvements : la référence n'était pas écrite au journal, elle est relue (C14-163).
    const L = schema.billingBatches;
    const batchIds = rows
      .filter((r) => r.action.startsWith("platform.billing_batch") && z.string().uuid().safeParse(r.entityId).success)
      .map((r) => r.entityId!);
    const batches = batchIds.length
      ? await dbx.select({ id: L.id, reference: L.reference }).from(L).where(inArray(L.id, batchIds))
      : [];
    // Boîte d'envoi : le journal garde l'identifiant de la société, son nom est relu (C14-101).
    const boxOf = (v: unknown) => {
      const id = (v as { mailOrganizationId?: unknown } | null)?.mailOrganizationId;
      return typeof id === "string" && z.string().uuid().safeParse(id).success ? id : null;
    };
    const mailRows = rows.filter((r) => r.action === "platform.mail_organization");
    const boxIds = mailRows.flatMap((r) => [boxOf(r.before), boxOf(r.after)]).filter((x): x is string => !!x);
    const boxes = boxIds.length
      ? await dbx.select({ id: o.id, name: o.name }).from(o).where(inArray(o.id, boxIds))
      : [];
    const boxName = (v: unknown) => {
      const id = boxOf(v);
      return id ? (boxes.find((x) => x.id === id)?.name ?? "Société supprimée") : "Aucune";
    };
    const groupName = (r: { action: string; entityId: string | null }) => {
      const name = groups.find((x) => x.id === r.entityId)?.name;
      if (!name) return null;
      return /^groupe\b/i.test(name) ? name : `Groupe ${name}`;
    };
    // « E-mail envoyé » ou un motif ne disent pas de quel groupe il s'agit : son nom passe devant.
    const detailOf = (r: (typeof rows)[number]) => {
      if (r.action === "platform.mail_organization") return `${boxName(r.before)} → ${boxName(r.after)}`;
      const reference = batches.find((x) => x.id === r.entityId)?.reference;
      const detail = adminJournalDetail(
          reference && r.after && typeof r.after === "object" ? { ...r, after: { ...r.after, reference } } : r,
        ),
        group = groupName(r) ?? people.find((x) => x.id === r.entityId)?.name ?? null;
      if (!detail || !group) return detail ?? group;
      const named = ["platform.group_create", "platform.group_rename", "platform.group_delete"].includes(r.action);
      return named ? detail : `${group} · ${detail}`;
    };
    // Une demande regroupée ou d'un client supprimé n'a plus de page.
    const F = schema.feedbackItems;
    const requestIds = rows
      .filter(
        (r) => r.action.startsWith("feedback.") && !r.orgDeletedAt && z.string().uuid().safeParse(r.entityId).success,
      )
      .map((r) => r.entityId!);
    const requests = requestIds.length
      ? await dbx
          .select({ id: F.id, title: F.title })
          .from(F)
          .where(and(inArray(F.id, requestIds), isNull(F.mergedIntoId)))
      : [];
    const hrefOf = (r: (typeof rows)[number]) => {
      if (requests.some((x) => x.id === r.entityId)) return `/plateforme/demandes/${r.entityId}`;
      if (groups.some((x) => x.id === r.entityId)) return `/plateforme/groupes/${r.entityId}`;
      const person = people.find((x) => x.id === r.entityId);
      if (person && !r.orgDeletedAt) return `/plateforme/comptes?q=${encodeURIComponent(person.name)}`;
      if (batches.some((x) => x.id === r.entityId)) return `/plateforme/abonnements/prelevements/${r.entityId}`;
      return null;
    };
    return {
      lines: rows.map((r) => ({
        id: String(r.id),
        at: r.at,
        label: describeAction(r.action).label,
        admin: r.admin ?? "Automatique",
        client: r.orgId ? { id: r.orgId, name: r.orgName ?? "Client", deleted: !!r.orgDeletedAt } : null,
        // Client supprimé : son nom est déjà sur la ligne.
        detail: ((d) => (d === r.orgName ? null : d))(
          detailOf(r) ?? requests.find((x) => x.id === r.entityId)?.title ?? null,
        ),
        href: hrefOf(r),
      })),
      total,
      page,
      pages,
    };
  });
}

/** Le journal affiché (type, recherche, dates), en CSV : une preuve à donner ou à garder (C14-259). Le téléchargement est journalisé. */
export async function exportAdminJournal(
  adminUserId: string,
  input: JournalInput,
  meta: { ip: string | null } = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ body: string; fileName: string }> {
  const { lines, total } = await adminJournal(adminUserId, input, dbx, ADMIN_JOURNAL_EXPORT_MAX);
  const fileName = `altair-journal-administration-${todayParis()}.csv`;
  const table = csvTable(
    ["Date et heure", "Action", "Client", "Précision", "Fait par"],
    lines.map((l) => [
      fmtDateTime(l.at),
      l.label,
      l.client ? `${l.client.name}${l.client.deleted ? " (supprimé)" : ""}` : "",
      l.detail,
      l.admin,
    ]),
  );
  await withoutTenant(() =>
    writeAudit(dbx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.journal_export",
      entityType: "platform",
      after: { fileName, rows: lines.length },
      ip: meta.ip,
    }),
  );
  return {
    body: [table, ...(total > lines.length ? exportCutLine(lines.length, ADMIN_JOURNAL_EXPORT_MAX) : [])].join("\r\n"),
    fileName,
  };
}

export type PlatformAdministrator = {
  id: string;
  displayName: string;
  email: string;
  active: boolean;
  /** Code à 6 chiffres activé (obligatoire pour ouvrir l'administration). */
  codeActive: boolean;
  lastLoginAt: Date | null;
};

/** Qui a le droit d'ouvrir cette administration. Le droit ne se donne pas depuis l'écran, seulement sur le serveur. */
export async function listPlatformAdministrators(
  adminUserId: string,
  dbx: DB = defaultDb,
): Promise<PlatformAdministrator[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const u = schema.users;
  const rows = await withoutTenant(() =>
    dbx
      .select({
        id: u.id,
        displayName: u.displayName,
        email: u.email,
        disabledAt: u.disabledAt,
        totpEnabledAt: u.totpEnabledAt,
        lastLoginAt: u.lastLoginAt,
      })
      .from(u)
      .where(eq(u.platformAdmin, true))
      .orderBy(asc(u.createdAt)),
  );
  return rows.map((r) => ({
    id: r.id,
    displayName: r.displayName,
    email: r.email,
    active: !r.disabledAt,
    codeActive: !!r.totpEnabledAt,
    lastLoginAt: r.lastLoginAt,
  }));
}

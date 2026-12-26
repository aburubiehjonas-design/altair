/**
 * Relecture des fichiers d'historique déjà importés (C01-319). Quand la lecture d'un fichier est corrigée, les lignes déjà
 * enregistrées ne changent pas : elles restent telles qu'elles ont été lues. Le fichier d'origine est gardé, il est donc relu
 * une fois en arrière-plan. Si des lignes diffèrent, le restaurant est prévenu et reprend lui-même le fichier : l'ancien
 * import est annulé avec son motif et reste visible, rien n'est modifié ni effacé en silence.
 */
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { etapesHaccpHistory, HaccpImportError, isImportKind, type ImportedRow } from "@/lib/imports/haccp-history";
import { parEtapes } from "@/lib/imports/par-etapes";
import { fmtDateTime } from "@/lib/format/date-heure";
import { aLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import {
  cancelHaccpImport,
  commitHaccpImport,
  haccpImportFile,
  LECTURE,
  parisNow,
} from "@/lib/services/haccp/haccp-import";
import { openHistoryFile } from "@/lib/services/haccp/haccp-import-file";

export const IMPORT_A_REPRENDRE = "import_a_reprendre";
const ACTION = "haccp.import_recheck";
const B = schema.haccpImportBatches,
  R = schema.haccpImportedRecords,
  E = schema.establishments,
  L = schema.auditLog,
  N = schema.notifications;
/** Un fichier pèse jusqu'à 5 Mo : quelques-uns par passage du planificateur. */
const PAR_PASSE = 5;

type Verdict = { kind: string; day: string; time: string | null; item: string; conform: boolean | null };

/**
 * Lignes enregistrées dont la conformité n'est plus celle que donne le fichier. Un import ne garde que ses lignes nouvelles : une
 * ligne lue sans être enregistrée est normale. Une ligne enregistrée que la lecture ne retrouve pas du tout n'est pas jugée.
 */
export function lignesAReprendre(stored: readonly Verdict[], read: readonly Verdict[]): number {
  const count = (rows: readonly Verdict[]) => {
    const m = new Map<string, Map<boolean | null, number>>();
    for (const r of rows) {
      const k = [r.kind, r.day, r.time ?? "", r.item].join("|");
      const c = m.get(k) ?? new Map<boolean | null, number>();
      m.set(k, c.set(r.conform, (c.get(r.conform) ?? 0) + 1));
    }
    return m;
  };
  const now = count(read);
  let wrong = 0;
  for (const [k, verdicts] of count(stored)) {
    const cur = now.get(k);
    if (cur) for (const [v, n] of verdicts) wrong += Math.max(0, n - (cur.get(v) ?? 0));
  }
  return wrong;
}

/** Lignes que donne aujourd'hui le fichier gardé, ou null s'il ne se lit plus. */
async function relire(b: { fileName: string; kind: string; file: Uint8Array; createdAt: Date }) {
  try {
    const { tables } = await openHistoryFile(b.fileName, b.file);
    // Lu avec la date de l'import : une ligne écartée alors comme datée du futur le reste.
    const forced = isImportKind(b.kind) ? b.kind : null;
    const rows: ImportedRow[] = (await parEtapes(etapesHaccpHistory(b.fileName, tables, forced, parisNow(b.createdAt))))
      .rows;
    return rows;
  } catch (e) {
    if (e instanceof HaccpImportError) return null;
    throw e;
  }
}

/** Passe du planificateur : chaque fichier importé avant la lecture actuelle est relu une seule fois. */
export async function runImportRechecks(dbx: DB = defaultDb): Promise<{ checked: number; wrong: number }> {
  const pending = and(
    gt(B.recordCount, 0),
    isNull(B.cancelledAt),
    sql`not exists (select 1 from ${L} l where l.organization_id = ${B.organizationId} and l.entity_type = 'haccp_import_batch'
      and l.entity_id = ${B.id}::text and l.after->>'lecture' = ${String(LECTURE)})`,
  );
  const todo = await dbx
    .select({ id: B.id, establishmentId: B.establishmentId })
    .from(B)
    .where(and(pending, organisationOuverte(B.organizationId)))
    // Au hasard : un fichier qui échoue à chaque passage ne bloque pas les suivants.
    .orderBy(sql`random()`)
    .limit(PAR_PASSE);
  const suite = chacun("relecture des historiques importés");
  let checked = 0,
    wrongFiles = 0;
  for (const { id, establishmentId } of todo)
    await suite.essayer(
      `import ${id}`,
      async () => {
        const [b] = await dbx
          .select({ b: B, place: E.name })
          .from(B)
          .innerJoin(E, eq(E.id, B.establishmentId))
          .where(eq(B.id, id));
        if (!b) return;
        const read = await relire(b.b);
        const local = sql`(${R.occurredAt} AT TIME ZONE 'Europe/Paris')`;
        const stored = await dbx
          .select({
            kind: R.kind,
            day: sql<string>`to_char(${local}, 'YYYY-MM-DD')`,
            time: sql<string | null>`CASE WHEN ${R.hasTime} THEN to_char(${local}, 'HH24:MI') END`,
            item: R.item,
            conform: R.conform,
          })
          .from(R)
          .where(and(eq(R.batchId, id), isNull(R.cancelledAt)));
        const wrong = read ? lignesAReprendre(stored, read) : 0;
        await dbx.transaction(async (tx) => {
          // Deux passages en même temps, ou un import annulé pendant la relecture : le fichier est revérifié sous verrou.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`haccp_import:${establishmentId}`}))`);
          const [still] = await tx
            .select({ id: B.id })
            .from(B)
            .where(and(eq(B.id, id), pending));
          if (!still) return;
          await writeAudit(tx, {
            organizationId: b.b.organizationId,
            userId: null,
            action: ACTION,
            entityType: "haccp_import_batch",
            entityId: id,
            establishmentId,
            after: { lecture: LECTURE, wrong, unreadable: read === null },
            source: "planificateur",
          });
          checked++;
          if (!wrong) return;
          wrongFiles++;
          const href = `/haccp/importer?e=${establishmentId}`;
          // Douze mois importés font douze fichiers : une seule alerte, la page les montre tous.
          const [told] = await tx
            .select({ id: N.id })
            .from(N)
            .where(
              and(
                eq(N.organizationId, b.b.organizationId),
                eq(N.kind, IMPORT_A_REPRENDRE),
                eq(N.href, href),
                sql`${N.createdAt} > now() - interval '7 days'`,
              ),
            )
            .orderBy(asc(N.createdAt))
            .limit(1);
          if (told) return;
          await dispatchNotification(
            tx,
            b.b.organizationId,
            await membersWith(tx, b.b.organizationId, "haccp.manage", establishmentId),
            {
              category: "hygiene",
              kind: IMPORT_A_REPRENDRE,
              title: `Historique HACCP importé à relire ${aLieu(b.place)}`.slice(0, 200),
              body: "ALTAIR avait mal lu la conformité de certaines lignes de votre ancien logiciel. Ouvrez la page et appuyez sur « Relire ce fichier » : le fichier d'origine est gardé, rien n'est à renvoyer.",
              href,
              establishmentId,
            },
          );
        });
      },
      establishmentId,
    );
  suite.conclure();
  return { checked, wrong: wrongFiles };
}

/** Lignes à reprendre par import, d'après la relecture en arrière-plan. */
export async function importsAReprendre(ctx: AccessContext, ids: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!ids.length) return new Map<string, number>();
  const rows = await dbx
    .select({ id: L.entityId, wrong: sql<number>`(${L.after}->>'wrong')::int` })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.entityType, "haccp_import_batch"),
        sql`${L.entityId} in (${sql.join(
          ids.map((x) => sql`${x}`),
          sql`, `,
        )})`,
        eq(L.action, ACTION),
      ),
    );
  return new Map(rows.filter((r) => r.id && r.wrong > 0).map((r) => [r.id!, r.wrong]));
}

/** Reprend un import depuis son fichier d'origine : l'ancien est annulé avec son motif, le nouveau le remplace, ou rien ne change. */
export async function relireHaccpImport(ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const old = await haccpImportFile(ctx, id, dbx);
  if (old.cancelledAt) throw new HaccpError("Import déjà annulé.");
  return dbx.transaction(async (tx) => {
    await cancelHaccpImport(ctx, id, `Fichier relu le ${fmtDateTime(now)} : conformité corrigée`, tx as unknown as DB);
    const r = await commitHaccpImport(
      ctx,
      {
        establishmentId: old.establishmentId,
        fileName: old.fileName,
        bytes: old.file,
        kind: isImportKind(old.kind) ? old.kind : null,
      },
      // Date de l'import d'origine, comme au repérage : une ligne écartée alors comme datée du futur le reste (C01-321).
      old.createdAt,
      tx as unknown as DB,
    );
    return {
      added: r.added,
      message: `Fichier relu : ${pluriel(r.added, "ligne enregistrée", "lignes enregistrées")}.`,
    };
  });
}

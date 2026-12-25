/**
 * Nouveau code APE des établissements (NAF 2025, en vigueur le 1er janvier 2027), relu seul dans l'annuaire public des
 * entreprises. Le code APE figure sur les contrats et la DPAE : personne ne doit avoir à le ressaisir.
 * Seul le SIRET, déjà public, est envoyé. Rien ne change tant que l'annuaire ne publie pas le nouveau code.
 */
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { DirectoryError, lookupSiret, type DirectoryFetcher } from "@/lib/structure/company-directory";
import { isValidSiret } from "@/lib/structure/identifiers";
import { isNaf2025, isOutdatedApe, NAF_2025_START } from "@/lib/structure/naf";
import { writeAudit } from "@/lib/services/core/audit";

/** Pause entre deux appels : l'annuaire refuse les rafales. */
const PAUSE_MS = 300;
let lastDay: string | null = null;

/** Une fois par jour et par démarrage du serveur (planificateur). */
export async function runApeRefresh(today: string): Promise<{ checked: number; updated: number }> {
  if (today < NAF_2025_START || lastDay === today) return { checked: 0, updated: 0 };
  const r = await refreshApeCodes(today);
  // Noté après coup : en cas d'erreur, la passe suivante réessaie, et l'échec répété se signale (C12-083).
  lastDay = today;
  return r;
}

export async function refreshApeCodes(
  today: string,
  opts: { fetcher?: DirectoryFetcher; dbx?: DB; pauseMs?: number } = {},
): Promise<{ checked: number; updated: number }> {
  if (today < NAF_2025_START) return { checked: 0, updated: 0 };
  const dbx = opts.dbx ?? defaultDb;
  const E = schema.establishments,
    O = schema.organizations;
  const rows = await dbx
    .select({ id: E.id, organizationId: E.organizationId, siret: E.siret, apeCode: E.apeCode })
    .from(E)
    .innerJoin(O, eq(O.id, E.organizationId))
    .where(and(eq(O.isDemo, false), isNotNull(E.siret), isNotNull(E.apeCode), sql`${E.apeCode} !~ '[G-Y]$'`))
    .orderBy(asc(E.id));
  let checked = 0,
    updated = 0;
  for (const r of rows) {
    if (!isOutdatedApe(r.apeCode, today) || !isValidSiret(r.siret!)) continue;
    if (checked) await new Promise((ok) => setTimeout(ok, opts.pauseMs ?? PAUSE_MS));
    checked++;
    let found: string | null;
    try {
      found = (await lookupSiret(r.siret!, opts.fetcher, today))?.apeCode ?? null;
    } catch (e) {
      // Annuaire injoignable ou saturé : on s'arrête là, l'essai du lendemain reprendra.
      if (e instanceof DirectoryError) break;
      throw e;
    }
    if (!found || !isNaf2025(found)) continue;
    const next = found;
    await dbx.transaction(async (tx) => {
      const done = await tx
        .update(E)
        .set({ apeCode: next })
        // Même SIRET et même code qu'à la lecture : une correction faite entre-temps par le restaurant est gardée.
        .where(
          and(eq(E.id, r.id), eq(E.organizationId, r.organizationId), eq(E.siret, r.siret!), eq(E.apeCode, r.apeCode!)),
        )
        .returning({ id: E.id });
      if (!done.length) return;
      await writeAudit(tx, {
        organizationId: r.organizationId,
        userId: null,
        action: "establishment.ape_naf2025",
        entityType: "establishment",
        entityId: r.id,
        before: { apeCode: r.apeCode },
        after: { apeCode: next, source: "recherche-entreprises.api.gouv.fr" },
      });
      updated++;
    });
  }
  return { checked, updated };
}

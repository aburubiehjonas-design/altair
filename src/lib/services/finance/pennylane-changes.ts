/**
 * Pennylane en temps réel (lot 6 « Pennylane dans ALTAIR », lu le 17/12/2026 sur pennylane.readme.io) : toutes les
 * 5 minutes, ALTAIR lit les journaux de changements de Pennylane (GET /changelogs/{supplier_invoices|customer_invoices|
 * transactions}, `start_date` = dernier changement vu, 4 semaines gardées) et relit Pennylane dès qu'une pièce a changé.
 * Seulement pour les connexions dont la lecture automatique est activée. Tâche planifiée du serveur, sans personne derrière.
 */
import { and, asc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { PennylaneError, pennylaneGet, type Fetcher, type PennylaneKind } from "@/lib/pennylane/client";
import { PENNYLANE_PROVIDER, runPennylaneSync } from "@/lib/services/finance/pennylane";

const CHANGE_FEEDS = ["supplier_invoices", "customer_invoices", "transactions"] as const;
/** Audit Finance FI-12 (v0.601) : listes à relire pour chaque journal changé (une opération change aussi le solde). */
const FEED_KINDS: Record<(typeof CHANGE_FEEDS)[number], PennylaneKind[]> = {
  supplier_invoices: ["supplier_invoice"],
  customer_invoices: ["customer_invoice"],
  transactions: ["transaction", "bank_account"],
};
export const CHANGES_EVERY_MS = 5 * 60_000;

/** Lit les changements d'une connexion ; rend le nombre de pièces changées et le nouveau repère. */
async function readChanges(token: string, since: string, fetcher?: Fetcher) {
  let changed = 0;
  let last = since;
  const kinds = new Set<PennylaneKind>();
  for (const feed of CHANGE_FEEDS) {
    const body = (await pennylaneGet(token, `/changelogs/${feed}`, { start_date: since, limit: "1000" }, fetcher)) as {
      items?: unknown;
      has_more?: unknown;
    };
    const items = Array.isArray(body?.items) ? (body.items as Record<string, unknown>[]) : [];
    // `start_date` rend aussi le changement déjà vu (« à partir de ») : seuls les plus récents comptent.
    const fresh = items.filter(
      (i) => typeof i.processed_at === "string" && Date.parse(i.processed_at) > Date.parse(since),
    ) as { processed_at: string }[];
    const n = fresh.length + (body?.has_more ? 1 : 0);
    changed += n;
    if (n) for (const k of FEED_KINDS[feed]) kinds.add(k);
    for (const i of fresh) if (Date.parse(i.processed_at) > Date.parse(last)) last = i.processed_at;
  }
  return { changed, last, kinds: [...kinds] };
}

/** Passe du planificateur : relit Pennylane pour chaque connexion où quelque chose a changé. */
export async function runPennylaneChanges(now: Date = new Date(), dbx: DB = defaultDb, fetcher?: Fetcher) {
  const IC = schema.integrationConnections;
  const conns = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.provider, PENNYLANE_PROVIDER),
        eq(IC.autoSync, true),
        isNotNull(IC.secretEnc),
        ne(IC.status, "disabled"),
        organisationOuverte(IC.organizationId),
      ),
    )
    // Toutes : avec une limite et sans ordre, les restaurants au-delà n'étaient jamais relus (C12-041).
    .orderBy(asc(IC.id));
  let synced = 0;
  for (const c of conns) {
    const cfg = (c.publicConfig ?? {}) as Record<string, unknown>;
    const since =
      typeof cfg.changesSince === "string" && !Number.isNaN(Date.parse(cfg.changesSince)) ? cfg.changesSince : null;
    let next = now.toISOString();
    try {
      if (since) {
        const r = await readChanges(openPennylaneToken(c.secretEnc!), since, fetcher);
        next = r.last;
        if (r.changed) {
          // FI-12 : seules les listes qui ont changé sont relues (pas tout Pennylane à chaque changement).
          const res = await runPennylaneSync(
            c,
            { userId: null, trigger: "auto" },
            dbx,
            fetcher,
            now,
            undefined,
            r.kinds,
          );
          // Audit ChatGPT OPS-11 (v0.563) : le repère n'avance qu'après une lecture réussie (une liste en erreur, ou une
          // lecture déjà en cours, laisse le repère en place : les changements seront relus au prochain passage).
          const parts = Object.values(res);
          if (!parts.length || parts.some((p) => p?.error)) continue;
          synced++;
        }
      }
    } catch (e) {
      // Repère trop ancien (plus de 4 semaines) : on repart de maintenant ; autre erreur : on réessaie au prochain passage.
      if (!(e instanceof PennylaneError) || e.status !== 422) {
        console.error("[pennylane] changements", c.id, e instanceof PennylaneError ? e.message : e);
        continue;
      }
      // Repère expiré : une lecture complète rattrape tout avant de poser le nouveau repère (audit ChatGPT OPS-11).
      try {
        const res = await runPennylaneSync(c, { userId: null, trigger: "auto" }, dbx, fetcher, now);
        const parts = Object.values(res);
        if (!parts.length || parts.some((p) => p?.error)) continue;
        synced++;
      } catch (err) {
        console.error("[pennylane] rattrapage", c.id, err instanceof PennylaneError ? err.message : err);
        continue;
      }
    }
    // Seul le repère est écrit, dans la configuration relue en base (la lecture vient d'y enregistrer son résultat).
    await dbx
      .update(IC)
      .set({
        publicConfig: sql`coalesce(${IC.publicConfig}, '{}'::jsonb) || jsonb_build_object('changesSince', ${next}::text)`,
      })
      .where(and(eq(IC.id, c.id), eq(IC.organizationId, c.organizationId)));
  }
  return { connections: conns.length, synced };
}

/**
 * Lectures en parallèle sans risque (TEC-005, TEC-009).
 * - Sur le pool, plusieurs requêtes partent en même temps sur des connexions distinctes.
 * - Dans une transaction, il n'y a qu'UNE connexion : des requêtes lancées ensemble s'y empilent (avertissement de pg 8,
 *   refusé par pg 9). Elles sont alors exécutées l'une après l'autre.
 */
import { PgTransaction } from "drizzle-orm/pg-core";

/** Vrai si `dbx` est une transaction (une seule connexion). */
export const isTransaction = (dbx: unknown): boolean => dbx instanceof PgTransaction;

/** Comme Promise.all sur des fonctions, mais séquentiel dans une transaction. L'ordre des résultats est conservé.
 * Une fonction peut rendre une valeur déjà connue (`() => (utile ? lecture() : [])`). */
export async function allFor<const T extends readonly (() => unknown)[]>(
  dbx: unknown,
  tasks: T,
): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  type R = { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };
  if (!isTransaction(dbx)) return (await Promise.all(tasks.map((t) => t()))) as R;
  const out: unknown[] = [];
  for (const t of tasks) out.push(await t());
  return out as R;
}

/** Applique `fn` à chaque élément, `limit` à la fois au plus (1 dans une transaction). L'ordre des résultats est conservé. */
export async function mapLimit<I, O>(
  dbx: unknown,
  items: readonly I[],
  limit: number,
  fn: (item: I, index: number) => Promise<O>,
): Promise<O[]> {
  const n = isTransaction(dbx) ? 1 : Math.max(1, Math.floor(limit));
  const out = new Array<O>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

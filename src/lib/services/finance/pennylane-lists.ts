/**
 * Listes Pennylane lues en direct pour les gestes de Finance (lot 2 « Pennylane dans ALTAIR », 17/12/2026) :
 * catégories (GET /categories) et fournisseurs (GET /suppliers). Lecture seule, gardées 10 minutes en mémoire
 * par établissement et par jeton, pour ne pas rappeler Pennylane à chaque page.
 */
import { hash } from "node:crypto";
import { TtlCache } from "@/lib/cache/ttl";
import { cacheOubliable, oublierPartout } from "@/lib/cache/oubli-partage";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { pennylaneList, type Fetcher } from "@/lib/pennylane/client";
import { requireEstablishment } from "@/lib/services/core/scope";
import { connection } from "@/lib/services/finance/pennylane-commun";

export interface PlCategory {
  id: string;
  label: string;
  groupId: string | null;
}
export interface PlSupplier {
  id: string;
  name: string;
}

const TTL = 10 * 60 * 1000;
const cache = new TtlCache<{ value: unknown }>(TTL, 500);
cacheOubliable("pennylane-listes", () => cache.clear());
/** Vide le cache de toutes les copies du serveur (tests, et après la création d'un fournisseur ou d'un client). */
export const clearPennylaneLists = () => oublierPartout("pennylane-listes");

async function cached<T>(
  ctx: AccessContext,
  establishmentId: string,
  what: string,
  read: (token: string) => Promise<T>,
  dbx: DB,
): Promise<T | null> {
  assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled") return null;
  const token = openPennylaneToken(c.secretEnc);
  const key = `${what}:${establishmentId}:${hash("sha256", token).slice(0, 16)}`;
  const hit = cache.get(key);
  if (hit) return hit.value as T;
  const value = await read(token);
  cache.set(key, { value });
  return value;
}

const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : null);

/** Clé Pennylane enregistrée pour ce restaurant, sans interroger Pennylane. */
export async function pennylaneRelie(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  const c = await connection(ctx, establishmentId, dbx);
  return !!c?.secretEnc && c.status !== "disabled";
}

/** Toutes les catégories Pennylane (recettes et dépenses), par ordre alphabétique. */
export async function pennylaneAllCategories(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<(PlCategory & { direction: "in" | "out" | null })[] | null> {
  return cached(
    ctx,
    establishmentId,
    "categories",
    async (token) => {
      const { items } = await pennylaneList(token, "/categories", fetcher);
      return items
        .map((o) => ({
          id: str(o.id) ?? "",
          label: (str(o.label) ?? "").slice(0, 150),
          groupId: str((o.category_group as Record<string, unknown> | null)?.id),
          direction: o.direction === "cash_in" ? ("in" as const) : o.direction === "cash_out" ? ("out" as const) : null,
        }))
        .filter((c) => /^\d+$/.test(c.id) && c.label)
        .sort((a, b) => a.label.localeCompare(b.label, "fr"));
    },
    dbx,
  );
}

/** Catégories de dépenses Pennylane (hors catégories de recettes), par ordre alphabétique. */
export async function pennylaneCategories(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<PlCategory[] | null> {
  const all = await pennylaneAllCategories(ctx, establishmentId, dbx, fetcher);
  return all?.filter((c) => c.direction !== "in").map(({ id, label, groupId }) => ({ id, label, groupId })) ?? null;
}

/** Fournisseurs Pennylane, par ordre alphabétique. */
export async function pennylaneSuppliers(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<PlSupplier[] | null> {
  return cached(
    ctx,
    establishmentId,
    "suppliers",
    async (token) => {
      const { items } = await pennylaneList(token, "/suppliers", fetcher);
      return items
        .map((o) => ({ id: str(o.id) ?? "", name: (str(o.name) ?? "").slice(0, 200) }))
        .filter((s) => /^\d+$/.test(s.id) && s.name)
        .sort((a, b) => a.name.localeCompare(b.name, "fr"));
    },
    dbx,
  );
}

export interface PlCustomer {
  id: string;
  name: string;
  hasEmail: boolean;
}

/** Clients Pennylane (entreprises et particuliers), par ordre alphabétique. */
export async function pennylaneCustomers(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<PlCustomer[] | null> {
  return cached(
    ctx,
    establishmentId,
    "customers",
    async (token) => {
      const { items } = await pennylaneList(token, "/customers", fetcher);
      return items
        .map((o) => ({
          id: str(o.id) ?? "",
          name: (str(o.name) ?? [str(o.first_name), str(o.last_name)].filter(Boolean).join(" ")).slice(0, 200),
          hasEmail: Array.isArray(o.emails) && o.emails.some((e) => typeof e === "string" && e.includes("@")),
        }))
        .filter((c) => /^\d+$/.test(c.id) && c.name)
        .sort((a, b) => a.name.localeCompare(b.name, "fr"));
    },
    dbx,
  );
}

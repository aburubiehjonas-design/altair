/**
 * Numéros client par établissement (v0.296, demande du porteur du 09/12/2026 : « les fournisseurs de tous, mais chaque
 * établissement a son propre numéro client, pour ne pas faire d'erreur »). Saisis par le super-administrateur ALTAIR depuis la
 * fiche du client, et depuis la v0.336 par le restaurant lui-même sur la fiche du fournisseur (« chaque établissement gère tout
 * depuis son compte ») ; le bon de commande n'imprime que celui de l'établissement qui commande, jamais celui d'un autre.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { deLieu } from "@/lib/format/lieu";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { writeAudit } from "@/lib/services/core/audit";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

/** Erreur lisible pour un restaurant qui saisit ses numéros client (v0.336). */
export class CustomerRefError extends DomainError {}

type Meta = { ip: string | null };
const uuid = z.string().uuid();
const R = () => schema.supplierCustomerRefs;
const key = (establishmentId: string, supplierId: string) => `${establishmentId}|${supplierId}`;

async function assertAdmin(userId: string, dbx: DB) {
  if (!(await isPlatformAdmin(userId, dbx))) throw new PlatformAccessError();
}
async function loadOrg(organizationId: string, dbx: DB) {
  if (!uuid.safeParse(organizationId).success)
    throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  const [o] = await dbx
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(and(eq(schema.organizations.id, organizationId), isNull(schema.organizations.deletedAt)));
  if (!o) throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
}

/** Tableau fournisseurs × établissements d'un client, avec les numéros saisis et le nombre de cases à remplir. */
export async function listCustomerRefsUnscoped(adminUserId: string, organizationId: string, dbx: DB = defaultDb) {
  await assertAdmin(adminUserId, dbx);
  await loadOrg(organizationId, dbx);
  const S = schema.suppliers,
    E = schema.establishments;
  const [establishments, suppliers, rows] = await Promise.all([
    dbx
      .select({ id: E.id, name: E.name, city: E.city })
      .from(E)
      .where(eq(E.organizationId, organizationId))
      .orderBy(asc(E.name))
      .then((l) => rangerParNom(l, (x) => x.name)),
    dbx
      .select({ id: S.id, name: S.name, family: S.family })
      .from(S)
      .where(and(eq(S.organizationId, organizationId), isNull(S.archivedAt)))
      .orderBy(asc(S.name))
      .then((l) => rangerParNom(l, (x) => x.name)),
    dbx.select().from(R()).where(eq(R().organizationId, organizationId)),
  ]);
  const refs = new Map(rows.map((r) => [key(r.establishmentId, r.supplierId), r.customerRef]));
  const missing =
    suppliers.length * establishments.length -
    suppliers.reduce((n, s) => n + establishments.filter((e) => refs.has(key(e.id, s.id))).length, 0);
  return { establishments, suppliers, refs, missing };
}

export type CustomerRefEntry = { establishmentId: string; supplierId: string; customerRef: string };

/**
 * Enregistre la grille : case vide = numéro retiré. Refuse un même numéro pour deux établissements chez un même fournisseur
 * (message qui nomme l'établissement déjà titulaire), et tout établissement ou fournisseur d'un autre client.
 */
export async function setCustomerRefsUnscoped(
  adminUserId: string,
  organizationId: string,
  entries: CustomerRefEntry[],
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertAdmin(adminUserId, dbx);
  await loadOrg(organizationId, dbx);
  return saveRefs(dbx, organizationId, adminUserId, entries, meta, "admin_altair", (m) => new PlatformActionError(m));
}

/** Grille commune (Admin ALTAIR et restaurant) : contrôles, doublons refusés, journal. */
async function saveRefs(
  dbx: DB,
  organizationId: string,
  userId: string,
  entries: CustomerRefEntry[],
  meta: Meta,
  source: "admin_altair" | "restaurant",
  fail: (m: string) => Error,
) {
  const S = schema.suppliers,
    E = schema.establishments;
  const clean = entries
    .filter((x) => uuid.safeParse(x.establishmentId).success && uuid.safeParse(x.supplierId).success)
    .map((x) => ({ ...x, customerRef: x.customerRef.replace(/\s+/g, " ").trim() }));
  for (const x of clean)
    if (x.customerRef.length > 60)
      throw fail(`Numéro client trop long (60 caractères au plus) : « ${x.customerRef.slice(0, 20)}… ».`);
  return dbx.transaction(async (tx) => {
    const ests = await tx.select({ id: E.id, name: E.name }).from(E).where(eq(E.organizationId, organizationId));
    const estName = new Map(ests.map((e) => [e.id, e.name]));
    const supIds = [...new Set(clean.map((x) => x.supplierId))];
    const sups = supIds.length
      ? await tx
          .select({ id: S.id, name: S.name })
          .from(S)
          .where(and(eq(S.organizationId, organizationId), inArray(S.id, supIds)))
      : [];
    const supName = new Map(sups.map((s) => [s.id, s.name]));
    const wanted = new Map<string, CustomerRefEntry>();
    for (const x of clean) {
      if (!estName.has(x.establishmentId) || !supName.has(x.supplierId))
        throw fail("Établissement ou fournisseur d'un autre compte : rien n'a été enregistré.");
      wanted.set(key(x.establishmentId, x.supplierId), x);
    }
    const current = await tx.select().from(R()).where(eq(R().organizationId, organizationId));
    const final = new Map(current.map((r) => [key(r.establishmentId, r.supplierId), r.customerRef]));
    for (const [k, x] of wanted) {
      if (x.customerRef) final.set(k, x.customerRef);
      else final.delete(k);
    }
    // Doublons : même numéro chez un même fournisseur pour deux établissements.
    const seen = new Map<string, string>();
    for (const [k, ref] of final) {
      const [est, sup] = k.split("|") as [string, string];
      const d = `${sup}|${ref.toLowerCase()}`;
      const other = seen.get(d);
      if (other)
        throw fail(
          `Le numéro « ${ref} » chez ${supName.get(sup) ?? "ce fournisseur"} est déjà celui ${deLieu(estName.get(other) ?? "un autre restaurant")} : un numéro par établissement. Rien n'a été enregistré.`,
        );
      seen.set(d, est);
    }
    let changed = 0;
    const byKey = new Map(current.map((r) => [key(r.establishmentId, r.supplierId), r]));
    // Retraits et changements d'abord (l'index unique ne bloque pas un échange de numéros entre deux établissements).
    for (const [k, x] of wanted) {
      const cur = byKey.get(k);
      if (cur && cur.customerRef !== x.customerRef) {
        await tx.delete(R()).where(and(eq(R().establishmentId, x.establishmentId), eq(R().supplierId, x.supplierId)));
      }
    }
    for (const [k, x] of wanted) {
      const cur = byKey.get(k);
      if (cur?.customerRef === x.customerRef || (!cur && !x.customerRef)) continue;
      if (x.customerRef)
        await tx.insert(R()).values({
          organizationId,
          establishmentId: x.establishmentId,
          supplierId: x.supplierId,
          customerRef: x.customerRef,
          updatedBy: userId,
        });
      await writeAudit(tx, {
        organizationId,
        userId,
        action: "supplier.customer_ref",
        entityType: "supplier",
        entityId: x.supplierId,
        ip: meta.ip,
        before: { establishmentId: x.establishmentId, customerRef: cur?.customerRef ?? null },
        after: { establishmentId: x.establishmentId, customerRef: x.customerRef || null, source },
      });
      changed++;
    }
    return { changed };
  });
}

/** Numéros client d'un fournisseur pour les établissements accessibles à l'utilisateur (fiche fournisseur, v0.336). */
export async function supplierCustomerRefs(ctx: AccessContext, supplierId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!uuid.safeParse(supplierId).success) return [];
  const ests = (await listEstablishments(ctx, dbx)).map((r) => r.e);
  const rows = await dbx
    .select({ e: R().establishmentId, ref: R().customerRef })
    .from(R())
    .where(and(eq(R().organizationId, ctx.organizationId), eq(R().supplierId, supplierId)));
  const refs = new Map(rows.map((r) => [r.e, r.ref]));
  return ests.map((e) => ({ establishmentId: e.id, name: e.name, customerRef: refs.get(e.id) ?? null }));
}

/**
 * Le restaurant saisit lui-même ses numéros client chez un fournisseur (v0.336) : un par établissement, case vide = retiré,
 * même numéro pour deux établissements refusé. Seuls les établissements de son périmètre.
 */
export async function setSupplierCustomerRefs(
  ctx: AccessContext,
  supplierId: string,
  refs: { establishmentId: string; customerRef: string }[],
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  if (!uuid.safeParse(supplierId).success)
    throw new CustomerRefError("Fournisseur introuvable.", { code: "introuvable" });
  const [sup] = await dbx
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.id, supplierId),
        eq(schema.suppliers.organizationId, ctx.organizationId),
        isNull(schema.suppliers.deletedAt),
      ),
    );
  if (!sup) throw new CustomerRefError("Fournisseur introuvable.", { code: "introuvable" });
  for (const r of refs) await requireEstablishment(ctx, r.establishmentId, dbx);
  return saveRefs(
    dbx,
    ctx.organizationId,
    ctx.userId,
    refs.map((r) => ({ ...r, supplierId })),
    meta,
    "restaurant",
    (m) => new CustomerRefError(m),
  );
}

/** Numéro client de l'établissement qui commande chez ce fournisseur ; null = à saisir (jamais celui d'un autre établissement). */
export async function customerRefFor(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  supplierId: string,
): Promise<string | null> {
  const [r] = await dbx
    .select({ ref: R().customerRef })
    .from(R())
    .where(
      and(
        eq(R().organizationId, organizationId),
        eq(R().establishmentId, establishmentId),
        eq(R().supplierId, supplierId),
      ),
    );
  return r?.ref ?? null;
}

/** Fournisseurs pour lesquels l'établissement a son numéro client (Commander : alerte avant l'envoi s'il manque). */
export async function suppliersWithCustomerRef(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<Set<string>> {
  assertPermission(ctx, "purchases.view");
  if (!uuid.safeParse(establishmentId).success) return new Set();
  const rows = await dbx
    .select({ id: R().supplierId })
    .from(R())
    .where(and(eq(R().organizationId, ctx.organizationId), eq(R().establishmentId, establishmentId)));
  return new Set(rows.map((r) => r.id));
}

export const listCustomerRefs = (...a: Parameters<typeof listCustomerRefsUnscoped>) =>
  withoutTenant(() => listCustomerRefsUnscoped(...a));
export const setCustomerRefs = (...a: Parameters<typeof setCustomerRefsUnscoped>) =>
  withoutTenant(() => setCustomerRefsUnscoped(...a));

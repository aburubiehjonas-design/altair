import { ordreNom } from "@/lib/db/contient";
import { and, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertEstablishment, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { cache } from "react";

/**
 * Lecture de l'établissement mémorisée pour l'affichage en cours (v0.232) : une page HACCP la demandait jusqu'à 24 fois.
 * Seulement hors transaction (base par défaut) ; hors rendu React, aucun effet (chaque appel lit la base).
 */
const establishmentRow = cache(async (organizationId: string, establishmentId: string) => {
  const [e] = await defaultDb
    .select()
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, organizationId)),
    );
  return e ?? null;
});

/** Forme d'un identifiant (uuid) : sans elle, PostgreSQL refuse la requête (« invalid input syntax for type uuid »). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** À vérifier avant de chercher une ligne par un identifiant reçu : mal formé, il est « introuvable », pas une panne (C19-225). */
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/**
 * Vérifie qu'un établissement appartient au tenant ET au périmètre de l'utilisateur.
 * Un identifiant vide ou mal formé (champ oublié, requête fabriquée à la main) est un refus, pas une erreur 500
 * (chantier sécurité v0.864).
 */
export async function requireEstablishment(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  if (!isUuid(establishmentId)) throw new PermissionDeniedError("establishment");
  assertEstablishment(ctx, establishmentId);
  const e =
    dbx === defaultDb
      ? await establishmentRow(ctx.organizationId, establishmentId)
      : (
          await dbx
            .select()
            .from(schema.establishments)
            .where(
              and(
                eq(schema.establishments.id, establishmentId),
                eq(schema.establishments.organizationId, ctx.organizationId),
              ),
            )
        )[0];
  if (!e) throw new PermissionDeniedError("establishment");
  return e;
}

/**
 * Établissement de la fiche du salarié connecté, pour ses propres heures (C06-332). Son compte peut être limité à un autre
 * restaurant (accès modifié dans Membres) : « Mon espace » répondait alors par une page d'erreur. Comme au pointage par
 * téléphone, la vérification porte sur sa fiche, déjà lue avec son compte (`myEmployee`), jamais sur un identifiant reçu.
 */
export const requireOwnEstablishment = (ctx: AccessContext, me: { establishmentId: string }, dbx: DB = defaultDb) =>
  requireEstablishment({ ...ctx, establishmentIds: [me.establishmentId] }, me.establishmentId, dbx);

/** Réglage partagé par tous les établissements du compte, demandé par une personne qui n'en voit qu'une partie. */
export class SharedSettingError extends PermissionDeniedError {
  constructor(
    message = "Ce réglage sert à tous vos établissements : seul un responsable de tous les établissements peut le changer.",
  ) {
    super("establishment");
    this.message = message;
    this.name = "SharedSettingError";
  }
}

/** La personne voit-elle tous les établissements du compte ? Vrai aussi pour un accès limité qui les couvre tous. */
export async function coversAllEstablishments(ctx: AccessContext, dbx: DB = defaultDb): Promise<boolean> {
  if (ctx.establishmentIds === null) return true;
  const rows = await dbx
    .select({ id: schema.establishments.id })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, ctx.organizationId));
  return rows.every((e) => ctx.establishmentIds!.includes(e.id));
}

/**
 * À appeler avant de changer ce qui vaut pour tout le compte (fournisseur archivé, règle de banque, avis de paiement…) :
 * une personne limitée à un restaurant ne modifie pas ce qu'utilisent les autres (audit 360°, C13-015).
 */
export async function requireAllEstablishments(ctx: AccessContext, dbx: DB = defaultDb): Promise<void> {
  if (!(await coversAllEstablishments(ctx, dbx))) throw new SharedSettingError();
}

/** La personne voit-elle tous les établissements de cette société ? */
export async function coversCompany(ctx: AccessContext, companyId: string, dbx: DB = defaultDb): Promise<boolean> {
  if (ctx.establishmentIds === null) return true;
  const E = schema.establishments;
  const rows = await dbx
    .select({ id: E.id })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.companyId, companyId)));
  return rows.every((e) => ctx.establishmentIds!.includes(e.id));
}

/** À appeler avant de changer la fiche d'une société : elle vaut pour tous ses établissements (C13-022). */
export async function requireWholeCompany(ctx: AccessContext, companyId: string, dbx: DB = defaultDb): Promise<void> {
  if (!(await coversCompany(ctx, companyId, dbx)))
    throw new SharedSettingError(
      "Ces informations servent à tous les établissements de la société : seul un responsable de tous ces établissements peut les changer.",
    );
}

/** « all » = tous les établissements accessibles (mode groupe). */
export async function resolveEstablishmentScope(
  ctx: AccessContext,
  selection: string | "all",
  dbx: DB = defaultDb,
): Promise<string[]> {
  if (selection === "all") {
    // Même périmètre que listEstablishments (account/structure), lu ici pour que scope ne dépende pas de structure
    // (qui l'importe) : audit d'architecture ARC-08, plus de cycle d'imports.
    const E = schema.establishments;
    const rows = await dbx
      .select({ id: E.id })
      .from(E)
      .where(
        ctx.establishmentIds === null
          ? eq(E.organizationId, ctx.organizationId)
          : and(
              eq(E.organizationId, ctx.organizationId),
              inArray(
                E.id,
                ctx.establishmentIds.length ? [...ctx.establishmentIds] : ["00000000-0000-0000-0000-000000000000"],
              ),
            ),
      )
      .orderBy(ordreNom(E.name));
    return rows.map((r) => r.id);
  }
  await requireEstablishment(ctx, selection, dbx);
  return [selection];
}

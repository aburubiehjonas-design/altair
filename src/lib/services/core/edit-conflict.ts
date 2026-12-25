import { and, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";

/** Champ caché posé par `<OpenedSince />` : temps écoulé, en millisecondes, depuis l'ouverture de la fiche ou le dernier envoi. */
export const OPENED_SINCE = "ouvertDepuis";
const MAX_MS = 7 * 86_400_000;
/** Fiches dont `entityId` est l'établissement lui-même. */
const PAR_ETABLISSEMENT = ["establishment", "sales_guide", "haccp_day_settings"];
/** Fiches communes à toute la société : tout le monde peut savoir qui les a changées. */
const COMMUNES = ["supplier", "purchase_item", "recipe", "customer"];

/**
 * Fiche modifiée par une autre personne pendant qu'on la remplissait (v0.844) : avant, le dernier enregistrement effaçait
 * l'autre sans rien dire. Lu dans le journal d'audit, donc sans colonne ni migration. Rend le message à afficher, ou `null`.
 * Appelé avant le contrôle du service : une fiche d'un établissement que la personne n'a pas ne dit rien, et si le journal ne
 * dit pas l'établissement, le nom n'est pas donné à qui n'a pas tous les restaurants (C13-062).
 * Un deuxième envoi passe : la personne a été prévenue et garde sa version.
 * `part` : quand plusieurs fiches partagent le même `entityId` (étape de vente, mois d'un objectif), ce qui les distingue dans `after` au journal.
 * `detail` : ce qui diffère, quand on sait le dire. Sans lui, il faut rouvrir la fiche (l'appli n'a pas d'onglets).
 */
export async function changedByOther(
  ctx: AccessContext,
  what: {
    entityType: string;
    entityId: string;
    /** Un ou plusieurs gestes du journal qui changent la même fiche. */
    action: string | readonly string[];
    part?: { key: "id" | "month" | "months"; value: string };
    label?: string;
    detail?: () => Promise<string>;
  },
  form: FormData,
  dbx: DB = defaultDb,
): Promise<string | null> {
  const elapsed = Number(form.get(OPENED_SINCE) ?? NaN);
  if (!what.entityId || !Number.isFinite(elapsed) || elapsed < 0) return null;
  if (PAR_ETABLISSEMENT.includes(what.entityType) && !canAccessEstablishment(ctx, what.entityId)) return null;
  const A = schema.auditLog;
  const [last] = await dbx
    .select({ at: A.createdAt, name: schema.users.displayName, establishmentId: A.establishmentId })
    .from(A)
    .innerJoin(schema.users, eq(schema.users.id, A.userId))
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.entityType, what.entityType),
        eq(A.entityId, what.entityId),
        inArray(A.action, [what.action].flat()),
        ne(A.userId, ctx.userId),
        ...(what.part
          ? [
              what.part.key === "months"
                ? sql`${A.after}->'months' @> ${JSON.stringify([what.part.value])}::jsonb`
                : sql`${A.after}->>${what.part.key} = ${what.part.value}`,
            ]
          : []),
        gt(A.createdAt, new Date(Date.now() - Math.min(elapsed, MAX_MS))),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  if (!last || (last.establishmentId && !canAccessEstablishment(ctx, last.establishmentId))) return null;
  const known =
    ctx.establishmentIds === null ||
    !!last.establishmentId ||
    [...PAR_ETABLISSEMENT, ...COMMUNES].includes(what.entityType);
  const hour = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
  }).format(last.at);
  const detail = what.detail ? await what.detail() : "";
  const see = detail || "Pour voir ses changements, rouvrez la page (sur ordinateur, dans un autre onglet).";
  return `${known ? last.name : "Une autre personne"} a modifié ${what.label ?? "cette fiche"} à ${hour}, pendant que vous la remplissiez. Rien n'est enregistré. ${see} Enregistrez à nouveau pour garder votre version.`;
}

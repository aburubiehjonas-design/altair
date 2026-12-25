/**
 * Comptes techniques des tablettes partagées (`…@tablettes.altair.invalid`, désactivés pour la connexion) : un par appareil
 * (« appareil-<tablette> »), et un par salarié et par appareil (« personne-<tablette>-<salarié> », affiché « Prénom N. · … »).
 * Ils signent les relevés ; ce ne sont pas des personnes de plus.
 */
import { like, and, inArray, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

const TABLET_DOMAIN = "@tablettes.altair.invalid";
export const tabletDeviceEmail = (deviceId: string) => `appareil-${deviceId}${TABLET_DOMAIN}`;
export const tabletPersonEmail = (deviceId: string, employeeId: string) =>
  `personne-${deviceId}-${employeeId}${TABLET_DOMAIN}`;
/** Forme exacte de `tabletPersonEmail` : une autre adresse du même domaine ferait échouer la conversion, et la page (C13-117). */
const PERSON = `^personne(-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}){2}${TABLET_DOMAIN.replaceAll(".", "\\.")}$`;

/**
 * À joindre au journal d'audit pour compter des personnes : `who` est la personne derrière le compte de la tablette (son propre
 * compte si sa fiche en a un, sinon sa fiche salarié), et rien pour l'appareil lui-même. Petite table, jointe une seule fois.
 */
export function tabletPeopleJoin(log: "l" | "audit_log"): SQL {
  return sql`LEFT JOIN (
      SELECT a.id, coalesce(te.user_id, a.employee_id) AS who FROM (
        SELECT id, CASE WHEN email ~ ${PERSON} THEN substring(email from 47 for 36)::uuid END AS employee_id
        FROM users WHERE email LIKE ${`%${TABLET_DOMAIN}`}
      ) a LEFT JOIN employees te ON te.id = a.employee_id
    ) tp ON tp.id = ${sql.raw(log)}.user_id`;
}
/** Personne d'une ligne du journal jointe par `tabletPeopleJoin` ; null pour un appareil ou un automatisme. */
export const personOf = (log: "l" | "audit_log"): SQL =>
  sql`CASE WHEN tp.id IS NULL THEN ${sql.raw(log)}.user_id ELSE tp.who END`;

/** Efface le nom des salariés resté sur les comptes de tablette : tous ceux d'une société, de certaines fiches, ou de tablettes. */
export async function forgetTabletPeople(
  tx: Pick<DB, "update">,
  organizationId: string,
  only: { employeeIds?: readonly string[]; deviceIds?: readonly string[] } = {},
): Promise<void> {
  const U = schema.users;
  const { employeeIds, deviceIds } = only;
  if (employeeIds?.length === 0 || deviceIds?.length === 0) return;
  await tx
    .update(U)
    .set({ displayName: "Compte supprimé" })
    .where(
      and(
        sql`${U.createdByOrganizationId} = ${organizationId}`,
        like(U.email, `personne-%${TABLET_DOMAIN}`),
        deviceIds ? inArray(sql`substring(${U.email} from 10 for 36)`, [...deviceIds]) : undefined,
        employeeIds ? inArray(sql`substring(${U.email} from 47 for 36)`, [...employeeIds]) : undefined,
      ),
    );
}

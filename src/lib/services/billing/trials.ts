/**
 * Une seule période gratuite par entreprise : elle ne se reprend ni avec une autre adresse e-mail, ni en supprimant le
 * compte puis en se réinscrivant. Les empreintes (HMAC) du SIREN, de l'adresse e-mail du propriétaire et du restaurant
 * (nom et code postal) survivent à la suppression du compte ; aucune donnée en clair n'est gardée.
 */
import { createHash, createHmac } from "node:crypto";
import { and, asc, eq, inArray, lt, ne } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const T = schema.billingTrials;
/** Durée de conservation des empreintes (politique de confidentialité). */
export const TRIAL_KEEP_YEARS = 3;

/** Adresse sans les variantes qui arrivent dans la même boîte : « a.b+1@gmail.com » et « ab@gmail.com ». */
export function canonicalEmail(email: string): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const base = local.split("+")[0]!;
  const google = domain === "gmail.com" || domain === "googlemail.com";
  return google ? `${base.replaceAll(".", "")}@gmail.com` : `${base}@${domain}`;
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();

/** Empreinte d'une valeur : HMAC avec une clé tirée de la clé de chiffrement du serveur. */
function fingerprint(value: string): string {
  const hex = process.env.ALTAIR_ENCRYPTION_KEY ?? "";
  const key = createHash("sha256").update(`altair:periodes-gratuites:v1:${hex}`).digest();
  return createHmac("sha256", key).update(value).digest("hex");
}

export function trialKeys(f: {
  sirens: readonly (string | null)[];
  emails: readonly string[];
  places: readonly { name: string; postalCode: string | null }[];
}): string[] {
  const values = [
    ...f.sirens.filter((s): s is string => !!s && /^\d{9}$/.test(s)).map((s) => `siren:${s}`),
    ...f.emails.map((e) => `mail:${canonicalEmail(e)}`),
    ...f.places.flatMap((p) => {
      const name = plain(p.name);
      return name.length >= 3 && p.postalCode ? [`lieu:${name}:${p.postalCode}`] : [];
    }),
  ];
  return [...new Set(values)].map(fingerprint);
}

/** Empreintes actuelles d'un compte : SIREN de ses sociétés et établissements, propriétaires, restaurants. */
async function accountKeys(tx: Tx | DB, organizationId: string): Promise<string[]> {
  const [companies, places, owners] = await Promise.all([
    tx
      .select({ siren: schema.companies.siren })
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, organizationId)),
    tx
      .select({
        name: schema.establishments.name,
        postalCode: schema.establishments.postalCode,
        siret: schema.establishments.siret,
      })
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, organizationId)),
    tx
      .select({ email: schema.users.email })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(
        and(
          eq(schema.memberships.organizationId, organizationId),
          eq(schema.memberships.role, "owner"),
          eq(schema.memberships.viaGroup, false),
        ),
      ),
  ]);
  return trialKeys({
    sirens: [...companies.map((c) => c.siren), ...places.map((p) => p.siret?.slice(0, 9) ?? null)],
    emails: owners.map((o) => o.email),
    places,
  });
}

/** Fin de la période gratuite déjà donnée à la même entreprise par un autre compte, sinon null. */
export async function earlierTrial(tx: Tx | DB, organizationId: string): Promise<Date | null> {
  const keys = await accountKeys(tx, organizationId);
  if (!keys.length) return null;
  const [found] = await tx
    .select({ freeUntil: T.freeUntil })
    .from(T)
    .where(and(inArray(T.keyHash, keys), ne(T.accountRef, organizationId)))
    .orderBy(asc(T.freeUntil))
    .limit(1);
  return found?.freeUntil ?? null;
}

/** Garde les empreintes du compte ; celles d'un compte plus ancien restent les siennes. */
export async function rememberTrial(tx: Tx | DB, organizationId: string, freeUntil: Date): Promise<void> {
  const keys = await accountKeys(tx, organizationId);
  if (!keys.length) return;
  await tx
    .insert(T)
    .values(keys.map((keyHash) => ({ keyHash, accountRef: organizationId, freeUntil })))
    .onConflictDoNothing();
}

export async function purgeOldTrials(dbx: DB, now: Date): Promise<void> {
  const limit = new Date(now);
  limit.setUTCFullYear(limit.getUTCFullYear() - TRIAL_KEEP_YEARS);
  await dbx.delete(T).where(lt(T.freeUntil, limit));
}

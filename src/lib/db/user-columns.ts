/**
 * Colonnes de `users` lisibles sous le rôle de cloisonnement `altair_tenant` (K-644, audit sécurité du 21/12/2026).
 *
 * La table `users` n'a pas de RLS (un compte peut appartenir à plusieurs organisations). Depuis la migration
 * 0287_comptes_secrets_caches, `altair_tenant` n'a plus le droit de lire `password_hash` ni `totp_secret_enc` : même une
 * injection SQL dans une page d'un restaurant ne pourrait pas lire les empreintes de mots de passe ni les secrets TOTP.
 *
 * Conséquence pour le code : sous une organisation liée (page, action, route connectée), une lecture de `users` doit
 * nommer ses colonnes (`userColumns`) ; seule une vérification de mot de passe ou de code lit les secrets, avec
 * `withoutTenant` (rôle propriétaire), et toujours pour un compte précis.
 */
import { getTableColumns } from "drizzle-orm";
import { users } from "./schema";

/** Colonnes que `altair_tenant` ne peut pas lire (la migration et le test `comptes-secrets` gardent la même liste). */
export const USER_SECRET_COLUMNS = ["password_hash", "totp_secret_enc"] as const;

const { passwordHash: _passwordHash, totpSecretEnc: _totpSecretEnc, ...publicColumns } = getTableColumns(users);

/** Toutes les colonnes de `users` sauf les secrets : à utiliser pour toute lecture qui peut tourner sous une organisation liée. */
export const userColumns = publicColumns;

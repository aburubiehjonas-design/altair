import { createHash, createHmac } from "node:crypto";
import { schema, type DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Données personnelles jamais copiées dans le journal d'audit (TRA-004, RGPD : minimisation). Le journal est en ajout seul
 * et chaîné : ce qui y entre n'en sort plus. On garde le nom du champ et une empreinte courte (HMAC à clé), qui suffit à
 * voir qu'un champ a changé entre « avant » et « après » sans révéler sa valeur.
 */
const ALWAYS_MASKED = new Set([
  "birthDate", "birthPlace", "birthName", "nationality", "birthCountry", "birthDepartment", "familySituation",
  "workPermitType", "workPermitNumber", "workPermitExpiry", "socialSecurity", "socialSecurityEnc", "nir", "iban", "ibanEnc", "bic", "accountHolder",
  "addressLine", "address", "postalCode", "emergencyContact", "emergencyPhone", "disability", "medicalVisitDate", "medicalVisitNextDue",
  "reinforcedMedical", "allergies", "birthday", "clientAddress", "passwordHash", "totpSecretEnc", "pinHash",
]);
/** Coordonnées : masquées pour les personnes suivies dans ALTAIR (salariés, clients, candidats, réservations). */
const CONTACT = new Set(["email", "phone", "city", "clientEmail", "clientPhone", "personalEmail", "notificationPhone"]);
const PEOPLE = new Set(["employee", "customer", "candidate", "reservation", "waitlist_entry", "event_quote", "privacy_request"]);

function maskKey(): Buffer | null {
  const hex = process.env.ALTAIR_ENCRYPTION_KEY ?? "";
  return /^[0-9a-f]{64}$/i.test(hex) ? createHash("sha256").update(`altair-audit-mask:${hex}`).digest() : null;
}

function masked(field: string, value: unknown, key: Buffer | null): string {
  if (!key) return "[masqué]";
  return `[masqué · ${createHmac("sha256", key).update(`${field}\u0000${JSON.stringify(value)}`).digest("hex").slice(0, 8)}]`;
}

/** Copie de `v` où les champs personnels sont remplacés par « [masqué · empreinte] » (null reste null). */
export function maskPersonalData(entityType: string, v: unknown, key: Buffer | null = maskKey(), depth = 0): unknown {
  if (v === null || v === undefined || depth > 6) return v ?? null;
  if (Array.isArray(v)) return v.map((x) => maskPersonalData(entityType, x, key, depth + 1));
  if (typeof v !== "object" || v instanceof Date) return v;
  const people = PEOPLE.has(entityType);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (x !== null && x !== undefined && x !== "" && (ALWAYS_MASKED.has(k) || (people && CONTACT.has(k)))) out[k] = masked(k, x, key);
    else out[k] = maskPersonalData(entityType, x, key, depth + 1);
  }
  return out;
}

export async function writeAudit(
  dbx: DB | Tx,
  entry: { organizationId: string | null; userId: string | null; action: string; entityType: string; entityId?: string | null; before?: unknown; after?: unknown; ip?: string | null },
): Promise<void> {
  await dbx.insert(schema.auditLog).values({
    organizationId: entry.organizationId,
    userId: entry.userId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    before: maskPersonalData(entry.entityType, entry.before ?? null),
    after: maskPersonalData(entry.entityType, entry.after ?? null),
    ip: entry.ip ?? null,
  });
}

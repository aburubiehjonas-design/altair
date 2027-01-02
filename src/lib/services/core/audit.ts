import { createHash, createHmac } from "node:crypto";
import { ecrireJournal } from "@/lib/db/journal-differe";
import type { DB } from "@/lib/db/pool";
import { currentRequestMeta } from "@/lib/web/request-meta";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Données personnelles jamais copiées dans le journal d'audit (TRA-004, RGPD : minimisation). Le journal est en ajout seul
 * et chaîné : ce qui y entre n'en sort plus. On garde le nom du champ et une empreinte courte (HMAC à clé), qui suffit à
 * voir qu'un champ a changé entre « avant » et « après » sans révéler sa valeur.
 */
const ALWAYS_MASKED = new Set([
  "birthDate",
  "birthPlace",
  "birthName",
  "nationality",
  "birthCountry",
  "birthDepartment",
  "familySituation",
  "workPermitType",
  "workPermitNumber",
  "workPermitExpiry",
  "workPermits",
  "socialSecurity",
  "socialSecurityEnc",
  "nir",
  "iban",
  "ibanEnc",
  "bic",
  "accountHolder",
  "addressLine",
  "address",
  "postalCode",
  "emergencyContact",
  "emergencyPhone",
  "disability",
  "medicalVisitDate",
  "medicalVisitNextDue",
  "reinforcedMedical",
  "allergies",
  "birthday",
  "clientAddress",
  "passwordHash",
  "totpSecretEnc",
  "pinHash",
]);
/**
 * Jetons de liens, secrets et empreintes (chantier 13, C13-009) : reconnus à leur nom, pour qu'un champ ajouté plus tard ne
 * puisse pas entrer en clair dans un journal qui ne s'efface pas.
 */
const SECRET_FIELD = /(token|secret|password|apikey|privatekey|hash|enc)$/i;
/**
 * Empreintes d'un contenu, pas d'un secret : elles restent lisibles. `fileHash` évite de déposer deux fois le même fichier
 * chez Pennylane (FI-18), les autres prouvent ce qui a été signé.
 */
const CONTENT_HASH = new Set(["fileHash", "contentHash", "hoursHash", "hash"]);
const isSecretField = (field: string, value: unknown): boolean =>
  typeof value === "string" && SECRET_FIELD.test(field) && !CONTENT_HASH.has(field);
/** Textes libres écrits sur une personne : masqués pour les objets « personne ». */
const FREE_TEXT = new Set(["notes", "internalNote", "request"]);
/** Coordonnées : masquées pour les personnes suivies dans ALTAIR (salariés, clients, candidats, réservations). */
const CONTACT = new Set(["email", "phone", "city", "clientEmail", "clientPhone", "personalEmail", "notificationPhone"]);
const PEOPLE = new Set([
  "employee",
  "customer",
  "candidate",
  "reservation",
  "reservation_waitlist",
  "lead",
  "event_quote",
  "review",
  "privacy_request",
]);
/**
 * Comptes : l'adresse et le nom d'utilisateur sont effacés quand la personne supprime son compte, le journal ne s'efface pas
 * (C18-076). L'empreinte suffit à vérifier une ancienne adresse que la personne donne elle-même.
 */
const ACCOUNTS = new Set(["user", "membership"]);
const ACCOUNT_FIELDS = new Set(["email", "username", "notificationPhone"]);
/**
 * Clients : leur nom et ce qu'on note sur eux sont masqués aussi (C13-124). Le client peut demander son effacement, le journal
 * ne s'efface pas : le nom se relit sur la fiche tant qu'elle existe (`entityNames`, audit-journal.ts). Un salarié garde son
 * nom au journal.
 */
const CLIENTS = new Set(["customer", "reservation", "reservation_waitlist", "lead", "event_quote", "review"]);
const CLIENT_FIELDS = new Set(["name", "contactName", "clientName", "author", "fingerprint", "note", "replyText"]);
const DEJA_MASQUE = /^\[masqué( · [0-9a-f]{8})?\]$/;

function maskKey(): Buffer | null {
  const hex = process.env.ALTAIR_ENCRYPTION_KEY ?? "";
  return /^[0-9a-f]{64}$/i.test(hex) ? createHash("sha256").update(`altair-audit-mask:${hex}`).digest() : null;
}

function masked(field: string, value: unknown, key: Buffer | null): string {
  if (!key) return "[masqué]";
  return `[masqué · ${createHmac("sha256", key)
    .update(`${field}\u0000${JSON.stringify(value)}`)
    .digest("hex")
    .slice(0, 8)}]`;
}

/**
 * Copie de `v` où les champs personnels sont remplacés par « [masqué · empreinte] » (null reste null). Sert à l'écriture et à la
 * relecture des anciennes lignes : une valeur déjà masquée garde son empreinte.
 */
export function maskPersonalData(entityType: string, v: unknown, key: Buffer | null = maskKey(), depth = 0): unknown {
  if (v === null || v === undefined || depth > 8) return v ?? null;
  if (Array.isArray(v)) return v.map((x) => maskPersonalData(entityType, x, key, depth + 1));
  if (typeof v !== "object" || v instanceof Date) return v;
  const people = PEOPLE.has(entityType),
    client = CLIENTS.has(entityType),
    account = ACCOUNTS.has(entityType);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (
      x !== null &&
      x !== undefined &&
      x !== "" &&
      (ALWAYS_MASKED.has(k) ||
        isSecretField(k, x) ||
        (people && (CONTACT.has(k) || FREE_TEXT.has(k))) ||
        (client && CLIENT_FIELDS.has(k)) ||
        (account && ACCOUNT_FIELDS.has(k)))
    )
      out[k] = typeof x === "string" && DEJA_MASQUE.test(x) ? x : masked(k, x, key);
    else out[k] = maskPersonalData(entityType, x, key, depth + 1);
  }
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Champs lus comme « motif » dans les données de l'événement quand l'appelant n'en donne pas (TRA-003). */
const REASON_KEYS = ["reason", "cancelReason", "decisionNote", "motif"] as const;

function field(v: unknown, k: string): unknown {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>)[k] : undefined;
}

/**
 * Réglages tenus par restaurant, dont la fiche porte l'identifiant du restaurant (C07-309). Sans cette liste, une fermeture ou
 * le plan de maîtrise sanitaire s'écrivait sans restaurant : introuvable avec le filtre, et caché au responsable d'un seul site.
 */
export const FICHES_DU_RESTAURANT: readonly string[] = [
  "haccp_day_settings",
  "haccp_pms_profile",
  "establishment_regulatory_profile",
  "sales_guide",
];

/** Établissement concerné : donné, sinon `establishmentId` de « après » puis « avant », sinon l'objet lui-même s'il est un établissement. */
export function auditEstablishment(entry: {
  establishmentId?: string | null;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}): string | null {
  for (const c of [
    entry.establishmentId,
    field(entry.after, "establishmentId"),
    field(entry.before, "establishmentId"),
    entry.entityType === "establishment" || FICHES_DU_RESTAURANT.includes(entry.entityType)
      ? entry.entityId
      : undefined,
  ]) {
    if (typeof c === "string" && UUID.test(c)) return c;
  }
  return null;
}

/** Motif : donné, sinon le premier champ de motif non vide de « après » (500 caractères au plus). */
export function auditReason(entry: { reason?: string | null; after?: unknown }): string | null {
  const c =
    entry.reason ?? REASON_KEYS.map((k) => field(entry.after, k)).find((x) => typeof x === "string" && x.trim() !== "");
  return typeof c === "string" && c.trim() !== "" ? c.trim().slice(0, 500) : null;
}

export type AuditEntry = {
  organizationId: string | null;
  userId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  /** Contexte (TRA-003) : déduit automatiquement quand il n'est pas donné. */
  establishmentId?: string | null;
  reason?: string | null;
  source?: string | null;
  userAgent?: string | null;
};

/**
 * « Avant » de même forme que « après » (C07-140) : le journal compare champ par champ, un champ absent d'un côté passerait
 * pour modifié. Un champ vide vaut null des deux côtés.
 */
export function avantComme(avant: object, apres: object): Record<string, unknown> {
  const lu = avant as Record<string, unknown>;
  return Object.fromEntries(Object.keys(apres).map((k) => [k, lu[k] === "" ? null : (lu[k] ?? null)]));
}

export async function writeAudit(dbx: DB | Tx, entry: AuditEntry): Promise<void> {
  const req = currentRequestMeta();
  await ecrireJournal(dbx, {
    organizationId: entry.organizationId,
    userId: entry.userId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    before: maskPersonalData(entry.entityType, entry.before ?? null),
    after: maskPersonalData(entry.entityType, entry.after ?? null),
    ip: entry.ip ?? req.ip,
    establishmentId: auditEstablishment(entry),
    reason: auditReason(entry),
    source: (entry.source ?? (req.assistance ? "assistance" : req.inRequest ? "web" : "systeme")).slice(0, 40),
    userAgent: entry.userAgent ?? req.userAgent,
  });
}

import { eq, and, asc, type SQL } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { open } from "@/lib/auth/secret-box";
import { csvTable } from "@/lib/web/csv";
import { type ZipEntry } from "@/lib/files/zip";
import { requestTypeLabel, requestStatusLabel } from "@/lib/privacy/templates";
import { loadRequest, PrivacyError, P } from "@/lib/services/compliance/privacy-commun";

/* ───────────── Exports individuels ───────────── */

/**
 * Tables qui pointent vers un salarié (employee_id) ou un client (customer_id) : incluses dans l'export, ou exclues avec un motif.
 * Un test vérifie sur le schéma que toute nouvelle table de ce genre est classée ici (protection des lots futurs).
 */
export const EMPLOYEE_EXPORT_TABLES: Record<
  string,
  { included: true; file: string } | { included: false; reason: string }
> = {
  employees: { included: true, file: "fiche.json" },
  employee_contracts: { included: true, file: "contrats.json, contrats.csv" },
  shifts: { included: true, file: "planning.csv (sans les commentaires libres du planning)" },
  planning_absences: { included: true, file: "absences.csv (sans les commentaires libres du planning)" },
  absence_requests: { included: true, file: "absences.csv" },
  leave_adjustments: {
    included: true,
    file: "conges_reprises.csv (les compteurs eux-mêmes sont recalculés, jamais stockés)",
  },
  clock_events: { included: true, file: "pointages.csv" },
  clock_event_photos: { included: true, file: "pointages/ et pointages_images.csv (photos gardées 31 jours au plus)" },
  clock_event_signatures: {
    included: true,
    file: "pointages/ et pointages_images.csv (signatures gardées 31 jours au plus)",
  },
  // Mon compte promet « Vous seul la voyez » : l'archive passe par les mains du responsable (C13-187).
  user_photos: {
    included: false,
    reason: "photo de profil, vue par la personne seule ; elle la retrouve dans Mon compte",
  },
  tablet_devices: { included: false, reason: "salarié identifié sur une tablette HACCP, pour quelques minutes" },
  sales_server_links: {
    included: true,
    file: "noms_de_caisse.csv (associations choisies ; les associations automatiques ne sont pas stockées)",
  },
  payroll_bonuses: { included: true, file: "primes.csv" },
  payroll_deductions: { included: true, file: "acomptes_saisies.csv" },
  hour_bank_adjustments: {
    included: true,
    file: "bande_heures_corrections.csv (corrections et reports ; le compteur lui-même est recalculé)",
  },
  planning_signatures: {
    included: true,
    file: "signatures_planning.csv (semaines et mois signés, IP, appareil ; le tracé de signature reste chez l'employeur)",
  },
  employee_signatures: {
    included: true,
    file: "signatures_planning.csv (date d'enregistrement de la signature gardée ; le tracé reste chez l'employeur)",
  },
  planning_signature_requests: { included: true, file: "signatures_planning_envois.csv" },
  hygiene_rule_signatures: {
    included: true,
    file: "regles_hygiene_signees.csv (version, texte signé, date, IP, appareil ; le tracé reste chez l'employeur)",
  },
  register_entries: {
    included: true,
    file: "registres.csv (EPI remis et autres lignes de registre au nom du salarié)",
  },
  clock_pins: { included: true, file: "code_pin.json (existence et date seulement, jamais l'empreinte du code)" },
  employee_files: { included: true, file: "fichiers/ et fichiers.csv" },
  signature_requests: {
    included: true,
    file: "signatures/ et signatures.csv (sans les empreintes de jetons et de codes)",
  },
  privacy_requests: { included: true, file: "demandes_rgpd.csv" },
  candidates: { included: true, file: "candidature.csv (candidature qui a mené à l'embauche)" },
  onboarding_items: { included: true, file: "integration.csv" },
  employee_trainings: { included: true, file: "formations.csv (attestations dans fichiers/)" },
  employee_reviews: { included: true, file: "entretiens.csv (comptes rendus remis dans fichiers/)" },
  employee_skills: { included: true, file: "competences.csv" },
  sales_quiz_answers: { included: true, file: "qcm.csv (note, questions posées et réponses données)" },
  staff_meals: { included: true, file: "repas_personnel.csv (plat, prix payé, valeur du repas)" },
  employee_availabilities: { included: true, file: "disponibilites.csv" },
  planning_rest_prefills: {
    included: false,
    reason: "trace technique des jours déjà préremplis ; les repos posés sont dans absences.csv",
  },
  planning_notices: {
    included: false,
    reason:
      "copie technique du planning déjà envoyé (alerte de changement, v0.395) ; les horaires sont dans planning.csv et absences.csv",
  },
  accident_records: { included: true, file: "accidents_benins.csv (circonstances, blessure, soins)" },
  employee_health_coverages: { included: true, file: "mutuelle.csv (adhésion ou dispense, cotisations)" },
  employee_transport_allowances: { included: true, file: "transport.csv (indemnités de transport)" },
  employee_transport_passes: {
    included: true,
    file: "justificatifs_transport.csv (titres, périodes, prix, contrôle ; les justificatifs sont dans fichiers/)",
  },
  employee_transport_requests: {
    included: true,
    file: "demandes_transport.csv (demandes de justificatif et réponses)",
  },
};
export const CUSTOMER_EXPORT_TABLES: Record<
  string,
  { included: true; file: string } | { included: false; reason: string }
> = {
  customers: { included: true, file: "fiche.json" },
  reservations: { included: true, file: "reservations.csv" },
  quotes: { included: true, file: "devis.csv" },
  leads: { included: true, file: "demandes_commerciales.csv" },
  lead_activities: { included: true, file: "demandes_suivi.csv (appels, notes et étapes de chaque demande)" },
  reservation_waitlist: {
    included: true,
    file: "liste_attente.csv (retrouvée par la réservation, l'adresse ou le numéro ; vérifiez si une autre personne les partage)",
  },
  reservation_tables: { included: false, reason: "tables attribuées à la réservation, aucune donnée de la personne" },
  loyalty_wallet_registrations: {
    included: false,
    reason:
      "identifiant technique du téléphone, donné par Apple pour mettre la carte à jour ; la date est dans carte_fidelite.csv",
  },
  campaign_recipients: { included: true, file: "campagnes.csv (sans les jetons de désabonnement)" },
  whatsapp_sends: { included: true, file: "whatsapp.csv (messages WhatsApp envoyés au client, v0.447)" },
  loyalty_events: { included: true, file: "fidelite.csv" },
  loyalty_cards: { included: true, file: "carte_fidelite.csv (carte, dernier tampon, ajout aux Wallet, v0.571)" },
  privacy_requests: { included: true, file: "demandes_rgpd.csv" },
};

/** entries : tableau (petits exports) ou flux lu fichier par fichier (fichiers et PDF du salarié, jamais tous en mémoire). */
export type PersonalExport = { fileName: string; entries: ZipEntry[] | AsyncIterable<ZipEntry>; count: number };
/** Le salarié dont l'archive se prépare. `mine` : ses lignes à lui, dans son organisation, pour toute table qui porte les deux. */
export type SalarieExporte = {
  dbx: DB;
  org: string;
  mine: (t: { organizationId: unknown; employeeId: unknown }) => SQL | undefined;
};
/** Actions du journal remises au plus ; au-delà, LISEZMOI.txt le dit (avant, la coupe était muette et gardait les plus anciennes). */
export const JOURNAL_MAX = 10_000;
const enc = new TextEncoder();
export const json = (name: string, v: unknown): ZipEntry => ({
  name,
  bytes: enc.encode(JSON.stringify(v, null, 2)),
  compress: true,
});
export const csvEntry = (name: string, head: string[], rows: (string | number | null | undefined)[][]): ZipEntry => ({
  name,
  bytes: enc.encode(csvTable(head, rows)),
  compress: true,
});
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : "");
export const unseal = (v: string | null) => {
  if (!v) return null;
  try {
    return open(v);
  } catch {
    return "Illisible (clé de chiffrement)";
  }
};
export const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()
    .slice(0, 40) || "personne";

export async function readme(
  ctx: AccessContext,
  dbx: DB,
  about: string,
  tables: typeof EMPLOYEE_EXPORT_TABLES,
  extra: string[],
) {
  const [org] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const [me] = await dbx
    .select({ name: schema.users.displayName })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.userId));
  const lines = [
    `Export des données personnelles : ${about}`,
    `Organisation : ${org?.name ?? ""}`,
    `Généré le ${new Date().toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (heure de Paris) par ${me?.name ?? "un utilisateur"}`,
    "",
    "Contenu :",
    ...Object.entries(tables).map(([t, x]) => `- ${t} : ${x.included ? x.file : `exclu (${x.reason})`}`),
    ...extra.map((e) => `- ${e}`),
    "",
    "Format : JSON (UTF-8) et CSV (séparateur « ; », ouvrable dans Excel).",
    "Export préparé par ALTAIR ; à vérifier avant transmission. ALTAIR ne transmet rien à la personne : la remise est faite par vos soins.",
  ];
  return { name: "LISEZMOI.txt", bytes: enc.encode(lines.join("\r\n")), compress: true } satisfies ZipEntry;
}

export async function checkRequest(
  ctx: AccessContext,
  requestId: string | null | undefined,
  match: { employeeId?: string; customerId?: string },
  dbx: DB,
) {
  if (!requestId) return null;
  const r = await loadRequest(ctx, requestId, dbx);
  if (
    (match.employeeId && r.employeeId !== match.employeeId) ||
    (match.customerId && r.customerId !== match.customerId)
  )
    throw new PrivacyError("Cette demande ne concerne pas cette personne.");
  return r.id;
}

export async function requestsCsv(ctx: AccessContext, where: ReturnType<typeof eq>, dbx: DB) {
  const rows = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), where))
    .orderBy(asc(P.receivedOn));
  return csvEntry(
    "demandes_rgpd.csv",
    ["Reçue le", "Type", "Canal", "Statut", "Date visée (saisie)", "Traitée le", "Suite donnée"],
    rows.map((r) => [
      r.receivedOn,
      requestTypeLabel(r.requestType),
      r.channel,
      requestStatusLabel(r.status),
      r.targetOn,
      r.respondedOn,
      r.outcome,
    ]),
  );
}

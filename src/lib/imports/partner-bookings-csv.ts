/**
 * Secours « fichier » des réservations des plateformes (TheFork, OpenTable, Réserver avec Google).
 *
 * Les formats d'export natifs de ces plateformes n'ont PAS été vérifiés (INTEGRATION_REGISTRY.md) : ce gabarit est le format
 * pivot ALTAIR. Un mappage natif sera ajouté dès qu'un export réel aura été obtenu et analysé. Le connecteur par API reste la
 * voie prévue (aucune saisie) ; ce fichier n'est qu'un secours, signalé comme tel à l'écran.
 *
 * Colonnes (en-têtes insensibles à la casse et aux accents, séparateur ; , ou tabulation) :
 *   plateforme  obligatoire  thefork, opentable ou google
 *   reference   obligatoire  référence de la réservation chez la plateforme
 *   statut      optionnelle  confirmee (défaut), en_attente, annulee, no_show
 *   date        obligatoire  AAAA-MM-JJ ou JJ/MM/AAAA
 *   heure       obligatoire  HH:MM (ou 20h30)
 *   couverts    obligatoire  entier de 1 à 500
 *   nom         obligatoire
 *   prenom, telephone, email, demande  optionnelles
 */
import { parseCsvRecords } from "@/lib/imports/csv-records";
import { normalizeHeader, parseDate } from "./sales-csv";
import { partnerBookingSchema, type PartnerBooking } from "@/lib/reservations/partners";
import { valeurDe } from "@/lib/format/dictionnaire";

export const PARTNER_CSV_HEADERS = [
  "plateforme",
  "reference",
  "statut",
  "date",
  "heure",
  "couverts",
  "nom",
  "prenom",
  "telephone",
  "email",
  "demande",
] as const;
type Col = (typeof PARTNER_CSV_HEADERS)[number];
export const PARTNER_CSV_EXAMPLE =
  "plateforme;reference;statut;date;heure;couverts;nom;prenom;telephone;email;demande\n" +
  "thefork;TF-48213;confirmee;2026-12-05;20:00;4;Lefèvre;Claire;06 12 34 56 78;claire@example.com;Anniversaire\n" +
  "opentable;OT-9921;annulee;2026-12-06;12:30;2;Moreau;;;;\n";
export const MAX_PARTNER_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_PARTNER_CSV_ROWS = 5_000;

const ALIASES: Record<string, Col> = {
  plateforme: "plateforme",
  platform: "plateforme",
  canal: "plateforme",
  source: "plateforme",
  reference: "reference",
  ref: "reference",
  id: "reference",
  numero: "reference",
  booking_id: "reference",
  statut: "statut",
  status: "statut",
  etat: "statut",
  date: "date",
  jour: "date",
  heure: "heure",
  time: "heure",
  horaire: "heure",
  couverts: "couverts",
  personnes: "couverts",
  nb_couverts: "couverts",
  pax: "couverts",
  covers: "couverts",
  nom: "nom",
  name: "nom",
  last_name: "nom",
  prenom: "prenom",
  first_name: "prenom",
  telephone: "telephone",
  tel: "telephone",
  phone: "telephone",
  email: "email",
  e_mail: "email",
  mail: "email",
  demande: "demande",
  commentaire: "demande",
  note: "demande",
  request: "demande",
};

const PLATFORM: Record<string, PartnerBooking["partner"]> = {
  thefork: "thefork",
  lafourchette: "thefork",
  la_fourchette: "thefork",
  opentable: "opentable",
  google: "google",
  reserver_avec_google: "google",
  reserve_with_google: "google",
};
const STATE: Record<string, PartnerBooking["state"]> = {
  "": "confirmee",
  confirmee: "confirmee",
  confirme: "confirmee",
  confirmed: "confirmee",
  reservee: "confirmee",
  en_attente: "en_attente",
  attente: "en_attente",
  pending: "en_attente",
  annulee: "annulee",
  annule: "annulee",
  cancelled: "annulee",
  canceled: "annulee",
  no_show: "no_show",
  non_venu: "no_show",
  non_venue: "no_show",
  noshow: "no_show",
};

export interface PartnerCsvIssue {
  line: number;
  column?: string;
  message: string;
}
export interface PartnerCsvResult {
  rows: (PartnerBooking & { line: number })[];
  errors: PartnerCsvIssue[];
}

const key = (v: string) => normalizeHeader(v ?? "");

function parseTime(raw: string): string | null {
  const m = /^(\d{1,2})\s*[:hH]\s*(\d{2})?$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]),
    mi = Number(m[2] ?? "0");
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}

/** Lit le fichier pivot. Tout ou rien : la moindre erreur refuse le fichier (rien n'est importé). */
export function parsePartnerBookingsCsv(content: string): PartnerCsvResult {
  const errors: PartnerCsvIssue[] = [];
  const text = content.replace(/^﻿/, "");
  if (Buffer.byteLength(text, "utf8") > MAX_PARTNER_CSV_BYTES)
    return { rows: [], errors: [{ line: 0, message: "Fichier trop volumineux (2 Mo maximum)." }] };
  const parsed = parseCsvRecords(text, errors, {
    delimitersToGuess: [";", ",", "\t"],
    transformHeader: (h) => valeurDe(ALIASES, key(h)) ?? `__inconnu__${key(h)}`,
  });
  if (!parsed) return { rows: [], errors };
  for (const e of parsed.errors) errors.push({ line: (e.row ?? 0) + 2, message: `Structure CSV : ${e.message}` });
  const fields = parsed.meta.fields ?? [];
  for (const req of ["plateforme", "reference", "date", "heure", "couverts", "nom"] as const) {
    if (!fields.includes(req)) errors.push({ line: 1, column: req, message: `Colonne obligatoire absente : ${req}` });
  }
  if (errors.length) return { rows: [], errors };
  if (parsed.data.length > MAX_PARTNER_CSV_ROWS)
    return { rows: [], errors: [{ line: 0, message: `Trop de lignes (${MAX_PARTNER_CSV_ROWS} maximum).` }] };
  const rows: PartnerCsvResult["rows"] = [];
  const seen = new Set<string>();
  parsed.data.forEach((r, i) => {
    const line = i + 2;
    const g = (c: Col) => (r[c] ?? "").trim();
    const partner = valeurDe(PLATFORM, key(g("plateforme")));
    if (!partner) {
      errors.push({
        line,
        column: "plateforme",
        message: `Plateforme inconnue « ${g("plateforme")} » (thefork, opentable ou google)`,
      });
      return;
    }
    const state = valeurDe(STATE, key(g("statut")));
    if (!state) {
      errors.push({
        line,
        column: "statut",
        message: `Statut inconnu « ${g("statut")} » (confirmee, en_attente, annulee, no_show)`,
      });
      return;
    }
    let day: string;
    try {
      day = parseDate(g("date"));
    } catch (e) {
      errors.push({ line, column: "date", message: (e as Error).message });
      return;
    }
    const time = parseTime(g("heure"));
    if (!time) {
      errors.push({ line, column: "heure", message: `Heure invalide « ${g("heure")} » (HH:MM)` });
      return;
    }
    const covers = /^\d+$/.test(g("couverts")) ? Number(g("couverts")) : NaN;
    const p = partnerBookingSchema.safeParse({
      partner,
      externalRef: g("reference"),
      state,
      day,
      time,
      covers,
      name: g("nom"),
      firstName: g("prenom"),
      phone: g("telephone"),
      email: g("email"),
      request: g("demande"),
    });
    if (!p.success) {
      for (const iss of p.error.issues) errors.push({ line, column: String(iss.path[0] ?? ""), message: iss.message });
      return;
    }
    const k = `${p.data.partner}:${p.data.externalRef}`;
    if (seen.has(k)) {
      errors.push({
        line,
        column: "reference",
        message: `Référence en double dans le fichier (${p.data.externalRef})`,
      });
      return;
    }
    seen.add(k);
    rows.push({ ...p.data, line });
  });
  if (!rows.length && !errors.length) errors.push({ line: 0, message: "Aucune réservation dans le fichier." });
  return errors.length ? { rows: [], errors } : { rows, errors };
}

/**
 * Colonnes de texte des tables rattachées à un salarié ou à un client, et ce qu'elles deviennent quand la personne est
 * anonymisée (C12-358). La liste était écrite dans l'effacement, table par table : la note d'une absence (« rendez-vous chez le
 * cardiologue ») ou d'un shift, le motif d'une correction d'heures n'y étaient pas, et restaient après le départ du nom.
 *
 * - `efface` : vidée, ou remplacée par `mot` quand la base veut un texte (une case vide reste vide) ;
 * - `garde` : elle reste, avec le motif ;
 * - `si` : la valeur part seulement sur les lignes qui remplissent cette condition ;
 * - `"efface"` à la place des colonnes : la ligne entière part ; `"a_part"` : traitée par un code propre, dit en commentaire.
 *
 * Un essai compare cette liste au schéma : une table ou une colonne ajoutée sans avoir été rangée ici le fait échouer.
 */
export type SortTexte = { efface: true; mot?: string; si?: string } | { garde: string };
export type SortTable = "efface" | "a_part" | Record<string, SortTexte>;

const vide = { efface: true } as const;
const mot = (m: string) => ({ efface: true, mot: m }) as const;
const code = { garde: "code choisi dans une liste, heure ou mois" } as const;
const metier = { garde: "donnée du poste ou libellé de paie, comme les dates et les montants" } as const;
const signatures = { garde: "règle « signatures » : la ligne entière part 5 ans après la signature" } as const;
const pointages = { garde: "règle « pointages » : la ligne entière part au bout de 3 ans" } as const;
const registre = { garde: "registre obligatoire de l'employeur : écrit une fois, gardé tel quel" } as const;

export const TEXTES_SALARIE: Record<string, SortTable> = {
  // Contrats signés en ligne, entretiens, mutuelle, transport, candidature d'origine (audit du 23/12/2026).
  signature_requests: "efface",
  employee_reviews: "efface",
  employee_health_coverages: "efface",
  employee_transport_passes: "efface",
  employee_transport_requests: "efface",
  employee_availabilities: "efface",
  sales_server_links: "efface",
  candidates: "efface",
  employee_signatures: "efface",
  clock_pins: "efface",
  planning_notices: "efface",
  absence_requests: { kind: code, part: code, status: code, comment: vide, decision_note: vide },
  planning_absences: { kind: code, part: code, note: vide },
  shifts: {
    team: metier,
    start_time: code,
    end_time: code,
    actual_start: code,
    actual_end: code,
    tag: metier,
    color: code,
    note: vide,
  },
  hour_bank_adjustments: { kind: code, reason: mot("Motif effacé") },
  leave_adjustments: { counter: code, reason: mot("Motif effacé") },
  payroll_deductions: {
    kind: code,
    month_from: code,
    month_to: code,
    status: code,
    creditor: vide,
    note: vide,
    decision_note: vide,
  },
  payroll_bonuses: { label: metier },
  employee_transport_allowances: { kind: code, label: metier },
  employee_trainings: {
    title: metier,
    category: code,
    status: code,
    provider: metier,
    funded_by: metier,
    notes: vide,
  },
  employee_contracts: {
    kind: code,
    category: code,
    position: metier,
    level: metier,
    step: metier,
    time_measure: code,
    part_time_schedule: metier,
    hire_time: code,
    meal_benefit: code,
    end_reason: metier,
    cdd_reason: metier,
    dpae_status: code,
    dpae_reference: metier,
    intern_place: metier,
    // Noms d'autres personnes (tuteur, salarié remplacé) et phrase libre sur la déclaration.
    intern_tutor: vide,
    replaced_person: vide,
    dpae_note: mot("Précision effacée"),
  },
  onboarding_items: { label: metier, auto_check: code, done_how: code },
  // Repas du personnel : le nom libre ne sert qu'aux personnes hors équipe, sans fiche.
  staff_meals: {
    service: code,
    pricing: code,
    dish_label: metier,
    beneficiary_name: { garde: "toujours vide sur la ligne d'un salarié" },
    comment: vide,
    cancel_reason: mot("Motif effacé"),
  },
  privacy_requests: {
    subject_kind: code,
    request_type: code,
    channel: code,
    status: code,
    subject_label: mot("Ancien salarié"),
    outcome: { garde: "preuve de la réponse donnée à la demande" },
  },
  // Fichiers effacés, sauf les bulletins de paie, gardés 50 ans.
  employee_files: "a_part",
  planning_signatures: { period: code, content_hash: code, ip: signatures, user_agent: signatures },
  hygiene_rule_signatures: { rules_version: code, rules_text: metier, ip: signatures, user_agent: signatures },
  planning_signature_requests: { period: code },
  planning_rest_prefills: { outcome: code },
  clock_events: { kind: code, source: code, status: code, reason: pointages, cancel_reason: pointages },
  accident_records: {
    person_name: registre,
    occurred_time: registre,
    place: registre,
    circumstances: registre,
    injury: registre,
    care: registre,
    caregiver: registre,
    witness: registre,
    cancel_reason: registre,
  },
  register_entries: {
    kind: registre,
    topic: registre,
    title: registre,
    organism: registre,
    size: registre,
    result: registre,
    observations: registre,
    source: registre,
    source_ref: registre,
    cancel_reason: registre,
  },
  // La personne reconnue sur la tablette est détachée ; le reste décrit l'appareil.
  tablet_devices: "a_part",
};

const devis = { garde: "règles « devis » : numéro, lignes, montants et conditions restent" } as const;
const demande = { garde: "la demande entière part (client effacé, ou règle « prospects »)" } as const;
const envoi = { garde: "adresse et numéro vidés par l'effacement, la ligne part avec la règle « marketing »" } as const;

export const TEXTES_CLIENT: Record<string, SortTable> = {
  loyalty_cards: "efface",
  reservations: {
    time: code,
    status: code,
    source: code,
    external_ref: { garde: "numéro donné par le site de réservation" },
    manage_token: code,
    name: mot("Client anonymisé"),
    phone: vide,
    email: vide,
    request: vide,
    internal_note: vide,
    cancel_reason: vide,
  },
  quotes: {
    number: devis,
    event_kind: code,
    event_time: code,
    status: code,
    lines: devis,
    terms: devis,
    token_hash: code,
    accepted_via: code,
    title: mot("Devis"),
    client_name: mot("Client anonymisé"),
    client_company: vide,
    client_email: vide,
    client_phone: vide,
    client_address: vide,
    accepted_name: vide,
    accepted_meta: vide,
    notes: vide,
    refused_reason: vide,
  },
  privacy_requests: {
    subject_kind: code,
    request_type: code,
    channel: code,
    status: code,
    subject_label: mot("Client anonymisé"),
    outcome: { garde: "preuve de la réponse donnée à la demande" },
  },
  leads: Object.fromEntries(
    [
      "title",
      "event_kind",
      "contact_name",
      "company",
      "email",
      "phone",
      "source",
      "stage",
      "lost_reason",
      "next_action",
      "notes",
    ].map((c) => [c, demande]),
  ),
  // Un ajustement porte une phrase libre ; une récompense, le nom du cadeau, utile aux chiffres.
  loyalty_events: { kind: code, label: { efface: true, mot: "Motif effacé", si: "kind = 'ajustement'" } },
  campaign_recipients: { email: envoi, unsubscribe_token_hash: envoi, track_token_hash: envoi },
  whatsapp_sends: Object.fromEntries(
    ["phone", "template", "language", "params", "status", "message_id", "error"].map((c) => [c, envoi]),
  ),
};

/** Colonnes à vider d'une table, et leur valeur quand elles étaient remplies. */
export function colonnesAVider(table: SortTable): { colonne: string; mot: string | null; si: string | null }[] {
  if (typeof table === "string") return [];
  return Object.entries(table).flatMap(([colonne, s]) =>
    "efface" in s ? [{ colonne, mot: s.mot ?? null, si: s.si ?? null }] : [],
  );
}

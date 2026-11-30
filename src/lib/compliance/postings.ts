/**
 * Générateur d'affichages (§15.10, v0.93) : catalogue en données, règles pures.
 *
 * Règles (CLAUDE.md, ADR-092) :
 * - Liste reprise du cahier des charges (ALTAIR_MASTER_PLAN.md §15.10), « à valider par un professionnel » : ce n'est ni la
 *   liste officielle ni une liste exhaustive. Aucune affiche n'est déclarée obligatoire par ALTAIR.
 * - ALTAIR ne reproduit AUCUN modèle officiel ni aucun texte de loi : quand un modèle ou un texte peut être imposé, l'affiche le
 *   signale et laisse un champ à compléter avec le texte validé. Référence légale, emplacement et mode d'information (affichage
 *   physique ou tout moyen) restent « à documenter par un professionnel ».
 * - Les textes proposés sont neutres et modifiables ; un champ vide s'imprime « À compléter », jamais une valeur inventée.
 */

export type PostingAudience = "salaries" | "clients";
export const AUDIENCE_LABEL: Record<PostingAudience, string> = { salaries: "Destinées aux salariés", clients: "Destinées aux clients" };

/** Sources de préremplissage (données déjà saisies dans ALTAIR). */
export type Prefill = "establishment_name" | "establishment_address" | "idcc" | "occupational_health" | "licence" | "menu_prices" | "menu_allergens";

export interface PostingField { key: string; label: string; prefill?: Prefill; long?: boolean; placeholder?: string }
export interface PostingModel {
  code: string;
  audience: PostingAudience;
  title: string;
  /** Lignes du corps ; {cle} est remplacé par la valeur du champ (ou « À compléter »). */
  body: string[];
  fields: PostingField[];
  /** Un modèle ou un texte officiel peut être imposé : ALTAIR ne le reproduit pas. */
  officialModelWarning?: boolean;
}

const OFFICIAL = "Un modèle ou un texte officiel peut être imposé pour cette information : ALTAIR ne le reproduit pas. Vérifiez la source officielle et collez ici le texte validé.";
export const OFFICIAL_MODEL_NOTE = OFFICIAL;
export const POSTING_DISCLAIMER = "Modèle ALTAIR à valider par un professionnel. Référence légale, emplacement et mode d'information (affichage ou tout autre moyen) à documenter.";
export const TO_COMPLETE = "À compléter";

export const POSTINGS: PostingModel[] = [
  // ───── Salariés
  { code: "inspection_travail", audience: "salaries", title: "Inspection du travail", body: ["Service compétent : {service}", "Adresse : {adresse}", "Téléphone : {telephone}", "Agent de contrôle : {agent}"],
    fields: [{ key: "service", label: "Service" }, { key: "adresse", label: "Adresse", long: true }, { key: "telephone", label: "Téléphone" }, { key: "agent", label: "Nom de l'agent (si connu)" }] },
  { code: "medecine_travail", audience: "salaries", title: "Médecine du travail", body: ["Service de prévention et de santé au travail : {service}", "Adresse : {adresse}", "Téléphone : {telephone}"],
    fields: [{ key: "service", label: "Service", prefill: "occupational_health" }, { key: "adresse", label: "Adresse", long: true }, { key: "telephone", label: "Téléphone" }] },
  { code: "secours", audience: "salaries", title: "Numéros d'urgence", body: ["{numeros}", "Sauveteurs secouristes de l'établissement : {sst}"],
    fields: [{ key: "numeros", label: "Numéros d'urgence à afficher", long: true, placeholder: "Vérifiez et saisissez les numéros (SAMU, police, pompiers, numéro européen…)" }, { key: "sst", label: "Secouristes (noms)" }] },
  { code: "horaires_collectifs", audience: "salaries", title: "Horaires collectifs de travail", body: ["{horaires}", "Repos : {repos}"],
    fields: [{ key: "horaires", label: "Horaires par jour et par service", long: true }, { key: "repos", label: "Organisation des repos", long: true }] },
  { code: "fumer_salaries", audience: "salaries", title: "Interdiction de fumer et de vapoter", body: ["{texte}"], officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }] },
  { code: "incendie", audience: "salaries", title: "Consignes de sécurité incendie", body: ["{consignes}", "Point de rassemblement : {rassemblement}"],
    fields: [{ key: "consignes", label: "Consignes", long: true }, { key: "rassemblement", label: "Point de rassemblement" }] },
  { code: "duerp", audience: "salaries", title: "Consultation du document unique (DUERP)", body: ["Le document unique d'évaluation des risques est consultable : {modalites}"],
    fields: [{ key: "modalites", label: "Lieu et modalités de consultation", long: true }] },
  { code: "convention", audience: "salaries", title: "Convention collective", body: ["Convention collective applicable : {intitule} (IDCC {idcc})", "Consultable : {lieu}"],
    fields: [{ key: "intitule", label: "Intitulé" }, { key: "idcc", label: "IDCC", prefill: "idcc" }, { key: "lieu", label: "Lieu de consultation" }] },
  { code: "harcelement", audience: "salaries", title: "Harcèlement moral et sexuel", body: ["{texte}", "Contacts : {contacts}"], officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }, { key: "contacts", label: "Référents et contacts", long: true }] },
  { code: "discriminations", audience: "salaries", title: "Lutte contre les discriminations", body: ["{texte}"], officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }] },
  { code: "egalite", audience: "salaries", title: "Égalité professionnelle entre les femmes et les hommes", body: ["{texte}"], officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }] },
  { code: "cse", audience: "salaries", title: "Comité social et économique (CSE)", body: ["{texte}"],
    fields: [{ key: "texte", label: "Informations (membres, procès-verbal d'élection ou de carence)", long: true }] },
  // ───── Clients
  { code: "fumer_clients", audience: "clients", title: "Interdiction de fumer et de vapoter", body: ["{texte}"], officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }] },
  { code: "mineurs_alcool", audience: "clients", title: "Protection des mineurs et réglementation de l'alcool", body: ["{texte}"], officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }] },
  { code: "licence", audience: "clients", title: "Licence de débit de boissons", body: ["{etablissement}", "Licence : {licence}", "Numéro ou récépissé : {numero}"],
    fields: [{ key: "etablissement", label: "Établissement", prefill: "establishment_name" }, { key: "licence", label: "Licence", prefill: "licence" }, { key: "numero", label: "Numéro ou récépissé" }] },
  { code: "prix", audience: "clients", title: "Prix des consommations", body: ["{prix}", "{service}"],
    fields: [{ key: "prix", label: "Consommations et prix TTC", long: true, prefill: "menu_prices" }, { key: "service", label: "Mention relative au service" }] },
  { code: "origine_viandes", audience: "clients", title: "Origine des viandes", body: ["{origines}"],
    fields: [{ key: "origines", label: "Viandes et pays d'origine", long: true }] },
  { code: "allergenes", audience: "clients", title: "Allergènes", body: ["{liste}", "{texte}"],
    fields: [{ key: "liste", label: "Allergènes par plat", long: true, prefill: "menu_allergens" }, { key: "texte", label: "Comment le client est informé (carte, classeur, personnel)", long: true }] },
  { code: "eau", audience: "clients", title: "Eau potable", body: ["{texte}"],
    fields: [{ key: "texte", label: "Texte validé", long: true }] },
  { code: "videosurveillance", audience: "clients", title: "Vidéoprotection", body: ["{texte}", "Responsable : {responsable}", "Contact pour exercer vos droits : {contact}"], officialModelWarning: true,
    fields: [{ key: "texte", label: "Texte validé", long: true }, { key: "responsable", label: "Responsable du dispositif" }, { key: "contact", label: "Contact" }] },
  { code: "paiement", audience: "clients", title: "Moyens de paiement acceptés", body: ["{moyens}"],
    fields: [{ key: "moyens", label: "Moyens acceptés et conditions", long: true }] },
  { code: "mediation", audience: "clients", title: "Médiation de la consommation", body: ["Médiateur : {mediateur}", "Coordonnées : {coordonnees}"],
    fields: [{ key: "mediateur", label: "Médiateur" }, { key: "coordonnees", label: "Coordonnées (site, adresse)", long: true }] },
];

export const postingByCode = (code: string) => POSTINGS.find((p) => p.code === code) ?? null;

/** Corps de l'affiche : chaque {cle} est remplacé par la valeur saisie, sinon « À compléter ». */
export function renderPostingBody(model: PostingModel, values: Record<string, string | undefined>): string[] {
  return model.body.map((line) => line.replace(/\{(\w+)\}/g, (_, k: string) => (values[k]?.trim() ? values[k]!.trim() : TO_COMPLETE)));
}

export type PostingState = "a_preparer" | "a_completer" | "prete" | "installee" | "validee";
export const POSTING_STATE_LABEL: Record<PostingState, string> = {
  a_preparer: "À préparer", a_completer: "Champs à compléter", prete: "Prête à imprimer", installee: "Installée (photo jointe)", validee: "Validée par le responsable",
};
export const POSTING_STATE_TONE: Record<PostingState, "neutral" | "warning" | "info" | "success"> = {
  a_preparer: "neutral", a_completer: "warning", prete: "info", installee: "info", validee: "success",
};

/** État : validée > installée (photo) > prête (tous les champs remplis) > à compléter > à préparer (rien enregistré). */
export function postingState(model: PostingModel, record: { values: Record<string, string> | null; hasPhoto: boolean; validatedAt: Date | string | null } | null): PostingState {
  if (!record) return "a_preparer";
  if (record.validatedAt) return "validee";
  if (record.hasPhoto) return "installee";
  const filled = model.fields.every((f) => record.values?.[f.key]?.trim());
  return filled ? "prete" : "a_completer";
}

export const PAPER = { A4: [595.28, 841.89], A3: [841.89, 1190.55] } as const;
export type Paper = keyof typeof PAPER;

/** Plat vendu, tel que lu dans les fiches techniques (prix TTC en texte décimal, allergènes calculés). */
export type MenuEntry = { name: string; courseLabel: string; priceTtc: string; allergens: { contains: readonly string[]; traces: readonly string[] } };

/** Liste des prix TTC par rubrique de la carte, ou null si aucune fiche n'a de prix de vente. */
export function menuPricesText(menu: readonly MenuEntry[], fmt: (priceTtc: string) => string): string | null {
  if (!menu.length) return null;
  const out: string[] = [];
  let course = "";
  for (const m of menu) {
    if (m.courseLabel !== course) { course = m.courseLabel; out.push(course); }
    out.push(`${m.name} : ${fmt(m.priceTtc)}`);
  }
  return out.join("\n");
}

/** Allergènes par plat (« contient » puis « traces possibles »), ou null s'il n'y a aucun plat vendu. */
export function menuAllergensText(menu: readonly MenuEntry[], label: (code: string) => string): string | null {
  if (!menu.length) return null;
  return menu.map((m) => {
    const c = m.allergens.contains.map(label), t = m.allergens.traces.map(label);
    const parts = [c.length ? `contient ${c.join(", ")}` : "allergènes à vérifier (aucun renseigné dans la fiche technique)", ...(t.length ? [`traces possibles : ${t.join(", ")}`] : [])];
    return `${m.name} : ${parts.join(" ; ")}`;
  }).join("\n");
}

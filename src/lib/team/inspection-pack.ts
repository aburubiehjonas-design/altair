/**
 * Dossier contrôle URSSAF / inspection du travail (v0.394, lot RH D, demande de Jonas du 13/12/2026 : « pense comme un
 * contrôleur d'URSSAF et un contrôleur des salariés »). Règles pures, testées : pour chaque salarié présent sur la période,
 * la liste des pièces qu'un contrôleur demande le plus souvent et leur état dans ALTAIR.
 *
 * Liste de travail ALTAIR, À VALIDER PAR UN PROFESSIONNEL (expert-comptable, avocat, juriste social) : ce n'est ni une liste
 * officielle ni une liste exhaustive. Aucune obligation, aucun délai et aucune sanction ne sont déduits ici ; les repères
 * d'articles cités dans les libellés sont indicatifs et « à valider ».
 */
import { firstVisitDue, nextMedicalVisit } from "./medical-visit";

export type PackInspector = "urssaf" | "inspection_travail";
export const PACK_INSPECTORS: { code: PackInspector; label: string; hint: string }[] = [
  {
    code: "urssaf",
    label: "URSSAF",
    hint: "Cotisations, travail dissimulé : registre, DPAE, contrats, heures réellement faites.",
  },
  {
    code: "inspection_travail",
    label: "Inspection du travail",
    hint: "Droit du travail : registre, contrats, durée du travail, titres de travail, suivi médical, affichage.",
  },
];
export const isPackInspector = (v: unknown): v is PackInspector => v === "urssaf" || v === "inspection_travail";
export const packInspectorLabel = (c: string) => PACK_INSPECTORS.find((x) => x.code === c)?.label ?? c;

export type PieceCode = "registre" | "dpae" | "contrat" | "planning" | "presence" | "titre" | "visite";
export type PieceStatus = "ok" | "alerte" | "manquant" | "reserve" | "na";
export interface PieceCheck {
  code: PieceCode;
  status: PieceStatus;
  detail: string;
}

/** Pièces du dossier, dans l'ordre du ZIP. `ref` : repère indicatif, à valider par un professionnel. */
export const PACK_PIECES: { code: PieceCode; label: string; short: string; ref: string }[] = [
  { code: "registre", label: "Registre unique du personnel", short: "Registre", ref: "C. trav. L1221-13 (à valider)" },
  { code: "dpae", label: "Accusé de réception de la DPAE", short: "DPAE", ref: "C. trav. L1221-10 (à valider)" },
  {
    code: "contrat",
    label: "Contrat de travail signé",
    short: "Contrat",
    ref: "Écrit obligatoire au moins pour CDD, temps partiel, apprentissage (à valider)",
  },
  {
    code: "planning",
    label: "Planning signé par le salarié",
    short: "Planning signé",
    ref: "Preuve des horaires (choix ALTAIR, à valider)",
  },
  {
    code: "presence",
    label: "Feuille de présence (heures faites)",
    short: "Présence",
    ref: "Décompte de la durée du travail, C. trav. D3171-8 (à valider)",
  },
  {
    code: "titre",
    label: "Autorisation de travail (étranger hors UE/EEE/Suisse)",
    short: "Titre de travail",
    ref: "C. trav. L5221-8 (à valider)",
  },
  {
    code: "visite",
    label: "Visite d'information et de prévention",
    short: "Visite médicale",
    ref: "C. trav. R4624-10 (à valider)",
  },
];
export const pieceLabel = (c: PieceCode) => PACK_PIECES.find((p) => p.code === c)!.label;

export const PIECE_STATUS_LABEL: Record<PieceStatus, string> = {
  ok: "Prêt",
  alerte: "À vérifier",
  manquant: "Manquant",
  reserve: "Réservé",
  na: "Sans objet",
};

/**
 * Nationalités dispensées d'autorisation de travail (Union européenne, Espace économique européen, Suisse), au féminin
 * comme dans src/lib/team/nationalities.ts. Repère ALTAIR, à valider (cas particuliers non traités : Monaco, Andorre,
 * Saint-Marin, apatrides, réfugiés…).
 */
const EXEMPT = new Set([
  "française",
  "allemande",
  "autrichienne",
  "belge",
  "bulgare",
  "chypriote",
  "croate",
  "danoise",
  "espagnole",
  "estonienne",
  "finlandaise",
  "grecque",
  "hongroise",
  "irlandaise",
  "italienne",
  "lettone",
  "lituanienne",
  "luxembourgeoise",
  "maltaise",
  "néerlandaise",
  "polonaise",
  "portugaise",
  "roumaine",
  "slovaque",
  "slovène",
  "suédoise",
  "tchèque",
  "islandaise",
  "liechtensteinoise",
  "norvégienne",
  "suisse",
]);

/** Une autorisation de travail est-elle à vérifier ? « inconnu » : nationalité non renseignée ou hors liste. */
export function permitRequired(nationality: string | null | undefined): "non" | "oui" | "inconnu" {
  const n = nationality?.trim().toLowerCase();
  if (!n) return "inconnu";
  if (EXEMPT.has(n)) return "non";
  return n === "monégasque" || n === "andorrane" || n === "saint-marinaise" ? "inconnu" : "oui";
}

/* ── Période ─────────────────────────────────────────────────────────── */

export const MONTH_RE = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
/** Mois au plus dans un dossier (choix ALTAIR : un dossier reste téléchargeable ; un contrôle plus long se fait en plusieurs fois). */
export const MAX_PACK_MONTHS = 12;

export const addMonths = (month: string, n: number) => {
  const y = Number(month.slice(0, 4)),
    m = Number(month.slice(5, 7)) - 1 + n;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const monthStart = (month: string) => `${month}-01`;
export const monthEnd = (month: string) => {
  const next = addMonths(month, 1);
  return new Date(Date.parse(`${next}-01T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
};

/** Mois de la période (du plus ancien au plus récent), ou un message d'erreur. */
export function packMonths(from: string, to: string, today: string): string[] | string {
  if (!MONTH_RE.test(from) || !MONTH_RE.test(to)) return "Période invalide.";
  if (from > to) return "Le premier mois doit précéder le dernier.";
  if (to > today.slice(0, 7)) return "La période ne peut pas finir après le mois en cours.";
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    out.push(m);
    if (out.length > MAX_PACK_MONTHS) return `${MAX_PACK_MONTHS} mois au plus par dossier.`;
  }
  return out;
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const periodLabel = (from: string, to: string) =>
  from === to
    ? monthLabel(from)
    : `${/^[ao]/.test(monthLabel(from)) ? "d'" : "de "}${monthLabel(from)} à ${monthLabel(to)}`;
const fr = (iso: string) => iso.split("-").reverse().join("/");

/* ── Contrôles par salarié ───────────────────────────────────────────── */

export interface PackEmployeeInput {
  /** Contrat initial de la dernière embauche qui touche la période. */
  contractKind: string;
  hiredOn: string;
  /** Dernier jour dans l'établissement : une date dépassée après le départ n'est pas un retard (C12-244). */
  leftOn?: string | null;
  /** Mentions du registre (C. trav. D1221-23, à valider) manquantes sur la fiche. */
  /** Naissance : la première visite d'un mineur se fait avant l'embauche. */
  birthDate?: string | null;
  registerGaps: string[];
  dpae: { file: boolean; status: string | null; declaredOn: string | null; reference: string | null };
  contract: { signed: boolean; pending: boolean; file: boolean };
  /**
   * Plusieurs embauches et moins de fichiers rangés que d'embauches (C02-060) : un fichier ne dit pas à laquelle il se
   * rapporte, la pièce est donc « à vérifier », jamais « prête ».
   */
  shared?: { hires: number; dpae: number; contract: number };
  /** Mois de la période : état de la signature du planning et jours prévus sans pointage. */
  months: { month: string; signature: string; daysMissing: number; planned: boolean }[];
  /** null : le lecteur n'a pas accès aux données sensibles (team.sensitive). */
  permit: null | {
    nationality: string | null;
    type: string | null;
    expiry: string | null;
    validFrom: string | null;
    pending: boolean;
    copy: boolean;
  };
  medical: null | {
    lastVisit: string | null;
    nextDue: string | null;
    reinforced?: boolean;
    disability?: boolean;
    /** Travailleur de nuit (`nightWorkersForVisits`). */
    night?: boolean;
    file: boolean;
  };
  periodStart: string;
  periodEnd: string;
  today: string;
}

/** Contrats sans salarié au sens de la DPAE et du contrat (choix ALTAIR, à valider). */
const NOT_EMPLOYEE = new Set(["dirigeant", "stage"]);

interface Embauche {
  i: PackEmployeeInput;
  /** Dernier jour regardé : aujourd'hui, ou le départ. */
  until: string;
  /** Sans contrat de travail (dirigeant, stage). */
  noEmp: boolean;
  manager: boolean;
}

/** DPAE de l'embauche. */
function pieceDpae({ i, noEmp }: Embauche): PieceCheck[] {
  const out: PieceCheck[] = [];
  if (noEmp)
    out.push({
      code: "dpae",
      status: "na",
      detail: i.contractKind === "stage" ? "Stage : pas de DPAE" : "Dirigeant : pas de DPAE",
    });
  else if (i.dpae.file) out.push({ code: "dpae", status: "ok", detail: "Accusé rangé dans le dossier du salarié" });
  else if (i.dpae.status === "enregistree")
    out.push({
      code: "dpae",
      status: "alerte",
      detail: `Déclarée le ${i.dpae.declaredOn ? fr(i.dpae.declaredOn) : "?"}${i.dpae.reference ? ` (n° ${i.dpae.reference})` : ""}, accusé à ranger`,
    });
  else if (i.dpae.status === "non_concernee_declaree")
    out.push({ code: "dpae", status: "ok", detail: "Déclarée non concernée par l'établissement" });
  else if (i.shared?.dpae)
    out.push({
      code: "dpae",
      status: "alerte",
      detail: `${rangedFor(i.shared.dpae, i.shared.hires)} : vérifiez celle du ${fr(i.hiredOn)}`,
    });
  else out.push({ code: "dpae", status: "manquant", detail: `Aucune DPAE pour l'embauche du ${fr(i.hiredOn)}` });
  return out;
}

/** Contrat signé. */
function pieceContrat({ i, noEmp }: Embauche): PieceCheck[] {
  const out: PieceCheck[] = [];
  if (noEmp) out.push({ code: "contrat", status: "na", detail: "Pas de contrat de travail" });
  else if (i.contract.signed || i.contract.file)
    out.push({
      code: "contrat",
      status: "ok",
      detail: i.contract.signed ? "Signé électroniquement" : "Exemplaire signé déposé",
    });
  else if (i.contract.pending)
    out.push({ code: "contrat", status: "alerte", detail: "Envoyé, en attente de la signature du salarié" });
  else if (i.shared?.contract)
    out.push({
      code: "contrat",
      status: "alerte",
      detail: `${rangedFor(i.shared.contract, i.shared.hires)} : vérifiez celle du ${fr(i.hiredOn)}`,
    });
  else
    out.push({
      code: "contrat",
      status: "manquant",
      detail: ["apprentissage", "professionnalisation"].includes(i.contractKind)
        ? "Cerfa signé à déposer (« Contrat et avenant signés »)"
        : "Aucun contrat signé dans ALTAIR",
    });
  return out;
}

/** Planning signé et jours pointés. */
function planningEtPresence({ i, manager }: Embauche): PieceCheck[] {
  const out: PieceCheck[] = [];
  const worked = i.months.filter((m) => m.planned);
  if (manager) {
    // Sans contrat de travail, ni horaire à signer ni heures à relever (C02-260).
    out.push({ code: "planning", status: "na", detail: "Dirigeant : pas d'horaire à signer" });
    out.push({ code: "presence", status: "na", detail: "Dirigeant : pas d'heures à relever" });
  } else if (!worked.length) {
    out.push({ code: "planning", status: "na", detail: "Aucun jour au planning sur la période" });
    out.push({ code: "presence", status: "na", detail: "Aucun jour au planning sur la période" });
  } else {
    const signed = worked.filter((m) => m.signature === "signe");
    const notSigned = worked.filter((m) => m.signature !== "signe").map((m) => monthLabel(m.month));
    out.push(
      signed.length === worked.length
        ? { code: "planning", status: "ok", detail: `${worked.length} mois signé${worked.length > 1 ? "s" : ""}` }
        : {
            code: "planning",
            status: signed.length ? "alerte" : "manquant",
            detail: `Non signé : ${notSigned.join(", ")}`,
          },
    );
    const missing = worked.reduce((n, m) => n + m.daysMissing, 0);
    out.push(
      missing
        ? {
            code: "presence",
            status: "alerte",
            detail: `${missing} jour${missing > 1 ? "s" : ""} prévu${missing > 1 ? "s" : ""} sans pointage ni heures validées`,
          }
        : { code: "presence", status: "ok", detail: "Chaque jour prévu est pointé ou validé" },
    );
  }
  return out;
}

/** Autorisation de travail. */
function pieceTitre({ i, until, manager }: Embauche): PieceCheck[] {
  const out: PieceCheck[] = [];
  if (manager && i.permit)
    out.push({ code: "titre", status: "na", detail: "Dirigeant : pas d'autorisation de travail salarié" });
  else if (!i.permit)
    out.push({ code: "titre", status: "reserve", detail: "Réservé aux rôles qui voient les données sensibles" });
  else {
    const need = permitRequired(i.permit.nationality);
    const p = i.permit;
    if (need === "non") out.push({ code: "titre", status: "na", detail: "Nationalité UE, EEE ou Suisse" });
    else if (need === "inconnu" && !p.type)
      out.push({
        code: "titre",
        status: "alerte",
        detail: p.nationality
          ? "Nationalité à vérifier avec un professionnel"
          : "Nationalité à renseigner sur la fiche",
      });
    else if (!p.type)
      out.push({ code: "titre", status: "manquant", detail: "Aucune autorisation de travail sur la fiche" });
    else if (p.pending)
      out.push({ code: "titre", status: "manquant", detail: "Autorisation marquée « pas encore reçue »" });
    else if (!p.expiry) out.push({ code: "titre", status: "alerte", detail: "Date de fin de validité à renseigner" });
    else if (p.expiry < i.periodEnd && p.expiry < until)
      out.push({ code: "titre", status: "manquant", detail: `Expirée le ${fr(p.expiry)}` });
    else if (p.validFrom && p.validFrom > i.periodStart && p.validFrom > i.hiredOn)
      out.push({
        code: "titre",
        status: "alerte",
        detail: `Valable seulement depuis le ${fr(p.validFrom)} : joindre le titre précédent`,
      });
    else if (!p.copy)
      out.push({
        code: "titre",
        status: "alerte",
        detail: `Valable jusqu'au ${fr(p.expiry)}, copie à déposer (catégorie « Pièce d'identité, titre de séjour »)`,
      });
    else out.push({ code: "titre", status: "ok", detail: `Valable jusqu'au ${fr(p.expiry)}, copie déposée` });
  }
  return out;
}

/** Visite médicale. */
function pieceVisite({ i, until, manager }: Embauche): PieceCheck[] {
  const out: PieceCheck[] = [];
  const visit = i.medical && nextMedicalVisit({ ...i.medical, last: i.medical.lastVisit, next: i.medical.nextDue });
  if (!i.medical)
    out.push({ code: "visite", status: "reserve", detail: "Réservé aux rôles qui voient les données de santé" });
  else if (manager) out.push({ code: "visite", status: "na", detail: "Dirigeant" });
  else if (visit && visit.on < until)
    out.push({
      code: "visite",
      status: "alerte",
      detail: visit.legal
        ? `Faite le ${fr(i.medical.lastVisit!)}, à refaire au plus tard le ${fr(visit.on)}, dépassé`
        : `Prochaine visite prévue le ${fr(visit.on)}, dépassée`,
    });
  else if (i.medical.lastVisit)
    out.push({ code: "visite", status: "ok", detail: `Faite le ${fr(i.medical.lastVisit)}` });
  else if (i.medical.file) out.push({ code: "visite", status: "ok", detail: "Justificatif déposé" });
  else {
    const first = firstVisitDue({ hiredOn: i.hiredOn, kind: i.contractKind, birthDate: i.birthDate, on: until });
    out.push(
      !first
        ? { code: "visite", status: "na", detail: i.contractKind === "stage" ? "Stage" : "Extra de moins de 3 mois" }
        : first.late
          ? {
              code: "visite",
              status: "manquant",
              detail: `Attendue au plus tard le ${fr(first.limit)} : date à renseigner sur la fiche`,
            }
          : until < i.today
            ? { code: "visite", status: "na", detail: `Parti avant la date limite du ${fr(first.limit)}` }
            : { code: "visite", status: "alerte", detail: `À faire au plus tard le ${fr(first.limit)}` },
    );
  }
  return out;
}

export function employeePieces(i: PackEmployeeInput): PieceCheck[] {
  const out: PieceCheck[] = [];
  const until = i.leftOn && i.leftOn < i.today ? i.leftOn : i.today;
  const noEmp = NOT_EMPLOYEE.has(i.contractKind);
  const manager = i.contractKind === "dirigeant";
  out.push(
    manager
      ? { code: "registre", status: "na", detail: "Dirigeant : pas au registre du personnel" }
      : i.registerGaps.length
        ? { code: "registre", status: "alerte", detail: `Fiche à compléter : ${i.registerGaps.join(", ")}` }
        : { code: "registre", status: "ok", detail: "Toutes les mentions sont sur la fiche" },
  );

  const embauche: Embauche = { i, until, noEmp, manager };
  out.push(
    ...pieceDpae(embauche),
    ...pieceContrat(embauche),
    ...planningEtPresence(embauche),
    ...pieceTitre(embauche),
    ...pieceVisite(embauche),
  );
  return out;
}

const rangedFor = (files: number, hires: number) =>
  `${files} fichier${files > 1 ? "s" : ""} rangé${files > 1 ? "s" : ""} pour ${hires} embauches`;

/**
 * DPAE et contrat se font à chaque embauche (extras, saisonniers repris) : les pièces d'un salarié reprennent la plus en
 * retard de ses embauches de la période, au lieu de la dernière seulement (C02-060). `hires[0]` = la dernière embauche.
 */
export function mergeHirePieces(hires: { hiredOn: string; pieces: PieceCheck[] }[]): PieceCheck[] {
  const rank: Record<PieceStatus, number> = { manquant: 0, alerte: 1, ok: 2, na: 3, reserve: 3 };
  return hires[0]!.pieces.map((latest) => {
    if (hires.length === 1 || (latest.code !== "dpae" && latest.code !== "contrat")) return latest;
    const all = hires.map((h) => ({ hiredOn: h.hiredOn, p: h.pieces.find((x) => x.code === latest.code)! }));
    const worst = all.reduce((a, b) => (rank[b.p.status] < rank[a.p.status] ? b : a));
    const late = all.filter((x) => x.p.status === "manquant" || x.p.status === "alerte");
    if (late.length < 2) return worst.p;
    const dates = late.map((x) => fr(x.hiredOn)).reverse();
    const shown = dates.length > 4 ? `${dates.slice(0, 4).join(", ")}…` : dates.join(", ");
    return { ...worst.p, detail: `${late.length} embauches à vérifier : ${shown}` };
  });
}

/** Mentions du registre (C. trav. D1221-23, à valider) absentes de la fiche. */
export function registerGaps(e: {
  birthDate: string | null;
  nationality: string | null;
  gender: string | null;
  position: string | null;
}): string[] {
  return [
    ...(e.birthDate ? [] : ["date de naissance"]),
    ...(e.nationality ? [] : ["nationalité"]),
    ...(e.gender ? [] : ["sexe"]),
    ...(e.position?.trim() ? [] : ["emploi"]),
  ];
}

export interface PackSummary {
  employees: number;
  ready: number;
  total: number;
  pct: number;
  missing: number;
  toCheck: number;
}

/** Taux de pièces prêtes (les pièces « sans objet » et « réservées » ne comptent pas). */
export function packSummary(rows: { pieces: PieceCheck[] }[]): PackSummary {
  const counted = rows.flatMap((r) => r.pieces).filter((p) => p.status !== "na" && p.status !== "reserve");
  const ready = counted.filter((p) => p.status === "ok").length;
  return {
    // Un dirigeant non salarié garde sa ligne, il ne fait pas partie des salariés comptés.
    employees: rows.filter((r) => !r.pieces.some((p) => p.code === "registre" && p.status === "na")).length,
    ready,
    total: counted.length,
    pct: counted.length ? Math.floor((ready * 100) / counted.length) : 100,
    missing: counted.filter((p) => p.status === "manquant").length,
    toCheck: counted.filter((p) => p.status === "alerte").length,
  };
}

/** Ce qui manque, du plus grave au moins grave, pour la liste « À faire avant le contrôle ». */
export function packGaps(rows: { id: string; name: string; pieces: PieceCheck[] }[]) {
  const rank: Record<PieceStatus, number> = { manquant: 0, alerte: 1, ok: 9, na: 9, reserve: 9 };
  return rows
    .flatMap((r) =>
      r.pieces
        .filter((p) => p.status === "manquant" || p.status === "alerte")
        .map((p) => ({ employeeId: r.id, name: r.name, ...p, label: pieceLabel(p.code) })),
    )
    .sort(
      (a, b) =>
        rank[a.status] - rank[b.status] ||
        PACK_PIECES.findIndex((x) => x.code === a.code) - PACK_PIECES.findIndex((x) => x.code === b.code) ||
        a.name.localeCompare(b.name, "fr"),
    );
}

/**
 * Pièces jointes au dossier remis au contrôleur. Choix ALTAIR, à valider : ni bulletin de paie, ni donnée de santé (seules
 * les dates de visite figurent dans le sommaire), ni NIR ; titres de travail seulement si l'auteur voit les données sensibles.
 */
export const PACK_DISCLAIMER =
  "Document de travail préparé avec ALTAIR à partir des données saisies par l'établissement. Liste de pièces à valider par un professionnel : ni officielle, ni exhaustive. Ce n'est ni une certification ni une attestation de conformité.";

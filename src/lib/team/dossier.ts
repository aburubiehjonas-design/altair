/**
 * Dossier salarié numérique (v0.101) : pièces présentes, manquantes ou à surveiller, calculées à partir de la fiche,
 * des fichiers déposés et des signatures. Fonction pure, testée. Liste indicative ALTAIR, à valider par un professionnel :
 * aucune obligation, aucun délai légal n'est déduit ici.
 */

import { isEmployment } from "./embauches";
import { firstVisitDue } from "./medical-visit";

export type DossierStatus = "ok" | "manquant" | "alerte" | "reserve";
export interface DossierItem {
  code: string;
  label: string;
  status: DossierStatus;
  detail: string;
  action?: "fiche" | "fichier" | "document";
}

export interface DossierInput {
  today: string;
  hasEmail: boolean;
  hasNir: boolean;
  hasIban: boolean;
  hasEmergency: boolean;
  nationality: string | null;
  workPermitType: string | null;
  workPermitExpiry: string | null;
  /** null : le lecteur n'a pas accès aux données de santé (team.sensitive). */
  medicalVisitDate: string | null | undefined;
  /** Prochaine visite, saisie ou au plus tard selon la loi (`nextMedicalVisit`). */
  medicalVisitNext?: string | null;
  fileCategories: string[];
  signedKinds: string[];
  pendingKinds: string[];
  hasContract: boolean;
  /** Type du dernier contrat : un stagiaire ou un dirigeant non salarié n'a ni DPAE, ni solde de tout compte (C02-257). */
  contractKind?: string | null;
  contractEnd: string | null;
  /** Premier jour de l'emploi en cours et naissance : ils disent si la première visite est due, et pour quand (C02-259). */
  hiredOn?: string | null;
  birthDate?: string | null;
}

/** Rappel ALTAIR avant l'échéance du titre de travail (simple alerte d'organisation, pas un délai légal). */
export const PERMIT_WARNING_DAYS = 60;

/** Contrats faits hors d'ALTAIR (Cerfa, convention de l'école) : l'exemplaire signé se dépose (C02-257). */
const OUTSIDE_PAPERS: Readonly<Record<string, string>> = {
  stage: "Convention de stage signée",
  apprentissage: "Contrat d'apprentissage signé (Cerfa)",
  professionnalisation: "Contrat de professionnalisation signé (Cerfa)",
};

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const fr = (iso: string) => iso.split("-").reverse().join("/");

interface Dossier {
  i: DossierInput;
  /** Une pièce de cette catégorie est rangée. */
  has: (c: string) => boolean;
  signed: (k: string) => boolean;
  pending: (k: string) => boolean;
  employed: boolean;
}

/** Contrat signé dans ALTAIR, ou papier fait ailleurs (stage, apprentissage). */
function contratsSignes({ i, has, signed, pending }: Dossier): DossierItem[] {
  const out: DossierItem[] = [];
  if (i.hasContract) {
    out.push(
      signed("contrat") || has("contrat")
        ? {
            code: "contrat",
            label: "Contrat de travail signé",
            status: "ok",
            detail: signed("contrat") ? "Signé électroniquement, rangé dans les fichiers" : "Exemplaire signé déposé",
          }
        : {
            code: "contrat",
            label: "Contrat de travail signé",
            status: pending("contrat") ? "alerte" : "manquant",
            detail: pending("contrat")
              ? "En attente de la signature du salarié"
              : "À générer et envoyer pour signature",
            action: "document",
          },
    );
  }
  const outside = i.contractKind ? OUTSIDE_PAPERS[i.contractKind] : undefined;
  if (outside)
    out.push(
      has("contrat")
        ? { code: "contrat", label: outside, status: "ok", detail: "Exemplaire signé déposé" }
        : {
            code: "contrat",
            label: outside,
            status: "manquant",
            detail: "À déposer dans « Contrat et avenant signés »",
            action: "fichier",
          },
    );
  return out;
}

/** Pièce d'identité et titre de travail. */
function titreEtIdentite({ i, has }: Dossier): DossierItem[] {
  const out: DossierItem[] = [];
  out.push(
    has("identite")
      ? { code: "identite", label: "Pièce d'identité", status: "ok", detail: "Déposée" }
      : {
          code: "identite",
          label: "Pièce d'identité",
          status: "manquant",
          detail: "À déposer (photo ou PDF)",
          action: "fichier",
        },
  );
  if (i.workPermitType) {
    const exp = i.workPermitExpiry;
    out.push(
      !exp
        ? {
            code: "titre",
            label: "Titre de travail",
            status: "manquant",
            detail: "Date d'échéance à renseigner",
            action: "fiche",
          }
        : exp < i.today
          ? {
              code: "titre",
              label: "Titre de travail",
              status: "alerte",
              detail: `Expiré le ${fr(exp)}`,
              action: "fiche",
            }
          : exp <= addDays(i.today, PERMIT_WARNING_DAYS)
            ? {
                code: "titre",
                label: "Titre de travail",
                status: "alerte",
                detail: `Expire le ${fr(exp)} : demander le renouvellement`,
                action: "fiche",
              }
            : { code: "titre", label: "Titre de travail", status: "ok", detail: `Valable jusqu'au ${fr(exp)}` },
    );
  }
  return out;
}

/** Numéro de sécurité sociale, banque, e-mail et contact d'urgence. */
function renseignements({ i }: Dossier): DossierItem[] {
  const out: DossierItem[] = [];
  out.push({
    code: "nir",
    label: "Numéro de sécurité sociale",
    status: i.hasNir ? "ok" : "manquant",
    detail: i.hasNir ? "Renseigné (chiffré)" : "À renseigner sur la fiche",
    ...(i.hasNir ? {} : { action: "fiche" as const }),
  });
  out.push({
    code: "iban",
    label: "Coordonnées bancaires",
    status: i.hasIban ? "ok" : "manquant",
    detail: i.hasIban ? "Renseignées (chiffrées)" : "À renseigner sur la fiche",
    ...(i.hasIban ? {} : { action: "fiche" as const }),
  });
  out.push({
    code: "email",
    label: "E-mail (signature et documents en ligne)",
    status: i.hasEmail ? "ok" : "manquant",
    detail: i.hasEmail ? "Renseigné" : "Sans e-mail, rien ne peut être signé en ligne",
    ...(i.hasEmail ? {} : { action: "fiche" as const }),
  });
  out.push({
    code: "urgence",
    label: "Contact en cas d'urgence",
    status: i.hasEmergency ? "ok" : "manquant",
    detail: i.hasEmergency ? "Renseigné" : "À renseigner sur la fiche",
    ...(i.hasEmergency ? {} : { action: "fiche" as const }),
  });
  return out;
}

/** Visite médicale. */
function visiteMedicale({ i, has, employed }: Dossier): DossierItem[] {
  const out: DossierItem[] = [];
  // Même règle que RH › À faire : pas de visite demandée à un stagiaire ou à un dirigeant ; une visite notée reste montrée.
  const firstVisit =
    i.hiredOn && i.contractKind
      ? firstVisitDue({ hiredOn: i.hiredOn, kind: i.contractKind, birthDate: i.birthDate, on: i.today })
      : null;
  const visitNoted = i.medicalVisitDate || i.medicalVisitNext || (i.medicalVisitDate !== undefined && has("sante"));
  if (visitNoted || (employed && (firstVisit || !i.hiredOn)))
    out.push(
      i.medicalVisitDate === undefined
        ? {
            code: "visite",
            label: "Visite d'information et de prévention",
            status: "reserve",
            detail: "Réservé aux rôles qui voient les données de santé",
          }
        : i.medicalVisitNext && i.medicalVisitNext < i.today
          ? {
              code: "visite",
              label: "Visite d'information et de prévention",
              status: "alerte",
              detail: `À refaire, au plus tard le ${fr(i.medicalVisitNext)}`,
              action: "fiche",
            }
          : i.medicalVisitDate || has("sante")
            ? {
                code: "visite",
                label: "Visite d'information et de prévention",
                status: "ok",
                detail: i.medicalVisitDate ? `Effectuée le ${fr(i.medicalVisitDate)}` : "Justificatif déposé",
              }
            : {
                code: "visite",
                label: "Visite d'information et de prévention",
                status: firstVisit && !firstVisit.late ? "alerte" : "manquant",
                detail: firstVisit
                  ? `À faire au plus tard le ${fr(firstVisit.limit)}${firstVisit.late ? ", dépassé" : ""} : date à renseigner ou justificatif à déposer`
                  : "Date à renseigner ou justificatif à déposer",
                action: "fiche",
              },
    );
  return out;
}

export function dossierItems(i: DossierInput): DossierItem[] {
  const has = (c: string) => i.fileCategories.includes(c);
  const signed = (k: string) => i.signedKinds.includes(k);
  const pending = (k: string) => i.pendingKinds.includes(k);
  const employed = !i.contractKind || isEmployment(i.contractKind);
  const dossier: Dossier = { i, has, signed, pending, employed };
  const out = contratsSignes(dossier);
  if (employed)
    out.push(
      has("dpae")
        ? { code: "dpae", label: "Accusé de réception de la DPAE", status: "ok", detail: "Rangé dans les fichiers" }
        : has("dpae_preparee")
          ? {
              code: "dpae",
              label: "Accusé de réception de la DPAE",
              status: "alerte",
              detail: "DPAE préparée : à déposer en ligne, puis ranger l'accusé (onglet Contrats)",
              action: "fichier",
            }
          : {
              code: "dpae",
              label: "Accusé de réception de la DPAE",
              status: "manquant",
              detail: "« Déclarer la DPAE » dans l'onglet Contrats, ou déposer l'accusé reçu",
              action: "fichier",
            },
    );
  out.push(...titreEtIdentite(dossier));
  out.push(...renseignements(dossier));
  out.push(...visiteMedicale(dossier));
  const over = !!i.contractEnd && i.contractEnd <= i.today;
  if (over && i.contractKind === "stage")
    out.push(
      has("attestation")
        ? { code: "fin_stage", label: "Attestation de fin de stage", status: "ok", detail: "Rangée dans les fichiers" }
        : {
            code: "fin_stage",
            label: "Attestation de fin de stage",
            status: "manquant",
            detail:
              "À remettre au stagiaire (durée du stage, gratification versée), puis à déposer dans « Attestation »",
            action: "fichier",
          },
    );
  if (over && employed) {
    out.push(
      signed("solde_tout_compte") || has("fin_contrat")
        ? {
            code: "stc",
            label: "Reçu pour solde de tout compte signé",
            status: "ok",
            detail: "Rangé dans les fichiers",
          }
        : {
            code: "stc",
            label: "Reçu pour solde de tout compte signé",
            status: pending("solde_tout_compte") ? "alerte" : "manquant",
            detail: pending("solde_tout_compte")
              ? "En attente de la signature du salarié"
              : "À générer et envoyer pour signature",
            action: "document",
          },
    );
  }
  return out;
}

/** Part des pièces présentes, en pourcentage entier (les pièces réservées ne comptent pas). */
export function dossierCompletion(items: DossierItem[]): { done: number; total: number; pct: number } {
  const counted = items.filter((x) => x.status !== "reserve");
  const done = counted.filter((x) => x.status === "ok").length;
  return { done, total: counted.length, pct: counted.length ? Math.floor((done * 100) / counted.length) : 100 };
}

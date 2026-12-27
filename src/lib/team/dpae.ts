/**
 * DPAE (déclaration préalable à l'embauche) préparée depuis la fiche salarié et le contrat, sans ressaisie (v0.137).
 * Fonctions pures et testées. ALTAIR prépare la déclaration et range les pièces dans le dossier du salarié ;
 * il n'envoie rien à l'URSSAF tant que le connecteur « API DPAE » n'est pas habilité ET activé par le porteur
 * (src/lib/integrations/dpae.ts). Aucun délai légal n'est calculé ici : la liste des rubriques suit le formulaire
 * de déclaration en ligne et reste à vérifier par l'établissement au moment du dépôt.
 */
import type { Block } from "@/lib/documents/pdf";
import type { ContractData, Employer, Person } from "./documents";
import { frDate } from "./documents";
import { dateFr } from "@/lib/format/premier-du-mois";

/** Contrats sans DPAE : un stagiaire ou un dirigeant non salarié n'est pas embauché comme salarié. */
export const DPAE_NOT_APPLICABLE: Record<string, string> = {
  stage: "Un stagiaire sous convention de stage n'est pas déclaré par une DPAE.",
  dirigeant: "Un dirigeant non salarié n'est pas déclaré par une DPAE.",
};

/** Rappel après une embauche : un stagiaire a une convention à signer, un dirigeant non salarié n'a rien à déclarer ici. */
export function apresEmbauche(kind: string | undefined): string {
  if (kind === "stage")
    return `${DPAE_NOT_APPLICABLE.stage} Faites signer la convention de stage avant le premier jour.`;
  return DPAE_NOT_APPLICABLE[kind ?? ""] ?? "Pensez à la DPAE avant le premier jour.";
}

/** Nature du contrat telle qu'elle se coche sur la DPAE (CDI ou CDD ; l'apprentissage est un CDD sauf s'il est conclu en CDI). */
export function dpaeContractNature(kind: string): { code: "CDI" | "CDD"; label: string } {
  if (kind === "cdi") return { code: "CDI", label: "Contrat à durée indéterminée (CDI)" };
  if (kind === "extra") return { code: "CDD", label: "Contrat à durée déterminée d'usage (extra)" };
  if (kind === "saisonnier") return { code: "CDD", label: "Contrat à durée déterminée saisonnier" };
  if (kind === "apprentissage") return { code: "CDD", label: "Contrat d'apprentissage (à durée déterminée)" };
  if (kind === "professionnalisation")
    return { code: "CDD", label: "Contrat de professionnalisation (à durée déterminée)" };
  return { code: "CDD", label: "Contrat à durée déterminée (CDD)" };
}

const normCountry = (c: string | null | undefined) =>
  (c ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
/** Né en France si le pays de naissance est vide ou « France ». */
export const bornInFrance = (p: Pick<Person, "birthCountry">) =>
  !p.birthCountry || normCountry(p.birthCountry) === "france";

/** Département de naissance : 2 chiffres, 2A/2B (Corse) ou 3 chiffres (outre-mer). 99 = né à l'étranger. */
export const isBirthDepartment = (v: string) => /^(0[1-9]|[1-8]\d|9[0-5]|2[AB]|97[1-8]|98[4-9]|99)$/.test(v);

/** Ce que le bloc DPAE affichait : joint à la saisie manuelle, pour ne pas effacer un accusé reçu entre-temps (C02-144). */
export const dpaeVue = (c: {
  dpaeStatus: string | null;
  dpaeDeclaredOn: string | null;
  dpaeReference: string | null;
  dpaeNote: string | null;
}): string => JSON.stringify([c.dpaeStatus, c.dpaeDeclaredOn, c.dpaeReference, c.dpaeNote]);

/** Durée de la période d'essai en jours calendaires (du premier jour au dernier inclus), ou null sans essai. */
export function trialDays(startDate: string, trialEndDate: string | null): number | null {
  if (!trialEndDate || trialEndDate < startDate) return null;
  return Math.round((Date.parse(`${trialEndDate}T12:00:00Z`) - Date.parse(`${startDate}T12:00:00Z`)) / 86_400_000) + 1;
}

export interface DpaePerson extends Person {
  birthDepartment: string | null;
}
export interface DpaeContract extends ContractData {
  hireTime: string | null;
}

/** Informations manquantes pour une DPAE complète (affichées, jamais inventées). */
export function dpaeMissing(em: Employer, p: DpaePerson, c: DpaeContract): string[] {
  const m: string[] = [];
  if (!em.siret) m.push("SIRET de l'établissement (Réglages › Mes restaurants)");
  if (!em.apeCode) m.push("Code APE de l'établissement (Réglages › Mes restaurants)");
  if (!em.address) m.push("Adresse de l'établissement (Réglages › Mes restaurants)");
  if (!em.occupationalHealth) m.push("Service de prévention et de santé au travail (Réglages › Mes restaurants)");
  if (p.gender !== "F" && p.gender !== "M") m.push("Sexe du salarié (femme ou homme, fiche salarié)");
  if (!p.birthDate) m.push("Date de naissance du salarié");
  if (!p.birthPlace) m.push("Commune de naissance du salarié");
  if (bornInFrance(p) && !p.birthDepartment) m.push("Département de naissance du salarié");
  if (!p.socialSecurity)
    m.push(
      "Numéro de sécurité sociale du salarié (sinon, la date et le lieu de naissance suffisent : à confirmer au dépôt)",
    );
  if (!c.hireTime) m.push("Heure d'embauche (onglet Contrats)");
  if (c.kind !== "cdi" && !c.endDate) m.push("Date de fin du contrat");
  return m;
}

/** Rubriques bloquantes : sans elles, la déclaration ne peut pas être déposée. Le NIR seul ne bloque pas. */
export const dpaeBlocking = (missing: string[]) => missing.filter((x) => !x.startsWith("Numéro de sécurité sociale"));

export interface DpaeLine {
  section: "Employeur" | "Salarié" | "Embauche";
  label: string;
  value: string | null;
}

/** Rubriques de la DPAE, dans l'ordre du formulaire : la valeur null s'affiche « Donnée manquante ». */
export function dpaeLines(em: Employer, p: DpaePerson, c: DpaeContract): DpaeLine[] {
  const nature = dpaeContractNature(c.kind);
  const td = trialDays(c.startDate, c.trialEndDate);
  const fr = bornInFrance(p);
  return [
    {
      section: "Employeur",
      label: "Raison sociale",
      value: `${em.companyName}${em.legalForm ? ` (${em.legalForm})` : ""}`,
    },
    { section: "Employeur", label: "Établissement", value: em.establishmentName },
    { section: "Employeur", label: "SIRET", value: em.siret },
    { section: "Employeur", label: "Code APE", value: em.apeCode },
    { section: "Employeur", label: "Adresse", value: em.address },
    { section: "Employeur", label: "URSSAF de rattachement", value: em.urssaf },
    { section: "Employeur", label: "Service de prévention et de santé au travail", value: em.occupationalHealth },
    { section: "Salarié", label: "Nom de famille (naissance)", value: p.birthName.toUpperCase() },
    {
      section: "Salarié",
      label: "Nom d'usage",
      value: p.lastName !== p.birthName ? p.lastName.toUpperCase() : "Sans objet",
    },
    { section: "Salarié", label: "Prénom(s)", value: p.firstName },
    { section: "Salarié", label: "Sexe", value: p.gender === "F" ? "Féminin" : p.gender === "M" ? "Masculin" : null },
    { section: "Salarié", label: "N° de sécurité sociale", value: p.socialSecurity ?? null },
    {
      section: "Salarié",
      label: "Date de naissance",
      value: p.birthDate ? p.birthDate.split("-").reverse().join("/") : null,
    },
    { section: "Salarié", label: "Commune de naissance", value: p.birthPlace },
    { section: "Salarié", label: "Département de naissance", value: fr ? p.birthDepartment : "99 (né à l'étranger)" },
    { section: "Salarié", label: "Pays de naissance", value: fr ? "France" : p.birthCountry },
    { section: "Salarié", label: "Nationalité", value: p.nationality },
    { section: "Embauche", label: "Date d'embauche", value: c.startDate.split("-").reverse().join("/") },
    { section: "Embauche", label: "Heure d'embauche", value: c.hireTime ? c.hireTime.replace(":", " h ") : null },
    { section: "Embauche", label: "Nature du contrat", value: `${nature.code} · ${nature.label}` },
    {
      section: "Embauche",
      label: "Date de fin du contrat",
      value: c.kind === "cdi" ? "Sans objet (CDI)" : c.endDate ? c.endDate.split("-").reverse().join("/") : null,
    },
    {
      section: "Embauche",
      label: "Période d'essai",
      value: td ? `${td} jours (jusqu'au ${c.trialEndDate!.split("-").reverse().join("/")})` : "Aucune",
    },
    { section: "Embauche", label: "Emploi occupé", value: c.position },
  ];
}

/** Document « DPAE prête à déposer » : récapitulatif des rubriques et marche à suivre, jamais présenté comme un accusé. */
export function dpaeDoc(
  em: Employer,
  p: DpaePerson,
  c: DpaeContract,
  now: Date,
  sent?: { fluxId: string | null; test: boolean },
): Block[] {
  const lines = dpaeLines(em, p, c);
  const at = dateFr({ timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short" }).format(now);
  const blocks: Block[] = [
    { kind: "title", text: "Déclaration préalable à l'embauche (DPAE)" },
    { kind: "subtitle", text: `${p.firstName} ${p.lastName} · embauche le ${frDate(c.startDate)}` },
    {
      kind: "para",
      text: sent
        ? `${sent.test ? "DPAE de TEST envoyée" : "Envoyée"} à l'URSSAF par ALTAIR (API DPAE) le ${at}${sent.fluxId ? `, flux n° ${sent.fluxId}` : ""}. Ce document n'est pas l'accusé de réception : celui-ci est rangé dans le dossier dès que l'URSSAF le remet.`
        : `Préparée par ALTAIR le ${at} à partir de la fiche salarié et du contrat. Ce document n'est pas un accusé de réception de l'URSSAF : la déclaration n'est faite qu'une fois déposée et l'accusé reçu.`,
      size: 9,
    },
  ];
  for (const section of ["Employeur", "Salarié", "Embauche"] as const) {
    blocks.push({ kind: "heading", text: section });
    blocks.push({
      kind: "table",
      columns: [
        { label: "Rubrique", width: 2 },
        { label: "Valeur", width: 3 },
      ],
      rows: lines.filter((l) => l.section === section).map((l) => [l.label, l.value ?? "Donnée manquante"]),
    });
  }
  if (sent) return blocks;
  blocks.push(
    { kind: "heading", text: "Marche à suivre" },
    {
      kind: "list",
      items: [
        "Déposez la déclaration sur net-entreprises.fr (service DPAE) ou sur urssaf.fr, avec les rubriques ci-dessus.",
        "Téléchargez l'accusé de réception remis par l'URSSAF.",
        "Dans ALTAIR, fiche du salarié › Contrats › DPAE : « Ranger l'accusé de réception ». Il est classé dans le dossier du salarié et la DPAE passe à « enregistrée ».",
      ],
    },
    {
      kind: "para",
      text: "Rubriques établies d'après le formulaire de déclaration en ligne ; à vérifier au moment du dépôt.",
      size: 8,
    },
  );
  return blocks;
}

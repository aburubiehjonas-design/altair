import { strToU8, zipSync } from "fflate";

// Trame fictive, construite ici : les vraies trames de l'avocat ne sont jamais dans le dépôt.
export const run = (t: string, o: { red?: boolean; bold?: boolean } = {}) =>
  `<w:r><w:rPr>${o.bold ? "<w:b/>" : ""}<w:color w:val="${o.red ? "FF0000" : "000000"}"/><w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${t.replace(/&/g, "&amp;")}</w:t></w:r>`;
export const p = (...runs: string[]) => `<w:p><w:pPr><w:spacing w:after="100"/></w:pPr>${runs.join("")}</w:p>`;
const li = (t: string) =>
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr>${run(t)}</w:p>`;
export const R = (t: string) => run(t, { red: true });

export function trame(extra = "") {
  const body = [
    p(run("CONTRAT DE TRAVAIL À DURÉE INDÉTERMINÉE", { bold: true })),
    p(run("CDI — Chef Hôtesse — Temps plein 42 heures")),
    p(run("À "), R("[ville]"), run(" le "), R("[date]")),
    p(run("ENTRE", { bold: true })),
    p(run("La Société "), R("[raison sociale]"), run(",")),
    p(
      R("[enseigne]"),
      run(", "),
      R("[adresse, code postal, ville]"),
      run(", immatriculée au RCS PARIS sous le numéro "),
      R("[n° RCS / SIREN]"),
      run(", représentée par Monsieur "),
      R("[NOM Prénom du gérant]"),
      run(" agissant en qualité de co-gérant."),
    ),
    p(
      run("Les cotisations sont versées à : "),
      R("URSSAF [région]"),
      run(", "),
      R("sous le numéro [n° d'immatriculation URSSAF]"),
      run("."),
    ),
    p(R("NOM Prénom")),
    p(run("Adresse : "), R("[adresse, code postal, ville]")),
    p(
      run("Né le "),
      R("[date de naissance]"),
      run(" à "),
      R("[lieu de naissance]"),
      run(" en "),
      R("[pays]"),
      run(" de nationalité "),
      R("[nationalité]"),
    ),
    p(run("Numéro de sécurité sociale : "), R("[n° de sécurité sociale]")),
    p(run("ARTICLE 1 — ENGAGEMENT", { bold: true })),
    p(
      run("La Société engage "),
      R("NOM Prénom"),
      run(" en qualité de "),
      R("CHEF HÔTESSE"),
      run(" à compter du "),
      R("[date d'entrée]"),
      run("."),
    ),
    p(run("ARTICLE 2 — FONCTIONS", { bold: true })),
    p(
      R("NOM Prénom"),
      run(" est embauché "),
      run("en qualité de "),
      R("Chef Hôtesse"),
      run(" "),
      run("dans la catégorie : "),
      R("Employé – Niveau II – Échelon 2"),
      run("."),
    ),
    li("Accueillir la clientèle"),
    li("Gérer les réservations"),
    p(
      run(
        "La durée hebdomadaire de travail est fixée à 42 heures, soit 182 heures par mois, majorations pour heures supplémentaires incluses, conformément à la CCN.",
      ),
    ),
    p(run("Sur la base de 182 heures de travail moyen par mois (42 heures par semaine) :")),
    li(""),
    p(run("Salaire brut mensuel : "), R("à définir")),
    p(run("Ce salaire brut inclut les majorations applicables aux heures supplémentaires.")),
    p(run("NOM Prénom"), run(" exerce ses fonctions "), R("[adresse, code postal, ville]"), run(".")),
    p(run("Accès personnel à l'application Combo.")),
    extra,
    p(run("Pour la Société")),
    p(run("Agissant en qualité de co-gérant")),
    p(run("Signature :")),
    p(run("Le Salarié")),
    p(R("NOM")),
    p(R("Prénom")),
    p(run("Signature :")),
    p(run("En signant électroniquement le présent contrat, NOM Prénom accepte la signature électronique.")),
  ].join("");
  const doc = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
  const header = `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${p(run("Contrat de travail — CDI Chef Hôtesse"))}</w:hdr>`;
  return zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "word/document.xml": strToU8(doc),
    "word/header1.xml": strToU8(header),
  });
}

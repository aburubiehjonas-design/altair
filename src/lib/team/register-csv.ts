/**
 * Registre unique du personnel en CSV (C. trav. L1221-13 et D1221-23 à D1221-26), une ligne par embauche.
 * Partagé par la route /equipe/registre et le dossier du mode S.O.S. contrôle (v0.90).
 */
import { categoryLabel, contractKindLabel } from "@/lib/team/hr";
import type { personnelRegister } from "@/lib/services/team";

const cell = (v: string | null | undefined) => {
  const s = v ?? "";
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
const GENDER: Record<string, string> = { F: "F", M: "M", X: "X" };

/** `permitHidden` : titre de travail masqué pour les rôles sans team.sensitive (ADR-095 ; le service rend déjà null). */
export function registerCsv(rows: Awaited<ReturnType<typeof personnelRegister>>, permitHidden: boolean): string {
  // Fin réelle de l'embauche = fin de la dernière version (avenants compris).
  // Partie spécifique des stagiaires (L1221-13) : après les salariés, numérotée à part.
  const parts = [{ label: "Salariés", rows: rows.filter((r) => r.c.kind !== "stage") }, { label: "Stagiaires", rows: rows.filter((r) => r.c.kind === "stage") }];
  const head = ["Partie du registre", "N° d'ordre", "Matricule", "Établissement", "Nom de naissance", "Nom d'usage", "Prénom", "Sexe", "Date de naissance", "Nationalité",
    "Emploi", "Qualification", "Type de contrat", "Date d'entrée", "Date de sortie", "Titre de travail (type et n°)", "Fin de validité du titre"];
  const lines = parts.flatMap((part) => part.rows.map((r, i) => [
    part.label, String(i + 1), String(r.e.registryNumber), cell(r.establishmentName), cell(r.e.birthName), cell(r.e.lastName !== r.e.birthName ? r.e.lastName : ""), cell(r.e.firstName),
    r.e.gender ? GENDER[r.e.gender] ?? "" : "", day(r.e.birthDate), cell(r.e.nationality), cell(r.c.position),
    cell([r.c.level ? `Niveau ${r.c.level}${r.c.step ? ` échelon ${r.c.step}` : ""}` : "", categoryLabel(r.c.category)].filter(Boolean).join(" · ")),
    cell(contractKindLabel(r.c.kind)), day(r.c.startDate), day(r.lastEndDate), permitHidden ? "Non communiqué (droit restreint)" : cell([r.e.workPermitType, r.e.workPermitNumber].filter(Boolean).join(" ")), permitHidden ? "" : day(r.e.workPermitExpiry),
  ].join(";")));
  return "﻿" + [head.join(";"), ...lines].join("\r\n");
}

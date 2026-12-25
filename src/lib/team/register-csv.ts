/**
 * Registre unique du personnel en CSV (C. trav. L1221-13 et D1221-23 à D1221-26), une ligne par embauche.
 * Partagé par la route /equipe/registre et le dossier du mode S.O.S. contrôle (v0.90).
 */
import { isPartTime } from "@/lib/team/documents";
import { categoryLabel, contractKindLabel } from "@/lib/team/hr";
import { csvCell as cell } from "@/lib/web/csv";
import { todayParis } from "@/lib/web/scope";
import type { personnelRegister } from "@/lib/services/team/team-lecture";

const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
const GENDER: Record<string, string> = { F: "F", M: "M", X: "X" };

/** `permitHidden` : titre de travail masqué pour les rôles sans team.sensitive (ADR-095 ; le service rend déjà null). */
type RegisterRow = Awaited<ReturnType<typeof personnelRegister>>[number];
/** Stagiaires : partie spécifique du registre (RH-004, audit 13/12/2026). */
export const isIntern = (r: Pick<RegisterRow, "c">) => r.c.kind === "stage";
/**
 * Date de sortie telle qu'écrite au registre, en CSV comme en PDF (C02-117). Le terme d'un CDD en cours n'est pas une
 * sortie faite : il porte « (prévue) ».
 */
export function exitCell(r: Pick<RegisterRow, "lastEndDate" | "transfer">, today: string): string {
  if (!r.lastEndDate) return "";
  const notes = [r.transfer === "depart" ? "mutation" : "", r.lastEndDate >= today ? "prévue" : ""].filter(Boolean);
  return day(r.lastEndDate) + (notes.length ? ` (${notes.join(" ")})` : "");
}
/** Partie stagiaires (economie.gouv.fr, registre unique du personnel) : nom et prénoms, dates du stage, tuteur, lieu de présence. */
export function internRows(rows: readonly RegisterRow[]) {
  return rows.filter(isIntern).map((r) => ({
    name: `${r.e.lastName} ${r.e.firstName}`,
    start: day(r.entryDate),
    end: day(r.lastEndDate ?? r.c.endDate),
    tutor: r.c.internTutor || "À compléter",
    place: r.c.internPlace || r.establishmentName,
  }));
}

/** Un dirigeant non salarié n'est pas au registre : il réunit les salariés et, à part, les stagiaires (L1221-13). */
export const isRegistered = (r: Pick<RegisterRow, "c">) => !isIntern(r) && r.c.kind !== "dirigeant";

type Step = RegisterRow["steps"][number];
/** « Serveur, puis Chef de rang (01/09/2026) » : un changement après l'embauche se note au registre (D1221-25). */
function overTime(steps: readonly Step[], text: (s: Step) => string): string {
  const out: string[] = [];
  let before = "";
  for (const s of steps) {
    const v = text(s);
    if (v && v !== before) out.push(out.length ? `puis ${v} (${day(s.from)})` : v);
    before = v || before;
  }
  return out.join(", ");
}
export const jobCell = (r: Pick<RegisterRow, "steps">) => overTime(r.steps, (s) => s.position);
export const qualificationCell = (r: Pick<RegisterRow, "steps">) =>
  overTime(r.steps, (s) =>
    [s.level ? `Niveau ${s.level}${s.step ? ` échelon ${s.step}` : ""}` : "", categoryLabel(s.category)]
      .filter(Boolean)
      .join(" · "),
  );
/** Type de contrat, avec la mention « salarié à temps partiel » exigée au registre (D1221-23). */
export function contractCell(r: Pick<RegisterRow, "c" | "steps">): string {
  const notes: string[] = [];
  r.steps.forEach((s, i) => {
    const part = isPartTime(s),
      before = i > 0 && isPartTime(r.steps[i - 1]!);
    if (part && !before) notes.push(`salarié à temps partiel${i ? ` depuis le ${day(s.from)}` : ""}`);
    if (!part && before) notes.push(`temps complet depuis le ${day(s.from)}`);
  });
  return [contractKindLabel(r.c.kind), ...notes].join(" · ");
}

const HIDDEN = "Non communiqué (droit restreint)";
/** `civilHidden` : sexe, naissance et nationalité masqués pour les rôles qui voient seulement l'équipe (C13-002). */
export function registerCsv(
  allRows: Awaited<ReturnType<typeof personnelRegister>>,
  permitHidden: boolean,
  civilHidden = false,
  today = todayParis(),
): string {
  // Un registre par établissement (L1221-13) : les lignes d'un même restaurant se suivent, avec leur propre numérotation.
  const order = [...new Set(allRows.map((r) => r.establishmentId))];
  const rows = order.flatMap((id) =>
    allRows.filter((r) => r.establishmentId === id && isRegistered(r)).map((r, i) => ({ ...r, rank: i + 1 })),
  );
  const head = [
    "N° d'ordre",
    "Matricule",
    "Établissement",
    "Nom de naissance",
    "Nom d'usage",
    "Prénom",
    "Sexe",
    "Date de naissance",
    "Nationalité",
    "Emploi",
    "Qualification",
    "Type de contrat",
    "Date d'entrée",
    "Date de sortie",
    "Titre de travail (type et n°)",
    "Fin de validité du titre",
  ];
  const lines = rows.map((r) =>
    [
      String(r.rank),
      String(r.e.registryNumber),
      cell(r.establishmentName),
      cell(r.e.birthName),
      cell(r.e.lastName !== r.e.birthName ? r.e.lastName : ""),
      cell(r.e.firstName),
      civilHidden ? HIDDEN : r.e.gender ? (GENDER[r.e.gender] ?? "") : "",
      civilHidden ? HIDDEN : day(r.e.birthDate),
      civilHidden ? HIDDEN : cell(r.e.nationality),
      cell(jobCell(r)),
      cell(qualificationCell(r)),
      cell(contractCell(r)),
      day(r.entryDate),
      exitCell(r, today),
      permitHidden ? HIDDEN : cell([r.e.workPermitType, r.e.workPermitNumber].filter(Boolean).join(" ")),
      permitHidden ? "" : day(r.e.workPermitExpiry),
    ].join(";"),
  );
  const interns = internRows(allRows);
  const internPart = interns.length
    ? [
        "",
        "Stagiaires (partie spécifique du registre)",
        ["N° d'ordre", "Nom et prénom", "Début du stage", "Fin du stage", "Tuteur", "Lieu de présence"].join(";"),
        ...interns.map((x, i) => [String(i + 1), cell(x.name), x.start, x.end, cell(x.tutor), cell(x.place)].join(";")),
      ]
    : [];
  return "﻿" + [head.join(";"), ...lines, ...internPart].join("\r\n");
}

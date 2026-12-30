/**
 * « Avant de publier » (tour 228) : ce qu'un responsable veut savoir d'une semaine chargée (réveillon, 1er mai, fête des
 * mères) avant de l'envoyer à l'équipe. Des heures prévues et des noms, jamais un montant ni un décompte de paie.
 */
import { publicHolidayOn } from "@/lib/forecast/calendar";
import { fmtHours, shortDate } from "@/lib/team/planning";
import { pluriel } from "@/lib/format/pluriel";

export interface SemaineAPublier {
  days: readonly string[];
  rows: readonly {
    employee: { id: string; email?: string | null; userId?: string | null };
    contract: { kind: string } | null;
    diffMinutes: number | null;
    shifts: readonly { id: string; date: string }[];
  }[];
  unassigned: readonly { date: string }[];
  /** Services laissés au planning d'un salarié absent : jamais comptés. */
  idleShifts: ReadonlySet<string>;
}
export interface PointAPublier {
  cle: "a-pourvoir" | "au-dela" | "ferie" | "extras" | "sans-contrat" | "a-prevenir";
  titre: string;
  detail: string;
}

/** Une grande équipe : les premiers noms suffisent, la page donne le reste. */
const NOMS_MAX = 8;
const liste = (l: readonly string[]) =>
  l.slice(0, NOMS_MAX).join(", ") + (l.length > NOMS_MAX ? ` et ${pluriel(l.length - NOMS_MAX, "autre")}` : "");

export function avantDePublier(
  w: SemaineAPublier,
  nom: (employeeId: string) => string,
  departement?: string | null,
): PointAPublier[] {
  const out: PointAPublier[] = [];
  const presents = w.rows
    .map((r) => ({ ...r, faits: r.shifts.filter((s) => !w.idleShifts.has(s.id)) }))
    .filter((r) => r.faits.length);
  if (w.unassigned.length) {
    const parJour = w.days.map((d) => ({ d, n: w.unassigned.filter((x) => x.date === d).length })).filter((x) => x.n);
    out.push({
      cle: "a-pourvoir",
      titre: pluriel(w.unassigned.length, "shift à pourvoir", "shifts à pourvoir"),
      detail: parJour.map((x) => `${shortDate(x.d)} (${x.n})`).join(", "),
    });
  }
  const plus = presents
    .filter((r) => (r.diffMinutes ?? 0) > 0 && r.contract?.kind !== "extra")
    .sort((a, b) => b.diffMinutes! - a.diffMinutes!);
  if (plus.length)
    out.push({
      cle: "au-dela",
      titre: `${pluriel(plus.length, "personne")} au-delà du contrat`,
      detail: liste(plus.map((r) => `${nom(r.employee.id)} +${fmtHours(r.diffMinutes!)}`)),
    });
  for (const d of w.days) {
    const ferie = publicHolidayOn(d, departement);
    if (!ferie) continue;
    const la = presents.filter((r) => r.faits.some((s) => s.date === d));
    if (la.length)
      out.push({
        cle: "ferie",
        titre: `${ferie} : ${pluriel(la.length, "personne")} au travail`,
        detail: liste(la.map((r) => nom(r.employee.id))) + (d.slice(5) === "05-01" ? " (journée payée double)" : ""),
      });
  }
  const extras = presents.filter((r) => r.contract?.kind === "extra");
  if (extras.length)
    out.push({
      cle: "extras",
      titre: pluriel(extras.length, "extra"),
      detail: `${liste(extras.map((r) => nom(r.employee.id)))} (déclaration à l'embauche à faire avant l'arrivée)`,
    });
  const sans = presents.filter((r) => !r.contract);
  if (sans.length)
    out.push({
      cle: "sans-contrat",
      titre: `${pluriel(sans.length, "personne")} sans contrat cette semaine`,
      detail: liste(sans.map((r) => nom(r.employee.id))),
    });
  // Ni adresse ni compte : rien ne peut lui parvenir, et la publication ne le disait pas (tour 232).
  const muets = presents.filter((r) => r.employee.email === null && r.employee.userId === null);
  if (muets.length)
    out.push({
      cle: "a-prevenir",
      titre: `${pluriel(muets.length, "personne")} à prévenir vous-même`,
      detail: `${liste(muets.map((r) => nom(r.employee.id)))} (ni e-mail ni accès : après la publication, touchez un de ses shifts puis « Copier ses horaires »)`,
    });
  return out;
}

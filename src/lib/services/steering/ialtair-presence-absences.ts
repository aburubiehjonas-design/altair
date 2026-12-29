import { type LeaveUnit, cpDayValue } from "@/lib/team/leave";
import { leaveUnit } from "@/lib/services/team/rh-suivi-lectures";
import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { DEJA_FAIT } from "@/lib/ialtair/deja-fait";
import { and, eq, inArray, between, ne } from "drizzle-orm";
import { schema, db } from "@/lib/db/pool";
import { toDecimal, D } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { demandeJoursPris, posteNomme, estCePoste, motifAbsence } from "@/lib/ialtair/precision";
import { normaliser } from "@/lib/ialtair/texte";
import { type PeriodeLue } from "@/lib/ialtair/periode";
import { type Bloc, minuscule } from "@/lib/ialtair/reponse";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { absenceLabel } from "@/lib/team/planning";
import { addDaysIso } from "@/lib/reports/period";
import { type Demande, blocChiffres } from "@/lib/services/steering/ialtair-commun";
import { nommees, nomDe, frDate } from "@/lib/services/steering/ialtair-presence-commun";

/** La période demandée ; sinon les douze mois à venir, ou passés pour des jours déjà pris. */
function periodeDesAbsences(d: Demande, compte: boolean, passe: boolean): PeriodeLue {
  const venir = passe
    ? { from: addDaysIso(d.today, -365), to: d.today }
    : { from: d.today, to: addDaysIso(d.today, 365) };
  return d.periode
    ? {
        ...d.periode,
        period:
          compte && d.periode.entiere.from <= d.today && d.periode.entiere.to > d.today
            ? { from: d.periode.entiere.from, to: d.today }
            : d.periode.entiere,
        enCours: false,
      }
    : {
        nature: "plage",
        period: venir,
        entiere: venir,
        enCours: false,
        dit: passe ? "les douze derniers mois" : "les douze mois à venir",
        parDefaut: false,
      };
}

/** « Quand est-ce que Lou est en congé ? » : les dates de cette personne, sur les douze mois à venir sans autre période. */
export async function absencesDe(d: Demande): Promise<Bloc | null> {
  const equipe = await listEmployees(d.ctx, d.ids);
  const nommes = nommees(
    equipe.map((x) => x.employee),
    d.ecrit,
  );
  const ecrit = normaliser(d.ecrit);
  // « Les congés pris par Alex », « combien de jours de maladie pour le chef de rang ? » : des jours passés, à compter.
  const compte = demandeJoursPris(ecrit);
  const poste = compte && !nommes.length ? posteNomme(ecrit) : null;
  const auPoste = poste ? equipe.filter((x) => estCePoste(poste, normaliser(x.contract?.position ?? ""))) : [];
  const cites = poste ? auPoste.map((x) => x.employee) : nommes;
  const postes = [...new Set(equipe.flatMap((x) => (x.contract?.position ? [x.contract.position] : [])))].slice(0, 8);
  if (poste && !cites.length)
    return blocChiffres("absences", d, null, {
      titre: `Absences : ${poste}`,
      texte: `Personne n'a le poste « ${poste} » dans les contrats de l'équipe : je ne peux pas compter ces jours.${postes.length ? ` Postes notés : ${postes.join(", ")}.` : ""}`,
      chiffres: [],
      certitude: "absente",
      liens: [{ href: "/equipe", label: "Voir l'équipe" }],
    });
  if (!cites.length) return null;
  const passe = compte || DEJA_FAIT.test(ecrit) || DEJA_FAIT.test(d.texte);
  const p = periodeDesAbsences(d, compte, passe);
  const A = schema.planningAbsences;
  const toutes = await db
    .select({ employeeId: A.employeeId, date: A.date, kind: A.kind, part: A.part })
    .from(A)
    .where(
      and(
        eq(A.organizationId, d.ctx.organizationId),
        inArray(
          A.employeeId,
          cites.map((e) => e.id),
        ),
        between(A.date, p.period.from, p.period.to),
        ne(A.kind, "repos_hebdo"),
      ),
    )
    .orderBy(A.employeeId, A.date);
  // Le motif (maladie, accident) est une donnée de santé : même droit que la page Absences (C02-253).
  const sensible = seesAbsenceReason(d.ctx);
  // « Congés pris » ne compte pas les jours de maladie, et l'inverse.
  const vise = compte ? motifAbsence(ecrit) : null;
  const motifs = vise
    ? { dit: vise.dit, garde: (k: string) => vise.codes.includes(k) }
    : compte && /(?<= |^)(?:conges?|vacances)(?= |$)/.test(ecrit)
      ? { dit: "congés", garde: (k: string) => k.startsWith("conge_") || k === "sans_solde" }
      : null;
  if (motifs && !sensible)
    return blocChiffres("absences", d, p, {
      titre: `Absences : ${motifs.dit}`,
      texte: "Votre compte ne voit pas le motif des absences : c'est une donnée personnelle.",
      chiffres: [],
      certitude: "absente",
      liens: [{ href: `/rh/absences?mois=${p.period.from.slice(0, 7)}`, label: "Voir les absences" }],
    });
  const jours = motifs ? toutes.filter((j) => motifs.garde(j.kind)) : toutes;
  const suites: { id: string; du: string; au: string; motif: string; demi: boolean }[] = [];
  for (const j of jours) {
    const motif = sensible ? absenceLabel(j.kind) : "Absence";
    const demi = j.part !== "journee";
    const x = suites.at(-1);
    if (x && x.id === j.employeeId && x.motif === motif && !x.demi && !demi && addDaysIso(x.au, 1) === j.date)
      x.au = j.date;
    else suites.push({ id: j.employeeId, du: j.date, au: j.date, motif, demi });
  }
  const nom = (id: string) => nomDe(cites.find((e) => e.id === id)!);
  const dates = (x: (typeof suites)[number]) =>
    x.du === x.au ? `le ${frDate(x.du)}${x.demi ? " (demi-journée)" : ""}` : `du ${frDate(x.du)} au ${frDate(x.au)}`;
  const premiere = suites[0];
  // Congé payé : les jours décomptés du solde, comme RH › Congés (C02-255) ; les autres absences, tous les jours notés.
  const unites = new Map<string, LeaveUnit>();
  if (motifs && jours.some((j) => j.kind === "conge_paye"))
    for (const est of new Set(cites.map((e) => e.establishmentId))) unites.set(est, await leaveUnit(d.ctx, est, db));
  const nombre = (id: string) => {
    const unite = unites.get(cites.find((e) => e.id === id)!.establishmentId);
    return jours
      .filter((j) => j.employeeId === id)
      .reduce(
        (s, j) => s.plus(unite && j.kind === "conge_paye" ? cpDayValue(j, unite) : j.part === "journee" ? 1 : "0.5"),
        toDecimal("0"),
      );
  };
  const enJours = (n: D) => `${n.toString().replace(".", ",")} ${n.gte(2) ? "jours" : "jour"}`;
  const quoi = motifs ? ` (${motifs.dit})` : " d'absence";
  return blocChiffres("absences", d, p, {
    titre: `Absences : ${poste ? `${poste}, ` : ""}${cites.map(nomDe).join(", ")}`,
    texte: !premiere
      ? `Aucune absence${motifs ? quoi : ""} notée pour ${cites.map(nomDe).join(", ")} sur cette période.`
      : compte
        ? `${cites.map((e) => `${nomDe(e)} : ${enJours(nombre(e.id))}${quoi}`).join(". ")}${suites.length === 1 ? `, ${dates(premiere)}` : ""}.`
        : suites.length === 1
          ? `${nom(premiere.id)} : ${minuscule(premiere.motif)} ${dates(premiere)}.`
          : `${pluriel(suites.length, "absence notée", "absences notées")}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["Planning › absences"],
    ...(suites.length > 1
      ? {
          tableau: {
            colonnes: ["Dates", "Motif", "Personne"],
            lignes: suites.slice(0, 20).map((x) => [dates(x), x.motif, nom(x.id)]),
            ...(suites.length > 20 ? { reste: `${suites.length - 20} autres absences.` } : {}),
          },
        }
      : {}),
    liens: [{ href: `/rh/absences?mois=${p.period.from.slice(0, 7)}`, label: "Voir les absences" }],
  });
}

/** Réponses d'IA.LTAIR sur les retards, les personnes en repos et les réservations (audit 360°, C15-045). Lecture seule. */
import { cpDayValue, type LeaveUnit } from "@/lib/team/leave";
import { leaveUnit } from "@/lib/services/team/rh-suivi-lectures";
import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { mixedWeekMinutes } from "@/lib/team/hour-bank-absences";
import { DEJA_FAIT } from "@/lib/ialtair/deja-fait";
import { and, between, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, toDecimal } from "@/lib/finance";
import { accord, pluriel } from "@/lib/format/pluriel";
import {
  demandeJoursPris,
  correspond,
  estCePoste,
  heuresDUnePersonne,
  lieuDemande,
  momentDemande,
  motifAbsence,
  motsPropres,
  nomReserve,
  posteNomme,
  serviceDemande,
} from "@/lib/ialtair/precision";
import { nomsProches, remplacer, type NomLu } from "@/lib/ialtair/noms";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { lirePeriode, nomJour, rangJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { chiffre, heures, minuscule, valeur, type Bloc } from "@/lib/ialtair/reponse";
import { COUNTED_STATUSES, statusLabel } from "@/lib/reservations/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { expectedGroups } from "@/lib/services/reservations/reservations-groupes";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { latenessOfMonth } from "@/lib/services/team/lateness";
import { weekSignatures } from "@/lib/services/team/planning-signatures";
import { whoWorks } from "@/lib/services/team/planning";
import { absencesOfPeriod } from "@/lib/services/team/rh-overview";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { isActiveOn } from "@/lib/team/hr";
import { absenceLabel } from "@/lib/team/planning";
import { workRegime } from "@/lib/team/heures-legales";
import { paidLeaveThresholdMinutes, splitBeyondContract } from "@/lib/team/payroll";
import { weekMinutes } from "@/lib/services/team/transport-commun";
import { timesheetDays } from "@/lib/team/timesheet";
import { addDaysIso, weekOf } from "@/lib/reports/period";
import {
  LIGNES_MAX,
  SITES_MAX,
  blocChiffres,
  lienSite,
  periodeDe,
  type Demande,
  type Reponseur,
} from "@/lib/services/steering/ialtair-commun";

const frDate = (d: string) => d.split("-").reverse().join("/");
const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
const nonLus = (d: Demande) =>
  d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : [];

type Fiche = Awaited<ReturnType<typeof listEmployees>>[number]["employee"];
export const nomDe = (e: Fiche) => `${e.firstName ?? ""} ${e.lastName ?? ""}`.trim();
/** Les personnes de l'équipe nommées dans la question, au prénom ou au nom. */
export function nommees(equipe: readonly Fiche[], texte: string): Fiche[] {
  const mots = motsPropres(texte);
  const cites = equipe.flatMap((e) => {
    const siens = normaliser(`${e.firstName ?? ""} ${e.lastName ?? ""} ${e.birthName ?? ""}`).split(" ");
    const dits = mots.filter((m) => siens.includes(m));
    return dits.length ? [{ e, dits }] : [];
  });
  // « Yanis Martin » : le prénom et le nom désignent une seule personne, et non tous les Martin.
  return cites
    .filter((x) => !cites.some((y) => y.dits.length > x.dits.length && x.dits.every((m) => y.dits.includes(m))))
    .map((x) => x.e);
}

/** Une question sur quelqu'un : planning, congés, heures, contrat. */
const SUR_QUELQU_UN =
  /(?<= |^)(?:travail\w*|boss\w*|plannings?|horaires?|shifts?|conges?|absen\w*|heures?|contrats?|cdd|cdi|retards?|repos|malad\w*|pointe\w*|present\w*|salaire|numero|anciennete|essai|qui est|est la|commence\w*|finit)(?= |$)/;
/** « Planning de Kevin », « congés d'Alexandre » : le mot après « de » ne peut être qu'une personne. */
const NOM_ATTENDU =
  /(?<= |^)(?:plannings?|horaires?|shifts?|conges?|absences?|retards?|repos|essai)(?: (?:payes?|restants?|qui restent))* (?:de |d |pour )([a-z]{3,})(?= |$)|(?<= |^)(?:conges?|vacances)(?: \w+){0,4} (?:reste|restent)(?: t il)? a ([a-z]{3,})$/;
/** « Les heures sup pour Camille » : son compte, même sans période écrite. */
export const supDe = (texte: string): boolean => {
  const nom = /heures? sup\w* (?:pour |de |d )?([a-z]{3,})$/.exec(texte)?.[1];
  return !!nom && motsPropres(nom).length > 0;
};
/** « Est-ce que Kevin travaille lundi ? », « quand Kevin est en repos ? » : le mot avant le verbe, sans article, est un nom. */
const NOM_SUJET =
  /^(?:est ce que |est ce qu |quand (?:est ce que |est ce qu )?|a quelle heure |quels? jours? )?([a-z]{3,}) (?:travaille|bosse|commence|finit|pointe|a pointe|(?:arrive|vient) (?:toujours |souvent |encore |tout le temps )?en retard|est (?:bien |toujours |souvent |encore )?(?:en (?:repos|retard|conges?|vacances|arret)|absente?|malade|presente?|de repos|au planning))(?= |$)/;
/** « Les heures de Lou Martin », « combien Lou Martin a travaillé ? » : un prénom suivi d'un nom. */
const NOM_COMPLET =
  /(?<= |^)(?:heures?|plannings?|horaires?|conges?|absences?|retards?) (?:a fait|de|d|pour) ([a-z]{3,}) ([a-z]{3,})(?= |$)|^(?:combien )?(?:de temps |d heures )?([a-z]{3,}) ([a-z]{3,}) (?:a|ont) (?:travaille|bosse|fait)(?= |$)/;
export interface Personnes {
  texte: string;
  lus: NomLu[];
  cites: Fiche[];
  inconnu: string | null;
  absents: string[];
}
/** Les personnes nommées dans la question, une faute de frappe comprise. `null` si la question n'en vise aucune. */
export async function personnesDites(
  d: { ctx: AccessContext; ids: string[]; today: string },
  texte: string,
  suite: boolean,
) {
  const mots = motsPropres(texte);
  if (!mots.length || !hasPermission(d.ctx, "team.view")) return null;
  if (!SUR_QUELQU_UN.test(texte) && mots.length > 2) return null;
  const equipe = (await listEmployees(d.ctx, d.ids)).map((x) => x.employee);
  const noms = equipe.map((e) => `${nomDe(e)} ${e.birthName ?? ""}`);
  const lus =
    suite || SUR_QUELQU_UN.test(texte) || nommees(equipe, texte).length ? nomsProches(mots.join(" "), noms) : [];
  const relu = remplacer(texte, lus);
  const cites = nommees(equipe, relu);
  // « Planning de Yanis », puis « et Kevin ? » : le mot seul est aussi un nom.
  const attendu =
    NOM_ATTENDU.exec(relu)?.slice(1).find(Boolean) ??
    NOM_SUJET.exec(relu)?.[1] ??
    (suite ? /^et (?:de |d |pour )?([a-z]{3,})$/.exec(relu)?.[1] : undefined);
  const inconnu =
    !cites.length && attendu && motsPropres(attendu).length && !lirePeriode(attendu, d.today) ? attendu : null;
  // « Planning d'Alex et Kevin » : le nom qui n'est pas trouvé est dit, et non passé sous silence.
  const absents = !cites.length
    ? []
    : [
        ...[...relu.matchAll(/(?<= )et (?:de |d )?([a-z]{3,})(?= |$)/g)].map((m) => m[1]!),
        // « Les heures de Lou Martin », et aucune Lou Martin dans l'équipe : le nom qui ne correspond pas est dit aussi.
        ...(NOM_COMPLET.exec(relu)?.slice(1).filter(Boolean) ?? []),
      ].filter((w) => motsPropres(w).length && !nommees(equipe, w).length && !lirePeriode(w, d.today));
  return { texte: relu, lus, cites, inconnu, absents } satisfies Personnes;
}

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

/** Mois touchés par une période, 12 au plus. */
function moisDe(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7) && out.length < 12;) {
    out.push(m);
    m = addDaysIso(`${m}-28`, 7).slice(0, 7);
  }
  return out;
}

/** « Qui n'a pas pointé hier ? » : un horaire prévu et commencé, sans aucune arrivée pointée ce jour-là. */
export const pointagesManquants: Reponseur = async (d) => {
  assertPermission(d.ctx, "clock.manage");
  const lue = d.periode ?? { ...lirePeriode("aujourd hui", d.today)!, parDefaut: true };
  const from = lue.entiere.from,
    to = lue.entiere.to < d.today ? lue.entiere.to : d.today;
  const p: PeriodeLue = { ...lue, period: { from, to: to < from ? from : to }, enCours: false };
  const ids = lus(d).map((s) => s.id);
  const equipe = (await listEmployees(d.ctx, ids, { status: "tous" })).map((x) => x.employee);
  const S = schema.shifts,
    E = schema.clockEvents;
  const [shifts, pointes] = await Promise.all([
    db
      .select({ employeeId: S.employeeId, est: S.establishmentId, date: S.date, start: S.startTime })
      .from(S)
      .where(
        and(
          eq(S.organizationId, d.ctx.organizationId),
          inArray(S.establishmentId, ids),
          between(S.date, from, to),
          eq(S.noShow, false),
          // Malade ou en congé ce jour-là : le service est resté au planning, mais personne n'était attendu (C02-252).
          expectedShift(),
        ),
      )
      .orderBy(S.date, S.startTime),
    db
      .select({ employeeId: E.employeeId, est: E.establishmentId, day: E.day })
      .from(E)
      .where(
        and(
          eq(E.organizationId, d.ctx.organizationId),
          inArray(E.establishmentId, ids),
          between(E.day, from, to),
          eq(E.kind, "in"),
          ne(E.status, "annule"),
        ),
      ),
  ]);
  const heure = d.now.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  // Sans un seul pointage, l'établissement ne se sert sans doute pas de la pointeuse : ne nommer personne.
  const suivis = new Set(pointes.map((x) => x.est));
  const venus = new Set(pointes.map((x) => `${x.employeeId} ${x.day}`));
  const vus = new Set<string>();
  const manquants = shifts.filter((s) => {
    const cle = `${s.employeeId} ${s.date}`;
    if (!s.employeeId || !suivis.has(s.est) || venus.has(cle) || vus.has(cle)) return false;
    if (s.date === d.today && s.start.slice(0, 5) > heure) return false;
    vus.add(cle);
    return true;
  });
  const nom = (id: string | null) => {
    const e = equipe.find((x) => x.id === id);
    return e ? nomDe(e) : "Personne retirée";
  };
  return blocChiffres("retards", d, p, {
    titre: "Pointages manquants",
    texte: !suivis.size
      ? "Aucun pointage enregistré sur cette période : je ne peux pas dire qui a oublié."
      : manquants.length
        ? `${pluriel(manquants.length, "journée prévue sans pointage", "journées prévues sans pointage")}.`
        : "Toutes les personnes prévues ont pointé.",
    chiffres: [],
    certitude: !suivis.size ? "absente" : to === d.today ? "partielle" : "sure",
    sources: ["Pointeuse et planning"],
    ...(manquants.length
      ? {
          tableau: {
            colonnes: ["Personne", "Jour", "Prévu à"],
            lignes: manquants.slice(0, 20).map((s) => [nom(s.employeeId), frDate(s.date), s.start.slice(0, 5)]),
            ...(manquants.length > 20 ? { reste: `${manquants.length - 20} autres journées.` } : {}),
          },
        }
      : {}),
    aSavoir: [...(manquants.length ? ["Un oubli de pointage n'est pas forcément une absence."] : []), ...nonLus(d)],
    liens: [lienSite(d, "/pointeuse/emargement", "Voir l'émargement")],
  });
};

/** « Le planning de la semaine prochaine est-il fait ? » : ce qui est posé, et si les équipes l'ont reçu. */
export const planningFait: Reponseur = async (d) => {
  assertPermission(d.ctx, "team.view");
  const semaine = weekOf((d.periode ?? lirePeriode("semaine prochaine", d.today, true)!).entiere.from);
  const p: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "la semaine",
    parDefaut: d.periode === null,
  };
  const S = schema.shifts,
    W = schema.planningWeeks;
  const ids = lus(d).map((s) => s.id);
  const [poses, publies] = await Promise.all([
    db
      .select({
        est: S.establishmentId,
        n: sql<number>`count(*)::int`,
        gens: sql<number>`count(distinct ${S.employeeId})::int`,
        jours: sql<number>`count(distinct ${S.date})::int`,
      })
      .from(S)
      .where(
        and(
          eq(S.organizationId, d.ctx.organizationId),
          inArray(S.establishmentId, ids),
          between(S.date, semaine.from, semaine.to),
        ),
      )
      .groupBy(S.establishmentId),
    db
      .select({ est: W.establishmentId, at: W.publishedAt, equipes: W.publishedTeams })
      .from(W)
      .where(
        and(eq(W.organizationId, d.ctx.organizationId), inArray(W.establishmentId, ids), eq(W.weekStart, semaine.from)),
      ),
  ]);
  const lignes = lus(d).map((s) => {
    const x = poses.find((y) => y.est === s.id);
    const w = publies.find((y) => y.est === s.id && y.at);
    return { nom: s.name, n: x?.n ?? 0, gens: x?.gens ?? 0, jours: x?.jours ?? 0, publie: w ? (w.equipes ? 1 : 2) : 0 };
  });
  const n = lignes.reduce((t, l) => t + l.n, 0);
  const vides = lignes.filter((l) => !l.n).length;
  return blocChiffres("equipe_jour", d, p, {
    titre: "Avancement du planning",
    texte: !n
      ? "Non : aucun horaire n'est posé sur cette semaine."
      : `${pluriel(n, "horaire posé", "horaires posés")}${vides ? `, mais rien pour ${pluriel(vides, "établissement")}` : ""}. ${lignes.some((l) => l.n && l.publie < 2) ? "Il n'est pas encore publié à toute l'équipe." : "Il est publié."}`,
    chiffres: [],
    certitude: "sure",
    sources: ["Planning"],
    ...(n
      ? {
          tableau: {
            colonnes: ["Établissement", "Horaires", "Personnes", "Jours couverts", "Publié"],
            nombres: [1, 2, 3],
            lignes: lignes.map((l) => [
              l.nom,
              String(l.n),
              String(l.gens),
              String(l.jours),
              l.publie === 2 ? "Oui" : l.publie ? "En partie" : "Non",
            ]),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
};

/** « Qui a signé son planning ? » : l'état de chaque signature de la semaine. */
export const signaturesPlanning: Reponseur = async (d) => {
  const semaine = weekOf((d.periode ?? lirePeriode("cette semaine", d.today)!).entiere.from);
  const p: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "la semaine",
    parDefaut: false,
  };
  const equipe = (await listEmployees(d.ctx, d.ids.slice(0, SITES_MAX), { status: "tous" })).map((x) => x.employee);
  const etats = (await Promise.all(lus(d).map((s) => weekSignatures(d.ctx, s.id, semaine.from)))).flatMap((m) => [
    ...m,
  ]);
  const DIT: Record<string, string> = {
    signe: "Signé",
    a_resigner: "À signer de nouveau : planning modifié",
    envoye: "Envoyé, pas encore signé",
    non_envoye: "Pas encore envoyé",
  };
  const lignes = etats.flatMap(([id, x]) => {
    const e = equipe.find((y) => y.id === id);
    return e ? [{ nom: nomDe(e), etat: x.status }] : [];
  });
  const signes = lignes.filter((l) => l.etat === "signe").length;
  return blocChiffres("equipe_jour", d, p, {
    titre: "Plannings signés",
    texte: lignes.length
      ? `${pluriel(signes, "planning signé", "plannings signés")} sur ${lignes.length} cette semaine-là.`
      : "Personne n'est au planning cette semaine-là.",
    chiffres: [],
    certitude: lignes.length ? "sure" : "absente",
    sources: ["Planning › signatures"],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Personne", "État"],
            lignes: lignes
              .sort((a, b) => Number(a.etat === "signe") - Number(b.etat === "signe") || a.nom.localeCompare(b.nom))
              .slice(0, 40)
              .map((l) => [l.nom, DIT[l.etat] ?? l.etat]),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
};

export const retards: Reponseur = async (d) => {
  const lue = periodeDe(d, "retards");
  const from = lue.entiere.from,
    to = lue.entiere.to < d.today ? lue.entiere.to : d.today;
  const p: PeriodeLue = { ...lue, period: { from, to }, enCours: false };
  const base = { chiffres: [], liens: [lienSite(d, "/pointeuse/emargement", "Voir l'émargement")] };
  if (from > d.today)
    return blocChiffres(
      "retards",
      d,
      { ...lue, enCours: false },
      { ...base, texte: "Cette période n'a pas encore eu lieu.", certitude: "absente" },
    );
  const cites = nommees(
    (await listEmployees(d.ctx, d.ids.slice(0, SITES_MAX), { status: "tous" })).map((x) => x.employee),
    d.ecrit,
  );
  const noms = new Set(cites.map(nomDe));
  const tous = await Promise.all(
    lus(d).flatMap((s) =>
      moisDe(from, to).map(async (m) => ({ s, lignes: await latenessOfMonth(d.ctx, s.id, m, { now: d.now }) })),
    ),
  );
  // Sans aucun pointage, « personne en retard » serait une invention.
  const E = schema.clockEvents;
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(E)
    .where(
      and(
        eq(E.organizationId, d.ctx.organizationId),
        inArray(
          E.establishmentId,
          lus(d).map((s) => s.id),
        ),
        eq(E.status, "ok"),
        between(E.day, from, to),
        cites.length
          ? inArray(
              E.employeeId,
              cites.map((e) => e.id),
            )
          : undefined,
      ),
    );
  if (!n?.n)
    return blocChiffres("retards", d, p, {
      ...base,
      texte: "Aucun pointage enregistré sur cette période : je ne peux pas savoir qui était en retard.",
      certitude: "absente",
      sources: ["Pointeuse › pointages"],
      aSavoir: nonLus(d),
    });
  const xs = tous
    .flatMap(({ s, lignes }) => lignes.flatMap((l) => l.late.map((x) => ({ s, nom: l.name, ...x }))))
    .filter((x) => x.date >= from && x.date <= to && (!noms.size || noms.has(x.nom)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.minutes - a.minutes);
  const personnes = new Set(xs.map((x) => x.nom)).size;
  // « Qui est le plus souvent en retard ? » : le nom d'abord, avec le compte.
  const parNom = new Map<string, number>();
  for (const x of xs) parNom.set(x.nom, (parNom.get(x.nom) ?? 0) + 1);
  const max = Math.max(0, ...parNom.values());
  const premiers = [...parNom].filter(([, k]) => k === max).map(([nom]) => nom);
  const souvent =
    xs.length && !noms.size && /(?<= |^)(?:souvent|le plus)(?= |$)/.test(d.texte)
      ? premiers.length <= 3
        ? `Le plus souvent : ${premiers.join(", ")}, ${pluriel(max, "retard")}${premiers.length > 1 ? " chacun" : ""}. `
        : `${premiers.length} personnes à égalité, ${pluriel(max, "retard")} chacune. `
      : "";
  return blocChiffres("retards", d, p, {
    ...base,
    ...(noms.size ? { titre: `Retards : ${[...noms].join(", ")}` } : {}),
    texte: xs.length
      ? `${souvent}${pluriel(personnes, "personne arrivée", "personnes arrivées")} en retard, ${pluriel(xs.length, "retard")} en tout.`
      : "Aucune arrivée en retard parmi les personnes qui ont pointé.",
    certitude: to === d.today ? "partielle" : "sure",
    sources: ["Pointeuse et planning"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Personne", "Retard", "Jour", "Prévu", "Arrivée"],
            nombres: [1],
            lignes: xs
              .slice(0, 20)
              .map((x) => [
                lus(d).length > 1 ? `${x.s.name} : ${x.nom}` : x.nom,
                x.minutes < 60 ? `${x.minutes} min` : heures(x.minutes),
                frDate(x.date),
                x.planned,
                x.arrived,
              ]),
            ...(xs.length > 20 ? { reste: `${xs.length - 20} autres retards.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Retard compté au-delà de 5 minutes. Une personne qui n'a pas pointé n'est pas dans cette liste : regardez l'émargement.",
      ...nonLus(d),
    ],
  });
};

/** « Qui est en repos la semaine prochaine ? » : les jours sans horaire de chacun, sur sept jours au plus. */
async function reposSurPeriode(d: Demande, lue: PeriodeLue): Promise<Bloc> {
  const ids = d.ids.slice(0, SITES_MAX);
  const jours: string[] = [];
  for (let j = lue.entiere.from; j <= lue.entiere.to && jours.length < 7; j = addDaysIso(j, 1)) jours.push(j);
  const [equipe, ...parJour] = await Promise.all([
    listEmployees(d.ctx, ids),
    ...jours.map(async (jour) => ({
      jour,
      prevus: new Set((await whoWorks(d.ctx, ids, jour)).map((h) => h.s.employeeId)),
    })),
  ]);
  // Un jour sans aucun horaire : planning pas fait ou fermeture, et non toute l'équipe en repos.
  const faits = parJour.filter((x) => x.prevus.size);
  const court = (j: string) => `${nomJour(j).slice(0, 3)}. ${j.slice(8)}/${j.slice(5, 7)}`;
  const lignes = equipe
    .map(({ employee: e }) => ({ e, libres: faits.filter((x) => !x.prevus.has(e.id)).map((x) => court(x.jour)) }))
    .filter((x) => x.libres.length);
  const periode = { from: jours[0]!, to: jours.at(-1)! };
  return blocChiffres(
    "absences",
    d,
    { ...lue, period: periode, entiere: periode, enCours: false },
    {
      titre: "Qui ne travaille pas",
      texte: faits.length
        ? `${lignes.length ? pluriel(lignes.length, "personne a", "personnes ont") : "Personne n'a"} au moins un jour sans horaire, sur ${pluriel(faits.length, "jour planifié", "jours planifiés")}.`
        : "Aucun horaire n'est prévu sur ces jours : le planning n'est pas fait, ou l'établissement est fermé.",
      chiffres: [],
      certitude: !faits.length ? "absente" : faits.length < jours.length ? "partielle" : "sure",
      sources: ["Planning"],
      ...(lignes.length
        ? {
            tableau: {
              colonnes: ["Personne", "Jours sans horaire"],
              lignes: lignes.slice(0, 20).map((x) => [nomDe(x.e), x.libres.join(", ")]),
              ...(lignes.length > 20 ? { reste: `${lignes.length - 20} autres personnes.` } : {}),
            },
          }
        : {}),
      aSavoir: [
        ...(faits.length && faits.length < jours.length
          ? [
              `${pluriel(jours.length - faits.length, "jour")} sans aucun horaire au planning : non compté${jours.length - faits.length > 1 ? "s" : ""}.`,
            ]
          : []),
        ...(lue.entiere.to > periode.to ? ["Je montre les 7 premiers jours de la période."] : []),
      ],
      liens: [lienSite(d, "/planning", "Voir le planning")],
    },
  );
}

/** « Qui est off demain ? » : les personnes de l'équipe sans horaire ce jour-là, absentes ou non. */
export const repos: Reponseur = async (d) => {
  if (d.periode && d.periode.nature !== "jour") return reposSurPeriode(d, d.periode);
  const lue = periodeDe({ ...d, periode: d.periode?.nature === "jour" ? d.periode : null }, "equipe_jour");
  const jour = lue.entiere.from;
  const ids = d.ids.slice(0, SITES_MAX);
  const [horaires, equipe, absents] = await Promise.all([
    whoWorks(d.ctx, ids, jour),
    listEmployees(d.ctx, ids),
    Promise.all(lus(d).map((s) => absencesOfPeriod(d.ctx, s.id, { from: jour, to: jour }))),
  ]);
  const p: PeriodeLue = { ...lue, period: lue.entiere, enCours: false };
  const base = { titre: "Qui ne travaille pas", chiffres: [], liens: [lienSite(d, "/planning", "Voir le planning")] };
  if (!horaires.length)
    return blocChiffres("absences", d, p, {
      ...base,
      texte: "Aucun horaire n'est prévu ce jour-là : le planning n'est pas fait, ou l'établissement est fermé.",
      certitude: "absente",
      sources: ["Planning"],
    });
  const prevus = new Set(horaires.map((h) => h.s.employeeId));
  const absent = new Set(absents.flatMap((a) => a.lines.map((l) => l.id)));
  const libres = equipe.filter(({ employee: e }) => !prevus.has(e.id));
  return blocChiffres("absences", d, p, {
    ...base,
    texte: libres.length
      ? `${pluriel(libres.length, "personne n'a", "personnes n'ont")} aucun horaire le ${frDate(jour)}.`
      : `Toute l'équipe a un horaire le ${frDate(jour)}.`,
    certitude: "sure",
    sources: ["Planning et absences"],
    ...(libres.length
      ? {
          tableau: {
            colonnes: ["Personne", "Équipe", "État"],
            lignes: libres
              .slice(0, 40)
              .map(({ employee: e }) => [nomDe(e), e.team ?? "—", absent.has(e.id) ? "Absence notée" : "Sans horaire"]),
            ...(libres.length > 40 ? { reste: `${libres.length - 40} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(momentDemande(d.texte) ? ["La journée entière est regardée, pas seulement ce moment."] : []),
      ...nonLus(d),
    ],
  });
};

/** « Camille travaille quand cette semaine ? » : ses horaires de la période ; `null` si personne n'est nommé. */
export async function horairesDe(d: Demande): Promise<Bloc | null> {
  const ids = d.ids.slice(0, SITES_MAX);
  const cites = nommees(
    (await listEmployees(d.ctx, ids)).map((x) => x.employee),
    d.ecrit,
  );
  // « Qui travaille avec Yanis demain ? » : toute l'équipe du jour, et non Yanis seul.
  if (!cites.length || /(?<= |^)qui (?:\w+ ){1,2}avec(?= |$)/.test(d.texte)) return null;
  const semaine = lirePeriode("cette semaine", d.today)!;
  const lue = d.periode ?? { ...semaine, parDefaut: true };
  const p: PeriodeLue = { ...lue, period: lue.entiere, enCours: false };
  const { from, to } = p.entiere;
  const S = schema.shifts;
  const rows = await db
    .select()
    .from(S)
    .where(
      and(
        eq(S.organizationId, d.ctx.organizationId),
        inArray(
          S.employeeId,
          cites.map((e) => e.id),
        ),
        inArray(S.establishmentId, ids),
        between(S.date, from, to),
        eq(S.noShow, false),
        expectedShift(),
      ),
    )
    .orderBy(S.date, S.startTime);
  const noms = cites.map(nomDe);
  // « Yanis finit à quelle heure demain ? » : ses deux services du jour, avec leurs heures.
  const unJour = rows.length > 1 && rows.every((r) => r.date === rows[0]!.date && r.employeeId === rows[0]!.employeeId);
  // « Sasha et Lou demain » : celui qui n'a pas d'horaire est nommé aussi.
  const sansHoraire = rows.length
    ? cites
        .filter((e) => !rows.some((r) => r.employeeId === e.id))
        .map((e) => ` Aucun horaire prévu pour ${nomDe(e)}.`)
        .join("")
    : "";
  const heures = (r: (typeof rows)[number]) => `de ${r.startTime.slice(0, 5)} à ${r.endTime.slice(0, 5)}`;
  return blocChiffres("equipe_jour", d, p, {
    titre: `Horaires : ${noms.join(", ")}`,
    texte: rows.length
      ? rows.length === 1 || unJour
        ? `${nomDe(cites.find((e) => e.id === rows[0]!.employeeId)!)} travaille le ${frDate(rows[0]!.date)} ${rows.map(heures).join(", puis ")}.${sansHoraire}`
        : `${pluriel(rows.length, "horaire prévu", "horaires prévus")}.${sansHoraire}`
      : `Aucun horaire prévu pour ${noms.join(", ")} sur cette période.`,
    chiffres: [],
    certitude: "sure",
    sources: ["Planning"],
    ...(rows.length > 1
      ? {
          tableau: {
            colonnes: ["Jour", "Horaires", "Personne"],
            lignes: rows
              .slice(0, 40)
              .map((r) => [
                `${nomJour(r.date)} ${frDate(r.date)}`,
                `${r.startTime.slice(0, 5)} à ${r.endTime.slice(0, 5)}`,
                nomDe(cites.find((e) => e.id === r.employeeId)!),
              ]),
            ...(rows.length > 40 ? { reste: `${rows.length - 40} autres horaires.` } : {}),
          },
        }
      : {}),
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

/** Jours travaillés de chacun, comme au relevé d'heures : validé, sinon pointé, sinon prévu au planning. */
export async function joursTravailles(d: Demande, equipe: readonly Fiche[], from: string, to: string) {
  const qui = equipe.map((e) => e.id);
  const S = schema.shifts,
    E = schema.clockEvents;
  const [shifts, events] = qui.length
    ? await Promise.all([
        db
          .select()
          .from(S)
          .where(
            and(
              eq(S.organizationId, d.ctx.organizationId),
              inArray(S.employeeId, qui),
              between(S.date, from, to),
              expectedShift(),
            ),
          ),
        db
          .select({
            employeeId: E.employeeId,
            establishmentId: E.establishmentId,
            kind: E.kind,
            at: E.at,
            status: E.status,
            day: E.day,
          })
          .from(E)
          .where(
            and(
              eq(E.organizationId, d.ctx.organizationId),
              inArray(E.employeeId, qui),
              between(E.day, from, to),
              ne(E.status, "annule"),
            ),
          ),
      ])
    : [[], []];
  return (id: string) => {
    const mesShifts = shifts.filter((s) => s.employeeId === id),
      mesPointages = events.filter((x) => x.employeeId === id);
    return moisDe(from, to)
      .flatMap((m) =>
        timesheetDays(
          m,
          mesShifts.filter((s) => s.date.startsWith(m)),
          mesPointages.filter((x) => x.day.startsWith(m)),
          [],
        ),
      )
      .filter((j) => j.minutes > 0);
  };
}

/**
 * « Combien d'heures sup cette semaine ? » : par semaine entière (lundi au dimanche), au-delà de 35 h et du contrat, avec la
 * règle du calcul de paie (`splitBeyondContract`). Une semaine est comptée dans la période où elle finit.
 */
export const heuresSup: Reponseur = async (d) => {
  const lue = d.periode ?? { ...lirePeriode("ce mois ci", d.today)!, parDefaut: true };
  const { from, to } = lue.period;
  const p: PeriodeLue = { ...lue, enCours: false };
  const lundi = (j: string) => weekOf(j).from;
  const finie = (l: string) => {
    const dimanche = addDaysIso(l, 6);
    return dimanche >= from && (dimanche <= to || (lue.enCours && dimanche <= lue.entiere.to));
  };
  const tous = await listEmployees(d.ctx, d.ids.slice(0, SITES_MAX), { status: "tous" });
  const cites = nommees(
    tous.map((x) => x.employee),
    d.ecrit,
  );
  const nom = heuresDUnePersonne(d.texte);
  const base = {
    titre: "Heures supplémentaires",
    chiffres: [],
    liens: [lienSite(d, "/pointeuse/emargement", "Voir l'émargement")],
  };
  if (nom && !cites.length)
    return blocChiffres("absences", d, p, {
      ...base,
      texte: `Je ne trouve personne du nom de « ${nom[0]!.toUpperCase()}${nom.slice(1)} » dans votre équipe.`,
      certitude: "absente",
    });
  const equipe = tous.filter((x) => !cites.length || cites.includes(x.employee));
  const joursDe = await joursTravailles(
    d,
    equipe.map((x) => x.employee),
    lundi(from),
    to,
  );
  // Chaque semaine se compare au contrat de cette semaine-là, comme la paie, et non à celui d'aujourd'hui.
  const C = schema.employeeContracts;
  const contrats = equipe.length
    ? await db
        .select({
          id: C.employeeId,
          startDate: C.startDate,
          endDate: C.endDate,
          weeklyHours: C.weeklyHours,
          kind: C.kind,
          timeMeasure: C.timeMeasure,
        })
        .from(C)
        .where(
          and(
            eq(C.organizationId, d.ctx.organizationId),
            inArray(
              C.employeeId,
              equipe.map((x) => x.employee.id),
            ),
          ),
        )
        .orderBy(C.startDate)
    : [];
  const contratLe = (id: string, jour: string) => contrats.findLast((c) => c.id === id && isActiveOn(c, jour));
  const heuresLe = (id: string, jour: string) => contratLe(id, jour)?.weeklyHours ?? null;
  // Congés payés de la semaine : comptés dans le seuil des heures supplémentaires, comme la paie (C02-001, C02-249).
  const A = schema.planningAbsences;
  const conges = equipe.length
    ? await db
        .select({ id: A.employeeId, date: A.date, part: A.part })
        .from(A)
        .where(
          and(
            eq(A.organizationId, d.ctx.organizationId),
            inArray(
              A.employeeId,
              equipe.map((x) => x.employee.id),
            ),
            eq(A.kind, "conge_paye"),
            between(A.date, lundi(from), to),
            absenceWhileEmployed(),
          ),
        )
    : [];
  // Un contrat qui change en cours de semaine : le seuil au prorata des jours, comme la paie (C02-182).
  const semaineMelee = (id: string, l: string) =>
    mixedWeekMinutes(
      [0, 1, 2, 3, 4, 5, 6].map((i) => {
        const jour = addDaysIso(l, i);
        const c = contratLe(id, jour);
        return c && c.kind !== "extra" ? weekMinutes(c.weeklyHours) : null;
      }),
    );
  let planning = 0,
    connues = 0,
    melees = 0,
    prorata = 0,
    avecConges = 0;
  const forfaits = new Set<string>();
  const lignes = equipe
    .map(({ employee: e }) => {
      const semaines = new Map<string, number>();
      const contratsDe = new Map<string, (string | null)[]>();
      const dates = new Map<string, string[]>();
      for (const j of joursDe(e.id)) {
        const l = lundi(j.date);
        if (!finie(l)) continue;
        connues += 1;
        if (j.method === "planning") planning += 1;
        semaines.set(l, (semaines.get(l) ?? 0) + j.minutes);
        dates.set(l, [...(dates.get(l) ?? []), j.date]);
        contratsDe.set(l, [...(contratsDe.get(l) ?? []), heuresLe(e.id, j.date)]);
      }
      const minutes = [...semaines].reduce((n, [l, m]) => {
        const vus = contratsDe.get(l)!;
        const jours = dates.get(l)!;
        const contrat = contratLe(e.id, jours.toSorted().at(-1)!);
        // Forfait en jours, stage ou dirigeant : pas d'heures supplémentaires (L3121-62), quelle que soit la durée d'origine (C02-249).
        if (workRegime(contrat) !== "heures") {
          forfaits.add(e.id);
          return n;
        }
        const melee = semaineMelee(e.id, l);
        if (melee !== null) prorata += 1;
        else if (new Set(vus).size > 1) melees += 1;
        const seuil = contrat?.kind === "extra" ? null : (melee ?? weekMinutes(vus.at(-1)!));
        const conge = paidLeaveThresholdMinutes(
          seuil,
          conges.filter((a) => a.id === e.id && lundi(a.date) === l),
          jours,
        );
        const s = splitBeyondContract(m + conge, seuil);
        if (conge && s.ot10 + s.ot20 + s.ot50 > 0) avecConges += 1;
        return n + s.ot10 + s.ot20 + s.ot50;
      }, 0);
      return { nom: nomDe(e), minutes };
    })
    .filter((l) => l.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);
  const total = lignes.reduce((n, l) => n + l.minutes, 0);
  const qui = cites.length ? ` pour ${cites.map(nomDe).join(", ")}` : "";
  return blocChiffres("absences", d, p, {
    ...base,
    texte: !connues
      ? `Aucune heure pointée, validée ou prévue${qui} sur cette période.`
      : !lignes.length
        ? `Aucune heure supplémentaire${qui} sur cette période.`
        : lignes.length === 1
          ? `${lignes[0]!.nom} : ${heures(total)} supplémentaires.`
          : `${heures(total)} supplémentaires en tout. Le plus : ${lignes[0]!.nom}, ${heures(lignes[0]!.minutes)}.`,
    certitude: !connues ? "absente" : planning || melees || lue.enCours ? "partielle" : "sure",
    sources: ["Heures validées, sinon pointages, sinon planning"],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Personne", "Heures sup"],
            nombres: [1],
            lignes: lignes.slice(0, 40).map((l) => [l.nom, heures(l.minutes)]),
            ...(lignes.length > 40 ? { reste: `${lignes.length - 40} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Heures au-delà de 35 h et du contrat, par semaine du lundi au dimanche. Une semaine compte dans la période où elle finit.",
      ...(forfaits.size
        ? [
            "Un stagiaire, un forfait en jours ou un dirigeant n'a pas d'heures supplémentaires : ses heures n'y sont pas.",
          ]
        : []),
      ...(avecConges
        ? ["Un jour de congé payé dans la semaine compte pour savoir si les 35 h sont dépassées, comme dans la paie."]
        : []),
      ...(prorata
        ? [
            "Un contrat a changé en milieu de semaine : le seuil de cette semaine suit chaque contrat, au prorata des jours.",
          ]
        : []),
      ...(melees
        ? [
            "Un contrat a changé en milieu de semaine : cette semaine est comparée au nouveau. La paie fait le calcul exact.",
          ]
        : []),
      ...(lue.enCours ? [`Compté jusqu'au ${frDate(to)} : la période n'est pas finie.`] : []),
      ...(planning
        ? [`${pluriel(planning, "journée comptée", "journées comptées")} d'après le planning, faute de pointage.`]
        : []),
      ...nonLus(d),
    ],
  });
};

/** « Combien d'heures a fait Alex ? » : la règle du relevé d'heures (validé, sinon pointage, sinon planning). */
/** « Combien coûte une heure de travail ? » : le coût du personnel, divisé par les heures de la même période. */
export const coutHoraire: Reponseur = async (d) => {
  const lue = periodeDe(d, "personnel");
  const p: PeriodeLue = { ...lue, enCours: false };
  const ids = d.ids.slice(0, SITES_MAX);
  const equipe = (await listEmployees(d.ctx, ids, { status: "tous" })).map((x) => x.employee);
  const [r, joursDe] = await Promise.all([
    getOperatingResult(d.ctx, ids, p.period),
    joursTravailles(d, equipe, p.period.from, p.period.to),
  ]);
  const minutes = equipe.reduce((n, e) => n + joursDe(e.id).reduce((m, j) => m + j.minutes, 0), 0);
  const cout = r.payrollChargesHt;
  const parHeure = cout.value !== null && minutes > 0 ? Money.of(cout.value).mul(60).div(minutes).round() : null;
  // Hors de ces bornes, des heures ou des salaires ne sont pas notés : le chiffre serait faux.
  const connu = parHeure !== null && parHeure.amount.gte(12) && parHeure.amount.lte(60);

  const f = chiffre({
    key: "ialtair.cout_horaire",
    label: "Coût d'une heure de travail",
    value: connu ? parHeure.toFixed() : null,
    unit: "EUR",
    formula: "Coût du personnel, charges comprises ÷ heures de la période",
    sources: cout.sources,
    period: p.period,
    isDemo: d.isDemo,
    reliability: "medium",
  });
  return blocChiffres("personnel", d, p, {
    titre: "Coût d'une heure de travail",
    texte: connu
      ? `Une heure de travail vous coûte environ ${valeur(f)}, charges comprises : ${valeur(cout)} pour ${heures(minutes)}.`
      : parHeure
        ? `Je ne peux pas le dire : ${valeur(cout)} de personnel pour ${heures(minutes)} notées donnerait un chiffre impossible. Des ${parHeure.amount.gt(60) ? "heures" : "salaires"} manquent sur la période.`
        : "Je ne peux pas le calculer : il manque le coût du personnel ou les heures de la période.",
    chiffres: connu ? [{ figure: f }, { figure: cout }] : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: ["Heures validées, sinon pointées, sinon prévues au planning. Une heure non notée ferait monter ce coût."],
    liens: [lienSite(d, "/finance/masse-salariale", "Voir la masse salariale")],
  });
};

/** Les personnes comptées : celles nommées, sinon le poste ou l'équipe de la question, sinon tout le monde. */
function quiCompter(d: Demande, fiches: Awaited<ReturnType<typeof listEmployees>>, cites: Fiche[], nom: string | null) {
  const tous = fiches.map((x) => x.employee);
  // « Quel serveur a fait le plus d'heures ? », « en cuisine » : ce poste ou cette équipe seulement.
  const posteLu = cites.length || nom ? null : posteNomme(d.texte);
  // « Quel serveur », « quel cuisinier » : toute l'équipe, car un chef de rang sert et un chef de partie cuisine aussi.
  const metier = posteLu?.startsWith("serveu") ? "salle" : posteLu?.startsWith("cuisini") ? "cuisine" : null;
  const deLEquipe = metier && tous.some((e) => correspond(e.team, metier)) ? metier : null;
  const poste = deLEquipe ? null : posteLu,
    lieu = deLEquipe ?? (cites.length || nom ? null : lieuDemande(d.texte));
  const duGroupe = fiches
    .filter(
      (x) =>
        (!poste || estCePoste(poste, normaliser(x.contract?.position ?? ""))) &&
        (!lieu || correspond(x.employee.team, lieu)),
    )
    .map((x) => x.employee);
  const groupe = poste ?? (lieu ? `équipe ${lieu}` : null);
  const equipe = cites.length || nom ? cites : poste || lieu ? duGroupe : tous;
  return { groupe, equipe };
}

/** « Combien de dimanches a travaillé Lou ? » : ces jours-là, comptés un par un. */
function joursDeLaSemaine(lu: string, equipe: { nom: string; jours: { date: string }[] }[]) {
  const comptes = equipe
    .map(({ nom, jours }) => ({ nom, tous: jours.length, n: jours.filter((j) => nomJour(j.date) === lu).length }))
    .sort((a, b) => b.n - a.n);
  const seul = comptes.length === 1 ? comptes[0]! : null;
  return {
    titre: `${majuscule(lu)}s travaillés`,
    texte: seul
      ? `${seul.nom} : ${pluriel(seul.n, lu)} sur ${pluriel(seul.tous, "jour travaillé connu", "jours travaillés connus")}.`
      : `${pluriel(comptes.filter((c) => c.n).length, "personne")} ${comptes.filter((c) => c.n).length > 1 ? "ont" : "a"} travaillé au moins un ${lu}.`,
    certitude: "partielle" as const,
    ...(seul
      ? {}
      : {
          tableau: {
            colonnes: ["Personne", `${majuscule(lu)}s`],
            nombres: [1],
            lignes: comptes.map((c) => [c.nom, String(c.n)]),
          },
        }),
    aSavoir: ["Compté d'après les heures validées, sinon pointées, sinon prévues au planning."],
  };
}

export const heuresTravail: Reponseur = async (d) => {
  // Les pointages sont lus ici directement : même droit que la page Pointeuse (C13-025).
  assertPermission(d.ctx, "clock.view");
  // « Par semaine en moyenne » : sur des semaines entières, et non les premiers jours de celle-ci.
  const parSemaine = /(?<= |^)par semaine(?= |$)/.test(d.texte);
  const demandee = periodeDe(d, "personnel");
  const lue =
    parSemaine && addDaysIso(demandee.period.from, 13) > demandee.period.to
      ? lirePeriode("4 dernieres semaines", d.today)!
      : demandee;
  // « Qui a fait plus de 35 heures ? » : ces personnes seulement.
  const borne = /(?<= |^)(plus|moins) de (\d+) ?h(?:eures?)?(?= |$)/.exec(d.texte);
  // Aucune comparaison ici : la note habituelle « comparé à la même durée » serait fausse.
  const p: PeriodeLue = { ...lue, enCours: false };
  const { from, to } = p.period;
  const nom = heuresDUnePersonne(d.texte);
  const ids = d.ids.slice(0, SITES_MAX);
  const fiches = await listEmployees(d.ctx, ids, { status: "tous" });
  const cites = nommees(
    fiches.map((x) => x.employee),
    d.ecrit,
  );
  const { groupe, equipe } = quiCompter(d, fiches, cites, nom);
  const base = {
    titre: `Heures de travail${groupe ? ` : ${groupe}` : ""}`,
    chiffres: [],
    liens: [
      equipe.length === 1
        ? { href: `/equipe/${equipe[0]!.id}`, label: "Ouvrir sa fiche" }
        : lienSite(d, "/pointeuse/emargement", "Voir l'émargement"),
    ],
  };
  if (nom && !equipe.length)
    return blocChiffres("absences", d, p, {
      ...base,
      texte: `Je ne trouve personne du nom de « ${nom[0]!.toUpperCase()}${nom.slice(1)} » dans votre équipe.`,
      certitude: "absente",
      liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
    });
  if (groupe && !equipe.length)
    return blocChiffres("absences", d, p, {
      ...base,
      texte: `Je ne trouve personne dans ce groupe (${groupe}) : je lis le poste du contrat et l'équipe de chaque fiche.`,
      certitude: "absente",
      liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
    });
  const joursDe = await joursTravailles(d, equipe, from, to);
  let planning = 0;
  const lignes = equipe
    .map((e) => {
      const jours = joursDe(e.id);
      planning += jours.filter((j) => j.method === "planning").length;
      return {
        nom: nomDe(e),
        minutes: jours.reduce((n, j) => n + j.minutes, 0),
        jours: jours.length,
      };
    })
    .filter((l) => l.minutes > 0)
    .filter(
      (l) => !borne || (borne[1] === "plus" ? l.minutes > Number(borne[2]) * 60 : l.minutes < Number(borne[2]) * 60),
    )
    .sort((a, b) => b.minutes - a.minutes);
  // « Combien de dimanches a travaillé Lou ? » : ces jours-là, comptés un par un.
  const lu = /(?<= |^)combien de (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s(?= |$)/.exec(
    normaliser(d.ecrit),
  )?.[1];
  if (lu && lignes.length)
    return blocChiffres("absences", d, p, {
      ...base,
      ...joursDeLaSemaine(
        lu,
        equipe.map((e) => ({ nom: nomDe(e), jours: joursDe(e.id) })),
      ),
    });
  const total = lignes.reduce((n, l) => n + l.minutes, 0),
    jours = lignes.reduce((n, l) => n + l.jours, 0);
  const semaines = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1) / 7;
  const moyenne =
    parSemaine && total
      ? `${heures(Math.round(total / semaines))} par semaine en moyenne${lignes.length > 1 ? ", toute l'équipe réunie" : ""}. `
      : "";
  const rang = /(?<= |^)(?:qui|lequel) (?:\w+ ){0,5}(plus|moins)(?= |$)/.exec(d.texte)?.[1];
  const borneHeures = rang === "moins" ? lignes.at(-1)?.minutes : lignes[0]?.minutes;
  // À égalité, tous les noms : en citer un seul laisserait croire qu'il a fait plus que les autres.
  const egaux = lignes.filter((l) => l.minutes === borneHeures);
  const extreme =
    !rang || borneHeures === undefined
      ? ""
      : egaux.length === lignes.length
        ? `Tous autant : ${heures(borneHeures)} chacun. `
        : `Le ${rang} : ${egaux
            .slice(0, 6)
            .map((l) => l.nom)
            .join(
              ", ",
            )}${egaux.length > 6 ? ` et ${egaux.length - 6} autres` : ""}, ${heures(borneHeures)}${egaux.length > 1 ? " chacun" : ""}. `;
  return blocChiffres("absences", d, p, {
    ...base,
    texte: borne
      ? lignes.length
        ? `${pluriel(lignes.length, "personne")} avec ${borne[1]} de ${borne[2]} h : ${lignes
            .map((l) => `${l.nom} (${heures(l.minutes)})`)
            .slice(0, 8)
            .join(", ")}.`
        : `Personne avec ${borne[1]} de ${borne[2]} h sur cette période, parmi les heures connues.`
      : !lignes.length
        ? "Aucune heure pointée, validée ou prévue sur cette période."
        : lignes.length === 1
          ? `${moyenne}${lignes[0]!.nom} : ${heures(total)} sur ${pluriel(jours, "jour")}.`
          : `${moyenne}${extreme}${heures(total)} en tout pour ${pluriel(lignes.length, "personne")}.`,
    certitude: !lignes.length && !borne ? "absente" : planning ? "partielle" : "sure",
    sources: ["Heures validées, sinon pointages, sinon planning"],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Personne", "Heures", "Jours"],
            nombres: [1, 2],
            lignes: lignes.slice(0, 40).map((l) => [l.nom, heures(l.minutes), String(l.jours)]),
            ...(lignes.length > 40 ? { reste: `${lignes.length - 40} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(lue.enCours ? [`Compté jusqu'au ${frDate(to)}.`] : []),
      ...(planning
        ? [`${pluriel(planning, "journée comptée", "journées comptées")} d'après le planning, faute de pointage.`]
        : []),
      ...nonLus(d),
    ],
  });
};

const GRANDE_TABLE = 8;
/** « Combien de couverts prévoir samedi ? » : ce que la caisse a compté les quatre mêmes jours d'avant. */
async function couvertsHabituels(d: Demande, jour: string): Promise<string> {
  if (!hasPermission(d.ctx, "sales.view")) return "";
  let dernier = jour;
  while (dernier >= d.today) dernier = addDaysIso(dernier, -7);
  const jours = [0, 7, 14, 21].map((n) => addDaysIso(dernier, -n));
  const lus = (await Promise.all(jours.map((x) => ventes(d, { from: x, to: x }))))
    .map((v) => (v.couverts.reliability === "high" ? v.couverts.value : null))
    .filter((v) => v !== null)
    .map((v) => toDecimal(v))
    .filter((v) => v.gt(0));
  if (lus.length < 2) return "";
  const moyenne = D.sum(...lus)
    .div(lus.length)
    .toDecimalPlaces(0, D.ROUND_HALF_UP);
  return ` Pour vous repérer : ${moyenne.toString()} couverts en moyenne les ${lus.length} derniers ${nomJour(jour)}s, de ${D.min(...lus).toString()} à ${D.max(...lus).toString()}. Un jour de fête peut changer beaucoup.`;
}
/** « Quel jour j'ai le plus de réservations ? » : chaque jour de la semaine, sur huit semaines finies (C15-524). */
const JOUR_DES_RESERVATIONS =
  /(?<= |^)(?:quels? jours?(?= ).*(?<= )(?:plus|moins|meilleur\w*|pire)|jours? (?:le|les) (?:plus|moins) (?:de )?reserv\w*|par jour de (?:la )?semaine)(?= |$)/;
async function reservationsParJour(d: Demande) {
  const longue = d.periode && d.periode.entiere.from <= addDaysIso(d.periode.entiere.to, -13);
  const p = longue ? d.periode! : lirePeriode("8 dernieres semaines completes", d.today)!;
  const R = schema.reservations;
  const lues = await db
    .select({ day: R.day, covers: R.covers })
    .from(R)
    .where(
      and(
        eq(R.organizationId, d.ctx.organizationId),
        inArray(
          R.establishmentId,
          lus(d).map((s) => s.id),
        ),
        between(R.day, p.entiere.from, p.entiere.to),
        inArray(R.status, [...COUNTED_STATUSES]),
      ),
    );
  const jours = Array.from({ length: 7 }, (_, i) => {
    const xs = lues.filter((r) => rangJour(r.day) === i);
    return { nom: nomJour(addDaysIso("2024-01-01", i)), n: xs.length, couverts: xs.reduce((t, r) => t + r.covers, 0) };
  });
  const moins = /(?<= )(?:moins|pire)(?= |$)/.test(d.texte);
  const tries = [...jours].sort((a, b) => (moins ? a.n - b.n : b.n - a.n));
  const tete = tries.filter((j) => j.n === tries[0]!.n).map((j) => j.nom);
  return blocChiffres("reservations", d, p, {
    titre: "Réservations par jour de la semaine",
    texte: lues.length
      ? `Le jour avec le ${moins ? "moins" : "plus"} de réservations : ${tete.join(", ")} (${pluriel(tries[0]!.n, "réservation")}), sur ${pluriel(lues.length, "réservation")} ${accord(lues.length, "notée")} dans ALTAIR.${moins && !tries[0]!.n ? " Un jour à zéro peut être un jour de fermeture." : ""}`
      : "Aucune réservation enregistrée dans ALTAIR sur cette période : je ne peux pas classer les jours.",
    chiffres: [],
    certitude: lues.length ? "partielle" : "absente",
    sources: ["Réservations enregistrées dans ALTAIR"],
    ...(lues.length
      ? {
          tableau: {
            colonnes: ["Jour", "Réservations", "Couverts"],
            nombres: [1, 2],
            lignes: jours.map((j) => [majuscule(j.nom), String(j.n), String(j.couverts)]),
          },
        }
      : {}),
  });
}
/** Ce que la question cherche : un nom, les annulations, les tables non venues ou les groupes, et sur quels jours. */
function reservationsVisees(d: Demande) {
  // « La réservation de Dupont » : son nom est cherché, sur les 90 jours à venir si aucun jour n'est dit.
  const cherche = nomReserve(d.texte);
  // « Combien de personnes ont annulé ? » : les réservations annulées, que le compte habituel laisse de côté.
  const annulees = /(?<= |^)annul\w*(?= |$)/.test(d.texte);
  // « Combien de no-shows » : les tables réservées qui ne sont pas venues, depuis le début du mois.
  const absents = /(?<= |^)(?:no shows?|pas (?:venue?s?|presentee?s?|honoree?s?))(?= |$)/.test(d.texte);
  // « Des groupes cette semaine ? » : les grandes tables seulement.
  const grande = /(?<= |^)(?:groupes?|(?<!plus )grandes? tables?)(?= |$)/.test(d.texte);
  const dePlus = (
    grande
      ? /(?<= |^)(?:plus de|a partir de|au moins) (\d{1,3})(?= |$)/
      : /(?<= |^)(?:plus de|a partir de|au moins) (\d{1,3}) (?:personnes?|couverts?|clients?)(?= |$)/
  ).exec(d.texte);
  const groupes = grande || !!dePlus;
  const mini = dePlus ? parseInt(dePlus[1]!, 10) + (dePlus[0].startsWith("plus") ? 1 : 0) : GRANDE_TABLE;
  const lue = d.periode
    ? d.periode
    : cherche || groupes
      ? lirePeriode("90 prochains jours", d.today, true)!
      : annulees || absents
        ? { ...lirePeriode("ce mois ci", d.today)!, parDefaut: true }
        : periodeDe(d, "reservations");
  const p: PeriodeLue = { ...lue, period: lue.entiere, enCours: false };
  return { cherche, annulees, absents, groupes, mini, lue, p };
}

type Visees = ReturnType<typeof reservationsVisees>;

const reservationsComptees = ({ absents, annulees }: Visees, n: number) =>
  pluriel(
    n,
    absents ? "table réservée non venue" : annulees ? "réservation annulée" : "réservation",
    absents ? "tables réservées non venues" : annulees ? "réservations annulées" : "réservations",
  );

/** La phrase quand aucune réservation ne correspond. */
function aucuneReservation(
  { cherche, absents, annulees, groupes, mini, lue }: Visees,
  x: { exact?: string | null; service: string | null; sur: number; enPlus: string; repere: string },
) {
  return cherche
    ? `Aucune réservation au nom de « ${majuscule(cherche)} » ${lue.dit === "les 90 prochains jours" ? "dans les 90 jours à venir" : "sur cette période"}.`
    : absents
      ? "Aucune table notée « non venue » sur cette période."
      : annulees
        ? "Aucune réservation notée annulée sur cette période."
        : x.exact
          ? `Aucune réservation pour ${x.exact} sur cette période, sur ${pluriel(x.sur, "réservation")}.`
          : groupes
            ? `Aucune table de ${mini} couverts ou plus réservée sur cette période, sur ${pluriel(x.sur, "réservation")}.${x.enPlus}`
            : `Aucune réservation enregistrée dans ALTAIR${x.service ? ` le ${x.service}` : ""} sur cette période.${x.enPlus}${x.repere}`;
}

/** Les groupes du Club, dits à part. */
function groupesDuClub(club: { people: number; day: string; time: string }[], enPlus: boolean) {
  return club.length
    ? ` ${enPlus ? "En plus, " : "Mais "}${pluriel(club.length, "groupe")} du Club : ${pluriel(
        club.reduce((n, g) => n + g.people, 0),
        "personne",
      )}${club.length === 1 ? `, le ${frDate(club[0]!.day)} à ${club[0]!.time}` : ""}.`
    : "";
}

/** Les groupes du Club attendus sur ces jours. */
async function clubAttendu(d: Demande, { groupes, mini, p }: Visees, service: string | null) {
  if (p.entiere.to < d.today) return [];
  return (
    await expectedGroups(
      d.ctx,
      lus(d).map((s) => s.id),
      p.entiere.from,
      p.entiere.to,
    )
  ).filter((g) => (!service || g.time < "17:00" === (service === "midi")) && (!groupes || g.people >= mini));
}

/** Midi ou soir, quand la question le dit. */
const serviceVoulu = (texte: string) => serviceDemande(texte) ?? (momentDemande(texte) === "soir" ? "soir" : null);

export const reservations: Reponseur = async (d) => {
  // `reservations` est lue ici directement : le droit et l'établissement sont contrôlés avant.
  assertPermission(d.ctx, "reservations.view");
  await Promise.all(lus(d).map((s) => requireEstablishment(d.ctx, s.id)));
  if (JOUR_DES_RESERVATIONS.test(d.texte)) return reservationsParJour(d);
  const vise = reservationsVisees(d);
  const { cherche, annulees, absents, groupes, mini, p } = vise;
  // « La plus grosse réservation » : les plus grandes tables d'abord.
  const grosse = /(?<= |^)(?:plus (?:gros(?:se)?s?|grande?s?)|combien .* au plus)(?= |$)/.test(d.texte);
  const R = schema.reservations;
  const lues = await db
    .select({ est: R.establishmentId, day: R.day, time: R.time, covers: R.covers, name: R.name, status: R.status })
    .from(R)
    .where(
      and(
        eq(R.organizationId, d.ctx.organizationId),
        inArray(
          R.establishmentId,
          lus(d).map((s) => s.id),
        ),
        between(R.day, p.entiere.from, p.entiere.to),
        inArray(R.status, absents ? ["no_show"] : annulees ? ["annulee"] : [...COUNTED_STATUSES]),
      ),
    )
    .orderBy(R.day, R.time);
  const duNom = (r: { name: string }) => cherche!.split(" ").every((w) => normaliser(r.name).includes(w));
  // « Qui a réservé pour 6 ? » : les tables de ce nombre exact.
  const exact =
    groupes || cherche
      ? null
      : /(?<= |^)(?:pour|de|a) (\d{1,2})(?: (?:personnes?|couverts?|clients?))?$/.exec(d.texte)?.[1];
  const duGroupe = groupes
    ? lues.filter((r) => r.covers >= mini)
    : exact
      ? lues.filter((r) => r.covers === parseInt(exact, 10))
      : lues;
  const toutes = cherche ? duGroupe.filter(duNom) : duGroupe;
  const service = serviceVoulu(d.texte);
  const xs = (service ? toutes.filter((r) => r.time.slice(0, 5) < "17:00" === (service === "midi")) : [...toutes]).sort(
    (a, b) => (grosse ? b.covers - a.covers : 0),
  );
  const couverts = xs.reduce((n, r) => n + r.covers, 0),
    attente = xs.filter((r) => r.status === "en_attente").length;
  const nom = new Map(d.sites.map((s) => [s.id, s.name]));
  const unJourAVenir = p.entiere.from === p.entiere.to && p.entiere.to >= d.today;
  const simple = !cherche && !absents && !annulees && !groupes && !service;
  const repere =
    unJourAVenir && simple && /^(?!.*reserv).*(?<= |^)(?:couverts?|clients?)(?= |$)/.test(d.texte)
      ? await couvertsHabituels(d, p.entiere.to)
      : "";
  // Les groupes du Club ne sont pas des réservations : dits à part, avec leur heure s'il n'y en a qu'un (C04-322).
  const club = cherche || absents || annulees || exact ? [] : await clubAttendu(d, vise, service);
  const enPlus = groupesDuClub(club, xs.length > 0);
  return blocChiffres("reservations", d, p, {
    ...(annulees && !absents ? { titre: "Réservations annulées" } : {}),
    ...(groupes ? { titre: `Tables de ${mini} couverts et plus` } : {}),
    ...(exact ? { titre: `Tables de ${pluriel(parseInt(exact, 10), "couvert")}` } : {}),
    ...(cherche ? { titre: `Réservation au nom de « ${majuscule(cherche)} »` } : {}),
    texte: xs.length
      ? `${grosse ? `La plus grosse : ${pluriel(xs[0]!.covers, "couvert")}, le ${frDate(xs[0]!.day)} à ${xs[0]!.time.slice(0, 5)}. ` : ""}${reservationsComptees(vise, xs.length)}${service ? ` le ${service}` : ""} pour ${pluriel(couverts, "couvert")}${attente ? `, dont ${attente} à confirmer` : ""}.${enPlus}${repere}`
      : aucuneReservation(vise, { exact, service, sur: lues.length, enPlus, repere }),
    chiffres: [],
    certitude: xs.length && !repere ? "sure" : "partielle",
    sources: [
      "Réservations enregistrées dans ALTAIR",
      ...(club.length ? ["Groupes du Club"] : []),
      ...(repere ? ["Couverts lus dans vos ventes"] : []),
    ],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Jour", "Heure", "Couverts", "Nom", "État"],
            nombres: [2],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((r) => [
                lus(d).length > 1 ? `${frDate(r.day)}, ${nom.get(r.est)}` : frDate(r.day),
                r.time.slice(0, 5),
                String(r.covers),
                r.name,
                statusLabel(r.status),
              ]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres réservations.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Une réservation prise par téléphone ou sur un autre site n'est comptée que si elle est notée dans ALTAIR.",
      ...(service ? ["Midi : avant 17 h. Soir : à partir de 17 h."] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/reservations-google", "Voir les réservations")],
  });
};

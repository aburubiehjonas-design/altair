import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { toDecimal, D, formatEUR, Money } from "@/lib/finance";
import { hasPermission } from "@/lib/auth/permissions";
import { absencesDe } from "@/lib/services/steering/ialtair-presence-absences";
import { pluriel } from "@/lib/format/pluriel";
import { addDaysIso, weekOf } from "@/lib/reports/period";
import { type PeriodeLue, nbJours, nomJour, rangJour, JOURS_FR, lirePeriode } from "@/lib/ialtair/periode";
import { type Bloc, heures } from "@/lib/ialtair/reponse";
import {
  momentDemande,
  lieuDemande,
  joursPresents,
  correspond,
  motifAbsence,
  demandeCongesEnAttente,
} from "@/lib/ialtair/precision";
import { travailleAu, MOMENTS } from "@/lib/ialtair/regles";
import { absenceLabel } from "@/lib/team/planning";
import { whoWorks } from "@/lib/services/team/planning-publication";
import { absencesOfPeriod } from "@/lib/services/team/rh-overview";
import { autoPlanningProposal } from "@/lib/services/team/auto-planning";
import {
  type Demande,
  blocChiffres,
  lienSite,
  type Reponseur,
  periodeDe,
  avecSite,
} from "@/lib/services/steering/ialtair-commun";
import { frDate, nb, lus, nonLus } from "@/lib/services/steering/ialtair-terrain-commun";

/* ───────── Équipe ───────── */

/** « Qui travaille la semaine prochaine ? » : chaque jour avec ses personnes, et les jours sans horaire. */
async function equipeParJour(d: Demande, p: PeriodeLue): Promise<Bloc> {
  const moment = momentDemande(d.texte);
  const jours = Array.from({ length: nbJours(p.entiere) }, (_, i) => addDaysIso(p.entiere.from, i));
  const tous = await Promise.all(
    jours.map(async (jour) => {
      const xs = (await whoWorks(d.ctx, d.ids, jour)).filter(
        (r) => !r.s.noShow && (!moment || travailleAu(moment, r.s.startTime, r.s.endTime)),
      );
      return {
        jour,
        noms: [
          ...new Map(
            xs
              .filter((r) => r.s.employeeId)
              .map((r) => [r.s.employeeId!, `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim()]),
          ),
        ],
        vides: xs.filter((r) => !r.s.employeeId).length,
      };
    }),
  );
  const personnes = new Set(tous.flatMap((x) => x.noms.map(([id]) => id))).size,
    vides = tous.reduce((n, x) => n + x.vides, 0),
    sans = tous.filter((x) => !x.noms.length && !x.vides).length;
  const rempli = personnes > 0 || vides > 0;
  return blocChiffres(
    "equipe_jour",
    d,
    { ...p, period: p.entiere, enCours: false },
    {
      texte: rempli
        ? `${pluriel(personnes, "personne prévue", "personnes prévues")}${moment ? ` (${moment})` : ""}${vides ? ` et ${pluriel(vides, "poste sans personne", "postes sans personne")}` : ""}, sur ${pluriel(jours.length, "jour")}.${sans ? ` ${pluriel(sans, "jour")} sans aucun horaire.` : ""}`
        : "Aucun horaire prévu dans le planning sur ces jours.",
      chiffres: [],
      certitude: "sure",
      sources: ["Planning"],
      ...(rempli
        ? {
            tableau: {
              colonnes: ["Jour", "Personnes"],
              lignes: tous.map((x) => [
                `${nomJour(x.jour)} ${frDate(x.jour)}`,
                [
                  ...x.noms.slice(0, 12).map(([, nom]) => nom),
                  ...(x.noms.length > 12 ? [`et ${x.noms.length - 12} autres`] : []),
                  ...(x.vides ? [`${x.vides} à pourvoir`] : []),
                ].join(", ") || "—",
              ]),
            },
          }
        : {}),
      aSavoir: moment ? [`Compté : au moins une heure de travail ${MOMENTS[moment].dit}.`] : [],
      liens: [lienSite(d, "/planning", "Voir le planning")],
    },
  );
}

/** Qui prend son service le premier, ou finit le dernier ; une fin après minuit passe après 23 h. */
function bord(
  rows: readonly { firstName: string | null; s: { startTime: string; endTime: string } }[],
  tot: boolean,
): string {
  const heure = (r: (typeof rows)[number]) =>
    tot ? r.s.startTime.slice(0, 5) : `${r.s.endTime <= r.s.startTime ? "1" : "0"}${r.s.endTime.slice(0, 5)}`;
  const tri = rows.map(heure).sort();
  const visee = tot ? tri[0] : tri.at(-1);
  if (!visee) return "";
  const noms = [...new Set(rows.filter((r) => heure(r) === visee).map((r) => r.firstName ?? ""))].filter(Boolean);
  return `${noms.join(", ").replace(/, ([^,]+)$/, " et $1")} ${tot ? (noms.length > 1 ? "commencent" : "commence") : noms.length > 1 ? "finissent" : "finit"} ${tot ? "en premier" : "en dernier"}, à ${visee.slice(-5)}. `;
}

/** « Qui commence à 11 h ? », « qui finit à minuit et demi ? » : le début ou la fin demandés, et l'heure écrite. */
function heureDemandee(texte: string): { debut: boolean; heure: string } | null {
  const m =
    /(?<= |^)(?:(commence|arrive|debute|embauche|prend)|(?:finit|finissent|termine|part|sort|debauche))\w* (?:\w+ ){0,2}a (\d{1,2}) ?h(?:eures?)?(?: ?(\d{2}))?(?= |$)/.exec(
      texte,
    );
  if (!m || Number(m[2]) > 24) return null;
  return { debut: !!m[1], heure: `${String(Number(m[2]) % 24).padStart(2, "0")}:${m[3] ?? "00"}` };
}

/** « Quel jour j'ai le plus de personnes au travail ? » : la moyenne du planning, sur les quatre dernières semaines finies. */
async function personnesParJour(d: Demande, moins: boolean): Promise<Bloc> {
  const lundi = addDaysIso(d.today, -rangJour(d.today));
  const period = { from: addDaysIso(lundi, -28), to: addDaysIso(lundi, -1) };
  const p: PeriodeLue = {
    nature: "plage",
    period,
    entiere: period,
    enCours: false,
    dit: "les 4 dernières semaines finies",
    parDefaut: false,
  };
  const comptes = await Promise.all(
    Array.from({ length: 28 }, async (_, i) => {
      const rows = await whoWorks(d.ctx, d.ids, addDaysIso(period.from, i));
      return new Set(rows.flatMap((r) => (r.s.employeeId && !r.s.noShow ? [r.s.employeeId] : []))).size;
    }),
  );
  const tous = JOURS_FR.map((nom, rang) => {
    const total = comptes.filter((_, i) => i % 7 === rang).reduce((n, x) => n + x, 0);
    return { nom, moyenne: toDecimal(String(total)).div(4) };
  });
  // Un jour sans aucun horaire est fermé ou pas encore noté : il ne gagne pas « le moins de monde ».
  const sans = tous.filter((x) => x.moyenne.isZero());
  const jours = tous
    .filter((x) => !x.moyenne.isZero())
    .sort((a, b) => (moins ? a.moyenne.comparedTo(b.moyenne) : b.moyenne.comparedTo(a.moyenne)));
  const dit = (x: (typeof jours)[number]) => nb(x.moyenne.toDecimalPlaces(1).toString());
  const vide = !jours.length;
  const premiers = jours.filter((x) => x.moyenne.eq(jours[0]!.moyenne));
  return blocChiffres("equipe_jour", d, p, {
    titre: "Personnes au travail par jour de la semaine",
    texte: vide
      ? "Aucun horaire dans le planning de ces quatre semaines : je ne peux pas comparer les jours."
      : premiers.length === jours.length && jours.length > 1
        ? `Tous les jours travaillés se valent : ${dit(jours[0]!)} personnes en moyenne.`
        : `Vous avez le ${moins ? "moins" : "plus"} de personnes le ${premiers.map((x) => x.nom).join(", le ")} : ${dit(jours[0]!)} en moyenne au planning.`,
    points: sans.length && !vide ? [`Aucun horaire au planning le ${sans.map((x) => x.nom).join(", le ")}.`] : [],
    chiffres: [],
    certitude: vide ? "absente" : "sure",
    sources: ["Planning"],
    ...(vide
      ? {}
      : {
          tableau: {
            colonnes: ["Jour", "Personnes en moyenne"],
            nombres: [1],
            lignes: jours.map((x) => [x.nom, dit(x)]),
          },
        }),
    aSavoir: ["Compté : chaque personne du planning une fois par jour, sauf celles notées comme non venues."],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

/** « Qui commence le plus tôt ? », « qui finit à 23 h ? » : les noms d'abord. */
function quiCommenceOuFinit(texte: string, pourvus: Awaited<ReturnType<typeof whoWorks>>) {
  const tot =
      /^(?:et )?qui (?:ouvre|fait l ouverture)(?= |$)|(?<= |^)(?:commence|arrive|ouvre|embauche)\w* (?:\w+ ){0,2}(?:tot|premiere?)(?= |$)/.test(
        texte,
      ),
    tard =
      /^(?:et )?qui (?:ferme|fait la fermeture)(?= |$)|(?<= |^)(?:finit|finissent|termine\w*|ferme|part|sort|debauche)\w* (?:\w+ ){0,2}(?:tard|derniere?)(?= |$)/.test(
        texte,
      );
  const precise = heureDemandee(texte);
  const aCetteHeure = precise
    ? [
        ...new Set(
          pourvus
            .filter((r) => (precise.debut ? r.s.startTime : r.s.endTime).slice(0, 5) === precise.heure)
            .map((r) => r.firstName ?? ""),
        ),
      ].filter(Boolean)
    : [];
  return precise
    ? `${aCetteHeure.length ? aCetteHeure.join(", ").replace(/, ([^,]+)$/, " et $1") : "Personne ne"} ${aCetteHeure.length > 1 ? (precise.debut ? "commencent" : "finissent") : precise.debut ? "commence" : "finit"} à ${precise.heure}. `
    : tot || tard
      ? bord(pourvus, tot)
      : "";
}

export const equipeJour: Reponseur = async (d) => {
  const extremeJour = /(?<= |^)quel jour en (grand|petit) nombre(?= |$)/.exec(d.texte);
  if (extremeJour) return personnesParJour(d, extremeJour[1] === "petit");
  const p = periodeDe(d, "equipe_jour");
  const n = nbJours(p.entiere);
  if (d.periode && n > 1 && n <= 14 && !lieuDemande(d.texte)) return equipeParJour(d, p);
  const debut = p.entiere.from <= d.today && p.entiere.to >= d.today ? d.today : p.entiere.from;
  // « Qui travaille le samedi ce mois-ci ? » : le prochain samedi de la période, et non le jour même.
  const rangs = d.periode && n > 14 ? joursPresents(d.texte)?.rangs : undefined;
  const jour =
    [0, 1, 2, 3, 4, 5, 6].map((i) => addDaysIso(debut, i)).find((j) => rangs?.includes(rangJour(j))) ?? debut;
  const tous = (await whoWorks(d.ctx, d.ids, jour)).filter((r) => !r.s.noShow);
  // « Samedi soir », « en cuisine » : seulement les horaires de ce moment et de cette équipe.
  const moment = momentDemande(d.texte),
    lieu = lieuDemande(d.texte);
  const equipeConnue = !!lieu && tous.some((r) => correspond(r.s.team, lieu));
  const rows = tous.filter(
    (r) =>
      (!moment || travailleAu(moment, r.s.startTime, r.s.endTime)) && (!equipeConnue || correspond(r.s.team, lieu)),
  );
  const filtre = [moment, equipeConnue ? lieu : null].filter((x) => x !== null).join(", ");
  const pourvus = rows.filter((r) => r.s.employeeId);
  const extreme = quiCommenceOuFinit(d.texte, pourvus);
  const personnes = new Set(pourvus.map((r) => r.s.employeeId)).size;
  const vides = rows.length - pourvus.length;
  const lue: PeriodeLue = {
    ...p,
    nature: "jour",
    period: { from: jour, to: jour },
    entiere: { from: jour, to: jour },
    enCours: false,
  };
  // « Qui travaille en janvier ? » : plus de deux semaines ne tiennent pas dans la réponse, elle le dit.
  const unSeul = d.periode && n > 14 ? `Je montre un seul jour à la fois : voici le ${frDate(jour)}. ` : "";
  const phrase = rows.length
    ? `${extreme}${pluriel(personnes, "personne prévue", "personnes prévues")}${filtre ? ` (${filtre})` : ""}${vides ? ` et ${pluriel(vides, "poste sans personne", "postes sans personne")}` : ""}.`
    : tous.length
      ? `Aucun horaire prévu (${filtre}). Sur toute la journée : ${pluriel(tous.length, "horaire")}.`
      : "Aucun horaire prévu ce jour-là dans le planning.";
  return blocChiffres("equipe_jour", d, lue, {
    texte: `${unSeul}${phrase}`,
    chiffres: [],
    certitude: unSeul || (lieu && !equipeConnue && tous.length) ? "partielle" : "sure",
    sources: ["Planning"],
    ...(rows.length
      ? {
          tableau: {
            colonnes: ["Équipe", "Personne", "Horaires", ...(d.ids.length > 1 ? ["Établissement"] : [])],
            lignes: rows
              .slice(0, 40)
              .map((r) => [
                r.s.team,
                r.s.employeeId ? `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() : "À pourvoir",
                `${r.s.startTime.slice(0, 5)} à ${r.s.endTime.slice(0, 5)}`,
                ...(d.ids.length > 1 ? [r.establishmentName] : []),
              ]),
            ...(rows.length > 40 ? { reste: `${rows.length - 40} autres horaires.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(moment ? [`Compté : au moins une heure de travail ${MOMENTS[moment].dit}.`] : []),
      ...(lieu && !equipeConnue && tous.length
        ? [`Aucune équipe du planning ne s'appelle « ${lieu} » : je montre toutes les équipes.`]
        : []),
      ...(p.entiere.from !== p.entiere.to && !unSeul
        ? [`Je montre une journée à la fois : ${nomJour(jour)} ${frDate(jour)}.`]
        : []),
    ],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
};

export const absences: Reponseur = async (d) => {
  const personne = await absencesDe(d);
  if (personne) return personne;
  // « Qui est en congé ? » se demande pour aujourd'hui ; « qui est en congé en août » garde son mois.
  const present =
    /^(?:qui|combien de (?:gens|personnes|salaries)) (?:est|sont) (?:absente?s?|malades?|en (?:conges?|vacances|arret))$/;
  const p = !d.periode && present.test(d.texte) ? lirePeriode("aujourd hui", d.today)! : periodeDe(d, "absences");
  const mois = p.entiere.from.slice(0, 7);
  const tous = await Promise.all(lus(d).map(async (s) => ({ s, r: await absencesOfPeriod(d.ctx, s.id, p.entiere) })));
  // Le motif d'une absence (maladie, accident) est une donnée de santé : réservé au droit « données sensibles ».
  const motif = seesAbsenceReason(d.ctx);
  const vise = motifAbsence(d.texte);
  if (vise && !motif)
    return blocChiffres("absences", d, p, {
      titre: `Absences : ${vise.dit}`,
      texte: "Votre compte ne voit pas le motif des absences : c'est une donnée personnelle.",
      chiffres: [],
      certitude: "absente",
      liens: [{ href: `/rh/absences?mois=${mois}`, label: "Voir les absences" }],
    });
  const demies = (l: { total: number; byKind: Record<string, number> }) =>
    vise ? vise.codes.reduce((n, c) => n + (l.byKind[c] ?? 0), 0) : l.total;
  const lignes = tous.flatMap(({ s, r }) =>
    r.lines
      .filter((l) => demies(l) > 0)
      .map((l) => [
        avecSite(d, s.name, l.name),
        `${nb(new D(demies(l)).div(2))} j`,
        motif
          ? Object.keys(l.byKind)
              .filter((k) => !vise || vise.codes.includes(k))
              .map(absenceLabel)
              .join(", ")
          : "Absence",
      ]),
  );
  const jours = new D(tous.reduce((n, x) => n + x.r.lines.reduce((m, l) => m + demies(l), 0), 0)).div(2);
  const enAttente = tous.flatMap(({ s, r }) => r.pending.map((x) => ({ s, ...x })));
  const demandes = enAttente.length;
  if (demandeCongesEnAttente(d.texte))
    return blocChiffres("absences", d, null, {
      titre: "Demandes d'absence",
      texte: demandes
        ? `${pluriel(demandes, "demande attend", "demandes attendent")} votre réponse.`
        : "Aucune demande n'attend votre réponse.",
      chiffres: [],
      certitude: "sure",
      sources: ["RH › absences et demandes"],
      ...(demandes
        ? {
            tableau: {
              colonnes: ["Personne", "Du", "Au", "Motif"],
              lignes: enAttente
                .slice(0, 20)
                .map((x) => [
                  avecSite(d, x.s.name, x.name),
                  frDate(x.startDate),
                  frDate(x.endDate),
                  motif ? absenceLabel(x.kind) : "Absence",
                ]),
              ...(demandes > 20 ? { reste: `${demandes - 20} autres demandes.` } : {}),
            },
          }
        : {}),
      aSavoir: nonLus(d),
      liens: [{ href: "/equipe/demandes", label: demandes ? "Répondre aux demandes" : "Voir les demandes" }],
    });
  // La période entière, jours à venir compris : une absence prévue vendredi compte dans « cette semaine ».
  const lue: PeriodeLue = { ...p, period: p.entiere, enCours: false, parDefaut: false };
  const unJour = p.entiere.from === p.entiere.to;
  return blocChiffres("absences", d, lue, {
    ...(vise ? { titre: `Absences : ${vise.dit}` } : {}),
    texte: vise
      ? lignes.length
        ? `${nb(jours)} ${jours.gte(2) ? "jours" : "jour"} (${vise.dit}), ${pluriel(lignes.length, "personne")}.`
        : `Aucune absence de ce motif (${vise.dit}) sur cette période.`
      : lignes.length
        ? `${pluriel(lignes.length, "personne absente", "personnes absentes")} ${unJour ? `le ${frDate(p.entiere.from)}` : "au moins une demi-journée sur la période"}.`
        : `Aucune absence notée ${unJour ? `le ${frDate(p.entiere.from)}` : "sur cette période"}.`,
    points: demandes
      ? [`${pluriel(demandes, "demande d'absence attend", "demandes d'absence attendent")} votre réponse.`]
      : [],
    chiffres: [],
    certitude: "sure",
    sources: ["RH › absences et demandes"],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Personne", "Durée", "Motif"],
            nombres: [1],
            lignes: lignes.slice(0, 20),
            ...(lignes.length > 20 ? { reste: `${lignes.length - 20} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [
      { href: `/rh/absences?mois=${mois}`, label: "Voir les absences" },
      ...(demandes ? [{ href: "/equipe/demandes", label: "Répondre aux demandes" }] : []),
    ],
  });
};

const texteProposition = (proposes: number, vides: number, suite: boolean) =>
  proposes
    ? `Je propose ${pluriel(proposes, "horaire")}${vides ? `, dont ${pluriel(vides, "poste sans personne disponible", "postes sans personne disponible")}` : ""}. Rien n'est ajouté au planning sans votre accord.`
    : suite
      ? "Je n'ai pas d'horaire à ajouter."
      : "Je n'ai aucun horaire à proposer : la semaine est déjà couverte, ou l'historique est trop court.";
export const planningPropose: Reponseur = async (d) => {
  const p = d.periode ?? lirePeriode("semaine prochaine", d.today)!;
  const jour = p.entiere.from;
  const sites = d.sites.slice(0, 3);
  const props = await Promise.all(sites.map(async (s) => ({ s, r: await autoPlanningProposal(d.ctx, s.id, jour) })));
  const semaine = weekOf(jour);
  const lue: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "",
    parDefaut: false,
  };
  const un = p.nature === "jour" ? jour : null;
  const ventesVisibles = hasPermission(d.ctx, "finance.view");
  const lignes = props.flatMap(({ s, r }) =>
    r.days
      .filter((x) => !un || x.date === un)
      .map((x) => [
        avecSite(d, s.name, `${nomJour(x.date)} ${frDate(x.date).slice(0, 5)}`),
        ...(ventesVisibles
          ? [x.closed ? "Fermé" : x.forecastHt ? formatEUR(Money.of(x.forecastHt)) : "Donnée manquante"]
          : []),
        x.neededMinutes === null ? "—" : heures(x.neededMinutes),
        heures(x.existingMinutes),
        heures(x.proposedMinutes),
      ]),
  );
  const proposes = props.reduce((n, x) => n + x.r.shifts.filter((h) => !un || h.date === un).length, 0);
  const vides = props.reduce((n, x) => n + x.r.shifts.filter((h) => (!un || h.date === un) && !h.employeeId).length, 0);
  // « Il y aura assez de monde samedi ? » : oui ou non d'abord, heures prévues face aux heures utiles.
  const visees = props.flatMap(({ r }) => r.days.filter((x) => (!un || x.date === un) && !x.closed));
  const utiles = visees.reduce((n, x) => n + (x.neededMinutes ?? 0), 0),
    prevues = visees.reduce((n, x) => n + x.existingMinutes, 0);
  // « Il manque quelqu'un ce soir ? », « on est trop ? » : « oui » n'y veut pas dire « assez ». Lu tel qu'il est écrit.
  const dit = `${d.texte} ${d.ecrit}`;
  const sens = /(?<= |^)(?:manqu\w*|sous effectif)(?= |$)/.test(dit)
    ? "manque"
    : /(?<= |^)(?:trop(?= |$)(?! peu)|(?:en )?sur ?effectif(?= |$))/.test(dit)
      ? "trop"
      : /(?<= |^)(?:assez|suffi\w*)(?= |$)/.test(dit)
        ? "assez"
        : null;
  // « Pas assez de monde en cuisine » : les heures utiles ne sont pas connues par poste (C15-1069).
  const poste = sens
    ? (/(?<= |^)(?:en|au|a la) (cuisine|salle|bar|plonge|caisse)(?= |$)/.exec(dit)?.[1] ?? null)
    : null;
  const large = prevues > utiles * 1.15;
  const compte = `${heures(prevues)} prévues pour ${heures(utiles)} utiles. `;
  const verdict =
    !utiles || visees.some((x) => x.neededMinutes === null)
      ? ""
      : sens === "manque"
        ? `${prevues >= utiles ? "Non, il ne manque personne" : "Oui"} : ${compte}`
        : sens && !prevues
          ? `Le planning n'est pas encore fait pour ${un ? "ce jour-là" : "cette semaine"} : je ne peux pas dire s'il y a ${sens === "trop" ? "trop de" : "assez de"} monde. Il faut environ ${heures(utiles)} de travail. `
          : sens === "trop"
            ? `${large ? "Oui" : "Non"} : ${compte}`
            : sens === "assez"
              ? `${/(?<= |^)pas assez(?= |$)/.test(dit) ? (prevues >= utiles ? "D'après les ventes prévues, les heures suffisent" : "En effet, il en manque") : prevues >= utiles ? (large ? "Oui, et même plus que d'habitude" : "Oui") : "Non"} : ${compte}`
              : // « Combien de monde il me faut samedi ? » : les heures utiles de ce jour.
                un
                ? `Il faut environ ${heures(utiles)} de travail ce jour-là, et ${heures(prevues)} sont déjà prévues. `
                : "";
  return blocChiffres("planning_propose", d, un ? p : lue, {
    texte: `${p.entiere.to > addDaysIso(jour, 13) ? `Je regarde une semaine à la fois, du ${frDate(semaine.from)} au ${frDate(semaine.to)}. ` : ""}${poste ? `Je compte toute l'équipe ensemble, je ne sais pas juger « ${poste} » à part. ` : ""}${verdict}${texteProposition(proposes, vides, verdict !== "")}`,
    ...(verdict && sens ? { titre: "Assez de monde ?" } : {}),
    chiffres: [],
    certitude: proposes || verdict ? "partielle" : "absente",
    sources: [
      "Planning des dernières semaines",
      "Prévision de ventes ou budget du jour",
      "Contrats et indisponibilités",
    ],
    tableau: {
      colonnes: ["Jour", ...(ventesVisibles ? ["CA prévu HT"] : []), "Heures utiles", "Déjà prévues", "Proposées"],
      nombres: ventesVisibles ? [1, 2, 3, 4] : [1, 2, 3],
      lignes,
    },
    aSavoir: [
      ...(poste ? ["Pour un seul poste, ouvrez le planning du jour : il montre qui est prévu à chaque poste."] : []),
      ...[...new Set(props.flatMap((x) => x.r.warnings))].slice(0, 3),
      ...(d.sites.length > sites.length
        ? ["Je prépare 3 établissements à la fois : précisez un nom pour les autres."]
        : []),
    ],
    liens: sites.map((s) => ({
      href: `/planning/proposition?e=${s.id}&semaine=${semaine.from}`,
      label: sites.length > 1 ? `Voir la proposition, ${s.name}` : "Voir et valider la proposition",
    })),
  });
};

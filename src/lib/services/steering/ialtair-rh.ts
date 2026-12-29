/** Réponses d'IA.LTAIR sur l'équipe : effectif, fins de contrat et titres de séjour, solde de congés. Lecture seule. */
import { seesAbsenceReason } from "@/lib/team/absence-privacy";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { assertPermission, hasPermission } from "@/lib/auth/permissions";
import { demandeNouveaux, estCePoste, posteNomme } from "@/lib/ialtair/precision";
import { toDecimal, type D } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { normaliser } from "@/lib/ialtair/texte";
import { minuscule, type Bloc } from "@/lib/ialtair/reponse";
import { majuscule } from "@/lib/ialtair/texte";
import { movesBetween } from "@/lib/team/embauches";
import { CONTRACT_KINDS, contractDuration, contractKindLabel, dueWeeklyHours } from "@/lib/team/hr";
import { leaveBalancesFor } from "@/lib/services/team/leave";
import { extensionText } from "@/lib/team/trial-extension";
import { renewedTrialEnds, trialExtension } from "@/lib/services/team/trial-renewals";
import { absencesOfPeriod, rhWatch } from "@/lib/services/team/rh-overview";
import { lirePeriode, type PeriodeLue } from "@/lib/ialtair/periode";
import { addDaysIso } from "@/lib/reports/period";
import { END_REASONS } from "@/lib/services/team/team-contrats";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import {
  SITES_MAX,
  blocChiffres,
  lienSite,
  nombreFr,
  type Demande,
  type Reponseur,
} from "@/lib/services/steering/ialtair-commun";
import { nomDe, nommees } from "@/lib/services/steering/ialtair-presence-commun";

const LIGNES = 40;
const frDate = (d: string) => d.split("-").reverse().join("/");
const fiches = async (d: Demande) => listEmployees(d.ctx, d.ids.slice(0, SITES_MAX));

/**
 * La vraie fin du contrat de chacun. Un avenant prévu ferme la version en cours la veille de son effet : cette date n'est pas
 * la fin du contrat, qui est celle de la dernière version. `avenant` = le début de la version qui suit.
 */
async function finsReelles<
  X extends {
    employee: { id: string };
    contract: { id: string; endDate: string | null; endReason: string | null } | null;
  },
>(d: Demande, xs: X[]): Promise<(X & { fin: string | null; avenant: string | null })[]> {
  const suivis = xs.filter((x) => x.contract?.endReason === "avenant").map((x) => x.employee.id);
  const C = schema.employeeContracts;
  const versions = suivis.length
    ? await db
        .select({ amendsId: C.amendsId, id: C.id, startDate: C.startDate, endDate: C.endDate })
        .from(C)
        .where(and(eq(C.organizationId, d.ctx.organizationId), inArray(C.employeeId, suivis), isNotNull(C.amendsId)))
    : [];
  const apres = new Map(versions.map((v) => [v.amendsId!, v]));
  return xs.map((x) => {
    const suite = x.contract ? apres.get(x.contract.id) : undefined;
    let derniere = suite;
    for (let v = suite, i = 0; v && i < versions.length; i++, v = apres.get(v.id)) derniere = v;
    return {
      ...x,
      fin: derniere ? derniere.endDate : (x.contract?.endDate ?? null),
      avenant: suite?.startDate ?? null,
    };
  });
}
/** « Un avenant prend la suite le 01/02/2027. » */
const suiteDite = (x: { avenant: string | null } | null) =>
  x?.avenant ? ` Un avenant est déjà prévu à partir du ${frDate(x.avenant)}.` : "";

/** « Qui est le chef de cuisine ? », « qui sont mes cuisiniers ? » : le poste écrit au contrat, et non le planning du jour. */
export async function parPoste(d: Demande): Promise<Bloc | null> {
  const poste = d.periode || !/^qui (?:est|sont|c est)(?= )/.test(d.texte) ? null : posteNomme(d.texte);
  if (!poste) return null;
  const noms = (await fiches(d))
    .filter((x) => x.contract && estCePoste(poste, normaliser(x.contract.position)))
    .map((x) => `${nomDe(x.employee)} (${x.contract!.position})`);
  return blocChiffres("equipe_jour", d, null, {
    titre: `Poste : ${poste}`,
    texte: noms.length ? `${enListe(noms)}.` : `Aucun contrat de l'équipe ne porte le poste « ${poste} ».`,
    chiffres: [],
    certitude: noms.length ? "sure" : "absente",
    sources: ["Équipe › contrats"],
    aSavoir: ["Lu dans le poste écrit au contrat de chacun."],
    liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
  });
}

/** « Qui est le plus ancien ? » : la date d'embauche des contrats, de la plus ancienne à la plus récente. */
export const anciennete: Reponseur = async (d) => {
  const tous = await fiches(d);
  const cites = nommees(
    tous.map((x) => x.employee),
    d.ecrit,
  );
  const nouveaux = !cites.length && demandeNouveaux(d.texte);
  // « Embauches 2026 » : celles de l'année, et non la dernière en date.
  const dans = nouveaux ? d.periode : null;
  const lus = tous
    .filter((x) => x.hiredOn && x.hiredOn <= d.today && (!cites.length || cites.includes(x.employee)))
    .filter((x) => !dans || (x.hiredOn! >= dans.entiere.from && x.hiredOn! <= dans.entiere.to))
    .sort((a, b) => a.hiredOn!.localeCompare(b.hiredOn!));
  if (nouveaux) lus.reverse();
  const un = lus[0];
  const sans = tous.filter((x) => !x.hiredOn).length;
  return blocChiffres("equipe_jour", d, dans, {
    titre: dans ? "Embauches" : nouveaux ? "Dernières embauches" : "Ancienneté",
    texte: dans
      ? `${lus.length ? pluriel(lus.length, "personne embauchée", "personnes embauchées") : "Personne n'a été embauché"} sur cette période, parmi l'équipe actuelle.`
      : !un
        ? "Aucune date d'embauche n'est connue."
        : cites.length
          ? `${nomDe(un.employee)} est dans l'équipe depuis le ${frDate(un.hiredOn!)}.`
          : nouveaux
            ? `La dernière personne embauchée est ${nomDe(un.employee)}, le ${frDate(un.hiredOn!)}.`
            : `Le plus ancien contrat est celui de ${nomDe(un.employee)}, depuis le ${frDate(un.hiredOn!)}.`,
    chiffres: [],
    certitude: dans ? (sans || !tous.length ? "partielle" : "sure") : un ? (sans ? "partielle" : "sure") : "absente",
    sources: ["Équipe › contrats"],
    ...(lus.length > (dans ? 0 : 1)
      ? {
          tableau: {
            colonnes: ["Personne", "Depuis le"],
            lignes: lus.slice(0, LIGNES).map((x) => [nomDe(x.employee), frDate(x.hiredOn!)]),
            ...(lus.length > LIGNES ? { reste: `${lus.length - LIGNES} autres personnes.` } : {}),
          },
        }
      : {}),
    liens: [lienSite(d, "/equipe", "Voir l'équipe")],
  });
};

/** « Mes salariés ont tous un contrat ? » : les fiches ouvertes auxquelles il manque. */
export async function sansContrat(d: Demande): Promise<Bloc> {
  const tous = await fiches(d);
  const xs = tous.filter((x) => !x.contract);
  return blocChiffres("equipe_jour", d, null, {
    titre: "Salariés sans contrat",
    texte: !tous.length
      ? "Aucune fiche de salarié n'est ouverte."
      : xs.length
        ? `${pluriel(xs.length, "personne")} sur ${tous.length} sans contrat enregistré dans ALTAIR.`
        : tous.length === 1
          ? "La seule fiche ouverte a un contrat enregistré."
          : `Chacune des ${tous.length} fiches ouvertes a un contrat enregistré.`,
    chiffres: [],
    certitude: tous.length ? "sure" : "absente",
    aSavoir: tous.length
      ? [
          "Je lis les contrats enregistrés dans les fiches, sans vérifier leur signature. Un contrat sur papier non saisi n'y est pas.",
        ]
      : [],
    sources: ["Équipe › fiches ouvertes"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Personne", "Équipe"],
            lignes: xs.slice(0, LIGNES).map((x) => [nomDe(x.employee), x.employee.team ?? "Donnée manquante"]),
            ...(xs.length > LIGNES ? { reste: `${xs.length - LIGNES} autres personnes.` } : {}),
          },
        }
      : {}),
    liens: [lienSite(d, "/equipe", "Voir l'équipe")],
  });
}

/** Le tri demandé : type de contrat, équipe, temps partiel, forfait ou durée au contrat. */
function critereDit(texte: string) {
  // « Combien d'apprentis » : ce type de contrat seulement.
  const genre = /apprenti/.test(texte)
    ? /apprenti/i
    : /stagiaire/.test(texte)
      ? /stage|stagiaire/i
      : /(?<= |^)extras?(?= |$)/.test(texte)
        ? /extra/i
        : (/(?<= |^)(cdi|cdd)(?= |$)/.exec(texte)?.[1] ?? null);
  const type = genre === null ? null : new RegExp(genre, "i");
  // « Et en cuisine ? » : l'équipe écrite sur la fiche.
  const equipe = /(?<= |^)en (cuisine|salle)(?= |$)/.exec(texte)?.[1] ?? null;
  // « Combien de temps partiels » : moins de 35 h au contrat.
  const partiel = /(?<= |^)temps partiels?(?= |$)/.test(texte),
    plein = /(?<= |^)temps pleins?(?= |$)/.test(texte);
  // « Qui est au forfait jours ? » : la mesure du temps écrite au contrat (CA15-198).
  const auForfait = /(?<= |^)forfaits? (?:en )?jours?(?= |$)/.test(texte);
  // « Salariés à plus de 35 heures » : la durée écrite au contrat.
  const duree =
    /(?<= |^)(plus|moins) de (\d{1,2}(?:,\d+)?) ?(?:h|heures?)(?= |$)/.exec(texte) ??
    /(?<= |^)(a) (\d{1,2}(?:,\d+)?) heures au contrat(?= |$)/.exec(texte);
  return { genre, type, equipe, partiel, plein, auForfait, duree };
}

/** Cette fiche répond-elle au tri demandé ? */
function correspondAuCritere(
  { type, equipe, partiel, plein, auForfait, duree }: ReturnType<typeof critereDit>,
  { employee, contract: c }: Awaited<ReturnType<typeof fiches>>[number],
) {
  const dure = (h: string | null | undefined) =>
    !!h &&
    !!duree &&
    toDecimal(h)[duree[1] === "plus" ? "gt" : duree[1] === "moins" ? "lt" : "eq"](duree[2]!.replace(",", "."));
  return (
    (!duree || dure(dueWeeklyHours(c))) &&
    (!auForfait || c?.timeMeasure === "jours") &&
    (!(partiel || plein) ||
      // Un forfait en jours n'a pas d'heures par semaine : c'est un temps plein (C02-250).
      (c?.timeMeasure === "jours" ? plein : !!c?.weeklyHours && toDecimal(c.weeklyHours).lt(35) === partiel)) &&
    (!equipe || normaliser(employee.team ?? "").includes(equipe)) &&
    (!type || (c && type.test(`${c.kind} ${CONTRACT_KINDS.find((k) => k.code === c.kind)?.label ?? ""}`)))
  );
}

/** « en CDI à temps partiel en cuisine » : le tri redit dans la réponse. */
function critereEcrit({ genre, equipe, partiel, plein, auForfait, duree }: ReturnType<typeof critereDit>) {
  return `${typeof genre === "string" && /^cd[id]$/.test(genre) ? ` en ${genre.toUpperCase()}` : ""}${partiel ? " à temps partiel" : plein ? " à temps plein" : ""}${duree ? ` à ${duree[1] === "a" ? "" : `${duree[1]} de `}${duree[2]} h par semaine au contrat` : ""}${auForfait ? " au forfait en jours" : ""}${equipe ? ` en ${equipe}` : ""}`;
}

/** « Combien de salariés j'ai ? » : les fiches ouvertes, par type de contrat. */
export const effectif: Reponseur = async (d) => {
  const voulu = critereDit(d.texte);
  const { type, equipe, partiel, plein, auForfait, duree } = voulu;
  // « Combien d'extras ce mois-ci » : les fiches d'aujourd'hui ne disent pas qui était là un autre jour.
  const autrefois =
    d.periode && !(d.periode.period.from === d.today && d.periode.period.to === d.today) ? d.periode : null;
  const trie = !!(type || equipe || partiel || plein || duree || auForfait);
  const equipiers = await fiches(d);
  const sansDuree = duree
    ? equipiers.filter((x) => x.contract?.timeMeasure !== "jours" && !x.contract?.weeklyHours).length
    : 0;
  const tous = equipiers.filter((x) => correspondAuCritere(voulu, x));
  const precision = critereEcrit(voulu);
  const par = new Map<string, number>();
  for (const { contract } of tous) {
    const nom = contract
      ? (CONTRACT_KINDS.find((k) => k.code === contract.kind)?.label ?? contract.kind)
      : "Sans contrat enregistré";
    par.set(nom, (par.get(nom) ?? 0) + 1);
  }
  return blocChiffres("equipe_jour", d, null, {
    titre: "Effectif",
    texte: tous.length
      ? `${pluriel(tous.length, "personne")}${precision} dans votre équipe aujourd'hui.`
      : trie
        ? equipe || partiel || plein || duree || auForfait
          ? `Personne n'est noté${precision} dans votre équipe.`
          : "Personne dans votre équipe n'a ce type de contrat."
        : "Aucune fiche de salarié n'est ouverte.",
    chiffres: [],
    certitude: autrefois || sansDuree ? "partielle" : tous.length || trie ? "sure" : "absente",
    aSavoir: [
      ...(autrefois
        ? [`Je compte l'équipe d'aujourd'hui : je n'ai pas compté ${autrefois.dit}, où l'équipe a pu être différente.`]
        : []),
      ...(sansDuree
        ? [`${pluriel(sansDuree, "personne")} sans durée de travail au contrat : je ne peux pas les classer.`]
        : []),
    ],
    sources: ["Équipe › fiches ouvertes"],
    ...(trie && tous.length
      ? {
          tableau: {
            colonnes: ["Personne", "Contrat", "Heures"],
            nombres: [2],
            lignes: tous
              .slice(0, LIGNES)
              .map((x) => [
                nomDe(x.employee),
                x.contract ? contractKindLabel(x.contract.kind) : "Sans contrat enregistré",
                x.contract?.timeMeasure === "jours"
                  ? "Forfait en jours"
                  : x.contract?.weeklyHours
                    ? `${nombreFr(x.contract.weeklyHours)} h`
                    : "Donnée manquante",
              ]),
            ...(tous.length > LIGNES ? { reste: `${tous.length - LIGNES} autres personnes.` } : {}),
          },
        }
      : par.size
        ? {
            tableau: {
              colonnes: ["Contrat", "Personnes"],
              nombres: [1],
              lignes: [...par].sort((a, b) => b[1] - a[1]).map(([nom, n]) => [nom, String(n)]),
            },
          }
        : {}),
    liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
  });
};

/** « Quand finit le contrat de Camille ? » : sa date de fin ; sans nom, les contrats qui se terminent sur la période. */
export const finsDeContrat: Reponseur = async (d) => {
  const tous = await finsReelles(d, await fiches(d));
  const cites = nommees(
    tous.map((x) => x.employee),
    d.ecrit,
  );
  // « Le contrat de Marcel » : un nom que l'équipe ne contient pas, et non la liste des autres contrats.
  const inconnu = cites.length
    ? null
    : /(?<= |^)contrat (?:de |d )(?!(?:travail|cdd|cdi|extras?|saison\w*|apprenti\w*|stage\w*|serveu\w*|cuisini\w*|plongeu\w*|commis|chefs?|barm\w*|la|le|l|mon|ma|mes|un|une|location|bail|assurance|energie|electricite|gaz|telephone|maintenance|entretien|fournisseur\w*|employee?s?|salariee?s?|equipe|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$))([a-z]{3,})(?= |$)/.exec(
        d.texte,
      )?.[1];
  if (inconnu)
    return blocChiffres("equipe_jour", d, null, {
      titre: "Fin de contrat",
      texte: `Je ne trouve pas « ${majuscule(inconnu)} » dans votre équipe. Vérifiez le nom, ou demandez « quels contrats se terminent bientôt ? ».`,
      chiffres: [],
      certitude: "absente",
      liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
    });
  // « Se terminent en janvier » : le mois de janvier qui vient.
  const lue = d.periode && (lirePeriode(d.texte, d.today, true) ?? d.periode);
  const { from, to } = lue?.entiere ?? { from: d.today, to: addDaysIso(d.today, 365) };
  const xs = cites.length
    ? tous.filter((x) => cites.includes(x.employee))
    : tous.filter((x) => x.fin && x.fin >= from && x.fin <= to);
  const un = cites.length === 1 ? xs[0]! : null;
  const fin = un?.fin;
  const lignes = xs.sort((a, b) => (a.fin ?? "9").localeCompare(b.fin ?? "9"));
  return blocChiffres("equipe_jour", d, null, {
    titre: un ? `Fin de contrat : ${nomDe(un.employee)}` : "Contrats qui se terminent",
    texte: un
      ? !un.contract
        ? `Aucun contrat n'est enregistré pour ${nomDe(un.employee)}.`
        : fin
          ? `Le contrat de ${nomDe(un.employee)} se termine le ${frDate(fin)}.${suiteDite(un)}`
          : `Le contrat de ${nomDe(un.employee)} n'a pas de date de fin.${suiteDite(un)}`
      : cites.length
        ? "Voici les contrats de ces personnes."
        : `${xs.length ? pluriel(xs.length, "contrat se termine", "contrats se terminent") : "Aucun contrat ne se termine"} du ${frDate(from)} au ${frDate(to)}.`,
    chiffres: [],
    certitude: un && !un.contract ? "absente" : "sure",
    sources: ["Équipe › contrats"],
    ...(!un && lignes.length
      ? {
          tableau: {
            colonnes: ["Personne", "Fin du contrat"],
            lignes: lignes.slice(0, LIGNES).map((x) => [nomDe(x.employee), x.fin ? frDate(x.fin) : "Sans date de fin"]),
            ...(lignes.length > LIGNES ? { reste: `${lignes.length - LIGNES} autres personnes.` } : {}),
          },
        }
      : {}),
    liens: [
      un ? { href: `/equipe/${un.employee.id}`, label: "Ouvrir sa fiche" } : lienSite(d, "/equipe", "Voir l'équipe"),
    ],
  });
};

/** « Quel est le contrat de Yanis ? » : type, durée et dates, jamais le salaire ; `null` si personne n'est nommé. */
export async function contratDe(d: Demande): Promise<Bloc | null> {
  const tous = await fiches(d);
  const cites = nommees(
    tous.map((x) => x.employee),
    d.ecrit,
  );
  const xs = tous.filter((x) => cites.includes(x.employee));
  if (!xs.length) return null;
  const un = xs.length === 1 ? (await finsReelles(d, xs))[0]! : null;
  const duree = (c: NonNullable<(typeof xs)[number]["contract"]>) => contractDuration(c) ?? "—";
  const c = un?.contract;
  return blocChiffres("documents", d, null, {
    titre: un ? `Contrat : ${nomDe(un.employee)}` : "Contrats",
    texte: !un
      ? "Voici les contrats de ces personnes."
      : c
        ? `${contractKindLabel(c.kind)}, poste « ${c.position} »${contractDuration(c) ? `, ${minuscule(contractDuration(c)!)}` : ""}. ${un.fin ? `Du ${frDate(c.startDate)} au ${frDate(un.fin)}.` : `Depuis le ${frDate(c.startDate)}, sans date de fin.`}${suiteDite(un)}`
        : `Aucun contrat n'est enregistré pour ${nomDe(un.employee)}.`,
    chiffres: [],
    certitude: un && !c ? "absente" : "sure",
    sources: ["Équipe › contrats"],
    ...(un
      ? {}
      : {
          tableau: {
            colonnes: ["Personne", "Contrat", "Durée", "Depuis le"],
            lignes: xs
              .slice(0, LIGNES)
              .map((x) => [
                nomDe(x.employee),
                x.contract ? contractKindLabel(x.contract.kind) : "Aucun contrat",
                x.contract ? duree(x.contract) : "—",
                x.contract ? frDate(x.contract.startDate) : "—",
              ]),
          },
        }),
    aSavoir: ["Le salaire ne s'affiche pas ici."],
    liens: [
      un ? { href: `/equipe/${un.employee.id}`, label: "Ouvrir sa fiche" } : lienSite(d, "/equipe", "Voir l'équipe"),
    ],
  });
}

type Ligne = Pick<
  typeof schema.employeeContracts.$inferSelect,
  "id" | "position" | "amendsId" | "kind" | "startDate" | "endDate"
> & { motif: string | null };

/** « Combien de personnes ont démissionné ? » : les contrats terminés sur la période, par motif et sans nom. */
export const departs: Reponseur = async (d) => {
  assertPermission(d.ctx, "team.view");
  // Sans période dite : un an jusqu'à aujourd'hui, pour ne pas oublier un départ de ce mois-ci.
  const an = { from: addDaysIso(d.today, -364), to: d.today };
  const p: PeriodeLue = d.periode ?? {
    nature: "plage",
    period: an,
    entiere: an,
    enCours: false,
    dit: "les 12 derniers mois",
    parDefaut: true,
  };
  const C = schema.employeeContracts,
    E = schema.employees;
  const finis = (
    await db
      .select({
        employeeId: C.employeeId,
        id: C.id,
        position: C.position,
        amendsId: C.amendsId,
        kind: C.kind,
        startDate: C.startDate,
        endDate: C.endDate,
        motif: C.endReason,
      })
      .from(C)
      .innerJoin(E, eq(E.id, C.employeeId))
      .where(and(eq(C.organizationId, d.ctx.organizationId), inArray(E.establishmentId, d.ids)))
  ).reduce((m, c) => m.set(c.employeeId, [...(m.get(c.employeeId) ?? []), c]), new Map<string, Ligne[]>());
  // Un CDD suivi d'un CDI dès le lendemain n'est pas un départ : même règle que les sorties de la page RH (C02-251).
  const parMotif = new Map<string | null, number>();
  for (const siens of finis.values())
    for (const jour of movesBetween(siens, p.period.from, p.period.to).exits) {
      const motif = siens.findLast((c) => c.endDate === jour)?.motif ?? null;
      // Un avenant ou une mutation dans le groupe ferme un contrat, pas l'emploi de la personne.
      if (motif === "avenant" || motif === "mutation_groupe") continue;
      parMotif.set(motif, (parMotif.get(motif) ?? 0) + 1);
    }
  const fins = [...parMotif].map(([motif, n]) => ({ motif, n }));
  const total = fins.reduce((n, x) => n + x.n, 0);
  // Dans une petite équipe, « Licenciement : 1 » désigne une personne : le motif suit le même droit que sa fiche (C13-047).
  if (!seesCivilStatus(d.ctx))
    return blocChiffres("equipe_jour", d, p, {
      titre: "Départs de l'équipe",
      texte: total
        ? `${pluriel(total, "contrat terminé", "contrats terminés")}. Les motifs sont réservés à ceux qui gèrent les dossiers de l'équipe.`
        : "Aucun contrat ne s'est terminé sur cette période.",
      chiffres: [],
      certitude: "sure",
      sources: ["Équipe › contrats"],
      liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
    });
  const demissions = fins.find((x) => x.motif === "demission")?.n ?? 0;
  const sans = fins.filter((x) => !x.motif).reduce((n, x) => n + x.n, 0);
  const vise = /demission/.test(d.texte);
  return blocChiffres("equipe_jour", d, p, {
    titre: vise ? "Démissions" : "Départs de l'équipe",
    texte: vise
      ? `${demissions ? pluriel(demissions, "démission notée", "démissions notées") : "Aucune démission notée"}${total ? `, sur ${pluriel(total, "contrat terminé", "contrats terminés")}` : ""}${sans ? `, dont ${sans} sans motif noté` : ""}.`
      : total
        ? `${pluriel(total, "contrat terminé", "contrats terminés")}${demissions ? `, dont ${pluriel(demissions, "démission")}` : ""}${sans ? `${demissions ? " et" : ", dont"} ${sans} sans motif noté` : ""}.`
        : "Aucun contrat ne s'est terminé sur cette période.",
    chiffres: [],
    certitude: sans ? "partielle" : "sure",
    sources: ["Équipe › contrats"],
    ...(total
      ? {
          tableau: {
            colonnes: ["Motif", "Contrats"],
            nombres: [1],
            lignes: fins
              .sort((a, b) => b.n - a.n)
              .map((x) => [
                END_REASONS.find((r) => r.code === x.motif)?.label ?? x.motif ?? "Motif non noté",
                String(x.n),
              ]),
          },
        }
      : {}),
    aSavoir: [
      "Je compte les fins de contrat notées dans les fiches de l'équipe, sauf quand un nouveau contrat a suivi dès le lendemain.",
    ],
    liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
  });
};

/** « Quels papiers manquent pour Yanis ? » : ils se lisent dans sa fiche. `null` si personne n'est nommé. */
export async function papiersDe(d: Demande): Promise<Bloc | null> {
  if (!hasPermission(d.ctx, "team.view")) return null;
  const xs = nommees(
    (await fiches(d)).map((x) => x.employee),
    d.ecrit,
  );
  if (!xs.length) return null;
  return blocChiffres("documents", d, null, {
    titre: `Papiers : ${xs.map(nomDe).join(", ")}`,
    texte: `Je ne vérifie pas ici les papiers d'une seule personne : ${xs.length > 1 ? "leurs fiches montrent" : "sa fiche montre"} ceux qui sont déposés et ceux qui manquent.`,
    chiffres: [],
    certitude: "absente",
    liens: xs.slice(0, 3).map((e) => ({ href: `/equipe/${e.id}`, label: `Ouvrir la fiche de ${nomDe(e)}` })),
  });
}

/** « Quand finit l'essai de Lina ? » : la date écrite dans son contrat. `null` si personne n'est nommé. */
export async function essaiDe(d: Demande): Promise<Bloc | null> {
  if (!hasPermission(d.ctx, "team.view")) return null;
  const tous = await fiches(d);
  const cites = nommees(
    tous.map((x) => x.employee),
    d.ecrit,
  );
  const xs = tous.filter((x) => cites.includes(x.employee)).slice(0, LIGNES);
  if (!xs.length) return null;
  // La vraie fin : celle du contrat d'origine, repoussée si le renouvellement est signé.
  const tousContrats = await db
    .select()
    .from(schema.employeeContracts)
    .where(
      and(
        eq(schema.employeeContracts.organizationId, d.ctx.organizationId),
        inArray(
          schema.employeeContracts.employeeId,
          xs.map((x) => x.employee.id),
        ),
      ),
    );
  const origine = (id: string | undefined) => {
    let c = tousContrats.find((x) => x.id === id);
    for (let n = 0; n < 50 && c?.amendsId; n++)
      c = tousContrats.find((x) => x.id === c!.amendsId) ?? { ...c, amendsId: null };
    return c;
  };
  const renouveles = await renewedTrialEnds(d.ctx.organizationId, tousContrats);
  const finDe = (c: (typeof xs)[number]["contract"]) => {
    const o = origine(c?.id);
    return (o && (renouveles.get(o.id) ?? o.trialEndDate)) ?? c?.trialEndDate ?? null;
  };
  const dire = async ({ employee: e, contract: c }: (typeof xs)[number]) => {
    if (!c) return `Aucun contrat n'est enregistré pour ${nomDe(e)}.`;
    const fin = finDe(c);
    if (!fin) return `Aucune période d'essai n'est notée dans le contrat de ${nomDe(e)}.`;
    const renouvelee = renouveles.has(origine(c.id)?.id ?? "") ? " renouvelée" : "";
    // Ses absences repoussent la fin d'essai d'autant (C02-239).
    const { longer } = await trialExtension(d.ctx.organizationId, origine(c.id) ?? c, fin, d.today);
    if (longer)
      return `La période d'essai${renouvelee} de ${nomDe(e)}, prévue jusqu'au ${frDate(fin)}, est ${extensionText(longer)}.`;
    return `La période d'essai${renouvelee} de ${nomDe(e)} ${fin < d.today ? "s'est terminée" : "se termine"} le ${frDate(fin)}.`;
  };
  return blocChiffres("equipe_jour", d, null, {
    titre: "Période d'essai",
    texte: (await Promise.all(xs.map(dire))).join(" "),
    chiffres: [],
    certitude: xs.every((x) => finDe(x.contract)) ? "sure" : "absente",
    sources: ["Équipe › contrats"],
    liens: [
      xs.length === 1
        ? { href: `/equipe/${xs[0]!.employee.id}`, label: "Ouvrir sa fiche" }
        : lienSite(d, "/equipe", "Voir l'équipe"),
    ],
  });
}

/** Fins de contrat, périodes d'essai et titres de séjour : les mêmes alertes que la page RH. `null` sans le droit. */
export async function echeancesRh(d: Demande): Promise<Bloc | null> {
  if (!hasPermission(d.ctx, "team.view")) return null;
  const sites = d.sites.slice(0, SITES_MAX);
  const items = (await Promise.all(sites.map((s) => rhWatch(d.ctx, s.id, d.today)))).flatMap((r) => r.items);
  const sejour = /sejour|autorisation de travail/.test(d.texte),
    essai = /essai/.test(d.texte),
    signature = /sign/.test(d.texte),
    visite = /visites? medicales?|medecine du travail/.test(d.texte);
  const cles = sejour
    ? /^(?:sejour|autorisation)-/
    : essai
      ? /^(?:rupture-)?essai-/
      : signature
        ? /^signatures$/
        : visite
          ? /^visites/
          : /^(?:cdd|(?:rupture-)?essai)-/;
  const xs = items.filter((x) => cles.test(x.key)).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));
  const cache = (sejour || visite) && !hasPermission(d.ctx, "team.sensitive");
  return blocChiffres("equipe_jour", d, null, {
    titre: sejour
      ? "Titres de séjour à renouveler"
      : essai
        ? "Périodes d'essai"
        : signature
          ? "Documents à signer"
          : visite
            ? "Visites médicales"
            : "Contrats de l'équipe",
    texte: cache
      ? `Votre compte ne peut pas voir les ${visite ? "visites médicales" : "titres de séjour"}.`
      : xs.length
        ? signature
          ? "Des documents de l'équipe attendent une signature."
          : visite
            ? "Des visites médicales sont à organiser."
            : `${pluriel(xs.length, "échéance proche", "échéances proches")} dans l'équipe.`
        : signature
          ? "Aucun document envoyé n'attend une signature."
          : visite
            ? "Aucune visite médicale en retard ni à prévoir dans les 30 jours."
            : "Aucune échéance proche dans l'équipe.",
    chiffres: [],
    certitude: cache ? "absente" : "sure",
    sources: ["RH › à surveiller"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Échéance", "Date", "Détail"],
            lignes: xs.slice(0, LIGNES).map((x) => [x.title, x.date ? frDate(x.date) : "—", x.detail]),
          },
        }
      : {}),
    aSavoir: sejour
      ? ["Compté : les titres qui arrivent à échéance dans les 60 jours ou déjà échus, s'ils sont notés dans la fiche."]
      : [],
    liens: [lienSite(d, "/rh", "Ouvrir RH")],
  });
}

const LISTE = 8;
/** « Lou, Alex et 3 autres ». */
const enListe = (noms: string[]) =>
  `${noms.slice(0, LISTE).join(", ")}${noms.length > LISTE ? ` et ${pluriel(noms.length - LISTE, "autre")}` : ""}`;

/** « Qui a pris le plus de congés cette année ? », « qui n'a pas pris de vacances ? » : jours de congé payé déjà passés. */
export async function congesPris(d: Demande): Promise<Bloc> {
  const p = d.periode ?? lirePeriode("cette annee", d.today)!;
  const base = { titre: "Congés payés pris", chiffres: [], liens: [lienSite(d, "/rh/conges", "Voir les congés")] };
  if (!seesAbsenceReason(d.ctx))
    return blocChiffres("absences", d, p, {
      ...base,
      texte: "Votre compte ne voit pas le motif des absences : c'est une donnée personnelle.",
      certitude: "absente",
    });
  const du = { from: p.entiere.from, to: p.entiere.to < d.today ? p.entiere.to : d.today };
  // Jours décomptés du solde, comme RH › Congés : une semaine posée en entier en décompte 6, pas 7 (C02-255).
  const pris = new Map<string, D>();
  for (const s of d.ids.slice(0, SITES_MAX))
    for (const l of (await absencesOfPeriod(d.ctx, s, du)).lines)
      pris.set(l.id, toDecimal(l.cpCounted).plus(pris.get(l.id) ?? 0));
  // « Quels serveurs n'ont pas pris de congés ? » : ce poste seulement.
  const poste = posteNomme(d.texte);
  const tous = (await fiches(d))
    .filter((x) => !poste || estCePoste(poste, normaliser(x.contract?.position ?? "")))
    .map((x) => ({ nom: nomDe(x.employee), n: toDecimal(pris.get(x.employee.id) ?? 0) }))
    .sort((a, b) => b.n.comparedTo(a.n) || a.nom.localeCompare(b.nom, "fr"));
  const jours = (x: (typeof tous)[number]) => `${nombreFr(x.n.toFixed())} j`;
  const avec = tous.filter((x) => x.n.gt(0)),
    sans = tous.filter((x) => x.n.isZero());
  const aucun = /(?<= |^)(?:pas|jamais|personne|moins)(?= |$)/.test(d.texte);
  return blocChiffres(
    "absences",
    d,
    { ...p, period: du, enCours: false, parDefaut: false },
    {
      ...base,
      texte: !tous.length
        ? poste
          ? `Personne n'a le poste « ${poste} » dans les contrats de l'équipe.`
          : "Aucune fiche de salarié dans l'équipe."
        : aucun
          ? sans.length
            ? `${pluriel(sans.length, "personne n'a", "personnes n'ont")} aucun congé payé noté sur cette période : ${enListe(sans.map((x) => x.nom))}.`
            : `Tout le monde a pris des congés payés. Le moins : ${avec.at(-1)!.nom}, ${jours(avec.at(-1)!)}.`
          : avec.length
            ? `${/(?<= |^)(?:combien|nombre|total)(?= |$)/.test(d.texte) ? `En tout : ${nombreFr(avec.reduce((t, x) => t.plus(x.n), toDecimal("0")).toFixed())} j. ` : ""}Le plus : ${avec[0]!.nom}, ${jours(avec[0]!)} de congé payé.`
            : "Aucun congé payé n'est noté sur cette période.",
      certitude: tous.length ? "sure" : "absente",
      sources: ["RH › absences"],
      ...(avec.length
        ? {
            tableau: {
              colonnes: ["Personne", "Congés payés pris"],
              nombres: [1],
              lignes: tous.slice(0, LIGNES).map((x) => [x.nom, jours(x)]),
              ...(tous.length > LIGNES ? { reste: `${tous.length - LIGNES} autres personnes.` } : {}),
            },
          }
        : {}),
      aSavoir: [
        "Compté : les congés payés notés dans ALTAIR jusqu'à aujourd'hui et décomptés du solde, pour l'équipe actuelle.",
      ],
    },
  );
}

/** « Combien de jours de congés reste-t-il à Camille ? » */
export const soldeConges: Reponseur = async (d) => {
  const tous = (await fiches(d)).map((x) => x.employee);
  const cites = nommees(tous, d.ecrit);
  const qui = cites.length ? cites : tous;
  const soldes = await leaveBalancesFor(
    d.ctx,
    qui.map((e) => e.id),
  );
  const lignes = qui.flatMap((e) => {
    const r = soldes.get(e.id);
    return r?.cp.eligible ? [{ e, cp: r.cp }] : [];
  });
  // « Qui a le plus de congés à prendre ? » : cette personne d'abord, et la liste dans cet ordre.
  const rang = /(?<= |^)le (plus|moins)(?= |$)/.exec(d.ecrit)?.[1];
  if (rang)
    lignes.sort((a, b) => toDecimal(b.cp.total).comparedTo(toDecimal(a.cp.total)) * (rang === "moins" ? -1 : 1));
  const un = lignes.length === 1 ? lignes[0]! : null;
  // « Qui n'a pas encore posé de vacances ? » : les noms d'abord.
  const sansPose = /(?<= |^)pas (?:encore )?pose(?= |$)/.test(d.texte)
    ? lignes.filter((x) => toDecimal(x.cp.upcoming).isZero()).map((x) => nomDe(x.e))
    : null;
  return blocChiffres("absences", d, null, {
    titre: "Congés payés restants",
    texte: un
      ? `${nomDe(un.e)} : ${nombreFr(un.cp.total)} jours ${un.cp.unit} restants${un.cp.upcoming === "0.00" ? "" : `, dont ${nombreFr(un.cp.upcoming)} déjà posés`}.`
      : lignes.length && sansPose
        ? sansPose.length
          ? `${pluriel(sansPose.length, "personne n'a", "personnes n'ont")} aucun congé payé posé à venir : ${enListe(sansPose)}.`
          : "Tout le monde a des congés payés posés."
        : lignes.length
          ? `${rang ? `Le ${rang} : ${enListe(lignes.filter((x) => toDecimal(x.cp.total).eq(toDecimal(lignes[0]!.cp.total))).map((x) => nomDe(x.e)))}, ${nombreFr(lignes[0]!.cp.total)} jours. ` : ""}Solde de ${pluriel(lignes.length, "personne")}.`
          : "Aucun compteur de congés payés pour cette question.",
    chiffres: [],
    certitude: lignes.length ? "sure" : "absente",
    sources: ["RH › compteurs de congés"],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Personne", "Restants", "Déjà posés"],
            nombres: [1, 2],
            lignes: lignes
              .slice(0, LIGNES)
              .map(({ e, cp }) => [nomDe(e), `${nombreFr(cp.total)} j`, `${nombreFr(cp.upcoming)} j`]),
            ...(lignes.length > LIGNES ? { reste: `${lignes.length - LIGNES} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: lignes.length ? ["Compteurs tenus dans ALTAIR : le bulletin de paie fait foi."] : [],
    liens: [lienSite(d, "/rh/conges", "Voir les congés")],
  });
};

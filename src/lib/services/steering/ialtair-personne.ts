/**
 * Réponses d'IA.LTAIR sur une personne nommée (audit 360°, C15-084) : a-t-elle pointé, ses jours de repos, qui peut la remplacer,
 * et le coût moyen d'un salarié. Lecture seule ; rien n'est déplacé dans le planning.
 */
import { and, between, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { assertPermission } from "@/lib/auth/permissions";
import { Money, formatEUR, toDecimal } from "@/lib/finance";
import { fmtTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { demandeProductivite, momentDemande } from "@/lib/ialtair/precision";
import { travailleAu } from "@/lib/ialtair/regles";
import { lirePeriode, nomJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { chiffre, heures, valeur, type Bloc } from "@/lib/ialtair/reponse";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import { workRegime } from "@/lib/team/heures-legales";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { suggestReplacements } from "@/lib/services/team/planning-remplacant";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { SITES_MAX, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { joursTravailles } from "@/lib/services/steering/ialtair-presence-repos";
import { nomDe, nommees } from "@/lib/services/steering/ialtair-presence-commun";

const frDate = (d: string) => d.split("-").reverse().join("/");
const jourDit = (j: string) => `${nomJour(j)} ${frDate(j)}`;
const S = schema.shifts,
  E = schema.clockEvents;

/** L'équipe des établissements lus, et les personnes nommées dans la question. */
async function citees(d: Demande) {
  const ids = d.ids.slice(0, SITES_MAX);
  const equipe = (await listEmployees(d.ctx, ids)).map((x) => x.employee);
  return { ids, cites: nommees(equipe, d.ecrit) };
}
const entiere = (d: Demande, defaut: string): PeriodeLue => {
  const lue = d.periode ?? { ...lirePeriode(defaut, d.today, true)!, parDefaut: true };
  return { ...lue, period: lue.entiere, enCours: false };
};
const horaires = (d: Demande, ids: string[], qui: string[], from: string, to: string) =>
  db
    .select()
    .from(S)
    .where(
      and(
        eq(S.organizationId, d.ctx.organizationId),
        inArray(S.establishmentId, ids),
        inArray(S.employeeId, qui),
        between(S.date, from, to),
        eq(S.noShow, false),
        expectedShift(),
      ),
    )
    .orderBy(S.date, S.startTime);

/** Règle visée par la question, avec les codes des alertes du planning. */
const REGLES_DITES: readonly (readonly [RegExp, RegExp, string])[] = [
  [/48/, /48 h/, "plus de 48 h dans la semaine"],
  [/11 ?h|quotidien/, /11 h/, "moins de 11 h de repos entre deux journées"],
  [/jours? de repos/, /repos dans la semaine|repos de la semaine/i, "repos de la semaine trop court"],
  [/pauses?/, /pause/i, "une pause trop courte"],
  [/mineurs?/, /mineur|18 ans|16 ans/i, "un salarié mineur"],
];

/** « Quelqu'un dépasse 48 heures ? » : les alertes que le planning calcule déjà pour la semaine. */
export async function alertesPlanning(d: Demande): Promise<Bloc> {
  const semaine = weekOf((d.periode ?? lirePeriode("cette semaine", d.today)!).entiere.from);
  const p: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "la semaine",
    parDefaut: d.periode === null,
  };
  const sites = d.sites.slice(0, SITES_MAX);
  const vues = await Promise.all(sites.map(async (s) => ({ s, w: await getWeek(d.ctx, s.id, semaine.from) })));
  const visee = REGLES_DITES.find(([mot]) => mot.test(d.texte));
  const toutes = vues.flatMap(({ s, w }) => {
    const noms = new Map(w.rows.map((r) => [r.employee.id, `${r.employee.firstName} ${r.employee.lastName}`.trim()]));
    return w.alerts.map((a) => ({ s, nom: noms.get(a.employeeId) ?? "", a }));
  });
  const xs = visee ? toutes.filter((x) => visee[1].test(x.a.message)) : toutes;
  const gens = new Set(xs.map((x) => x.a.employeeId)).size;
  const horairesPoses = vues.some(({ w }) => w.shiftCount > 0);
  return blocChiffres("equipe_jour", d, p, {
    titre: "Alertes du planning",
    texte: !horairesPoses
      ? "Aucun horaire n'est posé cette semaine-là : il n'y a rien à contrôler."
      : xs.length
        ? `${pluriel(xs.length, "alerte")}${visee ? ` (${visee[2]})` : ""} pour ${pluriel(gens, "personne")}.`
        : `Aucune alerte${visee ? ` (${visee[2]})` : ""} dans le planning de cette semaine.`,
    points:
      !xs.length && toutes.length
        ? [`${pluriel(toutes.length, "autre alerte est", "autres alertes sont")} dans le planning.`]
        : [],
    chiffres: [],
    certitude: horairesPoses ? "sure" : "absente",
    sources: ["Planning › contrôle des règles"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Personne", "Alerte"],
            lignes: xs.slice(0, 20).map((x) => [sites.length > 1 ? `${x.s.name} : ${x.nom}` : x.nom, x.a.message]),
            ...(xs.length > 20 ? { reste: `${xs.length - 20} autres alertes.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Contrôle des horaires prévus, et non des pointages."],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

/** « Qui a encore des heures à faire cette semaine ? » : heures prévues au planning, face aux heures dues par le contrat. */
export async function heuresPrevuesEtContrat(d: Demande): Promise<Bloc> {
  const semaine = weekOf((d.periode ?? lirePeriode("cette semaine", d.today)!).entiere.from);
  const p: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "la semaine",
    parDefaut: d.periode === null,
  };
  const vues = await Promise.all(d.sites.slice(0, SITES_MAX).map((s) => getWeek(d.ctx, s.id, semaine.from)));
  // Une personne prêtée a des horaires dans deux adresses : ses heures s'ajoutent, son contrat ne compte qu'une fois.
  const gens = new Map<string, { nom: string; minutes: number; dues: number | null }>();
  for (const r of vues.flatMap((w) => w.rows)) {
    if (workRegime(r.contract) !== "heures") continue;
    const deja = gens.get(r.employee.id);
    gens.set(r.employee.id, {
      nom: `${r.employee.firstName} ${r.employee.lastName}`.trim(),
      minutes: (deja?.minutes ?? 0) + r.minutes,
      dues: deja?.dues ?? r.dueMinutes,
    });
  }
  const tous = [...gens.values()];
  const connus = tous.flatMap((g) => (g.dues === null ? [] : [{ ...g, ecart: g.minutes - g.dues }]));
  const manque = connus.filter((g) => g.ecart < 0).sort((a, b) => a.ecart - b.ecart);
  const plus = connus.filter((g) => g.ecart > 0).length;
  const poses = vues.some((w) => w.shiftCount > 0);
  const sansContrat = tous.length - connus.length;
  return blocChiffres("equipe_jour", d, p, {
    titre: "Heures prévues et contrat",
    texte: !poses
      ? "Aucun horaire n'est posé cette semaine-là : tout le monde a encore ses heures à faire."
      : !connus.length
        ? "Je ne peux pas comparer : aucun contrat n'indique d'heures par semaine."
        : manque.length
          ? `${pluriel(manque.length, "personne a moins d'heures prévues que son contrat", "personnes ont moins d'heures prévues que leur contrat")}. Le plus grand écart : ${manque[0]!.nom}, il manque ${heures(-manque[0]!.ecart)}.`
          : "Personne n'a moins d'heures prévues que son contrat.",
    points:
      poses && plus ? [`${pluriel(plus, "personne dépasse", "personnes dépassent")} les heures de leur contrat.`] : [],
    chiffres: [],
    certitude: !poses || !connus.length ? "absente" : sansContrat ? "partielle" : "sure",
    sources: ["Planning, contrats et absences"],
    ...(poses && connus.length
      ? {
          tableau: {
            colonnes: ["Personne", "Prévu", "Au contrat", "Écart"],
            nombres: [1, 2, 3],
            lignes: connus
              .toSorted((a, b) => a.ecart - b.ecart)
              .slice(0, 40)
              .map((g) => [
                g.nom,
                heures(g.minutes),
                heures(g.dues!),
                g.ecart === 0 ? "0 h" : `${g.ecart < 0 ? "−" : "+"}${heures(Math.abs(g.ecart))}`,
              ]),
            ...(connus.length > 40 ? { reste: `${connus.length - 40} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Heures du contrat, moins les congés et les arrêts notés cette semaine. Je compte les horaires prévus, et non les pointages.",
      ...(sansContrat ? [`${pluriel(sansContrat, "personne")} sans heures connues au contrat : non comparée.`] : []),
    ],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

/**
 * « Combien de CA par heure travaillée ? » : ventes ÷ heures, sur les seuls jours où les deux sont connus. Un mois de ventes
 * divisé par une semaine d'heures donnerait un chiffre trop beau.
 */
export async function productivite(d: Demande): Promise<Bloc> {
  assertPermission(d.ctx, "clock.view");
  assertPermission(d.ctx, "sales.view");
  const parPersonne = demandeProductivite(d.texte) === "personne";
  const p = d.periode ?? { ...lirePeriode("ce mois", d.today)!, parDefaut: true };
  const ids = d.ids.slice(0, SITES_MAX);
  const equipe = (await listEmployees(d.ctx, ids, { status: "tous" })).map((x) => x.employee);
  const [v, joursDe] = await Promise.all([
    ventes({ ...d, ids }, p.period),
    joursTravailles(d, equipe, p.period.from, p.period.to),
  ]);
  const parJour = new Map<string, number>();
  const gens = new Set<string>();
  for (const e of equipe)
    for (const j of joursDe(e.id)) {
      if (!v.parJour.has(j.date)) continue;
      parJour.set(j.date, (parJour.get(j.date) ?? 0) + j.minutes);
      gens.add(e.id);
    }
  const jours = [...parJour.keys()];
  const minutes = [...parJour.values()].reduce((n, m) => n + m, 0);
  const ca = Money.sum(jours.map((j) => v.parJour.get(j)!));
  const connu = minutes > 0;
  const f = chiffre({
    key: parPersonne ? "ialtair.ca_par_personne" : "ialtair.ca_par_heure",
    label: parPersonne ? "CA HT par personne" : "CA HT par heure travaillée",
    value: !connu
      ? null
      : parPersonne
        ? ca.div(gens.size).round().toFixed()
        : ca.mul(60).div(minutes).round().toFixed(),
    unit: "EUR",
    formula: parPersonne ? "CA HT ÷ personnes ayant travaillé" : "CA HT ÷ heures travaillées, les mêmes jours",
    sources: ["Ventes importées dans ALTAIR", "Heures validées, sinon pointages, sinon planning"],
    period: p.period,
    isDemo: d.isDemo,
    reliability: "medium",
  });
  const mille = /pour (?:faire )?(\d+)/.exec(d.texte)?.[1];
  const besoin =
    connu && mille && !ca.isZero()
      ? toDecimal(mille).times(minutes).div(ca.amount).toDecimalPlaces(0).toNumber()
      : null;
  return blocChiffres(
    "personnel",
    d,
    { ...p, enCours: false },
    {
      titre: parPersonne ? "Ventes par personne" : "Ventes par heure travaillée",
      texte: !connu
        ? "Je ne peux pas le calculer : aucun jour de cette période n'a à la fois des ventes et des heures."
        : `${besoin === null ? "" : `Il faut environ ${heures(besoin)} de travail pour ${formatEUR(Money.of(mille!))} de ventes. `}${valeur(f)} HT ${parPersonne ? "par personne" : "par heure de travail"} : ${formatEUR(ca)} HT pour ${parPersonne ? pluriel(gens.size, "personne") : heures(minutes)}.`,
      chiffres: connu ? [{ figure: f }] : [],
      certitude: connu ? "partielle" : "absente",
      aSavoir: connu
        ? [
            `Calculé sur ${pluriel(jours.length, "jour")} où les ventes et les heures sont connues, sur ${v.parJour.size}.`,
          ]
        : [],
      liens: [lienSite(d, "/finance/masse-salariale", "Voir la masse salariale")],
    },
  );
}

/** « Est-ce que Yanis a pointé ce matin ? » ; `null` si la question ne nomme personne. */
export async function pointagesDe(d: Demande): Promise<Bloc | null> {
  assertPermission(d.ctx, "clock.manage");
  const { ids, cites } = await citees(d);
  if (!cites.length) return null;
  const p = entiere(d, "aujourd hui");
  const to = p.entiere.to < d.today ? p.entiere.to : d.today;
  const rows = await db
    .select({ employeeId: E.employeeId, day: E.day, kind: E.kind, at: E.at })
    .from(E)
    .where(
      and(
        eq(E.organizationId, d.ctx.organizationId),
        inArray(E.establishmentId, ids),
        inArray(
          E.employeeId,
          cites.map((e) => e.id),
        ),
        between(E.day, p.entiere.from, to),
        inArray(E.kind, ["in", "out"]),
        ne(E.status, "annule"),
      ),
    )
    .orderBy(E.at);
  const noms = cites.map(nomDe).join(", ");
  const nom = (id: string) => nomDe(cites.find((e) => e.id === id)!);
  const premier = rows.find((r) => r.kind === "in") ?? rows[0];
  const seul = p.entiere.from === p.entiere.to;
  return blocChiffres("retards", d, p, {
    titre: `Pointages : ${noms}`,
    texte: premier
      ? seul && cites.length === 1
        ? `Oui, ${noms} a pointé ${premier.kind === "in" ? "son arrivée" : "son départ"} à ${fmtTime(premier.at)}.`
        : `${pluriel(rows.length, "pointage")} pour ${noms}.`
      : `Aucun pointage de ${noms} sur cette période.`,
    chiffres: [],
    certitude: "sure",
    sources: ["Pointeuse"],
    ...(rows.length > 1
      ? {
          tableau: {
            colonnes: ["Personne", "Jour", "Pointage", "Heure"],
            lignes: rows
              .slice(0, 40)
              .map((r) => [nom(r.employeeId), frDate(r.day), r.kind === "in" ? "Arrivée" : "Départ", fmtTime(r.at)]),
            ...(rows.length > 40 ? { reste: `${rows.length - 40} autres pointages.` } : {}),
          },
        }
      : {}),
    aSavoir: premier ? [] : ["Un oubli de pointage n'est pas forcément une absence."],
    liens: [lienSite(d, "/pointeuse/emargement", "Voir l'émargement")],
  });
}

/** « Combien de jours de repos a Lou cette semaine ? » : les jours sans horaire au planning ; `null` sans personne nommée. */
export async function reposDe(d: Demande): Promise<Bloc | null> {
  const { ids, cites } = await citees(d);
  if (!cites.length) return null;
  const p = entiere(d, "cette semaine");
  const jours: string[] = [];
  for (let j = p.entiere.from; j <= p.entiere.to && jours.length < 31; j = addDaysIso(j, 1)) jours.push(j);
  const rows = await horaires(
    d,
    ids,
    cites.map((e) => e.id),
    p.entiere.from,
    jours.at(-1)!,
  );
  const lignes = cites.map((e) => {
    const pris = new Set(rows.filter((r) => r.employeeId === e.id).map((r) => r.date));
    return { nom: nomDe(e), prevu: pris.size > 0, libres: jours.filter((j) => !pris.has(j)) };
  });
  const une = lignes[0]!;
  const sansPlanning = lignes.filter((l) => !l.prevu);
  return blocChiffres("absences", d, p, {
    titre: `Repos : ${lignes.map((l) => l.nom).join(", ")}`,
    texte: sansPlanning.length
      ? `Aucun horaire n'est posé pour ${sansPlanning.map((l) => l.nom).join(", ")} : je ne peux pas compter les jours de repos.`
      : lignes
          .map((l) => `${l.nom} : ${l.libres.length ? pluriel(l.libres.length, "jour") : "aucun jour"} sans horaire.`)
          .join(" "),
    points: !sansPlanning.length && lignes.length === 1 && une.libres.length <= 7 ? une.libres.map(jourDit) : [],
    chiffres: [],
    certitude: sansPlanning.length ? "absente" : "sure",
    sources: ["Planning"],
    aSavoir: ["Un jour de congé ou d'absence sans horaire est compté aussi."],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

const AVIS = { ok: "Aucune alerte", warning: "À vérifier", danger: "Déconseillé" } as const;
/** « Qui peut remplacer Camille demain ? » : la proposition du planning, sans rien déplacer. */
export async function remplacant(d: Demande): Promise<Bloc> {
  const { ids, cites } = await citees(d);
  const p = entiere(d, "aujourd hui");
  const base = {
    titre: "Trouver un remplaçant",
    chiffres: [],
    liens: [lienSite(d, "/planning", "Ouvrir le planning")],
  };
  if (cites.length !== 1)
    return blocChiffres("equipe_jour", d, null, {
      ...base,
      texte: cites.length
        ? "Dites-moi une seule personne à la fois, avec le jour."
        : "Dites-moi qui remplacer et quel jour, par exemple « Qui peut remplacer Camille samedi ? », avec un prénom de votre équipe.",
      certitude: "absente",
    });
  const qui = cites[0]!;
  // « Samedi soir » : le service demandé, et non celui du midi.
  const moment = momentDemande(d.texte);
  const siens = (await horaires(d, ids, [qui.id], p.entiere.from, p.entiere.to)).filter(
    (x) => !moment || travailleAu(moment, x.startTime, x.endTime),
  );
  // « Qui peut la remplacer cette semaine ? » : le prochain horaire, et non celui de lundi, déjà fait.
  const restants = siens.filter((x) => x.date >= d.today);
  const [shift, ...autres] = restants.length ? restants : siens;
  const tous = shift ? [] : (await listEmployees(d.ctx, ids)).map((x) => x.employee.id);
  if (!shift && !(await horaires(d, ids, tous, p.entiere.from, p.entiere.to)).length)
    return blocChiffres("equipe_jour", d, p, {
      ...base,
      texte: `Aucun horaire n'est encore posé au planning sur cette période, pour personne : je ne peux pas dire qui remplacera ${nomDe(qui)}.`,
      certitude: "absente",
      sources: ["Planning"],
    });
  if (!shift)
    return blocChiffres("equipe_jour", d, p, {
      ...base,
      texte: `${nomDe(qui)} n'a aucun horaire prévu${moment ? ` (${moment})` : ""} sur cette période : il n'y a rien à remplacer.`,
      certitude: "sure",
      sources: ["Planning"],
    });
  const { suggestions } = await suggestReplacements(d.ctx, shift.id);
  const bonnes = suggestions.filter((s) => s.level === "ok");
  return blocChiffres("equipe_jour", d, p, {
    ...base,
    titre: `Remplacer ${nomDe(qui)}`,
    texte: `Le ${jourDit(shift.date)}, de ${shift.startTime.slice(0, 5)} à ${shift.endTime.slice(0, 5)} : ${
      bonnes.length
        ? `${bonnes[0]!.name} est le choix le plus simple, sans alerte au planning.`
        : suggestions.length
          ? `personne n'est libre sans alerte. Le moins risqué : ${suggestions[0]!.name}.`
          : "personne d'autre n'est sous contrat ou présent ce jour-là."
    }`,
    certitude: suggestions.length ? "partielle" : "sure",
    sources: ["Planning, contrats, absences et disponibilités"],
    ...(suggestions.length
      ? {
          tableau: {
            colonnes: ["Personne", "Équipe", "Déjà prévu dans la semaine", "Avis"],
            nombres: [2],
            lignes: suggestions.map((s) => [
              s.loanFrom ? `${s.name} (${s.loanFrom})` : s.name,
              s.team,
              heures(s.weekMinutes),
              AVIS[s.level],
            ]),
          },
        }
      : {}),
    aSavoir: [
      "Demandez-lui avant : je n'ai prévenu personne et je n'ai rien changé au planning.",
      ...(autres.length
        ? [
            `${pluriel(autres.length, "autre horaire", "autres horaires")} de ${nomDe(qui)} sur la période : demandez-moi jour par jour.`,
          ]
        : []),
    ],
  });
}

/** « Combien me coûte un salarié en moyenne ? » : le coût du personnel, divisé par les personnes qui ont travaillé. */
export async function coutMoyen(d: Demande): Promise<Bloc> {
  // Un mois commencé donnerait un coût trop bas : sans période écrite, le dernier mois entier.
  const mois = monthOf(addDaysIso(`${d.today.slice(0, 7)}-01`, -1));
  // « Par mois » n'est pas « ce mois-ci » : il se lit aussi sur le dernier mois entier.
  const parMois = /(?<= |^)(?:par mois|mensuel\w*)(?= |$)/.test(d.texte) && d.periode?.enCours;
  const p: PeriodeLue =
    d.periode && !parMois
      ? { ...d.periode, enCours: false }
      : { nature: "mois", period: mois, entiere: mois, enCours: false, dit: "le dernier mois entier", parDefaut: true };
  const ids = d.ids.slice(0, SITES_MAX);
  const equipe = (await listEmployees(d.ctx, ids, { status: "tous" })).map((x) => x.employee);
  const [r, joursDe] = await Promise.all([
    getOperatingResult(d.ctx, ids, p.period),
    joursTravailles(d, equipe, p.period.from, p.period.to),
  ]);
  const presents = equipe.filter((e) => joursDe(e.id).length > 0).length;
  const cout = r.payrollChargesHt;
  const connu = cout.value !== null && presents > 0;
  const f = chiffre({
    key: "ialtair.cout_moyen_salarie",
    label: "Coût moyen par personne",
    value: connu ? Money.of(cout.value!).div(presents).round().toFixed() : null,
    unit: "EUR",
    formula: "Coût du personnel, charges comprises ÷ personnes ayant travaillé",
    sources: cout.sources,
    period: p.period,
    isDemo: d.isDemo,
    reliability: "medium",
  });
  return blocChiffres("personnel", d, p, {
    titre: "Coût moyen d'un salarié",
    texte: connu
      ? `Une personne vous coûte ${valeur(f)} en moyenne, charges comprises : ${valeur(cout)} pour ${pluriel(presents, "personne")}.`
      : "Je ne peux pas le calculer : il manque le coût du personnel ou les heures de la période. Avec un salaire, je peux : écrivez par exemple « Combien coûte un salarié à 2 500 € brut ? ».",
    chiffres: connu ? [{ figure: f }, { figure: cout }] : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: [
      ...(/salarie|employe|personne/.test(d.texte)
        ? []
        : ["C'est la moyenne de toute l'équipe : je ne sépare pas les métiers."]),
      "Un temps partiel ou un extra compte pour une personne, comme un temps plein. Le coût d'une heure de travail se compare mieux.",
    ],
    liens: [lienSite(d, "/finance/masse-salariale", "Voir la masse salariale")],
  });
}

/** Fin de mois : contrôles avant l'envoi à la comptable, famille par famille. Fonctions pures (pas de base). */
import { lesJours, pluriel } from "@/lib/format/pluriel";
import { overText, type LegalOver } from "@/lib/team/heures-legales";
import { fmtHours } from "@/lib/team/planning";

export type CheckSeverity = "rouge" | "orange" | "bleu";
export type MonthCheck = {
  key: string;
  severity: CheckSeverity;
  title: string;
  detail: string;
  href: string;
  action: string;
};

export type CheckInput = {
  establishmentId: string;
  /** Mois contrôlé : les liens ouvrent ce mois, pas celui du jour (C12-210). */
  month: string;
  /** Jours comptés d'après le planning faute de shift validé ou de pointage. */
  plannedOnly: { name: string; days: number; first?: string }[];
  pendingClock: number;
  /** Premier jour qui a un pointage à valider. */
  firstPending?: string;
  /** Arrivée ou départ qui manque, journée non validée (RH-16) : ces heures ne comptent pas. */
  incompleteClock?: { name: string; days: string[] }[];
  /** Validé « non venu » alors que l'arrivée est pointée : 0 heure comptée (C02-152). */
  absentClocked?: { name: string; days: string[] }[];
  /** Semaines à deux durées de contrat, avec des heures complémentaires (C02-182). */
  mixedWeeks?: { name: string; days: string[] }[];
  /** Semaines dont les heures majorées vont changer : un autre restaurant n'a pas confirmé ses heures (tour 247). */
  pendingAcross?: { name: string; days: string[] }[];
  /** Durées maximales et repos non respectés dans les heures faites (C02-210). */
  /** Jours où deux services faits se chevauchent. */
  doubled?: { name: string; days: { date: string; minutes: number; across?: boolean }[] }[];
  legalOvers?: { id: string; name: string; overs: LegalOver[]; across?: boolean }[];
  /** Services longs sans la pause légale notée (C02-221). */
  withoutBreak?: { name: string; days: string[] }[];
  /** Congés familiaux au-delà de leur durée légale (C02-242) ; absent quand le motif est réservé. */
  leaveOverCaps?: { name: string; overs: string[] }[];
  noShows: { name: string; count: number; first?: string }[];
  withoutContract: { id: string; name: string }[];
  /** Services passés ni pointés ni validés, après la fin du dernier contrat : hors du compte (C02-181). */
  afterEnd?: { id: string; name: string; days: string[] }[];
  withoutHours: { id: string; name: string }[];
  /** Sous contrat dans le mois, sans aucune heure ni absence (RH-04) : la ligne est gardée, à vérifier. */
  idle?: { id: string; name: string }[];
  /** Semaines finies sous contrat, sans heure ni absence, alors que le reste du mois en a (tour 255). */
  emptyWeeks?: { name: string; days: string[] }[];
  pendingAdvances: number;
  /** Acomptes accordés sur ce mois sans date de versement : ils sont pourtant déduits dans l'export (C02-122). */
  unpaidAdvances?: { month: string; people: { name: string }[] };
  sickness: { name: string; days: number }[];
  entriesWithoutDpae: { id: string; name: string }[];
  /** `earlier` : autres fins de contrat du mois, pour un extra revenu plusieurs fois. */
  exits: { id: string; name: string; date: string; earlier?: string[]; left?: string }[];
  /** Audit RH v0.631 : extras (CDD d'usage) et jours travaillés dans le trimestre civil (60 au plus en HCR). */
  extrasDays?: { id: string; name: string; days: number }[];
  /** Audit RH v0.631 : heures au-delà de 35 h par semaine depuis le 1er janvier (contingent HCR : 360 h). */
  overtimeYear?: { id: string; name: string; hours: number }[];
  /** Navigo et transports (audit RH 20/12) : abonnement sans justificatif pour ce mois, ou justificatif à vérifier. */
  transportMissing?: { id: string; name: string }[];
  transportPending?: { id: string; name: string }[];
  /** Justificatif vérifié et montant fixe de transports publics le même mois. */
  transportTwice?: { id: string; name: string }[];
};

const plural = (n: number, w: string) => `${String(n).replace(".", ",")} ${w}${n > 1 ? "s" : ""}`;
/** « &d=2026-12-03 » : le premier jour à regarder ; sans lui, la page s'ouvrirait sur aujourd'hui. */
const dayParam = (days: readonly (string | undefined)[]) => {
  const first = days.flatMap((d) => d ?? []).sort()[0];
  return first ? `&d=${first}` : "";
};
const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** Six noms affichés au plus : le reste est compté, jamais tu. */
const andMore = (l: readonly unknown[]) => (l.length > 6 ? ` et ${pluriel(l.length - 6, "autre")}` : "");
const parNom = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "fr");
/** Les six premiers dans l'ordre des noms : la base rend les lignes dans un ordre qui change, d'autres noms sortaient (C12-346). */
const six = <T extends { name: string }>(l: readonly T[]): T[] => [...l].sort(parNom).slice(0, 6);
/** Un dépassement se lit du plus haut au plus bas : au-delà de six personnes, la plus concernée pouvait être cachée (C12-346). */
const sixPlusHauts = <T extends { name: string }>(l: readonly T[], de: (x: T) => number): T[] =>
  [...l].sort((a, b) => de(b) - de(a) || parNom(a, b)).slice(0, 6);
export const names = (l: readonly { name: string }[]) =>
  six(l)
    .map((x) => x.name)
    .join(", ") + andMore(l);

/** Heures pointées ou planifiées qui ne comptent pas encore. */
function clockChecks(i: CheckInput): MonthCheck[] {
  const e = `?e=${i.establishmentId}`;
  const out: MonthCheck[] = [];
  const planned = i.plannedOnly.filter((x) => x.days > 0);
  if (planned.length)
    out.push({
      key: "planning",
      severity: "rouge",
      title: "Heures non confirmées",
      detail: `${plural(
        planned.reduce((t, x) => t + x.days, 0),
        "journée",
      )} d'après le planning seul, sans shift validé ni pointage (${names(planned)})`,
      href: `/pointeuse/emargement${e}${dayParam(planned.map((x) => x.first))}`,
      action: "Émargement",
    });
  if (i.pendingClock > 0)
    out.push({
      key: "pointages",
      severity: "rouge",
      title: "Pointages à valider",
      detail: `${plural(i.pendingClock, "pointage")} hors ligne à valider, hors du compte`,
      href: `/pointeuse${e}${dayParam([i.firstPending])}`,
      action: "Pointeuse",
    });
  const across = (i.pendingAcross ?? []).filter((x) => x.days.length);
  if (across.length)
    out.push({
      key: "ailleurs-a-confirmer",
      severity: "orange",
      title: "Heures à confirmer dans un autre restaurant",
      detail: `${six(across)
        .map((x) => `${x.name} (semaine du ${x.days.map(fr).join(", ")})`)
        .join(
          ", ",
        )}${andMore(across)} : une fois ces heures confirmées là-bas, les heures complémentaires ou supplémentaires d'ici vont changer`,
      href: `/pointeuse/paie${e}&m=${i.month}`,
      action: "Paie",
    });
  const incomplete = (i.incompleteClock ?? []).filter((x) => x.days.length);
  if (incomplete.length)
    out.push({
      key: "pointage-incomplet",
      severity: "rouge",
      title: "Pointage incomplet",
      detail: `${six(incomplete)
        .map((x) => `${x.name} (${x.days.map(fr).join(", ")})`)
        .join(
          ", ",
        )}${andMore(incomplete)} : arrivée ou départ non pointé, heures pointées non comptées ou en partie seulement`,
      href: `/pointeuse/emargement${e}&d=${incomplete.flatMap((x) => x.days).sort()[0]}`,
      action: "Émargement",
    });
  const absentClocked = (i.absentClocked ?? []).filter((x) => x.days.length);
  if (absentClocked.length)
    out.push({
      key: "absent-pointe",
      severity: "rouge",
      title: "Marqué absent, mais pointé",
      detail: `${six(absentClocked)
        .map((x) => `${x.name} (${x.days.map(fr).join(", ")})`)
        .join(", ")}${andMore(absentClocked)} : aucune heure comptée. Corrigez l'absence si la personne est venue`,
      href: `/pointeuse/emargement${e}&d=${absentClocked.flatMap((x) => x.days).sort()[0]}`,
      action: "Émargement",
    });
  return out;
}

/** Contrats absents, finis, sans durée ou changés en cours de semaine. */
function contractChecks(i: CheckInput): MonthCheck[] {
  const e = `?e=${i.establishmentId}`;
  const out: MonthCheck[] = [];
  if (i.withoutContract.length)
    out.push({
      key: "sans-contrat",
      severity: "rouge",
      title: "Heures sans contrat",
      detail: `${names(i.withoutContract)} : des heures ce mois-ci mais aucun contrat en cours`,
      href: i.withoutContract.length === 1 ? `/equipe/${i.withoutContract[0]!.id}?onglet=contrats` : "/equipe",
      action: "Contrat",
    });
  const afterEnd = (i.afterEnd ?? []).filter((x) => x.days.length);
  if (afterEnd.length)
    out.push({
      key: "apres-contrat",
      severity: "rouge",
      title: "Shifts après la fin du contrat",
      detail: `${six(afterEnd)
        .map(
          (x) =>
            `${x.name} (${x.days.slice(0, 5).map(fr).join(", ")}${x.days.length > 5 ? ` et ${pluriel(x.days.length - 5, "autre")}` : ""})`,
        )
        .join(
          ", ",
        )}${andMore(afterEnd)} : heures non comptées. Si la personne a travaillé, ajoutez son nouveau contrat ; sinon, supprimez ces shifts`,
      href: afterEnd.length === 1 ? `/equipe/${afterEnd[0]!.id}?onglet=contrats` : "/equipe?statut=sortis",
      action: "Contrat",
    });
  if (i.withoutHours.length)
    out.push({
      key: "sans-duree",
      severity: "orange",
      title: "Durée du contrat manquante",
      detail: `${names(i.withoutHours)} : heures par semaine non renseignées, heures complémentaires et supplémentaires non calculées`,
      href: i.withoutHours.length === 1 ? `/equipe/${i.withoutHours[0]!.id}?onglet=contrats` : "/equipe",
      action: "Contrat",
    });
  const mixed = (i.mixedWeeks ?? []).filter((x) => x.days.length);
  if (mixed.length)
    out.push({
      key: "avenant-semaine",
      severity: "orange",
      title: "Contrat changé en milieu de semaine",
      detail: `${six(mixed)
        .map((x) => `${x.name} (semaine du ${x.days.map(fr).join(", ")})`)
        .join(", ")}${andMore(mixed)} : heures complémentaires comptées au prorata des deux contrats, à vérifier`,
      href: `/pointeuse/paie${e}&m=${i.month}`,
      action: "Paie",
    });
  return out;
}

/** Une limite dépassée dix fois se dit une fois, avec le nombre : les autres limites restent visibles. */
function oversText(overs: readonly LegalOver[]): string {
  return [...new Set(overs.map((o) => o.kind))]
    .map((kind) => {
      const same = overs.filter((o) => o.kind === kind);
      return `${overText(same[0]!)}${same.length > 1 ? ` et ${pluriel(same.length - 1, "autre")} fois` : ""}`;
    })
    .join(", ");
}

/** Durées, repos et pauses de la loi. */
function hoursChecks(i: CheckInput): MonthCheck[] {
  const e = `?e=${i.establishmentId}`;
  const out: MonthCheck[] = [];
  const doubled = (i.doubled ?? []).filter((x) => x.days.length);
  if (doubled.length)
    out.push({
      key: "heures-double",
      severity: "rouge",
      title: "Heures comptées deux fois",
      detail: `${six(doubled)
        .map(
          (x) =>
            `${x.name} : ${fmtHours(x.days[0]!.minutes)} le ${fr(x.days[0]!.date)}${x.days[0]!.across ? " avec un service dans un autre restaurant" : ""}${x.days.length > 1 ? ` et ${pluriel(x.days.length - 1, "autre jour", "autres jours")}` : ""}`,
        )
        .join(
          " ; ",
        )}${doubled.length > 6 ? ` ; et ${pluriel(doubled.length - 6, "autre")}` : ""}. Deux services se chevauchent : corrigez l'heure de fin du premier ou de début du second`,
      href: `/pointeuse/emargement${e}&d=${doubled.flatMap((x) => x.days.map((d) => d.date)).sort()[0]}`,
      action: "Émargement",
    });
  const habit = (i.legalOvers ?? []).flatMap((x) => {
    const o = x.overs.find((y) => y.kind === "partiel_habituel");
    return o ? [{ ...x, o }] : [];
  });
  if (habit.length)
    out.push({
      key: "temps-partiel-habituel",
      severity: "orange",
      title: "Temps partiel dépassé depuis 12 semaines",
      detail: `${six(habit)
        .map((x) => `${x.name}${x.across ? " (tous restaurants compris)" : ""} : ${overText(x.o)}`)
        .join(
          " ; ",
        )}${habit.length > 6 ? ` ; et ${pluriel(habit.length - 6, "autre")}` : ""}. À partir de 2 h de plus par semaine, le contrat doit passer à la durée faite, avec 7 jours de préavis, sauf si le salarié s'y oppose (C. trav. L3123-13)`,
      href: habit.length === 1 ? `/equipe/${habit[0]!.id}?onglet=contrats` : "/equipe",
      action: "Contrat",
    });
  const over = (i.legalOvers ?? [])
    .map((x) => ({ ...x, overs: x.overs.filter((o) => o.kind !== "partiel_habituel") }))
    .filter((x) => x.overs.length);
  if (over.length)
    out.push({
      key: "durees-legales",
      severity: "orange",
      title: "Durée maximale ou repos non respecté",
      detail: `${six(over)
        .map((x) => `${x.name}${x.across ? " (tous restaurants compris)" : ""} : ${oversText(x.overs)}`)
        .join(
          " ; ",
        )}${over.length > 6 ? ` ; et ${pluriel(over.length - 6, "autre")}` : ""}. Vérifiez les heures ; si elles sont justes, allégez les prochaines semaines`,
      href: `/pointeuse/emargement${e}&d=${over.flatMap((x) => x.overs.map((o) => o.date)).sort()[0]}`,
      action: "Émargement",
    });
  const noBreak = (i.withoutBreak ?? []).filter((x) => x.days.length);
  if (noBreak.length)
    out.push({
      key: "pauses",
      severity: "bleu",
      title: "Pause de 20 minutes à vérifier",
      detail: `${six(noBreak)
        .map((x) =>
          x.days.length > 3
            ? `${x.name} (${plural(x.days.length, "jour")})`
            : `${x.name} (${x.days.map(fr).join(", ")})`,
        )
        .join(
          ", ",
        )}${andMore(noBreak)} : service de 6 h ou plus sans pause notée (4 h 30 et 30 minutes avant 18 ans). Si elle a été prise, notez-la : elle compte aujourd'hui comme du travail`,
      href: `/pointeuse/emargement${e}&d=${noBreak.flatMap((x) => x.days).sort()[0]}`,
      action: "Émargement",
    });
  return out;
}

/** Lignes vides, acomptes et absences à confirmer. */
function absenceChecks(i: CheckInput): MonthCheck[] {
  const e = `?e=${i.establishmentId}`;
  const out: MonthCheck[] = [];
  const longLeave = i.leaveOverCaps ?? [];
  if (longLeave.length)
    out.push({
      key: "conges-familiaux",
      severity: "orange",
      title: "Congé plus long que la durée légale",
      detail: `${six(longLeave)
        .map((x) => `${x.name} : ${x.overs.join(", ")}`)
        .join(
          " ; ",
        )}${andMore(longLeave)}. Corrigez le motif si besoin, ou confirmez au cabinet que vous accordez plus`,
      href: `/rh/absences${e}`,
      action: "Absences",
    });
  if (i.idle?.length)
    out.push({
      key: "sans-activite",
      severity: "orange",
      title: "Sous contrat, sans heure ni absence",
      detail: `${names(i.idle)} : rien au planning, aucun pointage ni absence ce mois-ci ; la ligne part quand même à la comptable`,
      href: i.idle.length === 1 ? `/equipe/${i.idle[0]!.id}` : `/planning${e}&vue=mois&mois=${i.month}`,
      action: i.idle.length === 1 ? "Fiche" : "Planning",
    });
  const empty = (i.emptyWeeks ?? []).filter((x) => x.days.length);
  if (empty.length)
    out.push({
      key: "semaines-vides",
      severity: "orange",
      title: "Semaine sans heure ni absence",
      detail: `${six(empty)
        .map((x) => `${x.name} (semaine du ${x.days.map(fr).join(", ")})`)
        .join(", ")}${andMore(empty)} : sous contrat, mais 0 h comptée. Si la personne a travaillé, ajoutez ses shifts`,
      href: `/planning${e}&semaine=${empty.flatMap((x) => x.days).sort()[0]}`,
      action: "Planning",
    });
  if (i.pendingAdvances > 0)
    out.push({
      key: "acomptes",
      severity: "orange",
      title: "Demandes d'acompte à traiter",
      detail: `${plural(i.pendingAdvances, "demande")} sans réponse`,
      href: `/rh/acomptes${e}&filtre=a_traiter`,
      action: "Acomptes",
    });
  const unpaid = i.unpaidAdvances?.people ?? [];
  if (unpaid.length)
    out.push({
      key: "acomptes-non-verses",
      severity: "orange",
      title: "Acomptes accordés, versement non noté",
      detail: `${plural(unpaid.length, "acompte")} (${names(unpaid)}) : déduit${unpaid.length > 1 ? "s" : ""} de la paie de ce mois. Notez la date de versement, ou supprimez l'acompte s'il n'a pas été remis.`,
      href: `/rh/acomptes${e}&filtre=acceptes&mois=${i.unpaidAdvances!.month}`,
      action: "Acomptes",
    });
  const ns = i.noShows.filter((x) => x.count > 0);
  if (ns.length)
    out.push({
      key: "injustifiees",
      severity: "orange",
      title: "Absences injustifiées",
      detail: `${plural(
        ns.reduce((t, x) => t + x.count, 0),
        "absence",
      )} à confirmer (${names(ns)})`,
      href: `/pointeuse/emargement${e}${dayParam(ns.map((x) => x.first))}`,
      action: "Vérifier",
    });
  return out;
}

/** Entrées, arrêts de travail et sorties du mois. */
function moveChecks(i: CheckInput): MonthCheck[] {
  const e = `?e=${i.establishmentId}`;
  const out: MonthCheck[] = [];
  if (i.entriesWithoutDpae.length)
    out.push({
      key: "dpae",
      severity: "orange",
      title: "Entrée sans DPAE enregistrée",
      detail: names(i.entriesWithoutDpae),
      href: i.entriesWithoutDpae.length === 1 ? `/equipe/${i.entriesWithoutDpae[0]!.id}?onglet=contrats` : "/equipe",
      action: "Contrat",
    });
  const sick = i.sickness.filter((x) => x.days > 0);
  if (sick.length)
    out.push({
      key: "arrets",
      severity: "bleu",
      title: "Arrêts de travail",
      detail: `${names(sick)} : joindre les arrêts à l'envoi`,
      href: `/rh/absences${e}&mois=${i.month}`,
      action: "Absences",
    });
  if (i.exits.length)
    out.push({
      key: "sorties",
      severity: "bleu",
      title: "Sorties du mois",
      detail: `${six(i.exits)
        .map((x) => `${x.name} ${lesJours([...(x.earlier ?? []), x.date].map(fr))}${x.left ? ` (${x.left})` : ""}`)
        .join(
          ", ",
        )}${andMore(i.exits)} : solde de tout compte, certificat de travail et attestation France Travail à préparer`,
      href: i.exits.length === 1 ? `/equipe/${i.exits[0]!.id}?onglet=contrats` : "/equipe",
      action: "Fiche",
    });
  return out;
}

/** Navigo et transports : un justificatif à vérifier ne compte pas encore dans la paie ; un mois sans justificatif non plus. */
function transportChecks(i: CheckInput): MonthCheck[] {
  const e = `?e=${i.establishmentId}`;
  const out: MonthCheck[] = [];
  // Les deux montants sont dans la colonne Transport : la direction choisit lequel garder (C02-187).
  const tt = i.transportTwice ?? [];
  if (tt.length)
    out.push({
      key: "transport_double",
      severity: "orange",
      title: "Transport compté deux fois",
      detail: `${names(tt)} : deux montants pour le même transport ce mois-ci (un justificatif vérifié et un montant fixe, ou deux montants fixes). Arrêtez celui qui est en trop sur la fiche`,
      href: tt.length === 1 ? `/equipe/${tt[0]!.id}?onglet=contrats` : "/equipe",
      action: tt.length === 1 ? "Voir la fiche" : "Équipe",
    });
  const tp = i.transportPending ?? [];
  if (tp.length)
    out.push({
      key: "transport_a_verifier",
      severity: "orange",
      title: "Justificatifs de transport à vérifier",
      detail: `${names(tp)} : pas encore dans la colonne Transport tant qu'ils ne sont pas vérifiés`,
      href: `/rh/transports${e}&mois=${i.month}`,
      action: "Vérifier",
    });
  const tm = i.transportMissing ?? [];
  if (tm.length)
    out.push({
      key: "transport_manquant",
      severity: "orange",
      title: "Justificatifs de transport manquants",
      detail: `${names(tm)} : abonnement pris en charge le mois d'avant, rien pour ce mois`,
      href: `/rh/transports${e}&mois=${i.month}`,
      action: "Relancer",
    });
  return out;
}

/** Seuils du trimestre et de l'année. */
function yearChecks(i: CheckInput): MonthCheck[] {
  const e = `?e=${i.establishmentId}`;
  const out: MonthCheck[] = [];
  // Audit RH v0.631 : un extra employé plus de 60 jours dans un trimestre civil peut demander un CDI (convention HCR,
  // avenant n° 2 du 5 février 2007, art. 14). Orange dès 50 jours.
  const extras = (i.extrasDays ?? []).filter((x) => x.days >= 50);
  if (extras.length)
    out.push({
      key: "extras",
      severity: extras.some((x) => x.days > 60) ? "rouge" : "orange",
      title: "Extras : 60 jours par trimestre",
      detail: `${sixPlusHauts(extras, (x) => x.days)
        .map((x) => `${x.name} ${x.days} j`)
        .join(", ")}${andMore(extras)} : au-delà de 60 jours dans le trimestre, l'extra peut demander un CDI`,
      href: extras.length === 1 ? `/equipe/${extras[0]!.id}?onglet=contrats` : "/equipe",
      action: "Fiche",
    });
  // Contingent annuel d'heures supplémentaires (HCR : 360 h, avenant n° 2 art. 5.3) : au-delà, contrepartie
  // obligatoire en repos. Orange dès 300 h. Estimation sur les heures au-delà de 35 h, à confirmer par la comptable.
  const ot = (i.overtimeYear ?? []).filter((x) => x.hours >= 300);
  if (ot.length)
    out.push({
      key: "contingent",
      severity: ot.some((x) => x.hours > 360) ? "rouge" : "orange",
      title: "Contingent d'heures supplémentaires",
      detail: `${sixPlusHauts(ot, (x) => x.hours)
        .map((x) => `${x.name} ${String(x.hours).replace(".", ",")} h`)
        .join(", ")}${andMore(ot)} depuis le 1er janvier : 360 h au plus, puis repos obligatoire en contrepartie`,
      href: `/rh/bande-heures${e}&annee=${i.month.slice(0, 4)}`,
      action: "Heures",
    });
  return out;
}

/**
 * Contrôle avant l'envoi : ce qui rend les variables incomplètes ou à confirmer. Rouge : à corriger avant d'envoyer ;
 * orange : à vérifier ; bleu : à transmettre en plus à la comptable, ou simple rappel. Rien n'est bloquant.
 */
export function monthChecks(i: CheckInput): MonthCheck[] {
  const out = [
    ...clockChecks(i),
    ...contractChecks(i),
    ...hoursChecks(i),
    ...absenceChecks(i),
    ...moveChecks(i),
    ...transportChecks(i),
    ...yearChecks(i),
  ];
  const rank: Record<CheckSeverity, number> = { rouge: 0, orange: 1, bleu: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

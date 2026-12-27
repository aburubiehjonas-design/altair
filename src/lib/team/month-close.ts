/**
 * Fin de mois pour la comptable (v0.390) : variables de paie d'un salarié réunies en une ligne de textes, contrôles avant
 * l'envoi et comparaison avec la version envoyée. Fonctions pures (pas de base) ; le service est `services/month-close.ts`.
 *
 * ALTAIR ne fait pas la paie : ces lignes sont ce que la ou le comptable reçoit pour établir les bulletins. Aucun contrôle
 * n'empêche l'envoi ni la modification du planning après l'envoi : une modification est seulement tracée et montrée.
 */
import { pluriel } from "@/lib/format/pluriel";
import { overText, type LegalOver } from "@/lib/team/heures-legales";

/** Colonnes d'une ligne de variables, dans l'ordre du tableau et du fichier Excel. `sensitive` : montants réservés (team.sensitive). */
export const VARIABLE_FIELDS = [
  { key: "contrat", label: "Contrat" },
  { key: "mouvement", label: "Entrée, sortie, avenant" },
  { key: "heures", label: "Heures travaillées" },
  { key: "comp10", label: "Complém. +10 %" },
  { key: "comp25", label: "Complém. +25 %" },
  // RHP-01 (v0.596) : heures majorées prévues au contrat (39 h : 36e à 39e heure), déjà payées dans le salaire mensuel.
  { key: "contratMaj", label: "Majorées du contrat (déjà dans le salaire)" },
  { key: "sup10", label: "Sup. au-delà du contrat +10 %" },
  { key: "sup20", label: "Sup. au-delà du contrat +20 %" },
  { key: "sup50", label: "Sup. au-delà du contrat +50 %" },
  // RH-02 (v0.542) : réglage « heures sup converties en repos » : ces heures ne sont pas dans les colonnes Sup. payées.
  { key: "repos", label: "Sup. converties en repos" },
  // Audit RH 21/12 (RH-02) : contreparties du travail de nuit et des jours fériés travaillés, décidées par le cabinet.
  { key: "nuit", label: "Heures de nuit (22 h - 7 h)" },
  { key: "feries", label: "Jours fériés travaillés" },
  { key: "repas", label: "Repas" },
  { key: "absences", label: "Absences" },
  { key: "injustifiees", label: "Absences injustifiées" },
  { key: "acompte", label: "Acompte", sensitive: true },
  { key: "saisie", label: "Saisie sur salaire", sensitive: true },
  { key: "primes", label: "Primes (brut)", sensitive: true },
  { key: "transport", label: "Transport (employeur)", sensitive: true },
  { key: "mutuelle", label: "Mutuelle", sensitive: true },
] as const;
export type VariableKey = (typeof VARIABLE_FIELDS)[number]["key"];
export type VariableRow = { employeeId: string; name: string; team: string; values: Record<VariableKey, string> };
export const visibleFields = (sensitive: boolean) =>
  VARIABLE_FIELDS.filter((f) => sensitive || !("sensitive" in f && f.sensitive));

/**
 * Dates d'absence en plages lisibles (RH-04, v0.542) : « du 01/12 au 03/12, le 15/12 ». Des jours qui se suivent forment une
 * plage ; le cabinet de paie en a besoin pour les indemnités journalières et la carence.
 */
export function absenceRanges(dates: readonly string[]): string {
  const days = [...new Set(dates)].sort();
  const fr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const next = (d: string) => {
    const x = new Date(`${d}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + 1);
    return x.toISOString().slice(0, 10);
  };
  const out: string[] = [];
  for (let i = 0; i < days.length;) {
    let j = i;
    while (j + 1 < days.length && days[j + 1] === next(days[j]!)) j++;
    out.push(i === j ? `le ${fr(days[i]!)}` : `du ${fr(days[i]!)} au ${fr(days[j]!)}`);
    i = j + 1;
  }
  return out.join(", ");
}

/** Une valeur vide s'affiche « — » et ne compte pas comme une variable. */
export const EMPTY = "";

export type Change = {
  employeeId: string;
  name: string;
  field: VariableKey;
  label: string;
  before: string;
  after: string;
};

/** Colonne des fériés telle qu'elle était écrite avant la v0.889 : sans les heures après minuit. */
const feriesSansMinuit = (v: string) =>
  v
    .split(" · ")
    .filter((x) => !x.includes("(après minuit"))
    .map((x) => x.replace(/ \(dont [^)]*après minuit\)$/, ""))
    .join(" · ");

/** Mêmes motifs d'absence dans un autre ordre : la même information (C12-169). */
const sansOrdre = (v: string) => v.split(" · ").sort().join(" · ");
/** « 300,00 € (Noël, Prime) » : mêmes primes, mêmes montants, noms dans un autre ordre (C12-185). */
const primesSansOrdre = (v: string) =>
  v.replace(/ \((.*)\)$/, (_, noms: string) => ` (${noms.split(", ").sort().join(", ")})`);

/**
 * Différences entre la version envoyée et les données d'aujourd'hui : ligne par ligne, colonne par colonne. Un salarié
 * apparu ou disparu depuis l'envoi donne une différence sur chaque colonne non vide. `sensitive` false : les montants
 * réservés ne sont ni comparés ni montrés.
 */
export function diffVariables(sent: readonly VariableRow[], now: readonly VariableRow[], sensitive: boolean): Change[] {
  const fields = visibleFields(sensitive);
  const before = new Map(sent.map((r) => [r.employeeId, r]));
  const after = new Map(now.map((r) => [r.employeeId, r]));
  const ids = [...new Set([...sent.map((r) => r.employeeId), ...now.map((r) => r.employeeId)])];
  const out: Change[] = [];
  for (const id of ids) {
    const b = before.get(id),
      a = after.get(id);
    const name = (a ?? b)!.name;
    for (const f of fields) {
      const x = b?.values[f.key] ?? EMPTY,
        y = a?.values[f.key] ?? EMPTY;
      // Un mois envoyé avant que les heures après minuit soient précisées n'est pas « modifié » pour autant.
      if (f.key === "feries" && !x.includes("après minuit") && x === feriesSansMinuit(y)) continue;
      if ((f.key === "absences" || f.key === "transport") && sansOrdre(x) === sansOrdre(y)) continue;
      if (f.key === "primes" && primesSansOrdre(x) === primesSansOrdre(y)) continue;
      if (x !== y) out.push({ employeeId: id, name, field: f.key, label: f.label, before: x, after: y });
    }
  }
  return out.sort((p, q) => p.name.localeCompare(q.name, "fr"));
}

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
  /** Jours comptés d'après le planning faute de shift validé ou de pointage. */
  plannedOnly: { name: string; days: number }[];
  pendingClock: number;
  /** Arrivée pointée sans départ, journée non validée (RH-16) : ces heures ne comptent pas. */
  incompleteClock?: { name: string; days: string[] }[];
  /** Validé « non venu » alors que l'arrivée est pointée : 0 heure comptée (C02-152). */
  absentClocked?: { name: string; days: string[] }[];
  /** Semaines à deux durées de contrat, avec des heures complémentaires (C02-182). */
  mixedWeeks?: { name: string; days: string[] }[];
  /** Durées maximales et repos non respectés dans les heures faites (C02-210). */
  legalOvers?: { id: string; name: string; overs: LegalOver[] }[];
  /** Services longs sans la pause légale notée (C02-221). */
  withoutBreak?: { name: string; days: string[] }[];
  noShows: { name: string; count: number }[];
  withoutContract: { id: string; name: string }[];
  /** Services passés ni pointés ni validés, après la fin du dernier contrat : hors du compte (C02-181). */
  afterEnd?: { id: string; name: string; days: string[] }[];
  withoutHours: { id: string; name: string }[];
  /** Sous contrat dans le mois, sans aucune heure ni absence (RH-04) : la ligne est gardée, à vérifier. */
  idle?: { id: string; name: string }[];
  pendingAdvances: number;
  /** Acomptes accordés sur ce mois sans date de versement : ils sont pourtant déduits dans l'export (C02-122). */
  unpaidAdvances?: { month: string; people: { name: string }[] };
  sickness: { name: string; days: number }[];
  entriesWithoutDpae: { id: string; name: string }[];
  exits: { id: string; name: string; date: string; left?: string }[];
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
const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const names = (l: { name: string }[]) =>
  l
    .slice(0, 6)
    .map((x) => x.name)
    .join(", ") + (l.length > 6 ? ` et ${pluriel(l.length - 6, "autre")}` : "");

/**
 * Contrôle avant l'envoi : ce qui rend les variables incomplètes ou à confirmer. Rouge : à corriger avant d'envoyer ;
 * orange : à vérifier ; bleu : à transmettre en plus à la comptable, ou simple rappel. Rien n'est bloquant.
 */
export function monthChecks(i: CheckInput): MonthCheck[] {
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
      href: `/pointeuse/emargement${e}`,
      action: "Émargement",
    });
  if (i.pendingClock > 0)
    out.push({
      key: "pointages",
      severity: "rouge",
      title: "Pointages à valider",
      detail: `${plural(i.pendingClock, "pointage")} hors ligne à valider, hors du compte`,
      href: `/pointeuse${e}`,
      action: "Pointeuse",
    });
  const incomplete = (i.incompleteClock ?? []).filter((x) => x.days.length);
  if (incomplete.length)
    out.push({
      key: "pointage-incomplet",
      severity: "rouge",
      title: "Pointage incomplet",
      detail: `${incomplete
        .slice(0, 6)
        .map((x) => `${x.name} (${x.days.map(fr).join(", ")})`)
        .join(
          ", ",
        )}${incomplete.length > 6 ? ` et ${pluriel(incomplete.length - 6, "autre")}` : ""} : départ non pointé, heures non comptées`,
      href: `/pointeuse/emargement${e}&d=${incomplete.flatMap((x) => x.days).sort()[0]}`,
      action: "Émargement",
    });
  const absentClocked = (i.absentClocked ?? []).filter((x) => x.days.length);
  if (absentClocked.length)
    out.push({
      key: "absent-pointe",
      severity: "rouge",
      title: "Marqué absent, mais pointé",
      detail: `${absentClocked
        .slice(0, 6)
        .map((x) => `${x.name} (${x.days.map(fr).join(", ")})`)
        .join(
          ", ",
        )}${absentClocked.length > 6 ? ` et ${pluriel(absentClocked.length - 6, "autre")}` : ""} : aucune heure comptée. Corrigez l'absence si la personne est venue`,
      href: `/pointeuse/emargement${e}&d=${absentClocked.flatMap((x) => x.days).sort()[0]}`,
      action: "Émargement",
    });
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
      detail: `${afterEnd
        .slice(0, 6)
        .map(
          (x) =>
            `${x.name} (${x.days.slice(0, 5).map(fr).join(", ")}${x.days.length > 5 ? ` et ${pluriel(x.days.length - 5, "autre")}` : ""})`,
        )
        .join(
          ", ",
        )}${afterEnd.length > 6 ? ` et ${pluriel(afterEnd.length - 6, "autre")}` : ""} : heures non comptées. Si la personne a travaillé, ajoutez son nouveau contrat ; sinon, supprimez ces shifts`,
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
      detail: `${mixed
        .slice(0, 6)
        .map((x) => `${x.name} (semaine du ${x.days.map(fr).join(", ")})`)
        .join(
          ", ",
        )}${mixed.length > 6 ? ` et ${pluriel(mixed.length - 6, "autre")}` : ""} : heures complémentaires comptées au prorata des deux contrats, à vérifier`,
      href: `/pointeuse/paie${e}`,
      action: "Paie",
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
      detail: `${habit
        .slice(0, 6)
        .map((x) => `${x.name} : ${overText(x.o)}`)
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
      detail: `${over
        .slice(0, 6)
        .map((x) => `${x.name} : ${x.overs.slice(0, 3).map(overText).join(", ")}${x.overs.length > 3 ? "…" : ""}`)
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
      detail: `${noBreak
        .slice(0, 6)
        .map((x) =>
          x.days.length > 3
            ? `${x.name} (${plural(x.days.length, "jour")})`
            : `${x.name} (${x.days.map(fr).join(", ")})`,
        )
        .join(
          ", ",
        )}${noBreak.length > 6 ? ` et ${pluriel(noBreak.length - 6, "autre")}` : ""} : service de 6 h ou plus sans pause notée (4 h 30 et 30 minutes avant 18 ans). Si elle a été prise, notez-la : elle compte aujourd'hui comme du travail`,
      href: `/pointeuse/emargement${e}&d=${noBreak.flatMap((x) => x.days).sort()[0]}`,
      action: "Émargement",
    });
  if (i.idle?.length)
    out.push({
      key: "sans-activite",
      severity: "orange",
      title: "Sous contrat, sans heure ni absence",
      detail: `${names(i.idle)} : rien au planning, aucun pointage ni absence ce mois-ci ; la ligne part quand même à la comptable`,
      href: i.idle.length === 1 ? `/equipe/${i.idle[0]!.id}` : `/planning${e}`,
      action: i.idle.length === 1 ? "Fiche" : "Planning",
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
      href: `/pointeuse/emargement${e}`,
      action: "Vérifier",
    });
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
      href: `/rh/absences${e}`,
      action: "Absences",
    });
  if (i.exits.length)
    out.push({
      key: "sorties",
      severity: "bleu",
      title: "Sorties du mois",
      detail: `${i.exits.map((x) => `${x.name} le ${fr(x.date)}${x.left ? ` (${x.left})` : ""}`).join(", ")} : solde de tout compte, certificat de travail et attestation France Travail à préparer`,
      href: i.exits.length === 1 ? `/equipe/${i.exits[0]!.id}?onglet=contrats` : "/equipe",
      action: "Fiche",
    });
  // Navigo et transports : un justificatif à vérifier ne compte pas encore dans la paie ; un mois sans justificatif non plus.
  // Les deux montants sont dans la colonne Transport : la direction choisit lequel garder (C02-187).
  const tt = i.transportTwice ?? [];
  if (tt.length)
    out.push({
      key: "transport_double",
      severity: "orange",
      title: "Transport compté deux fois",
      detail: `${names(tt)} : un justificatif vérifié et un montant mensuel fixe de transports publics sur la fiche. Arrêtez l'un des deux`,
      href: `/equipe/${tt[0]!.id}?onglet=contrats`,
      action: "Voir la fiche",
    });
  const tp = i.transportPending ?? [];
  if (tp.length)
    out.push({
      key: "transport_a_verifier",
      severity: "orange",
      title: "Justificatifs de transport à vérifier",
      detail: `${names(tp)} : pas encore dans la colonne Transport tant qu'ils ne sont pas vérifiés`,
      href: `/rh/transports${e}`,
      action: "Vérifier",
    });
  const tm = i.transportMissing ?? [];
  if (tm.length)
    out.push({
      key: "transport_manquant",
      severity: "orange",
      title: "Justificatifs de transport manquants",
      detail: `${names(tm)} : abonnement pris en charge le mois d'avant, rien pour ce mois`,
      href: `/rh/transports${e}`,
      action: "Relancer",
    });
  // Audit RH v0.631 : un extra employé plus de 60 jours dans un trimestre civil peut demander un CDI (convention HCR,
  // avenant n° 2 du 5 février 2007, art. 14). Orange dès 50 jours.
  const extras = (i.extrasDays ?? []).filter((x) => x.days >= 50);
  if (extras.length)
    out.push({
      key: "extras",
      severity: extras.some((x) => x.days > 60) ? "rouge" : "orange",
      title: "Extras : 60 jours par trimestre",
      detail: `${extras
        .slice(0, 6)
        .map((x) => `${x.name} ${x.days} j`)
        .join(", ")} : au-delà de 60 jours dans le trimestre, l'extra peut demander un CDI`,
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
      detail: `${ot
        .slice(0, 6)
        .map((x) => `${x.name} ${String(x.hours).replace(".", ",")} h`)
        .join(", ")} depuis le 1er janvier : 360 h au plus, puis repos obligatoire en contrepartie`,
      href: "/rh/bande-heures" + e,
      action: "Heures",
    });
  const rank: Record<CheckSeverity, number> = { rouge: 0, orange: 1, bleu: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const monthBounds = (m: string) => {
  const y = Number(m.slice(0, 4)),
    mo = Number(m.slice(5, 7));
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { first: `${m}-01`, last: `${m}-${String(last).padStart(2, "0")}` };
};

/** Mois proposé par défaut : le mois précédent jusqu'au 10, le mois en cours ensuite (comme « Paie du mois »). */
export function defaultCloseMonth(today: string): string {
  const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  if (Number(today.slice(8, 10)) <= 10) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

/**
 * Audit RH du 20/12 (lot 3 « paie sans oubli ») : variables qui reviennent chaque mois. Présentes le mois précédent et
 * absentes ce mois-ci pour un salarié toujours là, elles sont le plus souvent un oubli (justificatif, mutuelle, saisie).
 */
export const RECURRING_FIELDS = ["transport", "mutuelle", "saisie"] as const satisfies readonly VariableKey[];

/** « 151,67 » → 151.67 ; vide ou illisible → null. Sert seulement à repérer un écart, jamais à un calcul de paie. */
const hoursOf = (s: string | undefined) => {
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

/**
 * Comparaison avec le mois précédent tel qu'il a été envoyé à la comptable (dernière version). Rien de bloquant :
 * orange quand une variable habituelle disparaît ou qu'un salarié du mois dernier n'a plus de ligne sans sortie connue,
 * bleu quand les heures changent fortement (au moins 40 % et 20 h) ou que le mois précédent n'a jamais été envoyé.
 * `sensitive` false : les montants réservés ne sont ni comparés ni cités.
 */
export function compareWithPrevious(
  establishmentId: string,
  previousMonth: string,
  prev: readonly VariableRow[] | null,
  now: readonly VariableRow[],
  sensitive: boolean,
): MonthCheck[] {
  const e = `?e=${establishmentId}`;
  if (!prev)
    return now.length
      ? [
          {
            key: "mois-precedent-absent",
            severity: "bleu",
            title: "Pas de comparaison avec le mois précédent",
            detail: `${monthLabel(previousMonth)} n'a pas été envoyé à la comptable depuis ALTAIR`,
            href: `/rh/fin-de-mois${e}&mois=${previousMonth}`,
            action: "Voir le mois",
          },
        ]
      : [];
  const out: MonthCheck[] = [];
  const nowBy = new Map(now.map((r) => [r.employeeId, r]));
  const fields = VARIABLE_FIELDS.filter(
    (f) => (RECURRING_FIELDS as readonly string[]).includes(f.key) && (sensitive || !("sensitive" in f && f.sensitive)),
  );
  const lost: string[] = [];
  const gone: { name: string }[] = [];
  const swings: string[] = [];
  for (const p of prev) {
    const n = nowBy.get(p.employeeId);
    if (!n) {
      if (!/Sortie le/.test(p.values.mouvement ?? "")) gone.push({ name: p.name });
      continue;
    }
    if (/Sortie le/.test(n.values.mouvement ?? "")) continue;
    for (const f of fields) {
      const before = p.values[f.key] ?? EMPTY;
      if (before && !(n.values[f.key] ?? EMPTY))
        lost.push(`${n.name} : ${f.label.toLowerCase()} (le mois dernier : ${before})`);
    }
    const a = hoursOf(p.values.heures),
      b = hoursOf(n.values.heures);
    if (a !== null && b !== null && a > 0 && Math.abs(b - a) >= 20 && Math.abs(b - a) / a >= 0.4)
      swings.push(`${n.name} (${p.values.heures} h → ${n.values.heures} h)`);
  }
  const list = (l: string[]) =>
    l.slice(0, 6).join(" ; ") + (l.length > 6 ? ` et ${pluriel(l.length - 6, "autre")}` : "");
  if (lost.length)
    out.push({
      key: "variable-disparue",
      severity: "orange",
      title: "Variable habituelle absente ce mois-ci",
      detail: list(lost),
      href: `/rh/fin-de-mois${e}&mois=${previousMonth}`,
      action: "Mois précédent",
    });
  if (gone.length)
    out.push({
      key: "salarie-disparu",
      severity: "orange",
      title: "Salarié du mois dernier sans ligne",
      detail: `${names(gone)} : ni heures ni variable ce mois-ci, et aucune sortie enregistrée`,
      href: `/equipe${e}`,
      action: "Équipe",
    });
  if (swings.length)
    out.push({
      key: "heures-ecart",
      severity: "bleu",
      title: "Heures très différentes du mois dernier",
      detail: list(swings),
      href: `/pointeuse/emargement${e}`,
      action: "Vérifier",
    });
  return out;
}

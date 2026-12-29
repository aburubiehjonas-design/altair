/**
 * Rappels de sécurité (audit 360°, chantier 06) : contrôle de sécurité dont le dernier rapport a plus d'un an, document unique
 * (DUERP) à relire, action de prévention dépassée. Une seule liste, lue par l'accueil « À faire » et par la cloche. Un contrôle
 * jamais déposé n'est pas rappelé, la page Contrôles le montre déjà, sauf si un moyen de secours daté le demande.
 */
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { topicOf, WORKS_TOPIC } from "@/lib/admin/registers";
import { deviceLabel } from "@/lib/admin/safety";
import { PIECES, pieceLabel } from "@/lib/administratif/catalogue";
import { SERIES_PREFIX } from "@/lib/business-docs/checklist";
import { canReadSensitivity } from "@/lib/business-docs/rules";
import { viewOf } from "@/lib/modules/packs";
import { cutText } from "@/lib/format/couper";
import { pluriel } from "@/lib/format/pluriel";
import type { TodoTask } from "@/lib/home/todo";
import { requireEstablishment } from "@/lib/services/core/scope";
import { dispatchNotification, settleNotifications, unreadReminders } from "@/lib/services/core/notification-center";
import {
  type DispatchResult,
  ifSomeoneTold,
  membersWith,
  mustReach,
  reachedSomeone,
} from "@/lib/services/core/notification-commun";
import { organisationOuverte } from "@/lib/services/core/access";
import { duerpReminders } from "@/lib/services/compliance/compliance-duerp";
import { devicesNeverChecked, notedControls, registerOverdue } from "./administratif-registre";
import { cleDeRappel, estCeRappel, rappelEnvoye, restaurantsRappeles } from "@/lib/services/core/notification-rappel";
import { declareTitle, stopsToDeclare } from "./administratif-declaration";
import { fireLinesGone, lastAiderLeft, orphanActions } from "./administratif-partis";
import { workChangeText } from "@/lib/services/compliance/duerp-changements";
import { firstAidersAway, safetyArrivals, type Arrival } from "./administratif-arrivees";
import { rescueCare, type RescueCare } from "./administratif-secours";
import { worksToNote } from "./administratif-fermetures";
import { trainingsDue } from "./administratif-formations";
import { handoversDue } from "./administratif-remises";
import { siteAnswers, type SiteAnswers } from "./administratif-site";
import { todayParis } from "@/lib/web/scope";
import { documentVerdict, loadDocs, notedSince, undatedHref, type AdminDoc } from "./administratif-board";

export interface SafetyReminder {
  key: string;
  label: string;
  detail: string;
  late: boolean;
  date: string | null;
  href: string;
  action: string;
}

const fr = (iso: string) => iso.split("-").reverse().join("/");
const slotOf = (code: string | null) =>
  code?.startsWith(SERIES_PREFIX) ? code.slice(SERIES_PREFIX.length) : (code ?? "");

/**
 * Contrôles de sécurité à refaire (fonction pure) : dernier rapport de plus d'un an et aucune date d'expiration saisie.
 * Un document qui porte une date d'expiration est rappelé par l'étape « échéances » du module Administratif, pas ici.
 */
export function oldControls(
  docs: readonly AdminDoc[],
  establishmentId: string,
  today: string,
  /** Contrôles notés au registre : le contrôle est fait, seul le nouveau rapport manque (C06-178). */
  noted: ReadonlyMap<string, string> = new Map(),
  /** Rapports dont le registre rappelle déjà le contrôle : un seul rappel. */
  reminded: readonly string[] = [],
  /** Réponses « gaz » et « hotte » du restaurant. */
  site: SiteAnswers = { gas: null, hood: null },
): SafetyReminder[] {
  const out: SafetyReminder[] = [];
  for (const def of PIECES) {
    if (!def.recurring || (def.flag === "hood" && site.hood === false)) continue;
    const mine = docs.filter((d) => def.slots.includes(slotOf(d.checklistCode)));
    if (!mine.length || mine.some((d) => d.expiresOn)) continue;
    const verdict = documentVerdict(def, mine, today);
    if (verdict.state !== "verifier" || !mine.some((d) => d.fileName)) continue;
    const on = verdict.undated ? null : notedSince(def, mine, noted);
    if (on && def.slots.some((s) => reminded.includes(s))) continue;
    out.push({
      key: `${verdict.undated ? "date" : "controle"}-${def.code}`,
      label: `${pieceLabel(def, site)} : ${verdict.undated ? "date à indiquer" : on ? "nouveau rapport à déposer" : "contrôle à refaire"}`,
      detail: on ? `contrôle noté le ${fr(on)} au registre` : verdict.detail,
      late: false,
      date: null,
      href: verdict.undated
        ? undatedHref(establishmentId, verdict.undated)
        : `/administratif/documents?e=${establishmentId}&piece=${def.code}#deposer`,
      action: verdict.undated ? "Dater" : "Déposer",
    });
  }
  return out;
}

/** Un organisme de contrôle se réserve à l'avance : un mois avant à l'accueil, deux semaines avant dans la cloche. */
const PLAN_DAYS = 30;
const PLAN_DAYS_BELL = 14;

/** « Noter » ouvre le formulaire, contrôle déjà choisi : sinon il fallait le retrouver sous une liste de quatorze lignes (C06-170). */
const noteHref = (establishmentId: string, topic: string) =>
  `/administratif/securite?e=${establishmentId}&noter=${topic}#noter`;

/** Plusieurs points : la liste entière, en tête du registre. Le dossier de la commission n'en montrait presque aucun (C06-173). */
const todoHref = (establishmentId: string) => `/administratif/securite?e=${establishmentId}#a-faire`;

const stopReminder = (
  stop: Awaited<ReturnType<typeof stopsToDeclare>>[number],
  establishmentId: string,
): SafetyReminder => ({
  key: "declarer",
  label: "Accident avec arrêt : à déclarer sous 48 h",
  detail: stop.late
    ? `délai terminé le ${fr(stop.by.date)} : déclarez-le sans attendre, puis notez-le comme déclaré`
    : `à la CPAM, au plus tard le ${fr(stop.by.date)} à ${stop.by.time}`,
  late: true,
  date: null,
  href: `/administratif/securite?e=${establishmentId}#a-declarer`,
  action: "Voir",
});

const registerReminder = (
  x: Awaited<ReturnType<typeof registerOverdue>>[number],
  establishmentId: string,
): SafetyReminder => ({
  key: `registre-${x.key}`,
  label: x.dueOn
    ? `${x.label} : ${x.soon ? "à prévoir" : "à refaire"}`
    : `${x.label} : ${x.rework === "non_conforme" ? "non conforme, à reprendre" : "réserves à lever"}`,
  detail: x.dueOn ? `prévu le ${fr(x.dueOn)}` : `contrôle du ${fr(x.performedOn)}`,
  late: (!!x.dueOn && !x.soon) || x.rework === "non_conforme",
  date: x.dueOn,
  href: noteHref(establishmentId, x.topic),
  action: "Noter",
});

/** Ce que demande le document unique : actions de prévention, version à publier ou à relire. */
function duerpPoints(duerp: Awaited<ReturnType<typeof duerpReminders>>, establishmentId: string): SafetyReminder[] {
  const out: SafetyReminder[] = [];
  const href = `/rh/duerp?e=${establishmentId}`;
  if (duerp.late.length)
    out.push({
      key: "duerp-actions",
      label:
        duerp.late.length > 1
          ? `${duerp.late.length} actions de prévention en retard`
          : "Action de prévention en retard",
      // Chaque action garde sa place : longue, la première cachait la seconde et s'arrêtait au milieu d'un mot (C06-376).
      detail: duerp.late
        .slice(0, 2)
        .map((x) => cutText(x.action!, 70))
        .join(", "),
      late: true,
      date: duerp.late[0]!.due,
      href: `${href}#actions`,
      action: "Voir",
    });
  if (duerp.soon.length)
    out.push({
      key: "duerp-prevoir",
      label:
        duerp.soon.length > 1
          ? `${duerp.soon.length} actions de prévention à prévoir`
          : "Action de prévention à prévoir",
      detail: `${cutText(duerp.soon[0]!.action!, 110)}, pour le ${fr(duerp.soon[0]!.due!)}`,
      late: false,
      date: duerp.soon[0]!.due,
      href: `${href}#actions`,
      action: "Voir",
    });
  if (duerp.draft)
    out.push({
      key: "duerp-publier",
      label:
        duerp.draft === "jamais"
          ? "Document unique (DUERP) commencé, jamais publié"
          : "Document unique (DUERP) modifié, à publier",
      detail:
        duerp.draft === "jamais"
          ? "un contrôleur demande une version publiée"
          : `dernière version du ${fr(duerp.publishedOn!)}, sans vos changements`,
      late: false,
      date: null,
      href: `${href}#publier`,
      action: "Publier",
    });
  // Autres locaux, autres risques : l'adresse changeait et le document restait « à jour » jusqu'à son anniversaire (C06-392).
  if (duerp.moved && !duerp.old && !duerp.draft)
    out.push({
      key: "duerp-demenagement",
      label: "Document unique (DUERP) à relire après un déménagement",
      detail: `adresse changée le ${fr(duerp.moved)}, dernière version du ${fr(duerp.publishedOn!)}`,
      late: false,
      date: null,
      href,
      action: "Relire",
    });
  // Relu de toute façon s'il a plus d'un an, ou déjà en cours de mise à jour : un seul rappel.
  else if (duerp.accident && !duerp.old && !duerp.draft)
    out.push({
      key: "duerp-accident",
      label: "Document unique (DUERP) à relire après un accident",
      // Le même jour, « version du 25, avant l'accident » ne se comprenait pas (C06-194).
      detail:
        duerp.accident === duerp.publishedOn
          ? `accident noté le ${fr(duerp.accident)}, après la version publiée le même jour`
          : // Sans la date : celle d'un arrêt ne se lit pas ici (C13-143).
            duerp.accident < duerp.publishedOn!
            ? `accident arrivé avant la version du ${fr(duerp.publishedOn!)}, mais noté après`
            : `dernière version du ${fr(duerp.publishedOn!)}, avant l'accident`,
      late: false,
      date: null,
      href,
      action: "Relire",
    });
  // Un seul rappel de relecture : le déménagement et l'accident passent avant (C06-402 à C06-404).
  else if (duerp.changed.length && !duerp.old && !duerp.draft)
    out.push({
      key: "duerp-travail",
      label: "Document unique (DUERP) à relire, le travail a changé",
      detail: cutText(workChangeText(duerp.changed[0]!), 110),
      late: false,
      date: null,
      href,
      action: "Relire",
    });
  if (duerp.old)
    out.push({
      key: "duerp-relire",
      label: "Document unique (DUERP) à relire",
      detail: `dernière version du ${duerp.publishedOn!.split("-").reverse().join("/")}`,
      late: false,
      date: null,
      href,
      action: "Relire",
    });
  return out;
}

/** Ce que le départ d'une personne laisse sans responsable. Jamais son nom : la cloche se lit sur un écran verrouillé. */
async function departurePoints(
  organizationId: string,
  establishmentId: string,
  today: string,
  rh: boolean,
  dbx: DB,
): Promise<SafetyReminder[]> {
  const [fire, actions, aider] = await Promise.all([
    fireLinesGone(organizationId, establishmentId, today, dbx),
    rh ? orphanActions(organizationId, establishmentId, today, dbx) : [],
    lastAiderLeft(organizationId, establishmentId, today, dbx),
  ]);
  const base = { late: false, date: null };
  const out: SafetyReminder[] = [];
  if (fire.length)
    out.push({
      ...base,
      key: "consignes-depart",
      label: "Consignes d'incendie : une personne citée est partie",
      detail: fire.join(", "),
      href: `/administratif/affichage?e=${establishmentId}&modifier=incendie#affiche-incendie`,
      action: "Modifier",
    });
  if (actions.length)
    out.push({
      ...base,
      key: "duerp-responsable",
      label:
        actions.length > 1
          ? `${actions.length} actions de prévention confiées à une personne partie`
          : "Action de prévention confiée à une personne partie",
      detail: cutText(actions[0]!.action, 110),
      href: `/rh/duerp?e=${establishmentId}#actions`,
      action: "Voir",
    });
  if (aider)
    out.push({
      ...base,
      key: "secouriste",
      label: "Plus aucun secouriste à jour dans l'équipe",
      detail: `dernier départ le ${fr(aider)}`,
      href: `/administratif/securite?e=${establishmentId}#formations`,
      action: "Voir",
    });
  return out;
}

/** Trousse, défibrillateur et extincteurs à regarder (C06-405 à C06-407). */
function rescuePoints(c: RescueCare, establishmentId: string): SafetyReminder[] {
  const base = { late: false, date: null };
  const out: SafetyReminder[] = c.undated.map((u) => ({
    ...base,
    key: `sans-date-${u.topic}`,
    label:
      u.topic === "trousse_secours"
        ? "Trousse de secours : contenu à vérifier"
        : "Défibrillateur : électrodes et batterie à vérifier",
    detail: u.last ? `dernier contrôle le ${fr(u.last)}, sans prochaine date` : "aucun contrôle noté depuis un an",
    href: noteHref(establishmentId, u.topic),
    action: "Noter",
  }));
  if (c.used && !c.undated.some((u) => u.topic === "trousse_secours"))
    out.push({
      ...base,
      key: "trousse-entamee",
      label: "Trousse de secours à compléter après un accident",
      detail: `accident noté au registre le ${fr(c.used)}, trousse pas revue depuis`,
      href: noteHref(establishmentId, "trousse_secours"),
      action: "Noter",
    });
  if (c.extinguishers.length)
    out.push({
      ...base,
      key: "extincteurs-age",
      label:
        c.extinguishers.length > 1
          ? `${c.extinguishers.length} extincteurs de plus de 10 ans : révision à vérifier`
          : "Extincteur de plus de 10 ans : révision à vérifier",
      detail: cutText(c.extinguishers.map((x) => x.location).join(", "), 110),
      href: `/administratif/securite?e=${establishmentId}#moyens`,
      action: "Voir",
    });
  return out;
}

/** Arrivées récentes et secouristes absents (C06-408 à C06-410). Ni nom, ni motif : la cloche se lit sur un écran verrouillé. */
async function presencePoints(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
): Promise<SafetyReminder[]> {
  const [a, away] = await Promise.all([
    safetyArrivals(organizationId, establishmentId, today, dbx),
    firstAidersAway(organizationId, establishmentId, today, dbx),
  ]);
  const base = { late: false, date: null, action: "Voir" };
  const href = `/administratif/securite?e=${establishmentId}`;
  const who = (l: readonly Arrival[]) => {
    const moves = l.filter((x) => x.from).length;
    if (!moves) return l.length > 1 ? `${l.length} personnes arrivées récemment` : "une personne arrivée récemment";
    if (moves < l.length) return `${l.length} personnes arrivées ou qui changent d'équipe`;
    return l.length > 1 ? `${l.length} personnes qui changent d'équipe` : "une personne qui change d'équipe";
  };
  const out: SafetyReminder[] = [];
  if (a.trainingsKept && a.untrained.length)
    out.push({
      ...base,
      key: "arrivee-formation",
      label: `Formation à la sécurité à noter pour ${who(a.untrained)}`,
      detail: `${a.untrained[0]!.from ? "changement" : "première arrivée"} le ${fr(a.untrained[0]!.on)}`,
      href: `${href}#formations`,
    });
  if (a.unequipped.length)
    out.push({
      ...base,
      key: "arrivee-equipement",
      label: `Équipement de protection à remettre à ${who(a.unequipped)}`,
      detail: "le reste de l'équipe a déjà le sien",
      href: `${href}#equipements`,
    });
  if (away)
    out.push({
      ...base,
      key: "secouriste-absent",
      label: "Aucun secouriste présent pendant deux semaines",
      detail: "d'après le planning, à partir d'aujourd'hui",
      href: `${href}#formations`,
    });
  return out;
}

async function remindersOf(
  organizationId: string,
  establishmentId: string,
  today: string,
  o: { rh: boolean; register: boolean; readable: (d: AdminDoc) => boolean; planDays: number; now?: Date },
  dbx: DB,
): Promise<SafetyReminder[]> {
  const [docs, register, duerp, unchecked, due, stops, trainings, noted, site, works, gone, rescue, presence] =
    await Promise.all([
      loadDocs({ organizationId }, establishmentId, dbx),
      o.register ? registerOverdue(organizationId, establishmentId, today, dbx, o.planDays) : [],
      o.rh ? duerpReminders(organizationId, establishmentId, today, dbx, o.planDays) : null,
      o.register ? devicesNeverChecked(organizationId, establishmentId, today, dbx) : [],
      o.register ? handoversDue(organizationId, establishmentId, today, dbx, o.planDays) : null,
      o.rh && o.register ? stopsToDeclare(organizationId, establishmentId, o.now ?? new Date(), today, dbx) : [],
      o.register ? trainingsDue(organizationId, establishmentId, today, dbx, o.planDays) : [],
      notedControls(organizationId, establishmentId, today, dbx),
      siteAnswers(organizationId, establishmentId, dbx),
      o.register ? worksToNote(organizationId, establishmentId, today, dbx) : null,
      o.register ? departurePoints(organizationId, establishmentId, today, o.rh, dbx) : [],
      o.register ? rescueCare(organizationId, establishmentId, today, dbx) : null,
      o.register ? presencePoints(organizationId, establishmentId, today, dbx) : [],
    ]);
  const out = oldControls(
    docs.filter(o.readable),
    establishmentId,
    today,
    noted,
    register.filter((x) => !x.soon).flatMap((x) => topicOf("controle", x.topic)?.checklistCode ?? []),
    site,
  );
  // Seul point qui se compte en heures : toujours en premier. Ni nom ni date, comme pour le document unique (C06-151).
  const stop = stops.find((s) => !s.declared);
  if (stop) out.unshift(stopReminder(stop, establishmentId));
  // Ce qui est à prévoir passe après ce qui est en retard ou à reprendre.
  for (const x of [...register].sort((a, b) => Number(a.soon) - Number(b.soon)))
    out.push(registerReminder(x, establishmentId));
  // Un rapport déposé sans date ne crée pas de ligne : la pièce « Documents » le signale déjà.
  for (const x of unchecked.filter((x) => !docs.some((d) => x.checklistCode === slotOf(d.checklistCode))))
    out.push({
      key: `jamais-${x.topic}`,
      label: `${x.label} : jamais noté au registre`,
      detail: `${deviceLabel(x.device).toLowerCase()}, installation le ${fr(x.installedOn)}`,
      late: false,
      date: null,
      href: noteHref(establishmentId, x.topic),
      action: "Noter",
    });
  if (works)
    out.push({
      key: "travaux",
      label: "Travaux terminés : à noter au registre",
      detail: `fermeture ${works.from === works.to ? `du ${fr(works.from)}` : `du ${fr(works.from)} au ${fr(works.to)}`}`,
      late: false,
      date: null,
      href: noteHref(establishmentId, WORKS_TOPIC),
      action: "Noter",
    });
  out.push(...gone);
  if (rescue) out.push(...rescuePoints(rescue, establishmentId));
  out.push(...presence);
  // Aucun nom ici : la cloche se lit sur l'écran verrouillé d'un téléphone.
  for (const [key, dates, one, many] of [
    [
      "vigilance",
      due?.vigilance ?? [],
      "attestation de vigilance à redemander",
      "attestations de vigilance à redemander",
    ],
    ["equipements", due?.gear ?? [], "équipement de protection à remplacer", "équipements de protection à remplacer"],
    ["formations", trainings, "formation à la sécurité à renouveler", "formations à la sécurité à renouveler"],
  ] as const)
    if (dates.length)
      out.push({
        key,
        label: pluriel(dates.length, one, many),
        detail: `${dates[0]! < today ? "prévu depuis le" : "prévu le"} ${fr(dates[0]!)}`,
        late: dates[0]! < today,
        date: dates[0]!,
        href: `/administratif/securite?e=${establishmentId}#${key}`,
        action: "Voir",
      });
  if (due?.toReturn.length)
    out.push({
      key: "a-rendre",
      label:
        due.toReturn.length > 1
          ? `Équipements à récupérer auprès de ${due.toReturn.length} salariés partis`
          : "Équipements à récupérer auprès d'un salarié parti",
      detail: `dernier jour le ${fr(due.toReturn[0]!)}`,
      late: false,
      date: null,
      href: `/administratif/securite?e=${establishmentId}#equipements`,
      action: "Voir",
    });
  if (duerp) out.push(...duerpPoints(duerp, establishmentId));
  // L'accueil n'en nomme que 3 et la cloche 4 : un défaut ou un retard ne reste pas caché derrière d'anciens rapports (C06-104).
  return out.sort((a, b) => Number(b.late) - Number(a.late));
}

/** Ce que la personne connectée peut faire elle-même : « Noter » et « Publier » demandent la gestion. */
const visibleTo = (ctx: AccessContext, rh: boolean) => ({
  planDays: PLAN_DAYS,
  register: hasPermission(ctx, "compliance.manage"),
  rh: rh && hasPermission(ctx, "compliance.manage"),
  readable: (d: AdminDoc) => hasPermission(ctx, "documents.manage") && canReadSensitivity(ctx, d.sensitivity),
});

/** Tous les rappels d'un établissement, pour la carte « À faire » du registre. L'accident à déclarer y a déjà la sienne, pas ailleurs. */
export async function safetyPoints(
  ctx: AccessContext,
  establishmentId: string,
  o: { rh: boolean; today: string; declare?: boolean },
  dbx: DB = defaultDb,
): Promise<SafetyReminder[]> {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const list = await remindersOf(ctx.organizationId, establishmentId, o.today, visibleTo(ctx, o.rh), dbx);
  return o.declare ? list : list.filter((r) => r.key !== "declarer");
}

/** Rappels d'un établissement pour la personne connectée, sous forme de tâches de l'accueil (au plus 3 lignes puis un total). */
export async function safetyTodos(
  ctx: AccessContext,
  establishment: { id: string; name: string },
  o: { rh: boolean; multi: boolean; today: string },
  dbx: DB = defaultDb,
): Promise<TodoTask[]> {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishment.id, dbx);
  const list = await remindersOf(ctx.organizationId, establishment.id, o.today, visibleTo(ctx, o.rh), dbx);
  const task = (r: SafetyReminder): TodoTask => ({
    key: `securite-${r.key}-${establishment.id}`,
    module: "administratif",
    level: r.late ? "urgent" : "semaine",
    title: r.label,
    detail: o.multi ? `${r.detail} · ${establishment.name}` : r.detail,
    date: r.date,
    amount: null,
    minutes: 10,
    href: r.href,
    action: r.action,
    // Le seul délai qui se compte en heures : il passait après quatorze nettoyages en retard (C08-161).
    ...(r.key === "declarer" ? { first: true } : {}),
    ...(o.multi ? { place: establishment.name } : {}),
  });
  if (list.length <= 4) return list.map(task);
  const rest = list.slice(3);
  return [
    ...list.slice(0, 3).map(task),
    task({
      key: "autres",
      label: `${rest.length} autres points de sécurité à voir`,
      detail: rest
        .slice(0, 3)
        .map((r) => r.label)
        .join(", "),
      late: rest.some((r) => r.late),
      date: null,
      href: todoHref(establishment.id),
      action: "Voir",
    }),
  ];
}

const REMIND_EVERY_DAYS = 7;

/**
 * Planificateur : une notification par établissement et par semaine au plus, entre 8 h et 20 h. Un document
 * « restreint » n'est jamais nommé dans la cloche.
 */
export async function runSafetyReminders(now: Date, hour: number, dbx: DB = defaultDb): Promise<number> {
  if (hour < 8 || hour >= 20) return 0; // 8 h : avec les autres rappels du jour
  const today = todayParis(now);
  const B = schema.businessDocuments,
    R = schema.duerpRisks,
    V = schema.duerpVersions,
    G = schema.registerEntries,
    S = schema.safetyDevices,
    E = schema.establishments;
  const waiting = await unreadReminders(dbx, "securite_a_jour", now);
  const has = (q: ReturnType<typeof sql>) => sql`exists (${q})`;
  const ests = await dbx
    .select({ id: E.id, org: E.organizationId, name: E.name, modulePacks: schema.organizations.modulePacks })
    .from(E)
    .innerJoin(schema.organizations, eq(schema.organizations.id, E.organizationId))
    .where(
      and(
        // Accès arrêté : rien ne part, le rappel non lu ne doit donc pas être remplacé par rien (C16-190).
        organisationOuverte(E.organizationId),
        or(
          has(sql`select 1 from ${B} where ${and(eq(B.establishmentId, E.id), isNull(B.archivedAt))}`),
          has(sql`select 1 from ${R} where ${and(eq(R.establishmentId, E.id), isNull(R.archivedAt))}`),
          has(sql`select 1 from ${V} where ${eq(V.establishmentId, E.id)}`),
          has(
            sql`select 1 from employee_trainings t join employees p on p.id = t.employee_id where p.establishment_id = ${E.id} and p.archived_at is null and t.category in ('accueil', 'sst', 'incendie', 'electrique', 'securite') and t.status = 'realisee'`,
          ),
          // Le dernier secouriste parti a sa fiche archivée, et une affiche peut être la seule chose écrite ici (C06-399, C06-401).
          has(
            sql`select 1 from employee_trainings t join employees p on p.id = t.employee_id where p.establishment_id = ${E.id} and p.archived_at > ${new Date(now.getTime() - 92 * 86_400_000).toISOString()}::timestamptz and t.category = 'sst' and t.status = 'realisee'`,
          ),
          // Dernier secouriste muté dans un autre restaurant du compte : plus rien ne le rattache ici (C06-412).
          has(
            sql`select 1 from audit_log j where j.action = 'employee.transfer' and j.created_at > ${new Date(now.getTime() - 92 * 86_400_000).toISOString()}::timestamptz and j.organization_id = ${E.organizationId} and j.before->>'establishmentId' = ${E.id}::text`,
          ),
          has(sql`select 1 from posting_records a where a.establishment_id = ${E.id} and a.code = 'incendie'`),
          has(sql`select 1 from ${S} where ${and(eq(S.establishmentId, E.id), isNull(S.archivedAt))}`),
          has(sql`select 1 from ${G} where ${and(eq(G.establishmentId, E.id), isNull(G.cancelledAt))}`),
          // Équipement reçu dans un autre restaurant par un salarié qui travaille ici maintenant (C06-379).
          has(
            sql`select 1 from register_entries g join employees p on p.id = g.employee_id where p.establishment_id = ${E.id} and g.kind = 'epi' and g.cancelled_at is null`,
          ),
          // Plus rien à suivre, tout a été retiré : son rappel non lu est à éteindre (C16-323).
          inArray(E.id, restaurantsRappeles(waiting, "securite")),
          // Un accident se déclare aussi dans un restaurant qui n'a encore rien rangé dans ALTAIR, et que le blessé a pu quitter.
          has(
            sql`select 1 from planning_absences l join employees p on p.id = l.employee_id where p.organization_id = ${E.organizationId} and l.kind in ('accident_travail', 'accident_trajet') and l.created_at > ${new Date(now.getTime() - 7 * 86_400_000).toISOString()}::timestamptz`,
          ),
        ),
      ),
    );
  const suite = chacun("rappels de sécurité");
  let sent = 0;
  for (const e of ests) {
    await suite.essayer(`établissement ${e.id}`, async () => {
      const toldThisWeek = (rappel: string, title: string) =>
        rappelEnvoye(dbx, e.org, {
          rappel,
          title,
          category: "securite_restaurant",
          since: new Date(now.getTime() - REMIND_EVERY_DAYS * 86_400_000),
        });
      const rh = viewOf(e).packs.includes("rh");
      // Un accident se déclare sous 48 heures : il n'attend pas le rappel de la semaine (C06-151).
      const urgent = declareTitle(e.name);
      const stops = rh ? (await stopsToDeclare(e.org, e.id, now, today, dbx)).filter((s) => !s.declared) : [];
      const told = stops.length ? await toldThisWeek(cleDeRappel("accident", e.id), urgent) : undefined;
      // Un autre accident noté depuis a son propre délai : l'alerte de la semaine ne le couvre pas (C16-170).
      // « C'est déclaré » cliqué par erreur puis retiré : l'alerte était classée « lue », elle repart (C16-282).
      const fresh = told ? stops.filter((s) => (s.reopenedAt ?? s.notedAt) > told) : stops;
      if (fresh.length) {
        const stop = fresh[0]!;
        const who = await membersWith(dbx, e.org, "compliance.manage", e.id);
        if (who.length) {
          const more = stops.length - 1;
          // Personne ne l'a reçue (C16-217) : le délai de 48 heures court, elle repart à la passe suivante.
          const urgentTold = await ifSomeoneTold(dbx, async (tx) => {
            const r = await dispatchNotification(tx, e.org, who, {
              category: "securite_restaurant",
              kind: "securite_a_jour",
              title: urgent,
              rappel: cleDeRappel("accident", e.id),
              body: `${stop.reopenedAt ? "Un accident est de nouveau à déclarer." : "Un arrêt pour accident vient d'être noté."} ${stop.late ? "Déclarez-le à la CPAM sans attendre" : `Déclarez-le à la CPAM au plus tard le ${fr(stop.by.date)} à ${stop.by.time}`}, si ce n'est pas déjà fait.${more ? ` ${pluriel(more, "autre accident attend", "autres accidents attendent")} aussi d'être ${more > 1 ? "déclarés" : "déclaré"}.` : ""}`,
              href: `/administratif/securite?e=${e.id}#a-declarer`,
            });
            mustReach(r);
            return true;
          });
          if (urgentTold) sent++;
        }
      }
      const title = `${e.name} : sécurité à mettre à jour`.slice(0, 200);
      const rappel = cleDeRappel("securite", e.id);
      // Tout est à jour depuis (C16-130) : le rappel de la semaine ne reste pas « non lu ».
      if (waiting.some((w) => w.org === e.org && estCeRappel(w, { rappel, title }))) {
        const every = { planDays: PLAN_DAYS_BELL, rh, register: true };
        const readable = (d: AdminDoc) => d.sensitivity !== "restreint";
        if (!(await remindersOf(e.org, e.id, today, { ...every, readable }, dbx)).length) {
          await settleNotifications(dbx, e.org, { kinds: ["securite_a_jour"], title, rappel });
          return;
        }
      }
      if (await toldThisWeek(rappel, title)) return;
      // Chacun reçoit ce qu'il peut faire, comme à l'accueil : rapports à déposer pour les documents, registre et document
      // unique pour la conformité (C06-091). Avant, seul le droit sur les documents comptait, pour tout.
      const [papers, safety] = await Promise.all([
        membersWith(dbx, e.org, "documents.manage", e.id),
        membersWith(dbx, e.org, "compliance.manage", e.id),
      ]);
      const both = papers.filter((u) => safety.includes(u));
      const messages: { who: string[]; body: string; href: string }[] = [];
      for (const [who, documents, compliance] of [
        [both, true, true],
        [papers.filter((u) => !both.includes(u)), true, false],
        [safety.filter((u) => !both.includes(u)), false, true],
      ] as const) {
        if (!who.length) continue;
        const all = await remindersOf(
          e.org,
          e.id,
          today,
          {
            now,
            planDays: PLAN_DAYS_BELL,
            rh: rh && compliance,
            register: compliance,
            readable: (d) => documents && d.sensitivity !== "restreint",
          },
          dbx,
        );
        const list = all.filter((r) => r.key !== "declarer");
        if (!list.length) continue;
        // Le nom d'une action est écrit par le restaurant : « EPI à acheter » devenait « ePI à acheter » (C06-375).
        const shown = list.slice(0, 4).map((r) => {
          const own = r.key === "duerp-actions" || r.key === "duerp-prevoir";
          return `${r.label} (${own ? r.detail : r.detail.charAt(0).toLowerCase() + r.detail.slice(1)})`;
        });
        messages.push({
          who,
          body: `${shown.join(", ")}${list.length > 4 ? ` et ${pluriel(list.length - 4, "autre")}` : ""}.`,
          href: list.length === 1 ? list[0]!.href : todoHref(e.id),
        });
      }
      // La liste de cette semaine remplace celle d'avant, encore non lue (C16-141) : d'un seul tenant, jamais l'une sans l'autre.
      const listed = await ifSomeoneTold(dbx, async (tx) => {
        let last: DispatchResult | null = null,
          reached = false;
        await settleNotifications(tx, e.org, { kinds: ["securite_a_jour"], title, rappel });
        for (const { who, body, href } of messages) {
          last = await dispatchNotification(tx, e.org, who, {
            category: "securite_restaurant",
            kind: "securite_a_jour",
            title,
            rappel,
            body,
            href,
          });
          reached ||= reachedSomeone(last);
        }
        // Personne ne l'a reçue (C16-217) : elle n'attend pas une semaine de plus.
        if (last && !reached) mustReach(last);
        return messages.length > 0;
      });
      if (listed) sent++;
    });
  }
  suite.conclure();
  return sent;
}

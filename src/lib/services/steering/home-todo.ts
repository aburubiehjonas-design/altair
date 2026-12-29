/**
 * Accueil « À faire » (v0.448) : rassemble les tâches déjà calculées par chaque module, pour les modules cochés sur le
 * compte et seulement là où la personne peut agir (rôles par module). Aucune donnée nouvelle : RH « À surveiller »,
 * fin de mois, HACCP « À faire maintenant », Achats (commandes du jour, réceptions, commandes à valider, avoirs,
 * hausses de prix) et avis sans réponse. Chaque lecture passe par le service du module (droits, organisation, établissement).
 * Une source illisible ne bloque pas l'accueil : elle est signalée (`failed`), jamais passée sous silence.
 * Audit 360° (v0.891) : factures fournisseurs en retard de paiement (Finance) et échéances de documents (Administratif).
 */
import type { AccessContext } from "@/lib/auth/permissions";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { PackCode } from "@/lib/modules/packs";
import {
  dayMoment,
  groupAcrossPlaces,
  parisHourOf,
  rankTodos,
  type DayMoment,
  type TodoModule,
  type TodoTask,
} from "@/lib/home/todo";
import { busiestPlace, type TilePlace } from "@/lib/home/lieu";
import { acomptesEquipe, demandesEquipe, mesSignatures, suiviEquipe } from "@/lib/services/steering/home-todo-equipe";
import { hygiene } from "@/lib/services/steering/home-todo-haccp";
import { achatsPrepares, commandesAValider, suiviAchats } from "@/lib/services/steering/home-todo-achats";
import { documentsDus, securiteEtEntretien } from "@/lib/services/steering/home-todo-administratif";
import { avisSansReponse, marketingArrete, marketingEnAttente } from "@/lib/services/steering/home-todo-marketing";
import { alertesOubliees } from "@/lib/services/steering/home-todo-alertes";
import { finance } from "@/lib/services/steering/home-todo-finance";
import { ouvrirLecture, type LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

const MODULE_ORDER: readonly TodoModule[] = ["haccp", "rh", "achats", "finance", "administratif", "marketing"];

/** Lectures de l'accueil, dans l'ordre où leurs lignes se rangent à égalité : ne pas les déplacer. */
const LECTURES: readonly ((l: LectureAccueil) => void)[] = [
  suiviEquipe,
  demandesEquipe,
  acomptesEquipe,
  hygiene,
  suiviAchats,
  commandesAValider,
  securiteEtEntretien,
  avisSansReponse,
  achatsPrepares,
  mesSignatures,
  marketingEnAttente,
  marketingArrete,
  finance,
  documentsDus,
  alertesOubliees,
];

export interface HomeTodo {
  tasks: TodoTask[];
  byModule: Record<TodoModule, number>;
  today: string;
  moment: DayMoment;
  /** Établissements parcourus par l'accueil et total du compte (au-delà de 24, l'accueil le dit). */
  sites: { read: number; total: number };
  /** Modules réellement lus pour cette personne, et ceux dont une lecture a échoué. */
  covered: TodoModule[];
  failed: TodoModule[];
  /** Contrôles HACCP du jour : faits, restants, en retard ; null si illisible, undefined sans droit ou restaurant fermé. */
  haccp?: {
    done: number;
    left: number;
    late: number;
    /** Service de la veille (avant 4 h). */ eve: boolean;
    /** Restaurant à ouvrir. */ at?: TilePlace;
  } | null;
}

export async function homeTodo(
  ctx: AccessContext,
  packs: readonly PackCode[],
  now: Date = new Date(),
  /** Restaurants choisis dans l'en-tête ; tous ceux de la personne par défaut. */
  only?: readonly string[],
): Promise<HomeTodo> {
  const lecture = await ouvrirLecture(ctx, packs, now, only);
  for (const lire of LECTURES) lire(lecture);
  const { can, today, ests, allEsts, jobs, covered, failed, haccpDay, haccpPlaces } = lecture;

  // Compte qui consulte le HACCP sans pouvoir y saisir : ses tâches ne lui sont pas montrées, on ne dit pas « tout est à jour ».
  // De même pour la comptabilité, qui ne voit de l'équipe que les demandes d'acompte.
  const handled = (m: TodoModule) =>
    covered.has(m) && (m !== "haccp" || can("haccp.record")) && (m !== "rh" || can("team.manage"));
  // UX-28 (lot 4) : la même tâche dans plusieurs restaurants, une seule ligne.
  const moment = dayMoment(parisHourOf(now));
  // Droit retiré à la main (C07-243) : une ligne dont la page lui répondrait « Accès refusé » n'est pas sa tâche.
  const lignes = (await Promise.all(jobs)).flat().filter((t) => lienOuvrable(ctx, t.href) === t.href);
  const tasks = groupAcrossPlaces(rankTodos(lignes, moment));
  const haccpAt = busiestPlace(
    ests.map((e) => haccpPlaces.find((p) => p.id === e.id) ?? { ...e, problems: 0, activity: 0 }),
  );
  const byModule: Record<TodoModule, number> = {
    haccp: 0,
    rh: 0,
    achats: 0,
    marketing: 0,
    finance: 0,
    administratif: 0,
  };
  for (const t of tasks) byModule[t.module] += 1;
  return {
    tasks,
    byModule,
    today,
    moment,
    sites: { read: ests.length, total: allEsts.length },
    covered: MODULE_ORDER.filter(handled),
    failed: MODULE_ORDER.filter((m) => failed.has(m)),
    ...(failed.has("haccp")
      ? { haccp: null }
      : haccpPlaces.length
        ? { haccp: { ...haccpDay, ...(haccpAt && { at: haccpAt }) } }
        : {}),
  };
}

/**
 * Suivi d'un équipement et moyens de secours (audit 360°, chantier 06, tour 86, C06-223 à C06-225) : « quel équipement tombe le
 * plus souvent en panne ? », « qui appeler pour la hotte ? », « où sont les extincteurs ? », « qui a reçu des chaussures ? ».
 * IA.LTAIR donnait les pannes en cours, une livraison ou un planning. Lecture seule ; une conversation se garde, donc aucun nom
 * de salarié n'y est écrit.
 */
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { TOPICS } from "@/lib/admin/registers";
import { DEVICE_KINDS } from "@/lib/admin/safety";
import { hasPermission } from "@/lib/auth/permissions";
import { db, schema } from "@/lib/db/pool";
import { Money, formatEUR } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { cleNom } from "@/lib/format/sans-accent";
import { lirePeriode } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";
import { dangerDit } from "@/lib/ialtair/urgences";
import { connu } from "@/lib/format/dictionnaire";
import { type Bloc, type Reponse } from "@/lib/ialtair/reponse";
import { ISSUE_SEVERITIES } from "@/lib/ops/rules";
import { stopsAfterAccidents, stopsToDeclare } from "@/lib/services/administratif/administratif-declaration";
import { listAccidents } from "@/lib/services/administratif/administratif-registre-accidents";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { workGear } from "@/lib/services/administratif/administratif-remises";
import { accidentStops } from "@/lib/services/compliance/accident-stops";
import { equipmentRegister } from "@/lib/services/compliance/maintenance";
import { listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import { costLines } from "@/lib/services/compliance/maintenance-couts";
import { seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { LIGNES_MAX } from "@/lib/services/steering/ialtair-commun";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc, sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import {
  auLieuDit,
  equipementsDuType,
  equipementsNommes,
  equipementsVises,
  lire,
  typeEcrit,
} from "@/lib/services/steering/ialtair-reparations";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

const PANNES = lire("pannes?");
/** « Combien de fois le frigo est tombé en panne ? » reste au suivi des pannes, qui nomme l'appareil. */
const SOUVENT = lire("(?:le |la )?plus (?:souvent|de pannes|en panne)|souvent|(?:combien|nombre) de pannes");
/** « L'historique », « quelles pannes ce mois-ci ? » : les pannes signalées, et non celles en cours (C06-247). */
const PASSEES = lire(
  "historiques?|(?:quelles?|liste|toutes) (?:\\w+ ){0,3}pannes (?:\\w+ ){0,4}(?:hier|mois|annee|semaine|trimestre|20\\d\\d)",
);
/** « Quels équipements coûtent le plus cher ? » : les frais notés, et non les hausses de prix (C06-247). */
const PLUS_CHERS = lire("quels? (?:equipements?|appareils?|machines?) (?:\\w+ ){0,4}(?:cher|cout\\w*)");
const REPAREES = lire("reparee?s?|resolues?|terminees?");
const EN_COURS = lire("en cours|ouvertes?|restent?|pas (?:encore )?reparee?s?|non reparee?s?|a reparer|en ce moment");
const DEPUIS = lire("depuis (?:quand|combien de temps)");
const ARRETE = lire("pannes?|hs|arret\\w*|casse\\w*|marche (?:pas|plus)|fonctionne (?:pas|plus)");
const APPELER = lire(
  "qui (?:(?:me |nous )?(?:nettoie|degraisse|ramone)) (?:la |les |ma |nos )?hottes?|qui (?:appeler|contacter|joindre|peut reparer|repare|depanne|entretient|s occupe)|(?:numeros?|telephones?|coordonnees|contacts?) (?:\\w+ ){0,3}(?:depanneurs?|reparateurs?|techniciens?)|(?:depanneurs?|reparateurs?|techniciens?) (?:de|du|pour)",
);
const COUT = lire("cout\\w*|depens\\w*|cher|frais");
const REPARATION = lire("reparateurs?|depanneurs?|reparations?|reparer|depannages?|pannes?|entretiens?");
/** « Combien a coûté le four cette année ? » : ses frais, et non son prix d'achat (C06-308). */
const COUT_DATE = lire(
  "(?:combien|cout\\w*) (?:\\w+ ){0,8}(?:cette annee|ce mois|l an dernier|annee derniere|mois dernier|depuis|sur (?:un an|12 mois)|en 20\\d\\d)",
);
/** « Quelle est la panne la plus ancienne ? » n'était pas compris (C06-309). */
const ANCIENNE = lire(
  "pannes? (?:\\w+ ){0,3}plus (?:ancienne|vieille)s?|plus (?:ancienne|vieille)s? pannes?|pannes? (?:\\w+ ){0,4}(?:traine\\w*|depuis (?:le plus )?longtemps)",
);
/** Des réparations en général : « mes dépenses d'entretien » compte aussi le ménage, dans les charges. */
const REPARATIONS = lire("reparateurs?|depanneurs?|reparations?|depannages?|pannes?");
const PAR_REPARATEUR = lire("quels? (?:reparateurs?|depanneurs?)|par (?:reparateur|depanneur)");
/** Ce qui est écrit sur la fiche d'un équipement : marque, modèle, mise en service, prix d'achat. */
const IDENTITE = lire(
  "(?:quel )?age|marques?|modeles?|(?:quand|date) (?:\\w+ ){0,5}(?:achete\\w*|installe\\w*|achat|mise en service)|(?:prix|combien) (?:\\w+ ){0,4}(?:achat|achete\\w*)|combien (?:(?:m|t|nous|vous|l) )?(?:a|ont|avait) coute|depuis quand (?:\\w+ ){0,2}(?:a|ai|avons)",
);
const ACHAT = lire("achat|achete\\w*|age|marques?|modeles?");
const LISTE = lire(
  "(?:liste|quels sont|combien (?:de|d)) (?:\\w+ ){0,2}(?:equipements|appareils)|combien (?:de|d) (?:\\w+ ){1,3}(?:j ai|ai je|on a|a t on|avons nous|y a t il)|(?:j ai|on a) combien (?:de|d)",
);
const GRAVE = lire("bloquantes?|graves?|urgentes?|a l arret|prioritaires?");
/** « Quel équipement est hors service ? » donnait les ventes par service (C06-250). */
const HORS_SERVICE = lire("(?:equipements?|appareils?|machines?) (?:\\w+ ){0,3}(?:hors service|hs|a l arret)");
const ENTRETIEN = lire("entretiens?|revisions?|revisee?s?|reviser|entretenue?s?|entretenir|ramonages?|ramonee?s?");
const REMARCHE = lire(
  "(?:remarche|refonctionne)(?:nt)?(?! (?:pas|plus))|remarcher|(?:est|sont|ete|sera|seront) (?:(?:il|elle|ils|elles|enfin|bien|deja) ){0,3}reparee?s?|(?:marche|fonctionne)(?: encore| toujours| bien| correctement)?$",
);
const QUAND = lire(
  "quand|prochaine?s?|derniere?s?|date|entretenue?s?|revisee?s?|ramonee?s?|(?:a jour|en retard)|depuis (?:quand|combien de temps)",
);
const REMPLACER = lire(
  "(?:faut il|dois je|doit on|je dois|vaut mieux|faut) (?:\\w+ ){0,3}(?:remplacer|racheter|changer)",
);
/** Une pièce se change sans remplacer l'appareil. */
const PIECE = lire("huiles?|filtres?|joints?|ampoules?|produits?|sel|bacs?|temperature|reglages?");
const OU_COMBIEN = lire(
  "ou (?:est|sont|couper?|on coupe|je coupe|se trouve\\w*|trouver)|(?:est|sont) ou|combien(?! de temps)|emplacements?|nombre",
);
const REGLE = lire("obligatoires?|oblige\\w*|faut|doit|dois|tous les|cout\\w*|prix|acheter|loi|norme|m2|panne");
const SECOURS: readonly (readonly [RegExp, string])[] = [
  [lire("extincteurs?"), "extincteur"],
  [lire("couvertures? (?:anti ?feu|incendie)"), "couverture"],
  [lire("trousses? (?:de |a )?(?:premiers )?(?:secours|pharmacie)|pharmacie"), "secours"],
  [lire("defibrillateurs?"), "defibrillateur"],
  [
    lire(
      "coupures? (?:de |du |d )?(?:gaz|electricite|courant)|^ou (?:(?:est ce qu )?on |(?:est ce que )?je )?coupe[rs]? (?:le |l )(?:gaz|electricite|courant)$",
    ),
    "coupure",
  ],
  [lire("eclairages? de securite|baes|blocs? de secours"), "eclairage"],
];
/** Quelqu'un en a besoin tout de suite : les consignes d'urgence d'abord. */
const DANGER = lire(
  "feu|flammes?|brule\\w*|fumee|saigne\\w*|blesse\\w*|coupee?|malaise|vite|urgen\\w*|arret cardiaque|respire\\w*|tombee?",
);
const PROTECTION = lire(
  "equipements?|epi|tenues?|chaussures? (?:\\w+ ){0,1}securite|gants?|tabliers?|charlottes?|lunettes?",
);
const A_RENDRE = lire("recuperer|a rendre|pas (?:encore )?(?:rendu\\w*|recupere\\w*)|doi(?:t|vent) rendre");
const REMIS = lire("(?:a|ont) (?:recu|eu|touche)|remis\\w*|distribue\\w*");
/** « Qui a des chaussures de sécurité ? » n'était pas compris, « tout le monde a ses gants ? » donnait les coupures (C06-363). */
const EN_A = lire(
  "(?:qui|tout le monde|chacun|salaries|employes|cuisiniers|serveurs|equipe) (?:\\w+ ){0,2}(?:a|ont) (?:bien |deja |tous )?(?:des|ses|ces|les|leurs?|son|une?|de) (?:chaussures? (?:de )?securite|gants?|tabliers?|lunettes?|epi)",
);
const LIVRAISON = lire("fournisseurs?|livr\\w*|commande\\w*|factures?|clients?|colis");
const DECLARER = lire(
  "accidents? (?:\\w+ ){0,3}(?:a declarer|pas declares?|non declares?)|declarer (?:\\w+ ){0,3}accidents?",
);
/** « Combien d'accidents cette année ? » : IA.LTAIR répondait par les couverts, ou qu'il ne comptait pas (C06-264). */
const ACCIDENTS = lire(
  "(?:combien|nombre|liste) (?:\\w+ ){0,3}accidents?|derniers? accidents?|accidents? (?:\\w+ ){0,4}(?:recents?|recemment|cette annee|ce mois|l an dernier|20\\d\\d)|(?:y a t il|a t on|avons nous) (?:deja )?(?:eu )?(?:un |des |d autres )?accidents?",
);
const PAS_COMPTER = lire(
  "declar\\w*|delais?|heures?|combien de temps|temps|cout\\w*|prix|client\\w*|voitures?|scooter|route|quoi faire|que faire|comment|jours? d arret",
);
const GESTE = lire("comment|delai|jours?|heures?|quand|combien de temps|ou|c est quoi|faut|faire");

export type Materiel =
  | { quoi: "historique"; reparees: boolean }
  | {
      quoi:
        | "depuis"
        | "signalee"
        | "appeler"
        | "cout"
        | "remplacer"
        | "graves"
        | "ancienne"
        | "service"
        | "remarche"
        | "identite"
        | "liste";
    }
  | { quoi: "secours"; type: string }
  | { quoi: "rendre" | "remis" | "declarer" | "accidents" };

/** Accidents et équipements de protection : le registre de sécurité. */
function registreDemande(t: string): Materiel | null {
  if (DECLARER.test(t) && !GESTE.test(t)) return { quoi: "declarer" };
  if (ACCIDENTS.test(t) && !PAS_COMPTER.test(t)) return { quoi: "accidents" };
  if (PROTECTION.test(t) && !LIVRAISON.test(t)) {
    if (A_RENDRE.test(t)) return { quoi: "rendre" };
    if (EN_A.test(t) && !PANNES.test(t)) return { quoi: "remis" };
    if (REMIS.test(t) && /(?<= |^)(?:qui|combien|quels?|salaries?|employes?|equipe)(?= |$)/.test(t) && !PANNES.test(t))
      return { quoi: "remis" };
  }
  return null;
}

/** Une panne : depuis quand, qui l'a dite, qui appeler, combien elle a coûté. */
function panneDemandee(t: string): Materiel | null {
  if (DEPUIS.test(t) && ARRETE.test(t)) return { quoi: "depuis" };
  if (lire("qui (?:a|avait) (?:signale\\w*|declare\\w*)").test(t) && PANNES.test(t)) return { quoi: "signalee" };
  if (APPELER.test(t)) return { quoi: "appeler" };
  if (ANCIENNE.test(t) && !REPAREES.test(t)) return { quoi: "ancienne" };
  if (REMPLACER.test(t) && !PIECE.test(t)) return { quoi: "remplacer" };
  if (
    PANNES.test(t) &&
    !EN_COURS.test(t) &&
    (SOUVENT.test(t) || REPAREES.test(t) || (PASSEES.test(t) && !COUT.test(t)))
  )
    return { quoi: "historique", reparees: REPAREES.test(t) };
  if ((COUT.test(t) && REPARATION.test(t)) || PLUS_CHERS.test(t)) return { quoi: "cout" };
  return null;
}

/** L'équipement lui-même : son âge, ses pannes graves, son entretien. */
function equipementDemande(t: string): Materiel | null {
  if (LISTE.test(t) && !PANNES.test(t) && !LIVRAISON.test(t)) return { quoi: "liste" };
  if (IDENTITE.test(t) && COUT_DATE.test(t) && COUT.test(t) && !ACHAT.test(t) && !LIVRAISON.test(t))
    return { quoi: "cout" };
  if (IDENTITE.test(t) && !PANNES.test(t) && !LIVRAISON.test(t)) return { quoi: "identite" };
  if (PANNES.test(t) && GRAVE.test(t) && !REPAREES.test(t)) return { quoi: "graves" };
  if (HORS_SERVICE.test(t)) return { quoi: "graves" };
  // « Quand le four a-t-il été réparé ? » disait « aucune panne en cours », sans la date (C06-277).
  const jourDeReparation = lire("quand (?:\\w+ ){0,6}(?:est|sont|ete|sera|seront) (?:\\w+ ){0,2}reparee?s?").test(t);
  if (REMARCHE.test(t) && !PANNES.test(t) && (jourDeReparation || !lire("quand|qui|combien").test(t)))
    return { quoi: "remarche" };
  if (ENTRETIEN.test(t) && QUAND.test(t) && !PANNES.test(t)) return { quoi: "service" };
  return null;
}

/** Ce que demande la question ; `null` pour tout le reste. Texte déjà normalisé. */
export function materielDemande(t: string): Materiel | null {
  const registre = registreDemande(t);
  if (registre) return registre;
  const type = SECOURS.find(([motif]) => motif.test(t))?.[1];
  if (type) return OU_COMBIEN.test(t) && !REGLE.test(t) && !DANGER.test(t) ? { quoi: "secours", type } : null;
  return panneDemandee(t) ?? equipementDemande(t);
}

type Site = { id: string; name: string };
type Lu = Partial<Bloc> & { texte: string };
const fr = (d: string) => d.split("-").reverse().join("/");
const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const SANS_NOM = "Les noms ne sont pas écrits ici : ils sont dans le registre de sécurité.";

/** Pannes signalées (ou réparées) sur la période dite, un an sinon, équipements retirés compris. */
async function historique(e: Echange, sites: Site[], reparees: boolean): Promise<Lu> {
  const P = schema.maintenanceIssues,
    Q = schema.equipment;
  const lue = lirePeriode(e.l.texte, e.today)?.period;
  const du = lue?.from ?? addDays(e.today, -364),
    // « Ce mois-ci » s'arrête hier pour les ventes ; une panne d'aujourd'hui, elle, compte déjà.
    au = lue && (lue.to < addDays(e.today, -1) || lire("hier").test(e.l.texte)) ? lue.to : e.today;
  const jour = reparees ? P.resolvedAt : P.reportedAt;
  const lues = (
    await db
      .select({ id: P.equipmentId, name: Q.name, kind: Q.kind, title: P.title, at: jour, site: P.establishmentId })
      .from(P)
      .innerJoin(Q, eq(Q.id, P.equipmentId))
      .where(
        and(
          eq(P.organizationId, e.ctx.organizationId),
          inArray(
            P.establishmentId,
            sites.map((s) => s.id),
          ),
          // Un jour de marge de chaque côté, puis le jour de Paris.
          gte(jour, new Date(`${addDays(du, -1)}T00:00:00Z`)),
          lte(jour, new Date(`${addDays(au, 2)}T00:00:00Z`)),
          reparees ? eq(P.status, "resolu") : undefined,
        ),
      )
      .orderBy(desc(jour))
  ).filter((x) => x.at && todayParis(x.at) >= du && todayParis(x.at) <= au);
  const quand = du === au ? `le ${fr(du)}` : `du ${fr(du)} au ${fr(au)}`;
  const titre = reparees ? "Pannes réparées" : "Pannes signalées";
  const nommes = equipementsVises(e.l.texte, lues);
  const ecrit = typeEcrit(e.l.texte);
  const xs = nommes.length ? nommes : ecrit ? [] : lues;
  if (!xs.length)
    return {
      titre,
      texte: `Aucune panne ${reparees ? "réparée" : "signalée"} ${quand}${ecrit ? ` pour « ${ecrit} »` : ""}.`,
    };
  const nom = (x: (typeof xs)[number]) =>
    sites.length > 1 ? `${sites.find((s) => s.id === x.site)!.name} : ${x.name}` : x.name;
  const par = new Map<string, { nom: string; n: number; dernier: string }>();
  for (const x of xs) {
    const g = par.get(x.id) ?? { nom: nom(x), n: 0, dernier: fr(todayParis(x.at!)) };
    g.n++;
    par.set(x.id, g);
  }
  const rangs = [...par.values()].sort((a, b) => b.n - a.n || a.nom.localeCompare(b.nom, "fr"));
  const tete = rangs.filter((g) => g.n === rangs[0]!.n);
  return {
    titre,
    texte: `${pluriel(xs.length, `panne ${reparees ? "réparée" : "signalée"}`, `pannes ${reparees ? "réparées" : "signalées"}`)} ${quand}.${
      rangs.length > 1 && tete.length === 1 && tete[0]!.n > 1
        ? ` Le plus souvent : « ${tete[0]!.nom} », ${tete[0]!.n} fois.`
        : ""
    }`,
    tableau: {
      colonnes: ["Équipement", "Pannes", "Dernière"],
      lignes: rangs.slice(0, LIGNES_MAX).map((g) => [g.nom, String(g.n), g.dernier]),
      ...(rangs.length > LIGNES_MAX ? { reste: `${rangs.length - LIGNES_MAX} autres équipements.` } : {}),
    },
  };
}

/** Pannes à l'arrêt, encore à réparer (C06-230). */
async function graves(e: Echange, sites: Site[]): Promise<Lu> {
  const lues = (
    await Promise.all(
      sites.map(async (s) =>
        (await listIssues(e.ctx, s.id, { openOnly: true })).map((p) => ({
          ...p,
          nom: sites.length > 1 ? `${s.name} : ${p.equipmentName}` : p.equipmentName,
        })),
      ),
    )
  ).flat();
  const xs = lues.filter((p) => p.severity === "bloquant");
  return {
    titre: "Pannes bloquantes",
    texte: xs.length
      ? `${pluriel(xs.length, "panne bloquante", "pannes bloquantes")} à réparer, sur ${pluriel(lues.length, "panne")} en cours.`
      : lues.length
        ? `Aucune panne bloquante. ${pluriel(lues.length, "autre panne est", "autres pannes sont")} en cours.`
        : "Aucune panne n'est en cours.",
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Équipement", "Problème", "Depuis"],
            lignes: xs.slice(0, LIGNES_MAX).map((p) => [p.nom, p.title, fr(todayParis(p.reportedAt))]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres pannes.` } : {}),
          },
        }
      : {}),
  };
}

/** La panne en cours depuis le plus longtemps, et les suivantes. */
async function anciennes(e: Echange, sites: Site[]): Promise<Lu> {
  const xs = (
    await Promise.all(
      sites.map(async (s) =>
        (await listIssues(e.ctx, s.id, { openOnly: true })).map((p) => ({
          ...p,
          nom: sites.length > 1 ? `${s.name} : ${p.equipmentName}` : p.equipmentName,
        })),
      ),
    )
  )
    .flat()
    .sort((a, b) => a.reportedAt.getTime() - b.reportedAt.getTime());
  const [x] = xs;
  return {
    titre: "Panne la plus ancienne",
    texte: x
      ? `« ${x.nom} » attend depuis le ${fr(todayParis(x.reportedAt))} : ${x.title}.${xs.length > 1 ? ` ${pluriel(xs.length, "panne")} en cours en tout.` : ""}`
      : "Aucune panne n'est en cours.",
    ...(xs.length > 1
      ? {
          tableau: {
            colonnes: ["Équipement", "Problème", "Depuis"],
            lignes: xs.slice(0, LIGNES_MAX).map((p) => [p.nom, p.title, fr(todayParis(p.reportedAt))]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres pannes.` } : {}),
          },
        }
      : {}),
    ...(x ? { liens: [{ href: `/maintenance/pannes/${x.id}`, label: "Ouvrir la panne" }] } : {}),
  };
}

/** « Combien j'ai dépensé en réparations cette année ? » : les lignes de la page des coûts, et non toutes les charges (C06-231). */
async function depenses(e: Echange, sites: Site[]): Promise<Lu | null> {
  const lue = lirePeriode(e.l.texte, e.today)?.period;
  const du = lue?.from ?? `${e.today.slice(0, 4)}-01-01`,
    au = lue && lue.to < addDays(e.today, -1) ? lue.to : e.today;
  const lignes = (
    await Promise.all(
      sites.map(async (s) => (await costLines(e.ctx, s.id, du, au)).map((x) => ({ ...x, site: s.name }))),
    )
  ).flat();
  const parReparateur = PAR_REPARATEUR.test(e.l.texte);
  // Rien n'est noté ici : les charges venues des factures peuvent encore répondre, sauf pour un classement. « Quel réparateur
  // coûte le plus cher ? » disait alors « Aucune hausse de prix chez vos fournisseurs » (C06-307).
  if (!lignes.length && !parReparateur && !PLUS_CHERS.test(e.l.texte)) return null;
  const ht = lignes.filter((x) => x.amountHt !== null);
  const sansHt = lignes.length - ht.length;
  const total = (xs: typeof ht) => xs.reduce((n, x) => n.add(Money.of(x.amountHt!)), Money.zero());
  // « Froid Express » et « FROID EXPRESS » sont le même réparateur, comme sur la page des coûts (C06-447).
  const par = new Map<string, { nom: string; xs: typeof ht }>();
  for (const x of ht) {
    const nom = parReparateur
      ? x.repairer?.trim() || "Réparateur non noté"
      : sites.length > 1
        ? `${x.site} : ${x.equipmentName}`
        : x.equipmentName;
    const cle = parReparateur ? cleNom(nom) || nom : x.equipmentId;
    const deja = par.get(cle);
    if (deja) deja.xs.push(x);
    else par.set(cle, { nom, xs: [x] });
  }
  const rangs = [...par.values()].map(({ nom, xs }) => ({ nom, n: xs.length, ht: total(xs) }));
  rangs.sort((a, b) => b.ht.amount.comparedTo(a.ht.amount));
  const quand = `du ${fr(du)} au ${fr(au)}`;
  return {
    titre: "Réparations et entretien",
    texte: ht.length
      ? `${formatEUR(total(ht))} HT ${quand}, pour ${pluriel(ht.length, "dépense notée", "dépenses notées")}.${
          PLUS_CHERS.test(e.l.texte) || (parReparateur && rangs.length > 1 && lire("plus cher").test(e.l.texte))
            ? ` Le plus cher : « ${rangs[0]!.nom} », ${formatEUR(rangs[0]!.ht)} HT.`
            : ""
        }`
      : `Aucun montant hors taxes n'est connu ${quand}.`,
    certitude: !ht.length ? "absente" : sansHt ? "partielle" : "sure",
    ...(rangs.length > 1 || parReparateur
      ? {
          tableau: {
            colonnes: [parReparateur ? "Réparateur" : "Équipement", "Dépenses", "Montant HT"],
            lignes: rangs.slice(0, LIGNES_MAX).map((r) => [r.nom, String(r.n), formatEUR(r.ht)]),
            ...(rangs.length > LIGNES_MAX
              ? { reste: `${rangs.length - LIGNES_MAX} autres ${parReparateur ? "réparateurs" : "équipements"}.` }
              : {}),
          },
        }
      : {}),
    aSavoir: [
      "Je compte les factures rattachées aux équipements et les interventions chiffrées, entretien compris. Une facture pas encore rattachée n'y est pas.",
      ...(sansHt ? [`${pluriel(sansHt, "facture")} sans montant HT, hors de ce total.`] : []),
    ],
    liens: [{ href: "/administratif/pannes/couts", label: "Coûts de réparation" }],
  };
}

/** « J'ai combien de frigos ? », « liste de mes équipements » (C06-233). */
async function inventaire(e: Echange, sites: Site[]): Promise<Lu | null> {
  const tous = (
    await Promise.all(
      sites.map(async (s) =>
        (await equipmentRegister(e.ctx, s.id, e.now)).map((r) => ({
          name: r.equipment.name,
          kind: r.equipment.kind,
          ou: r.equipment.location,
          etat: r.blockingIssues ? "À l'arrêt" : r.openIssues ? "Panne en cours" : "Aucune panne notée",
          site: s.name,
        })),
      ),
    )
  ).flat();
  const ecrit = typeEcrit(e.l.texte);
  const general = lire("equipements?|appareils?").test(e.l.texte);
  const nommes = equipementsNommes(e.l.texte, tous);
  const vises = [...nommes, ...equipementsDuType(e.l.texte, tous).filter((x) => !nommes.includes(x))];
  // « Combien de salariés j'ai ? » : rien ici ne parle d'un équipement.
  if (!general && !ecrit && !vises.length) return null;
  const xs = vises.length ? vises : ecrit ? [] : tous;
  if (!xs.length)
    return {
      titre: "Vos équipements",
      texte: ecrit
        ? `Aucun équipement « ${ecrit} » n'est noté dans ALTAIR.`
        : "Aucun équipement n'est noté dans ALTAIR.",
      certitude: "absente",
    };
  return {
    titre: "Vos équipements",
    texte: `${pluriel(xs.length, "équipement noté", "équipements notés")} dans ALTAIR.`,
    tableau: {
      colonnes: ["Équipement", "Emplacement", "État"],
      lignes: xs
        .slice(0, LIGNES_MAX)
        .map((x) => [sites.length > 1 ? `${x.site} : ${x.name}` : x.name, x.ou ?? "—", x.etat]),
      ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres équipements.` } : {}),
    },
  };
}

const FICHES_MAX = 5;
/** « Le frigo du bar » : l'endroit dit juste après l'appareil. */
/** Une réponse par équipement nommé ; `null` si aucun n'est reconnu. */
async function fiches(e: Echange, sites: Site[], quoi: string): Promise<Lu | null> {
  const { ctx } = e;
  const tous = (await Promise.all(sites.map((s) => equipmentRegister(ctx, s.id, e.now)))).flat();
  const lus0 = (quoi === "identite" || quoi === "remarche" ? equipementsNommes : equipementsVises)(
    e.l.texte,
    tous.map((r) => ({ ...r, name: r.equipment.name, kind: r.equipment.kind })),
  );
  if (!lus0.length) return null;
  const { vises, dabord } = auLieuDit(e.l.texte, lus0, (r) => `${r.name} ${r.equipment.location ?? ""}`);
  if (quoi === "service") {
    // Le ramonage d'une hotte se note au registre : sa date y passe avant celle de la fiche.
    const auRegistre =
      vises.every((r) => r.equipment.kind === "hotte") &&
      hasPermission(ctx, "compliance.view") &&
      (await Promise.all(sites.map((s) => safetyRegister(ctx, s.id, e.today)))).some((r) =>
        r.due.some((d) => d.topic === "hotte" && d.last),
      );
    const noteSurLaFiche = vises.some((r) => r.lastServiceOn || r.nextDue);
    if (auRegistre || (!noteSurLaFiche && vises.every((r) => r.equipment.kind === "hotte"))) return null;
  }
  const dire = async (r: (typeof vises)[number]): Promise<{ dit: string; su: boolean }> => {
    const q = r.equipment;
    const nom =
      sites.length > 1 ? `« ${q.name} » (${sites.find((s) => s.id === q.establishmentId)!.name})` : `« ${q.name} »`;
    if (quoi === "depuis" || quoi === "signalee" || quoi === "remarche") {
      const [p] = await listIssues(ctx, q.establishmentId, { openOnly: true, equipmentId: q.id });
      // « La hotte est réparée ? » : la date de la réparation, quand elle est notée (C06-258).
      const reparee =
        quoi === "remarche" && !p
          ? (await listIssues(ctx, q.establishmentId, { equipmentId: q.id }))
              .filter((x) => x.status === "resolu" && x.resolvedAt)
              .sort((a, b) => b.resolvedAt!.getTime() - a.resolvedAt!.getTime())[0]
          : undefined;
      if (quoi === "remarche")
        return {
          dit: !p
            ? `Aucune panne en cours n'est notée pour ${nom} : ${
                reparee
                  ? `la panne « ${reparee.title} » a été réparée le ${fr(todayParis(reparee.resolvedAt!))}.`
                  : "il n'y a rien à clôturer."
              }`
            : `${nom} est encore noté en panne depuis le ${fr(todayParis(p.reportedAt))} : ${p.title}. Si l'appareil remarche, ${
                hasPermission(ctx, "maintenance.manage")
                  ? "ouvrez la panne depuis sa fiche et touchez « Marquer réparée »."
                  : "prévenez la personne qui suit les pannes, pour qu'elle la marque réparée."
              }`,
          su: true,
        };
      return {
        dit: p
          ? `${nom} est en panne depuis le ${fr(todayParis(p.reportedAt))} : ${p.title}, ${ISSUE_SEVERITIES.find((s) => s.code === p.severity)!.label.toLowerCase()}.`
          : `Aucune panne en cours n'est notée pour ${nom}.`,
        su: true,
      };
    }
    if (quoi === "identite") {
      const prix = !seesRepairCosts(ctx)
        ? null
        : q.purchasePriceHt
          ? `acheté ${formatEUR(Money.of(q.purchasePriceHt))} HT`
          : "prix d'achat non noté";
      const type = [q.brand, q.model].filter(Boolean).join(" ");
      return {
        dit: `${nom} : ${[
          type || "marque et modèle non notés",
          q.installedOn ? `en service depuis le ${fr(q.installedOn)}` : "mise en service non notée",
          prix,
        ]
          .filter(Boolean)
          .join(", ")}.`,
        su: !!(type || q.installedOn || (prix && q.purchasePriceHt)),
      };
    }
    if (quoi === "service")
      return {
        dit: `${nom} : ${r.lastServiceOn ? `dernier entretien le ${fr(r.lastServiceOn)}` : "aucun entretien passé n'est noté"}, ${
          r.nextDue
            ? `${r.due === "overdue" ? "prochain en retard depuis le" : "prochain prévu le"} ${fr(r.nextDue)}`
            : "aucune prochaine date n'est notée"
        }.`,
        su: !!(r.lastServiceOn || r.nextDue),
      };
    if (quoi === "appeler") {
      const xs = await whoToCall(ctx, {
        establishmentId: q.establishmentId,
        equipmentId: q.id,
        equipmentKind: q.kind,
        equipmentName: q.name,
        servicePartner: q.servicePartner,
        servicePhone: q.servicePhone,
      });
      return {
        dit: xs.length
          ? `Pour ${nom} : ${xs.map((x) => `${x.name}, ${x.phone ?? "numéro non noté"} (${x.why.charAt(0).toLowerCase()}${x.why.slice(1)})`).join(" ; ")}.`
          : `Aucun dépanneur n'est noté pour ${nom}.`,
        su: xs.length > 0,
      };
    }
    const frais = r.cost12Ht ? `${formatEUR(Money.of(r.cost12Ht))} HT de frais sur 12 mois` : null;
    if (quoi === "cout")
      return {
        dit: frais
          ? `${nom} : ${frais}, pour ${pluriel(r.priced12, "dépense notée", "dépenses notées")}.`
          : `Aucun montant n'est noté sur 12 mois pour ${nom}.`,
        su: !!frais,
      };
    return {
      dit: r.verdict
        ? `${nom} : les frais des 12 derniers mois atteignent ${r.verdict.ratioPct.toLocaleString("fr-FR")} % du prix d'achat${r.verdict.replace ? ", pensez au remplacement" : ", sous la moitié qui ferait penser au remplacement"}.`
        : `Je ne peux pas le dire pour ${nom} : ${q.purchasePriceHt ? "aucun montant de réparation n'est noté" : "son prix d'achat n'est pas noté"}.`,
      su: !!r.verdict,
    };
  };
  const lus = await Promise.all(vises.slice(0, FICHES_MAX).map(dire));
  return {
    titre:
      {
        depuis: "Panne en cours",
        signalee: "Panne en cours",
        appeler: "Qui appeler",
        cout: "Frais de réparation",
        service: "Entretien de l'équipement",
        remarche: "État de l'équipement",
        identite: "Fiche de l'équipement",
      }[quoi] ?? "Réparer ou remplacer",
    texte: `${dabord}${
      lus.length === 1
        ? lus[0]!.dit
        : `${pluriel(vises.length, "équipement correspond", "équipements correspondent")} à votre question.`
    }`,
    ...(lus.length > 1 ? { points: lus.map((x) => x.dit) } : {}),
    certitude: !lus.some((x) => x.su) ? "absente" : dabord ? "partielle" : "sure",
    aSavoir: [
      ...(quoi === "signalee" ? ["Le nom de la personne est sur la fiche de la panne, pas ici."] : []),
      ...(quoi === "remplacer" ? ["C'est une aide : l'âge de l'appareil et l'avis du réparateur comptent aussi."] : []),
      ...(vises.length > FICHES_MAX ? [`${FICHES_MAX} équipements lus sur ${vises.length} : précisez son nom.`] : []),
    ],
    liens: [
      vises.length === 1
        ? { href: `/administratif/pannes/${vises[0]!.equipment.id}`, label: "Ouvrir sa fiche" }
        : { href: "/administratif/pannes", label: "Pannes et entretien" },
    ],
  };
}

/** Moyens de secours notés au registre ; `null` si aucun : la règle générale répond alors. */
async function secours(e: Echange, sites: Site[], type: string): Promise<Lu | null> {
  const xs = (
    await Promise.all(
      sites.map(async (s) =>
        (await safetyRegister(e.ctx, s.id, e.today)).devices
          .filter((d) => d.kind === type)
          .map((d) => ({ site: s.name, ou: d.location, detail: d.detail })),
      ),
    )
  ).flat();
  if (!xs.length && type !== "coupure") return null;
  // Aucune consigne générale ne parle des coupures : « où est la coupure de gaz » recevait la coupure d'un temps partiel.
  if (!xs.length)
    return {
      titre: "Coupures de gaz et d'électricité",
      texte:
        "Leur emplacement n'est pas noté au registre de sécurité. Demandez à la direction, puis notez-le tout de suite.",
      certitude: "absente",
    };
  const label = DEVICE_KINDS.find((k) => k.code === type)!.label;
  return {
    titre: label,
    texte: `${pluriel(xs.length, "emplacement noté", "emplacements notés")} au registre de sécurité.`,
    tableau: {
      colonnes: ["Emplacement", "Précision"],
      lignes: xs.slice(0, LIGNES_MAX).map((x) => [sites.length > 1 ? `${x.site} : ${x.ou}` : x.ou, x.detail ?? "—"]),
      ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres emplacements.` } : {}),
    },
  };
}

async function protections(e: Echange, sites: Site[], quoi: "rendre" | "remis"): Promise<Lu> {
  const notes = (await Promise.all(sites.map((s) => workGear(e.ctx, s.id, e.today)))).flat();
  // Salarié parti dans un autre restaurant : son équipement est compté là-bas, une seule fois (C06-379).
  const actifs = notes.filter((g) => !g.cancelledAt && !g.returnedOn && !g.movedTo);
  // « Chaussures » : le mot de la question choisit le type, sinon tous.
  const types = TOPICS.epi.filter((t) => {
    const mot = t.code.split("_")[0]!.replace(/s$/, "");
    return t.code !== "autre" && lire(`${mot}s?`).test(e.l.texte);
  });
  // « Gants anti-coupure » : ce type-là, et non aussi les gants contre la chaleur.
  const precis = types.filter((t) => t.code.includes("_") && lire(t.code.split("_")[1]!).test(e.l.texte));
  const vises = precis.length ? precis : types;
  const xs = actifs.filter(
    (g) => (quoi === "rendre" ? g.leftOn : !g.leftOn) && (!vises.length || vises.some((t) => t.code === g.topic)),
  );
  const personnes = new Set(xs.map((g) => g.employeeId)).size;
  const par = new Map<string, number>();
  for (const g of xs) par.set(g.title, (par.get(g.title) ?? 0) + 1);
  return {
    titre: quoi === "rendre" ? "Équipements à récupérer" : "Équipements remis",
    texte: !xs.length
      ? quoi === "rendre"
        ? "Aucun équipement à récupérer : les salariés partis ont tout rendu, ou rien n'est noté."
        : `Aucune remise n'est notée au registre${vises.length === 1 ? ` pour « ${vises[0]!.label} »` : ""}.`
      : quoi === "rendre"
        ? `${pluriel(personnes, "salarié parti n'a", "salariés partis n'ont")} pas tout rendu.`
        : `${pluriel(personnes, "salarié en a", "salariés en ont")} reçu, d'après le registre.`,
    certitude: xs.length || quoi === "rendre" ? "sure" : "absente",
    ...(xs.length
      ? { tableau: { colonnes: ["Équipement", "Remises"], lignes: [...par].map(([t, n]) => [t, String(n)]) } }
      : {}),
    aSavoir: [SANS_NOM],
  };
}

async function declarer(e: Echange, sites: Site[]): Promise<Lu> {
  const xs = (await Promise.all(sites.map((s) => stopsToDeclare(e.ctx.organizationId, s.id, e.now, e.today, db))))
    .flat()
    .filter((s) => !s.declared);
  return {
    titre: "Accidents à déclarer",
    texte: xs.length
      ? `${pluriel(xs.length, "accident avec arrêt est", "accidents avec arrêt sont")} à déclarer à la CPAM${xs.some((s) => s.late) ? ", le délai de 48 heures est dépassé" : " sous 48 heures"}.`
      : "Aucun accident avec arrêt n'attend sa déclaration, d'après les absences notées.",
    aSavoir: [
      "Je lis les absences « accident » notées ces derniers jours. Un accident qui n'est pas noté n'y est pas.",
    ],
  };
}

/**
 * Accidents notés sur la période dite, un an sinon : des nombres et la date du dernier, jamais une personne ni une blessure.
 * Un accident bénin suivi d'un arrêt est le même accident : il n'est compté qu'avec les arrêts.
 */
async function accidents(e: Echange, sites: Site[], rh: boolean): Promise<Lu> {
  const lue = lirePeriode(e.l.texte, e.today)?.period;
  const du = lue?.from ?? addDays(e.today, -364),
    // La période s'arrête la veille pour les ventes ; un accident d'aujourd'hui, lui, compte déjà.
    au = lue && lue.to < addDays(e.today, -1) ? lue.to : e.today;
  const dedans = (on: string) => on >= du && on <= au;
  const org = e.ctx.organizationId;
  const lus = await Promise.all(
    sites.map(async (s) => {
      const notes = (await listAccidents(e.ctx, s.id, db, 5000)).filter((a) => !a.cancelledAt && dedans(a.occurredOn));
      const arrets = rh
        ? (await accidentStops(org, { establishmentId: s.id }, addDays(du, -7), ["accident_travail"], db)).filter((a) =>
            dedans(a.from),
          )
        : [];
      const suivis = rh ? await stopsAfterAccidents(org, notes, db) : new Map<string, string>();
      return {
        benins: notes.filter((a) => !suivis.has(a.id)).map((a) => a.occurredOn),
        arrets: arrets.map((a) => a.from),
      };
    }),
  );
  const benins = lus.flatMap((x) => x.benins),
    arrets = lus.flatMap((x) => x.arrets);
  const dernier = [...benins, ...arrets].sort().at(-1);
  const quand = `du ${fr(du)} au ${fr(au)}`;
  return {
    titre: "Accidents du travail notés",
    texte: dernier
      ? `${[
          ...(benins.length ? [pluriel(benins.length, "accident bénin", "accidents bénins")] : []),
          ...(arrets.length ? [pluriel(arrets.length, "accident avec arrêt", "accidents avec arrêt")] : []),
        ].join(" et ")} ${quand}. Le dernier : ${fr(dernier)}.`
      : `Aucun accident n'est noté ${quand}.`,
    aSavoir: [
      rh
        ? "Je lis le registre des accidents bénins et les arrêts « accident du travail » du planning. Un accident qui n'est pas noté n'y est pas."
        : "Je lis seulement le registre des accidents bénins. Un accident qui n'est pas noté n'y est pas.",
      SANS_NOM,
    ],
    liens: [{ href: "/administratif/securite#accidents", label: "Ouvrir les accidents bénins" }],
  };
}

const liste = (titre: string, texte: string) => bloc({ sujet: "definition", titre, texte, certitude: "partielle" });
const REMISES = liste(
  "Équipements remis à l'équipe",
  "Cette liste est réservée à la personne qui tient le registre de sécurité : demandez-la à la direction. Si un équipement de protection vous manque, dites-le avant de commencer le travail.",
);
const RESERVES = {
  declarer: liste(
    "Accidents à déclarer",
    "Cette liste est réservée à la personne qui tient le registre de sécurité : demandez-la à la direction. L'employeur déclare un accident du travail dans les 48 heures, hors dimanches et jours fériés. Si une personne s'est blessée, prévenez votre responsable aujourd'hui.",
  ),
  remis: REMISES,
  rendre: REMISES,
};

/** La réponse lue dans le registre ou dans les pannes. */
async function lireMateriel(e: Echange, sites: Site[], m: Materiel): Promise<Lu | null> {
  const { packs } = e.vue.view;
  return m.quoi === "historique"
    ? await historique(e, sites, m.reparees)
    : m.quoi === "secours"
      ? await secours(e, sites, m.type)
      : m.quoi === "rendre" || m.quoi === "remis"
        ? await protections(e, sites, m.quoi)
        : m.quoi === "declarer"
          ? await declarer(e, sites)
          : m.quoi === "accidents"
            ? await accidents(e, sites, packs.includes("rh"))
            : m.quoi === "graves"
              ? await graves(e, sites)
              : m.quoi === "ancienne"
                ? await anciennes(e, sites)
                : m.quoi === "liste"
                  ? await inventaire(e, sites)
                  : ((await fiches(e, sites, m.quoi)) ??
                    (m.quoi === "cout" &&
                    (REPARATIONS.test(e.l.texte) || PLUS_CHERS.test(e.l.texte)) &&
                    !typeEcrit(e.l.texte)
                      ? await depenses(e, sites)
                      : null));
}

/** Ce qui se lit dans le registre de sécurité, et non dans les pannes. */
const AU_REGISTRE = new Set<Materiel["quoi"]>(["secours", "rendre", "remis", "declarer", "accidents"]);

/** `seulementSecours` : l'emplacement noté passe avant le conseil général « regardez le registre ». */
export async function repondreMateriel(e: Echange, c: Cloture, seulementSecours = false): Promise<Reponse | null> {
  const { ctx, vue, l, site, tousSites, compte } = e;
  // « Depuis quand le four est en panne ? » est relu ailleurs comme un prix : les mots écrits décident.
  const ecrits = materielDemande(normaliser(e.motsEcrits));
  const m =
    compte || l.ordre
      ? null
      : seulementSecours
        ? ecrits
        : ecrits?.quoi === "depuis" || ecrits?.quoi === "remarche"
          ? ecrits
          : l.ouComment
            ? null
            : materielDemande(l.texte);
  if (!m) return null;
  // « Qui appeler pour le frigo ? » donnait la température à tenir : son dépanneur passe avant le conseil général, jamais
  // avant un danger (C06-278).
  const depanneur =
    m.quoi === "appeler" && !DANGER.test(normaliser(e.motsEcrits)) && !dangerDit(normaliser(e.motsEcrits));
  if (seulementSecours ? m.quoi !== "secours" && !depanneur : m.quoi === "secours") return null;
  const registre = AU_REGISTRE.has(m.quoi);
  // Réservé à la gestion du registre : « accidents à déclarer ? » donnait la cotisation foncière des entreprises (C06-324).
  if (connu(RESERVES, m.quoi) && !hasPermission(ctx, "compliance.manage")) return c.fin([RESERVES[m.quoi]], []);
  if (sujetPermis(ctx, vue.view, registre ? "documents" : "pannes") !== "oui") return null;
  // Remises et accidents : la page est réservée à la gestion du registre.
  if (registre && !hasPermission(ctx, m.quoi === "secours" ? "compliance.view" : "compliance.manage")) return null;
  if (m.quoi === "declarer" && !vue.view.packs.includes("rh")) return null;
  if ((m.quoi === "cout" || m.quoi === "remplacer") && !seesRepairCosts(ctx)) return null;
  const sites = site.id ? tousSites.filter((s) => s.id === site.id) : tousSites;
  if (!sites.length) return null;
  const lu = await lireMateriel(e, sites, m);
  if (!lu) return null;
  return c.fin(
    [
      bloc({
        sujet: registre ? "documents" : "pannes",
        titre: "",
        portee: sites.length > 1 ? "tous les établissements" : sites[0]!.name,
        certitude: "sure",
        sources: [registre ? "Administratif › Registre de sécurité" : "Administratif › pannes et entretien"],
        liens: [registre ? REGISTRE : { href: "/administratif/pannes", label: "Pannes et entretien" }],
        ...lu,
      }),
    ],
    [],
  );
}

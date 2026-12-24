/**
 * IA.LTAIR, l'assistant de direction (v0.907). Pas de service d'IA : la question est lue par des règles
 * (`src/lib/ialtair`), la réponse vient des calculs déjà faits par ALTAIR, avec leurs sources. Coût par question : zéro.
 *
 * - Lecture seule : aucune donnée du restaurant n'est modifiée ; une demande d'action ouvre la page où la personne confirme.
 * - Droits : chaque sujet exige ses droits et son module ouvert, revérifiés par les services et à la relecture de l'historique.
 * - Historique : `ai_conversations` et `ai_messages`, visible par son auteur seul, effacé après 12 mois sans question.
 */
import { and, asc, desc, eq, exists, gte, inArray, lt, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  canAccessEstablishment,
  hasPermission,
  PermissionDeniedError,
  type AccessContext,
} from "@/lib/auth/permissions";
import { DomainError, NotFoundError, isMalformedId } from "@/lib/errors";
import { INTENTION, INTENTIONS, lireQuestion, type IntentionId } from "@/lib/ialtair/intentions";
import { lirePeriode, nbJours, periodeImpossible, type PeriodeLue } from "@/lib/ialtair/periode";
import { peutDemander } from "@/lib/ialtair/droits";
import {
  documentDemande,
  heuresDUnePersonne,
  lieuDemande,
  nonPrisEnCompte,
  produitsVendus,
  quantiteVendue,
  salaireDUnePersonne,
  serviceDemande,
} from "@/lib/ialtair/precision";
import { calculer, definir, regleDuTravail, type Definition } from "@/lib/ialtair/savoir";
import { QUESTION_MAX, normaliser } from "@/lib/ialtair/texte";
import { enTexte, relireReponse, type Bloc, type Contexte, type Lien, type Reponse } from "@/lib/ialtair/reponse";
import { pathHidden, type ModuleView } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { listEstablishments } from "@/lib/services/account/structure";
import { writeAudit } from "@/lib/services/core/audit";
import { CONVERSATION_DAYS } from "@/lib/privacy/retention";
import { todayParis } from "@/lib/web/scope";
import { AI_DELETE_ACTION } from "@/lib/services/steering/ai-budget";
import * as finance from "@/lib/services/steering/ialtair-finance";
import { documentsQuiParlent, ventesDe, ventesDuService } from "@/lib/services/steering/ialtair-precision";
import * as terrain from "@/lib/services/steering/ialtair-terrain";
import { anomalies, compteRendu, rentabilite, type DemandeVue } from "@/lib/services/steering/ialtair-synthese";

export class IaltairError extends DomainError {}
/** Modèle inscrit dans l'historique : des règles, pas une IA. */
export const MODELE = "regles";
export const PAR_MINUTE = 20;
export const PAR_JOUR = 300;
const C = schema.aiConversations,
  M = schema.aiMessages;

const REPONSEURS: Partial<Record<IntentionId, (d: DemandeVue) => Promise<Bloc | Bloc[]>>> = {
  ca: finance.ca,
  couverts: finance.couverts,
  ventes_detail: finance.ventesDetail,
  meilleures_ventes: finance.meilleuresVentes,
  tva: finance.tva,
  paiements: finance.paiements,
  personnel: finance.personnel,
  matiere: finance.matiere,
  prime_cost: finance.primeCost,
  marge: finance.marge,
  resultat: finance.resultat,
  charges: finance.charges,
  tresorerie: finance.tresorerie,
  a_payer: finance.aPayer,
  prevision_ca: finance.prevision,
  objectif: finance.objectif,
  seuil: finance.seuil,
  achats: terrain.achats,
  hausses: terrain.hausses,
  prix_produit: terrain.prixProduit,
  livraisons: terrain.livraisons,
  avoirs: terrain.avoirs,
  stock: terrain.stock,
  plats: terrain.plats,
  equipe_jour: terrain.equipeJour,
  absences: terrain.absences,
  planning_propose: terrain.planningPropose,
  haccp: terrain.haccp,
  avis: terrain.avis,
  documents: terrain.documents,
  a_faire: terrain.aFaire,
  anomalies,
  rentabilite,
  compte_rendu: compteRendu,
};

/** Question suivante la plus naturelle après un sujet. */
const SUITES: Partial<Record<IntentionId, readonly string[]>> = {
  ca: ["Et la semaine dernière ?", "Quel est mon ticket moyen ?", "Quels sont les produits les plus vendus ?"],
  couverts: ["Et le mois dernier ?", "Quelle est la part du midi et du soir ?"],
  ventes_detail: ["Quel est mon meilleur jour de la semaine ?", "Quels sont les produits les plus vendus ?"],
  meilleures_ventes: ["Quels plats rapportent le plus ?", "Et le mois dernier ?"],
  personnel: ["Quel est mon prime cost ?", "Propose un planning pour la semaine prochaine"],
  matiere: ["Quels prix fournisseurs ont augmenté ?", "Quels plats rapportent le plus ?"],
  prime_cost: ["Comment améliorer ma rentabilité ?", "Et le mois dernier ?"],
  marge: ["Quels plats rapportent le plus ?", "Quel est mon résultat estimé ?"],
  resultat: ["Quelles sont mes plus grosses charges ?", "Quel est mon seuil de rentabilité ?"],
  charges: ["Quel est mon résultat estimé ?", "Quelles factures dois-je payer ?"],
  tresorerie: ["Quelles factures dois-je payer ?", "Quel CA est prévu la semaine prochaine ?"],
  a_payer: ["Combien ai-je en banque ?", "Combien ai-je acheté ce mois-ci ?"],
  prevision_ca: ["Propose un planning pour la semaine prochaine", "Où en est mon objectif du mois ?"],
  objectif: ["Quel CA est prévu cette semaine ?", "Comment améliorer ma rentabilité ?"],
  seuil: ["Quelles sont mes plus grosses charges ?", "Quel est mon résultat estimé ?"],
  achats: ["Quels prix fournisseurs ont augmenté ?", "Quelles livraisons sont attendues ?"],
  hausses: ["Comment améliorer ma rentabilité ?", "Combien ai-je acheté ce mois-ci ?"],
  livraisons: ["Quels avoirs sont en attente ?", "Quels produits sont en rupture ?"],
  avoirs: ["Combien ai-je acheté ce mois-ci ?"],
  stock: ["Quelles livraisons sont attendues ?"],
  prix_produit: ["Quels prix fournisseurs ont augmenté ?"],
  plats: ["Quels sont les produits les plus vendus ?", "Quel est mon coût matière ?"],
  equipe_jour: ["Qui travaille demain ?", "Qui est absent ce mois-ci ?"],
  absences: ["Qui travaille demain ?"],
  planning_propose: ["Quel CA est prévu la semaine prochaine ?", "Analyse ma masse salariale du mois"],
  haccp: ["Et la semaine dernière ?", "Quels documents administratifs sont à renouveler ?"],
  avis: ["Quels sont les produits les plus vendus ?"],
  documents: ["Que reste-t-il à faire en HACCP aujourd'hui ?"],
  a_faire: ["Y a-t-il des anomalies dans mes chiffres ?"],
  anomalies: ["Comment améliorer ma rentabilité ?", "Fais-moi le compte rendu du mois"],
  rentabilite: ["Quels plats rapportent le plus ?", "Y a-t-il des anomalies dans mes chiffres ?"],
  compte_rendu: ["Y a-t-il des anomalies dans mes chiffres ?", "Comment améliorer ma rentabilité ?"],
};

export interface Vue {
  view: ModuleView;
  isDemo: boolean;
  /** Pages du menu de ce compte qui parlent du sujet (calculées par l'écran, qui connaît le menu). */
  chercherPages?: (q: string) => Lien[];
}

/** Ce que cette personne peut demander : droits tenus et module ouvert. */
export const sujetPermis = (ctx: AccessContext, view: ModuleView, id: IntentionId): "oui" | "droit" | "module" => {
  const i = INTENTION[id];
  if (i.page && pathHidden(i.page, view)) return "module";
  return i.droits.every((p) => hasPermission(ctx, p)) ? "oui" : "droit";
};

/** Questions proposées à l'écran : une par sujet permis, dans l'ordre d'utilité pour la direction. */
const ORDRE_EXEMPLES: readonly IntentionId[] = [
  "ca",
  "compte_rendu",
  "anomalies",
  "personnel",
  "rentabilite",
  "prevision_ca",
  "equipe_jour",
  "a_faire",
  "a_payer",
  "plats",
  "livraisons",
  "stock",
  "haccp",
  "hausses",
  "documents",
  "avis",
  "achats",
  "tresorerie",
  "objectif",
  "resultat",
  "planning_propose",
  "absences",
];
export function exemples(ctx: AccessContext, view: ModuleView, n = 8): { sujet: string; question: string }[] {
  return ORDRE_EXEMPLES.filter((id) => sujetPermis(ctx, view, id) === "oui")
    .slice(0, n)
    .map((id) => ({ sujet: INTENTION[id].label, question: INTENTION[id].exemples[0]! }));
}

const bloc = (b: Partial<Bloc> & Pick<Bloc, "sujet" | "titre" | "texte">): Bloc => ({
  portee: null,
  certitude: "absente",
  ...b,
});
const ECRIRE: Lien = { href: "/idees?depuis=/ialtair", label: "Écrire à l'équipe ALTAIR" };

function blocDefinition(def: Definition, view: ModuleView): Bloc {
  return bloc({
    sujet: "definition",
    titre: def.titre,
    texte: def.texte,
    certitude: "sure",
    ...(def.formule ? { points: [`Calcul : ${def.formule}.`] } : {}),
    ...(def.source ? { sources: [def.source.label] } : {}),
    liens: [
      ...(def.source ? [{ href: def.source.url, label: "Lire la source officielle" }] : []),
      ...(def.page && !pathHidden(def.page.href, view) ? [def.page] : []),
    ],
  });
}

const capacites = (ctx: AccessContext, view: ModuleView): Bloc => {
  const sujets = INTENTIONS.filter(
    (i) => i.exemples.length && i.id !== "capacites" && sujetPermis(ctx, view, i.id) === "oui",
  );
  return bloc({
    sujet: "capacites",
    titre: "Ce que je sais faire",
    texte:
      "Je lis les données que vous voyez déjà dans ALTAIR et je vous réponds avec le calcul et sa source. Je fonctionne avec des règles et des calculs, sans service d'intelligence artificielle : si je ne comprends pas, je le dis.",
    certitude: "sure",
    tableau: { colonnes: ["Sujet", "Exemple de question"], lignes: sujets.map((i) => [i.label, i.exemples[0]!]) },
    aSavoir: ["Je ne modifie rien et je n'envoie rien : vous confirmez toujours vous-même, dans la page concernée."],
  });
};

/** « CA de novembre par rapport à octobre » : la période, et celle à laquelle la comparer. */
export function separerComparaison(texte: string): { principal: string; contre: string | null } {
  const m = /^(.*?) (?:par rapport (?:a|au|aux)|compares? (?:a|au|aux|avec)|contre|versus|vs|face (?:a|au)) (.+)$/.exec(
    texte,
  );
  // « par rapport au 1er au 15 octobre » : la plage a perdu son « du » dans « au ».
  if (m && m[1]) return { principal: m[1], contre: /^\d\w* (?:\w+ )?au \d/.test(m[2]!) ? `du ${m[2]!}` : m[2]! };
  const c = /^(?:compare|comparer|comparaison)(?: moi)? (.*?) (?:et|avec|a|au) (.+)$/.exec(texte);
  return c ? { principal: c[1]!, contre: c[2]! } : { principal: texte, contre: null };
}

/** L'établissement nommé dans la question (nom entier, ou mot qui n'appartient qu'à lui) ; retiré de la phrase lue. */
export function trouverSite(
  texte: string,
  sites: readonly { id: string; name: string }[],
): { id: string | null; tous: boolean; texte: string } {
  if (/(?:tous|toutes) (?:les |mes )?(?:etablissements|restaurants|adresses)|(?:le |du )?groupe entier/.test(texte))
    return { id: null, tous: true, texte };
  const noms = sites.map((s) => ({ s, nom: normaliser(s.name) }));
  const entier = noms
    .filter((x) => x.nom && ` ${texte} `.includes(` ${x.nom} `))
    .sort((a, b) => b.nom.length - a.nom.length)[0];
  if (entier)
    return {
      id: entier.s.id,
      tous: false,
      texte: ` ${texte} `
        .replace(` ${entier.nom} `, " ")
        .replace(/ (?:a|au|chez|de|du|pour|la|le)\s*$/, "")
        .trim(),
    };
  if (sites.length < 2) return { id: null, tous: false, texte };
  const mots = new Set(texte.split(" "));
  const seuls = noms.filter(({ nom }) =>
    nom
      .split(" ")
      .some(
        (w) =>
          w.length >= 4 &&
          !BANALS.has(w) &&
          mots.has(w) &&
          noms.filter((y) => y.nom.split(" ").includes(w)).length === 1,
      ),
  );
  return { id: seuls.length === 1 ? seuls[0]!.s.id : null, tous: false, texte };
}
/** Mots trop courants pour désigner à eux seuls un établissement. */
const BANALS = new Set(
  "restaurant brasserie bistrot bistro cafe caisse marche table maison cuisine chez grand petit bar comptoir banque terrasse service carte menu chef jour soir midi semaine".split(
    " ",
  ),
);

/** Une question de ventes qui précise un produit, un endroit ou un service ne reçoit pas le total à la place. */
const VENTES_FILTRABLES = new Set<IntentionId>(["ca", "meilleures_ventes", "ventes_detail"]);
async function repondreSujet(id: IntentionId, d: DemandeVue): Promise<Bloc[]> {
  if (VENTES_FILTRABLES.has(id)) {
    const produits = produitsVendus(d.texte),
      lieu = lieuDemande(d.texte),
      service =
        id === "ca" || (id === "ventes_detail" && !/quel|heure|jour|meilleur|pire/.test(d.texte))
          ? serviceDemande(d.texte)
          : null;
    if (produits.length) {
      const blocs = await Promise.all(produits.map((x) => ventesDe(d, x, x === lieu ? "endroit" : "article")));
      return service ? blocs.map((b) => sansPrecision(b, [service])) : blocs;
    }
    if (lieu) return [await ventesDe(d, lieu, "endroit")];
    if (service) return [await ventesDuService(d, service)];
  }
  const mots = id === "documents" ? documentDemande(d.texte) : null;
  if (mots) return [await documentsQuiParlent(d, mots)];
  const r = await REPONSEURS[id]!(d);
  const blocs = Array.isArray(r) ? r : [r];
  const ignores = nonPrisEnCompte(d.texte, id);
  return ignores.length ? blocs.map((b, i) => (i ? b : sansPrecision(b, ignores))) : blocs;
}
/** Le chiffre donné est un total : la réponse écrit ce qu'elle n'a pas su séparer. */
const sansPrecision = (b: Bloc, mots: readonly string[]): Bloc =>
  b.certitude === "absente"
    ? b
    : {
        ...b,
        texte: `${b.texte} Attention : ce chiffre compte tout, je ne sais pas isoler ${mots.map((m) => `« ${m} »`).join(" ni ")}.`,
        certitude: "partielle",
      };

const SANS_SUITE = new Set<IntentionId>(["capacites", "politesse", "definition", "calcul", "page", "action"]);

/** Répond à une question. Aucune écriture : l'historique est tenu par `demander`. */
export async function repondre(
  ctx: AccessContext,
  brut: string,
  vue: Vue,
  avant: Contexte | null = null,
  now: Date = new Date(),
): Promise<Reponse> {
  const today = todayParis(now);
  const tousSites = (await listEstablishments(ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const site = trouverSite(normaliser(brut), tousSites);
  const l = lireQuestion(site.texte || brut);
  const fin = (blocs: Bloc[], suites: readonly string[], contexte: Contexte | null = avant): Reponse => ({
    v: 1,
    blocs,
    suites: [...suites],
    contexte,
  });
  /** Sujets proches d'abord : une question mal lue se rattrape en un clic. */
  const proches = () =>
    l.autres
      .filter((i) => !SANS_SUITE.has(i) && sujetPermis(ctx, vue.view, i) === "oui")
      .slice(0, 3)
      .map((i) => INTENTION[i].exemples[0]!);
  const propose = () => exemples(ctx, vue.view, 4).map((e) => e.question);
  if (!l.texte)
    return fin([bloc({ sujet: "incompris", titre: "Question vide", texte: "Écrivez votre question." })], propose());

  const calcul = calculer(l.texte);
  if (calcul)
    return fin(
      [bloc({ sujet: "calcul", titre: calcul.titre, texte: calcul.texte, points: calcul.detail, certitude: "sure" })],
      [],
    );
  const def = definir(l.texte);
  if (def) return fin([blocDefinition(def, vue.view)], []);
  const regle = regleDuTravail(l.texte, l.devine ? 0 : l.intentions.length);
  if (regle) {
    const b = blocDefinition(regle, vue.view);
    // « Les heures sup d'Alex » : la règle est donnée, mais ce n'est pas le compte de cette personne.
    return fin(
      [
        heuresDUnePersonne(l.texte)
          ? {
              ...b,
              texte: `Je ne compte pas les heures d'une seule personne : elles sont dans sa fiche. Voici la règle générale. ${b.texte}`,
              certitude: "partielle",
            }
          : b,
      ],
      [],
    );
  }

  const pages = (q: string) =>
    (vue.chercherPages?.(q) ?? []).filter((x) => !pathHidden(x.href.split("?")[0]!, vue.view)).slice(0, 5);
  // Mots cherchés dans les documents : lus tels qu'ils sont écrits, sans correction d'orthographe.
  const ecrit = normaliser(site.texte || brut);
  const dansDocuments = documentDemande(ecrit) !== null;
  if (l.ordre) {
    const objet = l.texte.slice(l.texte.indexOf(" ") + 1);
    const sujets = l.intentions.filter((i) => INTENTION[i].page && sujetPermis(ctx, vue.view, i) === "oui");
    return fin(
      [
        bloc({
          sujet: "action",
          titre: "Je ne fais aucune action à votre place",
          texte:
            "Pour votre sécurité, je lis et je calcule, mais je ne modifie, n'envoie et ne paie rien. Vous confirmez vous-même dans la page concernée.",
          certitude: "sure",
          liens: uniques([
            ...pages(motsUtiles(objet)),
            ...sujets.map((i) => ({ href: INTENTION[i].page!, label: INTENTION[i].label })),
          ]).slice(0, 4),
        }),
      ],
      [],
    );
  }
  if (l.ouComment && !dansDocuments) {
    const trouves = uniques([
      ...pages(motsUtiles(l.texte)),
      ...l.intentions
        .filter((i) => INTENTION[i].page && sujetPermis(ctx, vue.view, i) === "oui")
        .map((i) => ({ href: INTENTION[i].page!, label: INTENTION[i].label })),
    ]).slice(0, 5);
    if (trouves.length)
      return fin(
        [
          bloc({
            sujet: "page",
            titre: "C'est ici",
            texte:
              trouves.length === 1
                ? `Ouvrez « ${trouves[0]!.label} ».`
                : "Voici les pages qui en parlent, la plus proche en premier.",
            certitude: "sure",
            liens: trouves,
          }),
        ],
        [],
      );
  }

  if (salaireDUnePersonne(l.texte))
    return fin(
      [
        bloc({
          sujet: "page",
          titre: "Salaire d'une personne",
          texte:
            "Je ne donne pas la rémunération d'une seule personne : c'est une donnée personnelle. Elle est dans sa fiche, ouverte aux comptes qui en ont le droit.",
          liens: [
            ...(hasPermission(ctx, "team.view") && !pathHidden("/equipe", vue.view)
              ? [{ href: "/equipe", label: "Ouvrir l'équipe" }]
              : []),
          ],
        }),
      ],
      sujetPermis(ctx, vue.view, "personnel") === "oui" ? [INTENTION.personnel.exemples[0]!] : [],
    );
  const impossible = periodeImpossible(l.texte, today);
  if (impossible) return fin([bloc({ sujet: "incompris", titre: "Date à vérifier", texte: impossible })], []);

  // Sujets, période et établissement ; « et la semaine dernière ? » reprend ce qui n'est pas redit.
  const { principal, contre } = separerComparaison(l.texte);
  const aPeriode = lirePeriode(principal, today) !== null;
  let sujets: IntentionId[] = dansDocuments
    ? ["documents"]
    : !l.intentions.length && quantiteVendue(l.texte)
      ? ["ca"]
      : l.intentions;
  const reprend = !!avant && (l.suite || !sujets.length) && (aPeriode || !!site.id || site.tous || sujets.length > 0);
  if (!sujets.length && reprend) sujets = avant!.sujets;
  const textePeriode = aPeriode ? principal : reprend ? (avant!.periode ?? null) : null;
  const choisi = site.id ?? (site.tous ? null : reprend ? avant!.etablissement : null);
  const sites = choisi && tousSites.some((s) => s.id === choisi) ? tousSites.filter((s) => s.id === choisi) : tousSites;

  if (!sujets.length) {
    const trouvees = pages(motsUtiles(l.texte));
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "Je n'ai pas compris",
          texte: aPeriode
            ? "J'ai compris la période, mais pas ce que vous voulez savoir. Précisez par exemple « le CA » ou « la masse salariale »."
            : "Je préfère le dire plutôt que d'inventer une réponse. Essayez avec d'autres mots, ou une des questions ci-dessous.",
          liens: [...trouvees, ECRIRE],
        }),
      ],
      uniquesTexte([...proches(), ...propose()]).slice(0, 4),
    );
  }
  if (sujets[0] === "politesse")
    return fin(
      [
        bloc({
          sujet: "politesse",
          titre: "IA.LTAIR",
          texte: /merci|super|parfait/.test(l.texte)
            ? "Avec plaisir. Une autre question ?"
            : "Bonjour. Que voulez-vous savoir sur votre restaurant ?",
          certitude: "sure",
        }),
      ],
      propose(),
    );
  if (sujets[0] === "capacites") return fin([capacites(ctx, vue.view)], propose());

  const lire = (texte: string | null, sujet: IntentionId) =>
    texte ? lirePeriode(texte, today, INTENTION[sujet].sens === "futur") : null;
  const blocs = await Promise.all(
    sujets.map(async (id): Promise<Bloc[]> => {
      const i = INTENTION[id];
      const permis = sujetPermis(ctx, vue.view, id);
      if (permis === "module")
        return [
          bloc({
            sujet: "module",
            titre: i.label,
            texte: "Ce module n'est pas ouvert dans votre ALTAIR : je n'ai pas ces données.",
          }),
        ];
      if (permis === "droit")
        return [
          bloc({
            sujet: "refus",
            titre: i.label,
            texte: "Votre compte n'a pas accès à ces données. Demandez l'accès au propriétaire du compte ALTAIR.",
          }),
        ];
      if (!sites.length && id !== "a_faire")
        return [
          bloc({ sujet: "erreur", titre: i.label, texte: "Aucun établissement n'est encore créé dans votre compte." }),
        ];
      const periode = lire(textePeriode, id);
      try {
        return await repondreSujet(id, {
          ctx,
          sites,
          ids: sites.map((s) => s.id),
          total: tousSites.length,
          today,
          now,
          texte: dansDocuments ? ecrit : l.texte,
          periode,
          contre: periode ? reference(periode, contre, today) : null,
          packs: vue.view.packs,
          view: vue.view,
          isDemo: vue.isDemo,
        });
      } catch (e) {
        if (e instanceof PermissionDeniedError)
          return [
            bloc({
              sujet: "refus",
              titre: i.label,
              texte: "Votre compte n'a pas accès à toutes les données nécessaires.",
            }),
          ];
        if (e instanceof DomainError) return [bloc({ sujet: "erreur", titre: i.label, texte: e.message })];
        console.error("[ialtair]", id, e);
        return [
          bloc({
            sujet: "erreur",
            titre: i.label,
            texte: "Le calcul n'a pas abouti. Je ne donne pas de chiffre incertain : réessayez dans un instant.",
            liens: i.page ? [{ href: i.page, label: "Ouvrir la page" }] : [],
          }),
        ];
      }
    }),
  );
  const suites = uniquesTexte([...proches().slice(0, l.incertain ? 2 : 1), ...sujets.flatMap((s) => SUITES[s] ?? [])])
    .filter((q) => lireQuestion(q).intentions.every((x) => sujetPermis(ctx, vue.view, x) === "oui"))
    .slice(0, l.autres.length ? 4 : 3);
  const gardes = sujets.filter((s) => !SANS_SUITE.has(s));
  return fin(blocs.flat(), suites, {
    sujets: gardes,
    periode: textePeriode,
    etablissement: sites.length === 1 && tousSites.length > 1 ? sites[0]!.id : null,
  });
}

/** Période de comparaison écrite, ramenée à la même durée quand la première est en cours. */
function reference(p: PeriodeLue, contre: string | null, today: string): PeriodeLue | null {
  const r = contre ? lirePeriode(contre, today) : null;
  // « novembre par rapport à l'an dernier » : la comparaison à un an est déjà dans chaque réponse.
  if (!r || (r.nature !== p.nature && r.nature === "annee")) return null;
  if (!p.enCours) return r;
  const to = addDaysIso(r.entiere.from, nbJours(p.period) - 1);
  return { ...r, period: { from: r.entiere.from, to: to < r.entiere.to ? to : r.entiere.to } };
}

/** Mots qui portent le sens d'une recherche de page : « comment ajouter un salarié » cherche « salarie ». */
const VIDES = new Set(
  "ou est sont se trouve trouvent trouver je tu on nous vous puis peut peux voir comment faire pour ajouter creer modifier supprimer supprime changer imprimer envoyer envoie saisir importer relier connecter commander exporter telecharger inviter valider enregistrer declarer publier repondre ouvre ouvrir affiche montre va sur aller a dans cherche recherche moi me le la les l un une des du de d mon ma mes mon au aux page pages cette ce ces svp stp merci en et est que qui quoi avec".split(
    " ",
  ),
);
export const motsUtiles = (texte: string) =>
  texte
    .split(" ")
    .filter((w) => w.length > 1 && !VIDES.has(w) && !/^\d/.test(w))
    .join(" ");
const uniques = (xs: Lien[]) => [...new Map(xs.map((x) => [x.href.split("?")[0], x])).values()];
const uniquesTexte = (xs: string[]) => [...new Set(xs)];

/* ───────── Historique ───────── */

const verifier = (ctx: AccessContext) => {
  if (!peutDemander(ctx)) throw new PermissionDeniedError("ai.use");
};
const aMoi = (ctx: AccessContext) => and(eq(C.organizationId, ctx.organizationId), eq(C.userId, ctx.userId));

async function maConversation(ctx: AccessContext, id: string, dbx: DB) {
  try {
    const [c] = await dbx
      .select()
      .from(C)
      .where(and(aMoi(ctx), eq(C.id, id)));
    if (c) return c;
  } catch (e) {
    if (!isMalformedId(e)) throw e;
  }
  throw new NotFoundError("Conversation introuvable.");
}

/** Droits retirés ou établissement fermé depuis la réponse : le bloc enregistré n'est plus montré. */
function relireAvecDroits(ctx: AccessContext, view: ModuleView, r: Reponse, sites: readonly string[]): Reponse {
  const hors = sites.some((id) => !canAccessEstablishment(ctx, id));
  return {
    ...r,
    blocs: r.blocs.map((b) =>
      b.sujet in INTENTION &&
      (sujetPermis(ctx, view, b.sujet as IntentionId) !== "oui" ||
        (hors && INTENTION[b.sujet as IntentionId].droits.length > 0))
        ? bloc({
            sujet: "refus",
            titre: b.titre,
            texte: "Vous n'avez plus accès à ces données : la réponse est masquée.",
          })
        : b,
    ),
  };
}
const sitesDe = (outils: unknown): string[] => {
  const o = Array.isArray(outils)
    ? (outils as { name?: string; input?: unknown }[]).find((x) => x?.name === "sites")
    : null;
  return Array.isArray(o?.input) ? (o.input as unknown[]).filter((x): x is string => typeof x === "string") : [];
};

export interface MessageLu {
  id: string;
  auteur: "personne" | "ialtair";
  texte: string;
  reponse: Reponse | null;
  le: Date;
}

/** Pose une question et enregistre l'échange dans la conversation de la personne. */
export async function demander(
  ctx: AccessContext,
  input: { question: string; conversationId?: string | null },
  vue: Vue,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ conversationId: string }> {
  verifier(ctx);
  const question = input.question.replace(/\s+/g, " ").trim();
  if (question.length < 2) throw new IaltairError("Écrivez votre question.");
  if (question.length > QUESTION_MAX)
    throw new IaltairError(`Question trop longue : ${QUESTION_MAX} caractères au plus.`);
  const conv = input.conversationId ? await maConversation(ctx, input.conversationId, dbx) : null;

  const depuis = (ms: number) => new Date(now.getTime() - ms);
  const [n] = await dbx
    .select({
      minute: sql<number>`count(*) FILTER (WHERE ${M.createdAt} > ${depuis(60_000).toISOString()}::timestamptz)::int`,
      jour: sql<number>`count(*)::int`,
    })
    .from(M)
    .innerJoin(C, eq(C.id, M.conversationId))
    .where(and(aMoi(ctx), eq(M.role, "user"), gte(M.createdAt, depuis(86_400_000))));
  if ((n?.minute ?? 0) >= PAR_MINUTE) throw new IaltairError("Beaucoup de questions d'un coup : attendez une minute.");
  if ((n?.jour ?? 0) >= PAR_JOUR) throw new IaltairError(`${PAR_JOUR} questions par jour au plus : réessayez demain.`);

  const [dernier] = conv
    ? await dbx
        .select({ tools: M.tools })
        .from(M)
        .where(and(eq(M.conversationId, conv.id), eq(M.role, "assistant")))
        .orderBy(desc(M.createdAt))
        .limit(1)
    : [];
  const avant = dernier ? (relireReponse(dernier.tools)?.contexte ?? null) : null;
  const reponse = await repondre(ctx, question, vue, avant, now);
  const sites = (await listEstablishments(ctx)).map((r) => r.e.id);

  return dbx.transaction(async (tx) => {
    const id =
      conv?.id ??
      (
        await tx
          .insert(C)
          .values({ organizationId: ctx.organizationId, userId: ctx.userId, title: question.slice(0, 80) })
          .returning({ id: C.id })
      )[0]!.id;
    const commun = { organizationId: ctx.organizationId, conversationId: id };
    const t = new Date();
    await tx.insert(M).values([
      { ...commun, role: "user", content: question, createdAt: t },
      {
        ...commun,
        role: "assistant",
        content: enTexte(reponse),
        tools: [
          { name: "ialtair", input: reponse },
          { name: "sites", input: reponse.contexte?.etablissement ? [reponse.contexte.etablissement] : sites },
        ],
        model: MODELE,
        // La réponse suit toujours sa question, même enregistrées dans la même milliseconde.
        createdAt: new Date(t.getTime() + 1),
      },
    ]);
    if (conv)
      await tx
        .update(C)
        .set({ updatedAt: t })
        .where(and(aMoi(ctx), eq(C.id, id)));
    // Ménage : ses conversations sans question depuis un an, au fil de l'eau (aucune tâche de fond).
    else await tx.delete(C).where(and(aMoi(ctx), lt(C.updatedAt, depuis(CONVERSATION_DAYS * 86_400_000))));
    return { conversationId: id };
  });
}

const parRegles = (dbx: DB) =>
  exists(
    dbx
      .select({ un: sql`1` })
      .from(M)
      .where(and(eq(M.conversationId, C.id), eq(M.model, MODELE))),
  );

/** Conversations de la personne, la plus récente d'abord (celles de l'ancien assistant à clé ne sont pas reprises). */
export async function listerConversations(ctx: AccessContext, limite = 30, dbx: DB = defaultDb) {
  verifier(ctx);
  return dbx
    .select({ id: C.id, titre: C.title, le: C.updatedAt })
    .from(C)
    .where(and(aMoi(ctx), parRegles(dbx)))
    .orderBy(desc(C.updatedAt))
    .limit(limite);
}

/** Les 40 derniers échanges d'une conversation. */
export async function lireConversation(
  ctx: AccessContext,
  id: string,
  view: ModuleView,
  dbx: DB = defaultDb,
): Promise<{ id: string; titre: string; messages: MessageLu[] }> {
  verifier(ctx);
  const c = await maConversation(ctx, id, dbx);
  const derniers = dbx
    .select({ id: M.id })
    .from(M)
    .where(eq(M.conversationId, c.id))
    .orderBy(desc(M.createdAt))
    .limit(80);
  const rows = await dbx.select().from(M).where(inArray(M.id, derniers)).orderBy(asc(M.createdAt));
  return {
    id: c.id,
    titre: c.title,
    messages: rows.map((m) => {
      const r = m.role === "assistant" ? relireReponse(m.tools) : null;
      return {
        id: m.id,
        auteur: m.role === "user" ? "personne" : "ialtair",
        texte: m.role === "user" ? m.content : "",
        reponse: r ? relireAvecDroits(ctx, view, r, sitesDe(m.tools)) : null,
        le: m.createdAt,
      };
    }),
  };
}

export async function supprimerConversation(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  verifier(ctx);
  const c = await maConversation(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(C).where(and(aMoi(ctx), eq(C.id, c.id)));
    // Le journal garde le geste, jamais le contenu des questions.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: AI_DELETE_ACTION,
      entityType: "ai_conversation",
      entityId: c.id,
    });
  });
}

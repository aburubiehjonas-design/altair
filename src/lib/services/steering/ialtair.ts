/**
 * IA.LTAIR, l'assistant de direction (v0.907). Pas de service d'IA : la question est lue par des règles
 * (`src/lib/ialtair`), la réponse vient des calculs déjà faits par ALTAIR, avec leurs sources. Coût par question : zéro.
 *
 * - Lecture seule : aucune donnée du restaurant n'est modifiée ; une demande d'action ouvre la page où la personne confirme.
 * - Droits : chaque sujet exige ses droits et son module ouvert, revérifiés par les services et à la relecture de l'historique.
 * - Historique : `ai_conversations` et `ai_messages`, visible par son auteur seul, effacé après 12 mois sans question.
 */
import { calculette } from "@/lib/ialtair/calculette";
import { direPaiement, signalerOublis } from "@/lib/ialtair/mots-oublies";
import { direRang } from "@/lib/ialtair/rang";
import { direTendance } from "@/lib/ialtair/tendance";
import { type AccessContext, hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { publicHolidays } from "@/lib/forecast/calendar";
import { SITES_MAX, TROP_BEAU } from "@/lib/services/steering/ialtair-commun";
import { DomainError } from "@/lib/errors";
import { lireQuestion, sansFautes, INTENTION, type IntentionId } from "@/lib/ialtair/intentions";
import { controlesDemandes } from "@/lib/ialtair/controles";
import {
  lirePeriode,
  seulementPeriode,
  periodeParDefaut,
  periodeRelative,
  nomJour,
  periodeTexte,
  periodeImpossible,
  completerDates,
  type PeriodeLue,
} from "@/lib/ialtair/periode";
import { stockDemande, produitDeSuite, chezQui } from "@/lib/ialtair/filtres";
import {
  produitVendu,
  moisAClasser,
  demandeNouveaux,
  produitsQuiBougentDans,
  priseDemandee,
  demandeJoursDeCouverts,
  demandeCouvertsParJour,
  simulationDemandee,
  demandeDeparts,
  motDePasseDemande,
  heuresDUnePersonne,
  demandeRepos,
  demandeReposDe,
  demandeAlertesPlanning,
  demandeHeuresSup,
  documentDemande,
  donneePersonnelle,
  salaireDUnePersonne,
  ventesParServeur,
  paiementDemande,
  canalDemande,
  serviceDemande,
  quantiteVendue,
  demandeHeures,
  produitsVendus,
} from "@/lib/ialtair/precision";
import { listEmployees } from "@/lib/services/team/team-lecture";
import {
  definir,
  memeCalcul,
  calculer,
  demandeSmic,
  heuresDuSmic,
  smicDuJour,
  jourFerie,
  vacancesScolaires,
  tauxTva,
  regleDuTravail,
} from "@/lib/ialtair/savoir";
import { DEJA_FAIT } from "@/lib/ialtair/deja-fait";
import { appareilDecrit, degreAnnonce, temperatureConseillee } from "@/lib/ialtair/froid";
import { deuxProduits } from "@/lib/ialtair/familles";
import { toDecimal } from "@/lib/finance";
import { gardeSonChiffre, gesteDemande, guidesPour, demandeUnCompte } from "@/lib/ialtair/gestes";
import { type HelpGuide } from "@/lib/help";
import { embaucheDemandee } from "@/lib/ialtair/embauche";
import { calendrierDemande } from "@/lib/ialtair/calendrier";
import { urgenceDemandee, blessureDite, FILET_URGENCE } from "@/lib/ialtair/urgences";
import { usageDemande } from "@/lib/ialtair/usages";
import { remplacer, phraseLue } from "@/lib/ialtair/noms";
import { normaliser, majuscule } from "@/lib/ialtair/texte";
import { relance, calculNomme, relire } from "@/lib/ialtair/relance";
import { type Lien, type Contexte, type Bloc, type Reponse } from "@/lib/ialtair/reponse";
import { type Avant, relireApresUneRegle, relireSuite } from "@/lib/ialtair/suites";
import { classerSites } from "@/lib/ialtair/classement-sites";
import { type ModuleView, pathHidden } from "@/lib/modules/packs";
import { addMonths } from "@/lib/ops/rules";
import { addDaysIso } from "@/lib/reports/period";
import { listEstablishments } from "@/lib/services/account/structure";
import { todayParis } from "@/lib/web/scope";
import * as finance from "@/lib/services/steering/ialtair-finance";
import * as calculs from "@/lib/services/steering/ialtair-calculs";
import { relireRaccourci, relireEcart, sansMotsDuCalcul, phraseDuCalcul } from "@/lib/ialtair/calculs";
import { lastSalesDays } from "@/lib/services/finance/sales";
import { coutEmbauche } from "@/lib/services/steering/ialtair-embauche";
import * as presence from "@/lib/services/steering/ialtair-presence";
import { type DemandeVue } from "@/lib/services/steering/ialtair-synthese";
import {
  MEME_QUESTION,
  SUR_UNE_PERSONNE,
  QUEL_SITE,
  UN_PAR_SITE,
  LUS_ENSEMBLE,
  VENTES_FILTRABLES,
  precise,
  CHEZ_UN_FOURNISSEUR,
  SANS_SUITE,
  AVENIR,
  PAR_SITE,
  repondreSujet,
} from "@/lib/services/steering/ialtair-sujets";
import {
  motsDePeriode,
  uniques,
  motsUtiles,
  SALAIRE_DE,
  periodeEcrite,
  uniquesTexte,
  reference,
  unAnPlusTot,
  COMPARE,
  SUR_DEUX_PERIODES,
  SE_COMPARENT,
  sansRedite,
} from "@/lib/services/steering/ialtair-periodes";
import { sansSites, trouverSite, separerComparaison, EN_FACE } from "@/lib/services/steering/ialtair-sites";
import { suiteChiffree, suiteDe, rangDemande } from "@/lib/services/steering/ialtair-suites";
import { compteDe } from "@/lib/services/steering/ialtair-base";
import {
  blocDefinition,
  bloc,
  sujetPermis,
  exemples,
  blocGuide,
  ECRIRE,
  capacites,
} from "@/lib/services/steering/ialtair-exemples";
import { MATERIEL, LIMITES } from "@/lib/services/steering/ialtair-limites";
import { SUITES } from "@/lib/services/steering/ialtair-reponseurs";

export interface Vue {
  view: ModuleView;
  isDemo: boolean;
  /** Pages du menu de ce compte qui parlent du sujet (calculées par l'écran, qui connaît le menu). */
  chercherPages?: (q: string) => Lien[];
  /** Guides de l'Aide que ce compte peut suivre (calculés par l'écran, qui connaît ses droits et son appareil). */
  guides?: () => Promise<readonly HelpGuide[]>;
}

/** « Au café », « le midi », « les desserts » écrits seuls après une réponse : la suite de la question, sans son « et ». */
function avecEt(t: string, avant: Contexte, sites: readonly { name: string }[]): string | null {
  const mots = t.split(" ");
  if (mots.length > 4) return null;
  // Le mot propre à une adresse : « brasserie » pour « Brasserie Démo ».
  const noms = sites.map((s) => normaliser(s.name).split(" "));
  const dernier = mots.at(-1)!;
  if (sites.length > 1 && noms.filter((n) => n.includes(dernier)).length === 1) {
    if (/^(?:et )?\w+$/.test(t)) return `et a la ${dernier}`;
    if (/^(?:au|a la|a l|chez) \w+$/.test(t)) return `et ${t}`;
    // « CA de la brasserie », puis « et du café ? » : l'autre adresse, et non les cafés vendus.
    if (avant.etablissement && /^(?:et )?(?:du|de la|de l|celui du|celui de la|pour (?:le|la)|le|la) \w+$/.test(t))
      return `et a la ${dernier}`;
  }
  if (
    sites.length > 1 &&
    avant.etablissement &&
    !relance(t, avant.sujets) &&
    /^(?:et )?(?:les deux|(?:les |la )?(?:tous|toutes|totalite|total|deux))(?: (?:ensemble|reunis|confondus|restaurants?|etablissements?))*$/.test(
      t,
    )
  )
    return "et tous les restaurants";
  if (mots.length > 3) return null;
  if (/^(?:(?:le|ce|au) )?(?:midi|soir|matin)$/.test(t)) return `et ${t}`;
  if (!avant.sujets.some((x) => MEME_QUESTION[x]) || !/^(?:les?|la|l|des|du|de la) \w+$/.test(t)) return null;
  const seul = lireQuestion(relireRaccourci(t));
  const produit = seul.intentions.every((x) => seul.devine && MEME_QUESTION[x]);
  return produit && !relance(t, avant.sujets) && !/^le \w+di$/.test(t) ? `et ${t}` : null;
}

/** La question d'avant, avec la période de sa réponse, telle que `relireSuite` la reprend. */
/** « Depuis le 1er janvier » : « du 01/01/2025 au 23/12/2025 », les mêmes jours un an plus tôt. */
function memesJoursAvant(quand: string, today: string): string | null {
  const p = quand ? lirePeriode(quand, today) : null;
  if (!p) return null;
  const jour = (iso: string) => addMonths(iso, -12).split("-").reverse().join("/");
  return `du ${jour(p.period.from)} au ${jour(p.period.to)}`;
}

function avantLu(avant: Contexte, today: string): Avant {
  const dit = avant.precision ?? avant.question ?? "";
  const date = /^\d{2}\/\d{2}\/\d{4}$/.test(avant.periode ?? "");
  const quand = date ? `le ${avant.periode}` : motsDePeriode(avant.periode ?? "", today);
  const sien = motsDePeriode(dit, today);
  return {
    sujets: avant.sujets,
    quand,
    unAnAvant: memesJoursAvant(quand, today),
    contre: avant.contre ? motsDePeriode(avant.contre, today) || null : null,
    derniere: avant.derniere ?? "",
    question: !quand || sien === quand ? dit : sien ? dit.replace(sien, quand) : `${dit} ${quand}`.trim(),
    produit: avant.sujets[0] === "stock" ? stockDemande(dit) : produitVendu(dit),
    // « Hier » n'est pas un jeudi que l'on compare au jeudi d'avant ; « samedi dernier » l'est.
    nommeUnJour: date && !/(?<= |^)(?:hier|aujourd hui|demain|veille)(?= |$)/.test(dit),
  };
}

/** « Résume-moi la semaine en 3 lignes » : le compte rendu seul, sans les cinq autres sujets. */
const enBref = (question: string, blocs: Bloc[]): Bloc[] =>
  blocs[0]?.sujet === "compte_rendu" &&
  /(?<= |^)(?:en (?:\d|une|deux|trois|quatre|cinq|quelques) (?:lignes?|phrases?|mots)|en bref|en resume|vite fait|rapidement)(?= |$)/.test(
    question,
  )
    ? blocs.slice(0, 1)
    : blocs;

const COUTE =
  /^(?:et )?(?:combien (?:ca |cela |il |elle )(?:m a |nous a |me |nous |a )?coute|(?:ca |cela |il |elle )(?:m a |nous a |me |nous |a )?coute combien|ca coute)$/;

/** Répond à une question. Aucune écriture : l'historique est tenu par `demander`. */
export async function repondre(
  ctx: AccessContext,
  brut: string,
  vue: Vue,
  avant: Contexte | null = null,
  now: Date = new Date(),
): Promise<Reponse> {
  // « Comment tu calcules le résultat ? » : le chiffre est lu, puis expliqué avec sa formule et ses sources.
  const aExpliquer = calculNomme(normaliser(brut));
  if (aExpliquer && !definir(normaliser(brut))) {
    const lu = await repondre(ctx, aExpliquer, vue, null, now);
    if (lu.contexte?.sujets.length && !lu.contexte.refus)
      return repondre(ctx, "comment tu calcules", vue, lu.contexte, now);
  }
  // « Je vends plus de vin que de bière ? » : les ventes de chacun, et lequel passe devant.
  const paireDeProduits = deuxProduits(normaliser(brut));
  if (paireDeProduits) {
    const [a, b, quand] = paireDeProduits;
    const lus = [];
    for (const nom of [a, b]) lus.push(await repondre(ctx, `ventes de ${nom} ${quand}`.trim(), vue, null, now));
    const [x, y] = lus.map((r) => r.blocs[0]!);
    if (x!.sujet === "ca" && y!.sujet === "ca") {
      const [u, v] = [x!, y!].map((k) => k.chiffres?.find((c) => c.figure.unit === "EUR")?.figure.value ?? null);
      const ecart = u && v ? toDecimal(u).comparedTo(toDecimal(v)) : null;
      const tete = ecart ? `Le plus vendu en euros : ${ecart > 0 ? a : b}. ` : "";
      return { ...lus[0]!, blocs: [{ ...x!, texte: `${tete}${x!.texte}` }, y!] };
    }
  }
  const today = todayParis(now);
  const tousSites = (await listEstablishments(ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  /** Les mots écrits, avant toute relecture, sans le nom d'un établissement. */
  const motsEcrits = sansSites(normaliser(brut), tousSites);
  // « Heures de Yanis », puis « il est là demain ? » : le pronom est la personne de la question d'avant.
  const pronom =
    /^(?:et )?(?:est ce qu )?(?:il|elle) (?=(?:est|sera|a ete|etait) (?:souvent |encore |toujours )?(?:la|present|absent|en (?:conge|repos|retard))|a pointe|travaille|bosse|vient|(?:commence|finit|arrive)(?! (?:quand|a quelle heure)$))/;
  // « Heures de Yanis », puis « son contrat finit quand ? », « combien de repos ? » : toujours de lui.
  const sien =
    /^(?:et |quand finit |quand se termine )*(?:son |sa |ses |combien de (?:jours de )?)(contrat|planning|horaires|heures|retards|absences|conges|repos|visite medicale)( (?:finit|se termine|commence) quand| cette semaine| ce mois(?: ci)?| la semaine (?:derniere|prochaine))?$/.exec(
      normaliser(brut),
    );
  const surQui = avant?.precision ?? avant?.question;
  if (
    surQui &&
    avant!.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) &&
    (pronom.test(normaliser(brut)) || COUTE.test(normaliser(brut)) || sien)
  ) {
    const d = { ctx, ids: tousSites.map((s) => s.id), today };
    const cites = (await presence.personnesDites(d, normaliser(surQui), true))?.cites ?? [];
    // « Combien ça me coûte ? » après ses heures : sa rémunération, qui reste dans sa fiche.
    if (cites.length === 1 && COUTE.test(normaliser(brut)))
      brut = `combien coute ${normaliser(presence.nomDe(cites[0]!)).split(" ")[0]}`;
    else if (cites.length === 1 && sien)
      brut = `${sien[1]} de ${normaliser(presence.nomDe(cites[0]!)).split(" ")[0]}${sien[2] ?? ""}`;
    else if (cites.length === 1) brut = normaliser(brut).replace(pronom, `${normaliser(presence.nomDe(cites[0]!))} `);
  }
  // « Factures de Metro », puis « la plus grosse » ou « et celles en retard ? » : toujours les siennes.
  if (avant?.sujets[0] === "achats" && avant.question && /(?<= |^)factures?(?= |$)/.test(avant.question)) {
    const dit = normaliser(brut);
    const tri = /^(?:et )?(?:(?:quelle est|c est quoi) )?la (plus (?:grosse|petite|recente)|derniere)$/.exec(dit)?.[1];
    if (tri)
      brut = `la ${tri} ${avant.question.replace(/(?<= |^)(?:la |ma )?(?:plus (?:grosse|petite|recente)|derniere) (?=facture)/, "").replace(/^(?:les|mes|la|ma|quelles? (?:sont|est)) /, "")}`;
    else if (
      /^(?:et )?(?:(?:celles?|les factures) )?(?:qui sont )?(?:en retard|a payer|impayees?|pas payees?)$/.test(dit)
    ) {
      const chez = /(?<= |^)(?:chez|factures? (?:de la|de|du)) (.+)$/.exec(avant.question)?.[1];
      const nom = chez && !lirePeriode(chez, todayParis(now)) ? ` chez ${chez}` : "";
      brut = `factures a payer${nom}`;
    }
  }
  // « CA du premier semestre », puis « et du second ? » : le même découpage.
  const decoupage = /(?<= |^)(semestre|trimestre|quinzaine)(?= |$)/.exec(normaliser(avant?.periode ?? ""))?.[1];
  const ordinal =
    /^(?:et )?(?:du |le |la |au |de la |pour le |pour la )?((?:premier|second|deuxieme|troisieme|quatrieme|dernier)e?)$/.exec(
      normaliser(brut),
    )?.[1];
  if (decoupage && ordinal) brut = `et le ${ordinal} ${decoupage}`;
  if (avant?.calcul) brut = memeCalcul(avant.calcul, normaliser(brut)) ?? brut;
  const personnes = await presence.personnesDites(
    { ctx, ids: tousSites.map((s) => s.id), today },
    sansSites(normaliser(brut), tousSites),
    !!avant?.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) && !!avant.precision,
  );
  // « Yaniss » : le nom de la fiche remplace celui qui a été écrit, et la réponse le dit.
  if (personnes?.lus.length) brut = remplacer(normaliser(brut), personnes.lus);
  // « CA de la brasserie », « et le café ? », puis « lequel gagne le plus ? » : les adresses, et non la dernière nommée.
  if (
    avant?.etablissement &&
    avant.sujets.length &&
    tousSites.length > 1 &&
    /^(?:et )?(?:lequel|laquelle)(?: des deux)? (?:gagne|vend|rapporte|marche|fait|perd|est (?:le |la )?(?:plus |moins )?(?:rentable|meilleure?))(?: |$)/.test(
      normaliser(brut),
    )
  )
    brut = `${/argent|rentable|gagne|perd/.test(normaliser(brut)) ? "resultat" : "ca"} par restaurant ${motsDePeriode(avant.periode ?? "", today)}`;
  // « Charges du café », puis « sans les salaires ? » : réécrite, la question reste sur la même adresse.
  const suiteLue = avant
    ? (relireApresUneRegle(normaliser(brut), avant.derniere ?? "") ??
      (avant.sujets.length ? relireSuite(normaliser(brut), avantLu(avant, today)) : null))
    : null;
  if (suiteLue) brut = suiteLue;
  if (avant?.sujets.length) brut = avecEt(normaliser(brut), avant, tousSites) ?? brut;
  const site = trouverSite(normaliser(brut), tousSites, avant !== null);
  // « Pourquoi ? », « c'est trop ? », « montre-les » : la question ne se comprend qu'avec la réponse d'avant.
  const rel = avant
    ? (suiteChiffree(normaliser(site.texte || brut), avant, today) ??
      suiteDe(normaliser(site.texte || brut), avant, today) ??
      relance(normaliser(site.texte || brut), avant.sujets))
    : null;
  if (avant && rel?.genre === "autre" && rel.sansPeriode) avant = { ...avant, periode: null };
  const rang =
    rel?.genre === "autre" && rel.question.startsWith("et par rapport a ")
      ? rangDemande(normaliser(site.texte || brut))
      : null;
  const posee = normaliser(rel?.genre === "autre" ? rel.question : site.texte || brut);
  const relu = relireRaccourci(posee);
  // « Évolution des salaires sur 6 mois », puis « et la marge » : les six mêmes mois, et non les douze d'une première question.
  let l = lireQuestion(rel && avant?.periode && / sur les 12 derniers mois$/.test(relu) ? posee : relu);
  // « La différence entre novembre et octobre » : deux périodes comparées, et non onze mois additionnés.
  const ecart = relireEcart(l.texte, today);
  if (ecart !== l.texte) l = { ...l, texte: ecart, ...(l.intentions.length ? {} : { intentions: ["ca" as const] }) };
  // « Quel mois j'ai eu le plus de charges ? » : les charges, et non les ventes de chaque mois.
  const classe = moisAClasser(l.texte);
  if (classe) l = { ...l, intentions: [classe.sujet], autres: [], devine: false };
  // « Combien de nouveaux salariés cette année » : les arrivées, et non la masse salariale.
  if (demandeNouveaux(l.texte) && l.intentions[0] === "personnel")
    l = { ...l, intentions: ["equipe_jour"], autres: [], devine: false };
  // « Résultat de novembre sans le loyer » : le résultat, ce poste remis, et non le loyer.
  if (finance.resultatSansPoste(l.texte)) l = { ...l, intentions: ["resultat"], autres: [], devine: false };
  else if (
    /^(?:(?:mes|les|total des|quelles sont mes) )?(?:charges|depenses|frais) (?!fixes|variables)/.test(l.texte) &&
    finance.posteRetire(l.texte)
  )
    l = { ...l, intentions: ["charges"], autres: [], devine: false };
  // « Quel jour sera le plus fort la semaine prochaine ? » : la prévision de chaque jour.
  if (
    finance.QUEL_JOUR_SERA.test(l.texte) &&
    (/(?<= |^)(?:sera|seront|va etre|vont etre)(?= |$)/.test(l.texte) ||
      (lirePeriode(l.texte, today)?.entiere.from ?? "") > today)
  )
    l = { ...l, intentions: ["prevision_ca"], autres: [], devine: false };
  // « Rentrées d'argent prévues » : la banque, et non les ventes.
  if (finance.RENTREES_PREVUES.test(l.texte)) l = { ...l, intentions: ["tresorerie"], autres: [], devine: false };
  // « Quel plat est en baisse ? » : ses ventes comparées à celles d'avant, et non sa marge.
  const bougent = produitsQuiBougentDans(l.texte) ?? priseDemandee(l.texte);
  if (bougent) l = { ...l, intentions: ["meilleures_ventes"], autres: [], devine: false };
  // « Quel mois j'ai le moins vendu ? » : un classement de mois ou de jours, et non de produits.
  if (
    /^quel (?:jour|mois) (?!.*(?<= )(?:de|des|du) (?:plat|dessert|produit|boisson|vin|cafe)s?(?= |$)).*moins (?:bien )?vendu$|^quel (?:jour|mois) .*moins (?:bien )?vendu (?:en|cette|ce|depuis|de|l) /.test(
      l.texte,
    )
  )
    l = { ...l, intentions: ["ventes_detail"], autres: [], devine: false };
  // « Le résultat de novembre par rapport à l'an dernier » : le résultat, que la comparaison faisait lire comme le CA.
  if (l.intentions[0] === "ca" && !/(?<= |^)(?:ca|chiffres?|ventes?|vendu\w*|recettes?)(?= |$)/.test(l.texte)) {
    const { principal, contre } = separerComparaison(l.texte);
    const sans = contre && lirePeriode(contre, today) ? lireQuestion(principal) : null;
    if (sans?.intentions.length && !sans.devine && !["ca", "objectif"].includes(sans.intentions[0]!))
      l = { ...l, intentions: sans.intentions, autres: sans.autres };
  }
  // « Quel jour j'ai le plus de couverts ? », « couverts par jour » : des couverts, sans les ventes en plus.
  if (
    (demandeJoursDeCouverts(l.texte) || demandeCouvertsParJour(l.texte)) &&
    l.intentions.some((x) => x === "couverts" || x === "ventes_detail" || x === "ca") &&
    l.intentions.every((x) => ["couverts", "ventes_detail", "ca"].includes(x))
  )
    l = { ...l, intentions: ["couverts"], autres: [], devine: false };
  // « Combien je fais en moyenne les jours de semaine » : le CA, tant qu'aucun client n'est nommé.
  if (
    l.intentions[0] === "couverts" &&
    /(?<= |^)(?:je|on|nous) (?:fais|fait|faisons)(?= |$)/.test(l.texte) &&
    !/(?<= |^)(?:couverts?|clients?|personnes?|monde|ticket|panier|tickets|paniers)(?= |$)/.test(l.texte)
  )
    l = { ...l, intentions: ["ca"] };
  // « À ce rythme je finis à combien ? » : la fin du mois en cours.
  if (/(?<= |^)(?:a ce rythme|(?:ca|je|on) continue comme ca)(?= |$)/.test(l.texte) && !lirePeriode(l.texte, today))
    l = { ...l, texte: "prevision du ca de ce mois ci", intentions: ["prevision_ca"], devine: false };
  // « Top 3 des fournisseurs » : les achats, et non un produit vendu.
  if (/(?<= |^)(?:top(?: \d+)?|classement) (?:de |des |de mes |mes )?fournisseurs(?= |$)/.test(l.texte))
    l = {
      ...l,
      texte: l.texte.replace(
        /(?<= |^)(?:top(?: \d+)?|classement) (?:de |des |de mes |mes )?fournisseurs(?= |$)/,
        "achats",
      ),
      intentions: ["achats"],
      devine: false,
    };
  // Une suite reprend la période de la réponse d'avant : « et la marge ? » après six mois de masse salariale.
  const periodeDuCalcul =
    lirePeriode(l.texte, today) ?? (rel && avant?.periode ? lirePeriode(avant.periode, today) : null);
  const compte = compteDe(l.texte, today, periodeDuCalcul);
  if (compte) l = { ...l, intentions: [calculs.sujetDuCalcul(compte)], devine: false };
  // « Prochain contrôle du gaz ? » : le registre de sécurité, et non les charges de gaz (C06-127).
  if (!compte && controlesDemandes(l.texte)) l = { ...l, intentions: ["documents"], devine: false };
  // « Yanis et Lou travaillent samedi ? » : deux noms et une date suffisent, même sans mot connu.
  if (
    personnes?.cites.length &&
    !l.intentions.length &&
    !rel &&
    !(avant && l.suite) &&
    (lirePeriode(l.texte, today) || /(?<= |^)(?:travail|boss|plannings?|horaires?|shifts?)/.test(l.texte))
  )
    l = { ...l, intentions: ["equipe_jour"], devine: false };
  // « Quand Camille est arrivée ? » : son entrée dans l'équipe, et non une livraison.
  if (
    personnes?.cites.length &&
    /^(?:depuis quand|quand)(?= )/.test(l.texte) &&
    /(?<= |^)(?:arrivee?|embauchee?|entree?|la|commence)(?: ici)?$/.test(l.texte)
  )
    l = { ...l, texte: `anciennete ${l.texte}`, intentions: ["equipe_jour"], devine: false };
  // « Contrat d'Alex » : son contrat, et non sa fiche.
  if (personnes?.cites.length && !l.intentions.length && /(?<= |^)(?:contrats?|cdd|cdi)(?= |$)/.test(l.texte))
    l = { ...l, intentions: ["documents"], devine: false };
  // « Camille est dans quel restaurant ? » : son établissement, et non le CA de chacun.
  if (
    personnes?.cites.length &&
    /(?<= |^)(?:est|travaille|bosse) (?:dans|a) quel(?:le)? (?:restaurant|etablissement|site|adresse)(?= |$)/.test(
      l.texte,
    )
  )
    l = { ...l, intentions: [], autres: [], devine: false };
  // « Quel restaurant a la plus grosse masse salariale ? » : la masse salariale de chacun, et non leur CA.
  const autreQueCa =
    l.intentions[0] === "ca" && QUEL_SITE.test(l.texte)
      ? lireQuestion(l.texte.replace(QUEL_SITE, " ")).intentions.find(
          (x) => (UN_PAR_SITE.has(x) || LUS_ENSEMBLE.has(x)) && !VENTES_FILTRABLES.has(x),
        )
      : undefined;
  if (autreQueCa) l = { ...l, intentions: [autreQueCa], devine: false };
  // « Quel restaurant a le plus de retards ? » : les retards, et non le CA de chacun.
  if (l.intentions[0] === "ca" && QUEL_SITE.test(l.texte)) {
    if (/(?<= |^)retards?(?= |$)/.test(l.texte)) l = { ...l, intentions: ["retards"], devine: false };
    else if (/(?<= |^)stocks?(?= |$)/.test(l.texte)) l = { ...l, intentions: ["stock"], devine: false };
  }
  // « Quel restaurant a le plus gros stock ? » : la valeur du stock de chacun, et non ses ruptures.
  if (
    l.intentions[0] === "stock" &&
    QUEL_SITE.test(l.texte) &&
    /(?<= |^)(?:plus|moins)(?= |$)/.test(l.texte) &&
    !stockDemande(l.texte)
  )
    l = { ...l, texte: "combien vaut mon stock par restaurant" };
  // « Camille finit à quelle heure ? » : l'heure d'une personne, et non celle des ventes.
  if (
    personnes?.cites.length &&
    ["ventes_detail", "ca"].includes(l.intentions[0]!) &&
    /(?<= |^)(?:commence|finit|termine|arrive|part|embauche|debauche)(?= |$)/.test(l.texte)
  )
    l = { ...l, intentions: ["equipe_jour"], devine: false };
  // « Le café ou la brasserie, lequel marche le mieux ? » : leurs ventes.
  if (site.plusieurs && (!l.intentions.length || /(?<= |^)(?:lequel|laquelle|lesquels)(?= |$)/.test(l.texte)))
    l = { ...l, intentions: ["ca"], devine: false };
  // « Si j'ai 10 couverts de plus par jour » : la simulation seule, sans les ventes par jour de la semaine.
  if (l.intentions.length > 1 && ["ca", "couverts"].includes(l.intentions[0]!) && simulationDemandee(l.texte))
    l = { ...l, intentions: l.intentions.slice(0, 1) };
  /** La question d'avant, reposée telle quelle. */
  const redite = rel && rel.genre !== "autre" ? (avant!.question ?? avant!.precision ?? "et") : null;
  if (rel && (rel.genre !== "autre" || rel.sujets))
    l = {
      texte: redite ?? l.texte,
      intentions: redite ? [...avant!.sujets] : rel.genre === "autre" ? rel.sujets! : [],
      autres: [],
      suite: !redite,
      devine: false,
      incertain: false,
      ordre: null,
      ouComment: false,
    };
  // « Et en novembre ? », « combien en novembre ? » : la question d'avant, sur une autre période.
  const court = l.texte.replace(/^combien /, "");
  if (avant?.sujets.length && l.intentions.length && seulementPeriode(court)) l = { ...l, intentions: [], autres: [] };
  // « Combien de réservations ce soir ? », puis « et demain midi ? » : la question d'avant, sur un autre service.
  const sansService = court.replace(/(?<= |^)(?:midis?|soirs?|matins?)(?= |$)/g, "").trim();
  if (avant && l.suite && l.devine && sansService !== court && seulementPeriode(sansService))
    l = { ...l, intentions: [...avant.sujets], autres: [], devine: false };
  // « Et la semaine d'avant ? » part de la période de la réponse précédente.
  // Un classement des mois n'a pas de mois de départ : « et l'an dernier ? » est l'année entière.
  const base =
    avant && !rel && !moisAClasser(avant.precision ?? "") && (!l.intentions.length || l.devine)
      ? avant.periode
        ? lirePeriode(avant.periode, today, INTENTION[avant.sujets[0]!]?.sens === "futur")
        : // Les départs se lisent sur un an : « et l'année dernière ? » n'est pas le même jour, un an avant.
          avant.precision && (demandeNouveaux(avant.precision) || demandeDeparts(avant.precision))
          ? null
          : periodeParDefaut(INTENTION[avant.sujets[0]!]?.defaut ?? "mois", today)
      : null;
  const relative = base && periodeRelative(l.texte, base);
  // « Et le vin ? », « et le midi ? » après une réponse : la même question, sur ce mot.
  if (avant && l.suite && !relative && lirePeriode(l.texte, today) === null) {
    const s = avant.sujets.find((x) => MEME_QUESTION[x]);
    const nom = s && (!l.intentions.length || l.devine) && !precise(l.texte) ? produitDeSuite(l.texte) : null;
    const chez = chezQui(l.texte) !== null && avant.sujets.some((x) => CHEZ_UN_FOURNISSEUR.has(x));
    if (nom || chez || (!l.intentions.length && precise(l.texte)))
      l = { ...l, intentions: [...avant.sujets], autres: [], texte: nom ? `${MEME_QUESTION[s!]} ${nom}` : l.texte };
  }
  // « Combien d'heures Camille a fait ? », puis « et Yanis ? » : la même question, pour l'autre personne.
  if (
    avant &&
    l.suite &&
    !relative &&
    (!l.intentions.length || l.devine) &&
    avant.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) &&
    hasPermission(ctx, "team.view")
  ) {
    const equipe = (
      await listEmployees(
        ctx,
        tousSites.map((s) => s.id),
      )
    ).map((x) => x.employee);
    const dit = normaliser(brut);
    if (presence.nommees(equipe, dit).length) {
      // Le nom d'avant est retiré : la réponse ne porte que sur la personne qui vient d'être nommée.
      const nom = dit.replace(/^(?:et|puis) (?:pour |de |d )?/, "");
      const ancien = (avant.precision ?? "").split(" ").map((w) => (presence.nommees(equipe, w).length ? null : w));
      const place = ancien.indexOf(null);
      const texte = place < 0 ? nom : ancien.flatMap((w, i) => (i === place ? [nom] : w === null ? [] : [w])).join(" ");
      l = { ...l, intentions: [...avant.sujets], autres: [], texte, devine: false };
    }
  }
  /** « La chambre froide est chaude » : mesurer maintenant, jamais un ancien relevé qui rassure (CA15-87). */
  const sansReleveTrompeur = (blocs: Bloc[]): Bloc[] => {
    if (blocs.some((b) => b.sujet === "definition" || (b.sujet === "page" && b.certitude === "sure"))) return blocs;
    const decrit = appareilDecrit(posee, avant?.derniere) ?? appareilDecrit(sansFautes(posee), avant?.derniere);
    // Sans défaut reconnu, seul un relevé de température est remplacé ; un autre sujet garde sa réponse.
    return decrit && (decrit.certitude !== "partielle" || blocs.some((b) => b.sujet === "haccp"))
      ? [blocDefinition(decrit, vue.view)]
      : blocs;
  };
  const fin = (blocs: Bloc[], suites: readonly string[], contexte: Contexte | null = avant): Reponse => ({
    v: 1,
    blocs: sansReleveTrompeur(blocs),
    suites: [...suites],
    contexte: { ...(contexte ?? { sujets: [], periode: null, etablissement: null }), derniere: posee },
  });
  /** Un refus coupe la conversation : la suite ne reprend pas le sujet encore d'avant (CA15-10). */
  const refuser = (b: Bloc, suites: readonly string[], sujets: IntentionId[] = []): Reponse =>
    fin([b], suites, {
      sujets,
      periode: null,
      precision: null,
      question: null,
      etablissement: avant?.etablissement ?? null,
      refus: { titre: b.titre, texte: b.texte },
    });
  const ditBrut = normaliser(brut);
  // Une urgence passe avant tout, même quand la phrase nomme une personne ; lue aussi sans correction d'orthographe.
  const urgence = urgenceDemandee(ditBrut) ?? urgenceDemandee(l.texte);
  if (urgence) return fin([blocDefinition(urgence, vue.view)], []);
  // « La chambre froide est montée à 12 » : le degré dit passe avant le dernier relevé, qui rassurerait à tort (C15-468).
  const degre = degreAnnonce(posee, avant?.derniere) ?? degreAnnonce(sansFautes(posee), avant?.derniere);
  if (degre) return fin([blocDefinition(degre, vue.view)], []);
  const calendrier = calendrierDemande(ditBrut, today);
  if (calendrier) return fin([blocDefinition(calendrier, vue.view)], []);
  const repete = avant?.refus ? relance(ditBrut, ["ca"]) : null;
  const corrige = /^(?:(?:et|non|pardon|plutot|je voulais dire) )+(.+)$/.exec(ditBrut)?.[1];
  if (
    avant?.refus &&
    ((repete && ["pourquoi", "juger", "formule"].includes(repete.genre) && ditBrut !== "ca va") ||
      (!avant.sujets.length && corrige && seulementPeriode(corrige)))
  )
    return refuser(bloc({ sujet: "incompris", ...avant.refus }), [], avant.sujets);
  /** Sujets proches d'abord : une question mal lue se rattrape en un clic. */
  const proches = () =>
    l.autres
      .filter((i) => !SANS_SUITE.has(i) && sujetPermis(ctx, vue.view, i) === "oui")
      .slice(0, 3)
      .map((i) => INTENTION[i].exemples[0]!);
  const propose = () => exemples(ctx, vue.view, 4).map((e) => e.question);
  if (!l.texte)
    return fin([bloc({ sujet: "incompris", titre: "Question vide", texte: "Écrivez votre question." })], propose());

  // « D'où vient ce chiffre ? » en première question : aucun chiffre n'a été donné, donc aucun n'est choisi au hasard.
  const seule = avant?.sujets.length ? null : relance(l.texte, ["ca"]);
  if (seule && ["pourquoi", "juger", "formule"].includes(seule.genre) && l.texte !== "ca va")
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "De quoi parlez-vous ?",
          texte:
            "Je n'ai pas encore donné de chiffre dans cette conversation. Posez d'abord votre question, puis demandez-moi de l'expliquer.",
        }),
      ],
      propose(),
    );
  // « Lequel est le plus rentable ? » sans rien avant : rien à départager.
  if (!avant?.sujets.length && !site.plusieurs && /^(?:lequel|laquelle|qui en)(?= )/.test(l.texte))
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "De quoi parlez-vous ?",
          texte:
            "Je ne sais pas ce que vous voulez comparer. Dites-le dans la question, par exemple « quel plat rapporte le plus ? » ou « quel restaurant vend le plus ? ».",
        }),
      ],
      propose(),
    );
  const calcul = calculette(ditBrut) ?? calculer(l.texte);
  if (calcul)
    return fin(
      [bloc({ sujet: "calcul", titre: calcul.titre, texte: calcul.texte, points: calcul.detail, certitude: "sure" })],
      [],
      /^(?:Prix de vente|Marge d'un plat|Du (?:HT|TTC)|Nombre de portions)/.test(calcul.titre)
        ? {
            sujets: avant?.sujets ?? [],
            periode: avant?.periode ?? null,
            precision: avant?.precision,
            question: avant?.question,
            etablissement: avant?.etablissement ?? null,
            calcul: l.texte,
          }
        : avant,
    );
  const def =
    compte?.genre === "feries" || compte?.genre === "fermer"
      ? null
      : demandeSmic(l.texte) || heuresDuSmic(l.texte)
        ? smicDuJour(today, heuresDuSmic(l.texte))
        : (jourFerie(l.texte) ??
          vacancesScolaires(l.texte, today) ??
          temperatureConseillee(l.texte) ??
          tauxTva(l.texte) ??
          usageDemande(l.texte) ??
          definir(l.texte));
  // « Quand Kevin est en repos ? » : une personne est nommée, la règle générale ne lui répond pas.
  if (def && (!personnes?.inconnu || MATERIEL.test(personnes.inconnu))) return fin([blocDefinition(def, vue.view)], []);
  // Quelqu'un est blessé ou va mal, sans règle propre : la consigne générale, jamais un chiffre (CA15-76).
  const blessure = blessureDite(ditBrut, !!personnes?.cites.length);
  if (blessure) return fin([blocDefinition(blessure, vue.view)], []);
  if (/(?<= |^)mots? de passe(?= |$)/.test(l.texte) && !motDePasseDemande(l.texte))
    return fin(
      [
        bloc({
          sujet: "page",
          titre: "Votre mot de passe",
          texte:
            "Vous le changez dans votre profil. Si vous l'avez oublié, touchez « Mot de passe oublié » sur la page de connexion.",
          certitude: "sure",
          liens: [{ href: "/profil", label: "Ouvrir mon profil" }],
        }),
      ],
      [],
    );
  if (motDePasseDemande(l.texte))
    return refuser(
      bloc({
        sujet: "refus",
        titre: "Mots de passe et codes",
        texte:
          "Je ne connais et ne donne aucun mot de passe ni aucun code. Chacun change le sien depuis la page de connexion, avec « Mot de passe oublié ».",
      }),
      [],
    );
  // « Combien d'heures travaille Lou par semaine ? » : ses heures, et non la durée maximale.
  const sesHeures =
    heuresDUnePersonne(l.texte) !== null && !/(?<= |^)(?:sup\w*|max\w*|legal\w*|droit|peut|doit)(?= |$)/.test(l.texte);
  const regle =
    sesHeures ||
    personnes?.inconnu ||
    demandeRepos(l.texte) ||
    demandeReposDe(l.texte) ||
    demandeAlertesPlanning(l.texte) ||
    demandeHeuresSup(
      l.texte,
      (!!personnes?.cites.length && presence.supDe(l.texte)) || lirePeriode(l.texte, today) !== null,
    )
      ? null
      : regleDuTravail(l.texte, l.devine ? 0 : l.intentions.length);
  if (regle) {
    const b = blocDefinition(regle, vue.view);
    // « Les heures sup d'Alex » : la règle est donnée, mais ce n'est pas le compte de cette personne.
    return fin(
      [
        heuresDUnePersonne(l.texte)
          ? {
              ...b,
              texte: `Je ne compte pas les heures supplémentaires d'une seule personne : elles sont dans sa fiche. Voici la règle générale. ${b.texte}`,
              certitude: "partielle",
            }
          : b,
      ],
      [],
    );
  }

  const chercher = (q: string) =>
    (vue.chercherPages?.(q) ?? []).filter((x) => !pathHidden(x.href.split("?")[0]!, vue.view)).slice(0, 5);
  // « Comment ajouter un salarié ? » : la page s'appelle Équipe.
  const pages = (q: string) => {
    const lues = chercher(q);
    return lues.length || !/^(?:salaries?|employes?|serveu\w*|cuisini\w*|collaborateurs?|personnes?)$/.test(q)
      ? lues
      : chercher("equipe");
  };
  // Mots cherchés dans les documents : lus tels qu'ils sont écrits, sans correction d'orthographe.
  const ecrit = redite ?? (rel?.genre === "autre" ? rel.question : normaliser(site.texte || brut));
  const dansDocuments = documentDemande(ecrit) !== null;
  const geste = l.ordre || (gardeSonChiffre(l.intentions) && !personnes?.cites.length) ? null : gesteDemande(ditBrut);
  const guides = async () =>
    guidesPour(
      site.texte || brut,
      (await vue.guides?.()) ?? [],
      (mot) => !!personnes?.cites.some((p) => normaliser(presence.nomDe(p)).split(" ").includes(normaliser(mot))),
    );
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
  // « Comment exporter mes ventes ? » : aucun fichier ne se crée ici, la limite le dit plus bas.
  if ((l.ouComment || geste === "comment") && !dansDocuments && !/(?<= |^)exporter(?= |$)/.test(l.texte)) {
    const pas = geste ? await guides() : [];
    if (pas.length) return fin([blocGuide(pas, true)], []);
  }
  if (l.ouComment && !dansDocuments && !/(?<= |^)exporter(?= |$)/.test(l.texte)) {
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

  // « C'est férié demain ? » : oui ou non, avec le nom de la fête.
  const jourDit = /(?<= |^)ferie(?= |$)/.test(l.texte) ? lirePeriode(l.texte, today, true) : null;
  if (jourDit?.nature === "jour") {
    const jour = jourDit.entiere.from;
    const nom = publicHolidays(Number(jour.slice(0, 4))).find((x) => x.date === jour)?.label;
    const dit = `le ${nomJour(jour)} ${jour.split("-").reverse().join("/")}`;
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Jour férié",
          texte: nom ? `Oui, ${dit} est férié : ${nom}.` : `Non, ${dit} n'est pas férié.`,
          certitude: "sure",
          aSavoir: ["Jours fériés de métropole. L'Alsace et la Moselle en ont deux de plus."],
        }),
      ],
      [],
    );
  }
  if (
    compte?.genre !== "feries" &&
    (/^(?:les )?(?:jours? )?feries?(?: (?:de |en |cette )?(?:annee|20\d\d))?$/.test(l.texte) ||
      (/(?<= |^)jours? feries?(?= |$)/.test(l.texte) &&
        /^(?:(?:j ai|on a|ai je|a t on)? ?(?:droit a )?combien|quels?|liste|les|y a|prochains?|(?:c est )?quand)/.test(
          l.texte,
        )))
  ) {
    const annee = lirePeriode(l.texte, today, true) ?? null;
    const p = annee ? annee.entiere : { from: today, to: addDaysIso(today, 365) };
    const jours = [...new Set([p.from.slice(0, 4), p.to.slice(0, 4)])]
      .flatMap((a) => publicHolidays(Number(a)))
      .filter((x) => x.date >= p.from && x.date <= p.to);
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Jours fériés",
          texte: jours.length
            ? `${!annee && /(?<= |^)prochaine?(?= |$)(?! \d)/.test(l.texte) ? `Le prochain est ${jours[0]!.date === today ? "aujourd'hui" : `le ${nomJour(jours[0]!.date)} ${jours[0]!.date.split("-").reverse().join("/")}`} : ${jours[0]!.label}. ` : ""}${pluriel(jours.length, "jour férié", "jours fériés")} ${annee ? `(${periodeTexte(p)})` : "dans les 12 mois à venir"}.`
            : `Aucun jour férié (${periodeTexte(p)}).`,
          points: jours
            .slice(0, 13)
            .map((x) => `${nomJour(x.date)} ${x.date.split("-").reverse().join("/")} : ${x.label}`),
          certitude: "sure",
          aSavoir: ["Jours fériés de métropole. L'Alsace et la Moselle en ont deux de plus."],
        }),
      ],
      [],
    );
  }
  const embauche = embaucheDemandee(ditBrut) ?? embaucheDemandee(l.texte);
  if (embauche)
    return fin(
      [await coutEmbauche(ctx, site.id ? tousSites.filter((s) => s.id === site.id) : tousSites, today, embauche)],
      [],
    );
  // Lue aussi telle qu'elle est écrite : « exporter les ventes » a pu être corrigé en « emporter ».
  const limite =
    compte || l.texte.startsWith("prevision fermeture")
      ? undefined
      : LIMITES.find((x) => x.mots.test(l.texte) || x.mots.test(normaliser(brut)));
  if (limite) {
    const lien = limite.lien && !pathHidden(limite.lien.href, vue.view) ? [limite.lien] : [];
    return refuser(bloc({ sujet: "incompris", titre: limite.titre, texte: limite.texte, liens: lien }), []);
  }
  // « Un salarié s'est coupé », « je veux donner une prime » : un geste à faire, et non un chiffre à lire.
  if (geste) {
    const pas = await guides();
    if (pas.length) return fin([blocGuide(pas, true)], []);
  }
  if (donneePersonnelle(l.texte))
    return refuser(
      bloc({
        sujet: "page",
        titre: "Coordonnées",
        texte:
          "Je n'écris pas les coordonnées ici. Celles d'une personne de l'équipe sont dans sa fiche, celles d'un fournisseur dans la sienne.",
        liens: [
          ...(hasPermission(ctx, "team.view") && !pathHidden("/equipe", vue.view)
            ? [{ href: "/equipe", label: "Ouvrir l'équipe" }]
            : []),
          ...(hasPermission(ctx, "purchases.view") && !pathHidden("/fournisseurs", vue.view)
            ? [{ href: "/fournisseurs", label: "Voir mes fournisseurs" }]
            : []),
        ],
      }),
      [],
    );
  if (
    salaireDUnePersonne(l.texte) ||
    // « Combien coûte Lou ? », puis « et Alex ? » : le même refus.
    (avant?.refus?.titre === SALAIRE_DE &&
      personnes?.cites.length &&
      /^(?:et )?(?:(?:pour|de|d|celui|celle|le|salaire|combien|a) )*[a-z]+(?: [a-z]+)?$/.test(l.texte)) ||
    // « Que me coûte Yanis cette semaine » : un prénom de l'équipe, et non un fournisseur.
    (personnes?.cites.length === 1 &&
      /^(?:combien|que) (?:(?:me |nous )?coute|(?:je |on |nous )(?:paie|paye|payons|verse)s?(?: a)?) (?!le |la |les |l )/.test(
        l.texte,
      ))
  )
    return refuser(
      bloc({
        sujet: "page",
        titre: SALAIRE_DE,
        texte:
          "Je ne donne pas la rémunération d'une seule personne : c'est une donnée personnelle. Elle est dans sa fiche, ouverte aux comptes qui en ont le droit.",
        liens: [
          ...(hasPermission(ctx, "team.view") && !pathHidden("/equipe", vue.view)
            ? [{ href: "/equipe", label: "Ouvrir l'équipe" }]
            : []),
        ],
      }),
      sujetPermis(ctx, vue.view, "personnel") === "oui" ? [INTENTION.personnel.exemples[0]!] : [],
    );
  if (
    ventesParServeur(l.texte) ||
    // « Combien Camille a vendu hier ? » : ses ventes, et non celles du restaurant.
    (personnes?.cites.length && l.intentions[0] === "ca" && /(?<= |^)(?:vend\w*|encaisse\w*)(?= |$)/.test(l.texte))
  )
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Ventes par serveur",
        texte: "ALTAIR ne sait pas qui a fait chaque vente : je ne peux pas donner de chiffre par serveur.",
      }),
      sujetPermis(ctx, vue.view, "ca") === "oui" ? [INTENTION.ca.exemples[0]!] : [],
    );
  if (/(?<= |^)pourboires?(?= |$)/.test(l.texte))
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Pourboires",
        texte: "ALTAIR ne suit pas les pourboires : je n'ai aucun chiffre à vous donner.",
      }),
      sujetPermis(ctx, vue.view, "paiements") === "oui" ? [INTENTION.paiements.exemples[0]!] : [],
    );
  const impossible = periodeImpossible(l.texte, today);
  if (impossible)
    return refuser(bloc({ sujet: "incompris", titre: "Date à vérifier", texte: impossible }), [], l.intentions);

  // Sujets, période et établissement ; « et la semaine dernière ? » reprend ce qui n'est pas redit.
  const comparee = compte
    ? { principal: sansMotsDuCalcul(l.texte, compte), contre: null }
    : separerComparaison(completerDates(l.texte));
  // « CB contre espèces en novembre » : ce ne sont pas deux périodes, et le mois vaut pour les deux.
  const deuxChoses =
    !!comparee.contre &&
    !lirePeriode(comparee.principal, today) &&
    [paiementDemande, canalDemande, serviceDemande].some((f) => f(comparee.contre!) !== null);
  let principal = deuxChoses ? completerDates(l.texte) : comparee.principal;
  let contre = deuxChoses ? null : comparee.contre;
  // Un jeudi, « hier, plus que mercredi dernier ? » : le mercredi d'avant, et non hier comparé à lui-même.
  if (contre) {
    const a = lirePeriode(principal, today),
      b = lirePeriode(contre, today);
    if (a?.nature === "jour" && b?.nature === "jour" && a.period.from === b.period.from)
      contre = addDaysIso(b.period.from, -7).split("-").reverse().join("/");
    // « Compare novembre et décembre » le 24 décembre : le mois en cours d'abord, pour le comparer sur la même durée.
    const finie = a && b && a.nature === b.nature && a.nature !== "jour" && b.enCours && a.period.to < b.period.from;
    // Le résultat d'un mois en cours attend encore des factures : là, le mois fini reste la réponse.
    const sansFactures = !l.intentions.length || ["ca", "personnel", "couverts"].includes(l.intentions[0]!);
    const mots = finie && sansFactures && seulementPeriode(contre) ? motsDePeriode(principal, today) : "";
    if (mots && principal.includes(mots)) {
      principal = principal.replace(mots, contre);
      contre = mots;
    }
  }
  const aPeriode = !!relative || lirePeriode(principal, today) !== null;
  let sujets: IntentionId[] = dansDocuments
    ? ["documents"]
    : heuresDUnePersonne(l.texte)
      ? ["personnel"]
      : (!l.intentions.length || (l.devine && l.intentions[0] === "prix_produit")) && quantiteVendue(l.texte)
        ? ["ca"]
        : l.intentions;
  // « Combien hier ? », puis « quel plat a le mieux marché ? » ou « qui travaillait ? » : le passé parle du même jour.
  const memeMoment =
    !!avant?.periode &&
    !aPeriode &&
    /(?<= |^)(?:ce jour|cette semaine|ce mois|cette annee|ce moment) la(?= |$)|^(?:et )?(?:qui (?:travaillait|etait|bossait|servait)|(?:quels?|quelles?) .*(?:a|ont|avai(?:t|ent)) (?:le |la )?(?:plus|mieux|moins)(?= |$))|^(?:et )?(?:le|la) (?:meilleure?|pire|plus \w+) (?:service|heure|produit|plat|vente|moyen de paiement)s?$|^(?:et )?(?:combien|ils|elles) .*cout/.test(
      // Une tournure relue autrement garde le moment dit par les mots écrits.
      rel ? l.texte : ditBrut,
    );
  const reprend =
    !!rel ||
    memeMoment ||
    (!!avant && (l.suite || !sujets.length) && (aPeriode || !!site.id || site.tous || sujets.length > 0));
  if (!sujets.length && reprend) sujets = avant!.sujets;
  // « Le CA de samedi et de dimanche » : une réponse pour chacune des deux périodes.
  const paire = contre || relative || /(?<= |^)entre(?= )/.test(principal) ? null : / et (.+)$/.exec(principal);
  const seconde =
    paire &&
    seulementPeriode(paire[1]!) &&
    lirePeriode(paire[1]!, today) &&
    lirePeriode(principal.slice(0, paire.index), today)
      ? paire[1]!
      : null;
  const face = contre ? lirePeriode(contre, today) : null;
  const deduite =
    !aPeriode && !reprend && face
      ? face.nature === "jour" && face.period.from === addDaysIso(today, -1)
        ? "aujourd hui"
        : (EN_FACE[face.nature] ?? null)
      : null;
  // Relue plus tard par un autre sujet, « samedi » resterait celui de la réponse d'avant, passé ou à venir.
  const dAvant =
    reprend && avant!.periode
      ? periodeEcrite(
          avant!.periode,
          lirePeriode(avant!.periode, today, INTENTION[avant!.sujets[0]!]?.sens === "futur"),
        )
      : null;
  const textePeriode = relative
    ? relative
    : aPeriode && !(redite && dAvant)
      ? seconde
        ? principal.slice(0, paire!.index)
        : principal
      : (dAvant ?? deduite);
  // « CA des desserts hier », puis « et la semaine dernière ? » : la seconde question porte toujours sur les desserts.
  const suiteAVenir = !!dAvant && (lirePeriode(dAvant, today)?.period.from ?? today) > today;
  const garde = reprend && !l.intentions.length && !precise(l.texte) ? (avant!.precision ?? null) : null;
  const choisi =
    site.id ??
    (site.tous ? null : reprend || suiteLue || (avant && !avant.sujets.length) ? avant!.etablissement : null);
  const nommes = site.plusieurs;
  const sites = nommes
    ? tousSites.filter((s) => nommes.includes(s.id))
    : choisi && tousSites.some((s) => s.id === choisi)
      ? tousSites.filter((s) => s.id === choisi)
      : tousSites;

  if (
    personnes?.inconnu &&
    (!sujets.length || sujets.some((x) => SUR_UNE_PERSONNE.has(x)) || / d essai de /.test(l.texte))
  )
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Personne introuvable",
        texte: `Je ne trouve personne du nom de « ${majuscule(personnes.inconnu)} » dans votre équipe.`,
        liens: pathHidden("/equipe", vue.view) ? [] : [{ href: "/equipe", label: "Ouvrir l'équipe" }],
      }),
      [],
    );
  if (!sujets.length && personnes?.cites.length && !pathHidden("/equipe", vue.view))
    return fin(
      [
        bloc({
          sujet: "page",
          titre: personnes.cites.map(presence.nomDe).join(", "),
          texte: personnes.cites
            .map(
              (e) =>
                `${presence.nomDe(e)} est dans votre équipe (${[e.team, ...(tousSites.length > 1 ? tousSites.filter((s) => s.id === e.establishmentId).map((s) => s.name) : [])].join(", ")}).`,
            )
            .join(" "),
          certitude: "sure",
          liens: personnes.cites
            .slice(0, 4)
            .map((e) => ({ href: `/equipe/${e.id}`, label: `Fiche de ${presence.nomDe(e)}` })),
          aSavoir: personnes.lus.map(phraseLue),
        }),
      ],
      personnes.cites.slice(0, 1).flatMap((e) => [`Planning de ${e.firstName}`, `Congés de ${e.firstName}`]),
    );
  // « Le café du port » : un établissement seul. La suite de la conversation porte sur lui.
  if (!sujets.length && site.id && !motsUtiles(sansSites(normaliser(brut), tousSites)))
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: tousSites.find((s) => s.id === site.id)!.name,
          texte: "Que voulez-vous savoir sur cet établissement ? Vos prochaines questions porteront sur lui.",
          certitude: "sure",
        }),
      ],
      propose(),
      { sujets: [], periode: null, precision: null, question: null, etablissement: site.id },
    );
  if (!sujets.length) {
    // Aucun chiffre reconnu : l'Aide a peut-être le geste. Un compte demandé (« combien… ») n'y est jamais.
    const pas =
      aPeriode || avant?.sujets.length || demandeUnCompte(ditBrut) || ditBrut.split(" ").length < 4
        ? []
        : await guides();
    if (pas.length) return fin([blocGuide(pas, false)], []);
    const trouvees = pages(motsUtiles(l.texte));
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "Je n'ai pas compris",
          texte: aPeriode
            ? "J'ai compris la période, mais pas ce que vous voulez savoir. Précisez par exemple « le CA » ou « la masse salariale »."
            : "Je préfère le dire plutôt que d'inventer une réponse. Essayez avec d'autres mots, ou une des questions ci-dessous.",
          aSavoir: [FILET_URGENCE],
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
            : /^(?:au revoir|a (?:bientot|demain|plus)|bonne (?:journee|soiree|nuit)|bon service|bon courage|bonne continuation)/.test(
                  l.texte,
                )
              ? "Bon service, à bientôt."
              : "Bonjour. Que voulez-vous savoir sur votre restaurant ?",
          certitude: "sure",
        }),
      ],
      propose(),
    );
  if (sujets[0] === "capacites") return fin([capacites(ctx, vue.view)], propose());

  const lire = (texte: string | null, sujet: IntentionId): PeriodeLue | null => {
    if (!texte) return null;
    // « Combien de TVA je vais payer en janvier » : le mois qui vient, même pour un sujet qui regarde d'habitude en arrière.
    // « Combien ça coûte samedi qui vient ? », puis « et dimanche ? » : le dimanche d'après.
    // « Objectif janvier », demandé en décembre : le mois qui vient, plus proche que celui d'il y a onze mois.
    if (sujet === "objectif") {
      const vient = lirePeriode(texte, today, true);
      if (vient?.nature === "mois" && vient.entiere.from <= addDaysIso(today, 92) && !/\d{4}|dernier|passe/.test(texte))
        return vient;
    }
    // « Qui a travaillé dimanche ? » : le dimanche passé, même pour le planning.
    const futur =
      !DEJA_FAIT.test(l.texte) &&
      (INTENTION[sujet].sens === "futur" || AVENIR.test(l.texte) || (reprend && suiteAVenir));
    const lue = lirePeriode(texte, today, futur);
    // « Solde au 15 novembre » demandé en décembre : le mois passé, et non dans onze mois.
    const passee =
      lue && (sujet === "tresorerie" || INTENTION[sujet].sens === "futur") && lue.entiere.from > addDaysIso(today, 183)
        ? lirePeriode(texte, today)
        : null;
    return passee ?? (lue && deduite ? { ...lue, parDefaut: true } : lue);
  };
  // Trois mois suffisent : au-delà, les ventes ne sont pas en retard, elles ne sont plus reçues.
  const ventesAu = hasPermission(ctx, "sales.view")
    ? await lastSalesDays(
        ctx,
        sites.map((s) => s.id),
        { from: addDaysIso(today, -92), to: addDaysIso(today, -1) },
      )
    : new Map<string, string>();
  const blocs = await Promise.all(
    sujets
      .flatMap((id) => (seconde ? [textePeriode, seconde] : [textePeriode]).map((t) => [id, t] as const))
      .map(async ([id, ecritPeriode]): Promise<Bloc[]> => {
        const i = INTENTION[id];
        // Les heures se lisent avec le droit de l'équipe ; leur coût demande celui des salaires.
        const permis = sujetPermis(
          ctx,
          vue.view,
          id === "personnel" &&
            (demandeHeures(garde ? `${l.texte} ${garde}` : l.texte) ||
              demandeHeuresSup(l.texte, lire(ecritPeriode, id) !== null))
            ? "absences"
            : id,
        );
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
            bloc({
              sujet: "erreur",
              titre: i.label,
              texte: "Aucun établissement n'est encore créé dans votre compte.",
            }),
          ];
        const periode = lire(ecritPeriode, id);
        const face = periode ? (reference(periode, contre, today) ?? unAnPlusTot(periode, contre, today)) : null;
        try {
          const demande: DemandeVue = {
            ctx,
            sites,
            ids: sites.map((s) => s.id),
            total: tousSites.length,
            today,
            now,
            texte: dansDocuments ? ecrit : garde ? `${l.texte} ${garde}` : l.texte,
            ecrit: garde ? `${ecrit} ${garde}` : ecrit,
            periode,
            // Le CA donne toujours l'écart à un an : il le lit lui-même dans la question.
            contre: periode && id === "ca" ? reference(periode, contre, today) : face,
            ventesAu,
            packs: vue.view.packs,
            view: vue.view,
            isDemo: vue.isDemo,
            ...(rang ? { classer: rang } : {}),
            ...(personnes?.lus.length ? { lus: personnes.lus } : {}),
            ...(personnes?.absents.length ? { absents: personnes.absents } : {}),
          };
          // « La masse salariale par restaurant » : une réponse pour chacun, et non le total en silence.
          const separes =
            (UN_PAR_SITE.has(id) || (id === "ca" && produitsVendus(l.texte).length > 0)) &&
            sites.length > 1 &&
            sites.length <= SITES_MAX &&
            (PAR_SITE.test(l.texte) || QUEL_SITE.test(l.texte))
              ? sites
              : null;
          const reponses = separes
            ? await Promise.all(separes.map((s) => repondreSujet(id, { ...demande, sites: [s], ids: [s.id] })))
            : [await repondreSujet(id, demande)];
          const lus =
            separes && QUEL_SITE.test(l.texte)
              ? classerSites(
                  separes.map((s) => s.name),
                  reponses,
                  l.texte,
                  TROP_BEAU,
                )
              : reponses.flat();
          if (face && !separes && !lus.some((b) => COMPARE.test([b.texte, ...(b.points ?? [])].join(" ")))) {
            // Le sujet ne se compare pas de lui-même : la même réponse sur l'autre période, plutôt qu'un oubli en silence.
            if (SUR_DEUX_PERIODES.has(id) || (id === "ca" && lus[0]?.certitude !== "absente"))
              lus.push(
                ...(await repondreSujet(id, {
                  ...demande,
                  texte: principal,
                  ecrit: principal,
                  periode: { ...face, entiere: id === "reservations" ? face.entiere : face.period, enCours: false },
                  contre: null,
                })),
              );
            else if (lus[0] && lus[0].certitude !== "absente")
              lus[0] = {
                ...lus[0],
                aSavoir: [
                  SE_COMPARENT.has(id)
                    ? "Je ne fais pas la comparaison demandée : un des deux chiffres est incomplet ou manque."
                    : "Je ne sais pas comparer cette réponse à une autre période.",
                  ...(lus[0].aSavoir ?? []),
                ],
              };
          }
          return rel ? lus.map((b) => relire(b, rel.genre)) : lus;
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
  const suites = uniquesTexte([
    ...(garde || relative ? [] : proches()).slice(0, l.incertain ? 2 : 1),
    ...sujets.flatMap((s) => SUITES[s] ?? []),
  ])
    .filter((q) => {
      const x = lireQuestion(q);
      if (x.texte === l.texte || x.intentions.some((i) => sujetPermis(ctx, vue.view, i) !== "oui")) return false;
      // « Et la semaine dernière ? » n'est pas une suite quand la réponse porte déjà sur la semaine dernière.
      const autre = x.intentions.length ? null : lirePeriode(x.texte, today);
      const lue = sujets[0] ? lire(textePeriode, sujets[0]) : null;
      return !autre || autre.entiere.from !== lue?.entiere.from || autre.entiere.to !== lue.entiere.to;
    })
    .slice(0, l.autres.length ? 4 : 3);
  const gardes = sujets.filter((s) => !SANS_SUITE.has(s));
  // « Factures de la boucherie Léa » : un fournisseur, et non la personne.
  const noms = sujets.some((x) => SUR_UNE_PERSONNE.has(x)) ? (personnes?.cites.map((e) => e.firstName) ?? []) : [];
  const lus = direRang(
    motsEcrits,
    direTendance(motsEcrits, direPaiement(motsEcrits, enBref(motsEcrits, blocs.flat()).map(sansRedite))),
  );
  const lueIci = gardes[0] ? lire(textePeriode, gardes[0]) : null;
  const inegales = !!contre && !!lueIci && lueIci.nature !== "jour" && lirePeriode(contre, today)?.nature === "jour";
  if (inegales && lus[0])
    lus[0] = {
      ...lus[0],
      texte: `Je ne compare pas toute une période à une seule journée. ${lus[0].texte}`,
      certitude: lus[0].certitude === "sure" ? "partielle" : lus[0].certitude,
    };
  return fin(signalerOublis(motsEcrits, lus, noms), suites, {
    sujets: gardes,
    periode: textePeriode && gardes[0] ? periodeEcrite(textePeriode, lire(textePeriode, gardes[0])) : textePeriode,
    // « Prix du beurre », puis « chez qui ? » : le produit reste celui de la question d'avant.
    // « Planning de Yanis », puis « et la semaine prochaine ? » : la personne aussi.
    precision: compte
      ? phraseDuCalcul(compte)
      : precise(l.texte) ||
          (!garde && classe !== null) ||
          // « Heures sup ce mois-ci », puis « et le mois dernier ? » : encore les heures sup, et non la masse salariale.
          (!garde && gardes.includes("personnel") && demandeHeuresSup(l.texte, true)) ||
          (gardes.includes("prix_produit") && !garde) ||
          (!garde && blocs.flat().some((b) => /^Horaires : /.test(b.titre)))
        ? l.texte
        : garde,
    question: redite ?? (reprend && !l.intentions.length ? (avant!.question ?? null) : l.texte),
    etablissement: sites.length === 1 && tousSites.length > 1 ? sites[0]!.id : null,
    // Le classement garde ses deux périodes : « lequel est le pire ? », puis « et le meilleur ? ».
    periodeAvant: rang
      ? avant!.periodeAvant
      : avant?.periode &&
          reprend &&
          avant.periode !== textePeriode &&
          !contre &&
          avant.sujets.some((x) => gardes.includes(x))
        ? avant.periode
        : null,
    contre: contre ?? null,
  });
}

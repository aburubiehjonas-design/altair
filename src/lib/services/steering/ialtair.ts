/**
 * IA.LTAIR, l'assistant de direction (v0.907). Pas de service d'IA : la question est lue par des règles
 * (`src/lib/ialtair`), la réponse vient des calculs déjà faits par ALTAIR, avec leurs sources. Coût par question : zéro.
 *
 * - Lecture seule : aucune donnée du restaurant n'est modifiée ; une demande d'action ouvre la page où la personne confirme.
 * - Droits : chaque sujet exige ses droits et son module ouvert, revérifiés par les services et à la relecture de l'historique.
 * - Historique : `ai_conversations` et `ai_messages`, visible par son auteur seul, effacé après 12 mois sans question.
 */

import {
  dangerEtDemande,
  demandesDatees,
  questionsEntieres,
  sansHesitations,
  sansRecit,
} from "@/lib/ialtair/phrases-parlees";
import { Money, formatEUR } from "@/lib/finance";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { autreLangue } from "@/lib/search/autre-langue";
import { suiteDuRegistre, suiteDuSite } from "@/lib/ialtair/registres-suite";
import { securiteDite } from "@/lib/ialtair/securite-dites";
import { suiteSecurite } from "@/lib/ialtair/suite-securite";
import { type AccessContext } from "@/lib/auth/permissions";
import { definir } from "@/lib/ialtair/savoir";
import { deuxProduits, entreesEtSorties } from "@/lib/ialtair/familles";
import { toDecimal } from "@/lib/finance";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { commeElleSecrit } from "@/lib/ialtair/oreille";
import { accentuer, majuscule, normaliser } from "@/lib/ialtair/texte";
import { demandeLesGestes, renvoieALaRegle, reponseAuHasard, suiteEgaree } from "@/lib/ialtair/renvoi";
import { nommeLeSujet } from "@/lib/ialtair/lexique";
import { FILET_URGENCE, dangerDit } from "@/lib/ialtair/urgences";
import { gesteSurQuelquun } from "@/lib/ialtair/urgences-bloquees";
import { calculNomme } from "@/lib/ialtair/relance";
import { type Contexte, type Reponse } from "@/lib/ialtair/reponse";
import { listEstablishments } from "@/lib/services/account/structure";
import { todayParis } from "@/lib/web/scope";
import {
  type Cloture,
  type Demandeur,
  type Echange,
  type Vue,
  cloturer,
} from "@/lib/services/steering/ialtair-echange";
import { completerQuestion, situerQuestion, reprendreConversation } from "@/lib/services/steering/ialtair-lecture";
import { corrigerSujet, corrigerSelonNoms } from "@/lib/services/steering/ialtair-corrections";
import { repondreUrgence, repondreSansContexte, repondreRegle } from "@/lib/services/steering/ialtair-consignes";
import {
  aidesPour,
  montrerPage,
  repondreFeries,
  repondreLimite,
  refuserDonnee,
} from "@/lib/services/steering/ialtair-gestes";
import { repondreComptable } from "@/lib/services/steering/ialtair-comptable";
import { bloc } from "@/lib/services/steering/ialtair-exemples";
import { lirePortee, repondreSansSujet } from "@/lib/services/steering/ialtair-portee";
import { lecteurDePeriode, repondreAuxSujets, versLAvenir } from "@/lib/services/steering/ialtair-reponse";
import { repondrePlateforme } from "@/lib/services/steering/ialtair-plateformes";
import { repondreClotures } from "@/lib/services/steering/ialtair-clotures";
import { repondrePrevention } from "@/lib/services/steering/ialtair-prevention";
import { repondreDepanneurs } from "@/lib/services/steering/ialtair-depanneurs";
import { repondreMateriel } from "@/lib/services/steering/ialtair-materiel";
import { repondreReparations } from "@/lib/services/steering/ialtair-reparations";
import { repondreReparees } from "@/lib/services/steering/ialtair-reparees";
import { repondreRegistres } from "@/lib/services/steering/ialtair-registres";
import { repondreAbonnements } from "@/lib/services/steering/ialtair-abonnements";
import { repondreClients } from "@/lib/services/steering/ialtair-clients";
import { conclure } from "@/lib/services/steering/ialtair-conclusion";

export type { Vue };

/** Répond à une question. Aucune écriture : l'historique est tenu par `demander`. */
/** « 1 033 vendus, 7 097,42 € » : le nombre écrit dans la réponse, ou `null` s'il manque. */
const nombreVendu = (texte: string) => {
  const lu = /^(\d[\d\s]*(?:,\d+)?) vendus?(?= |,|$)/.exec(texte)?.[1];
  return lu ? typedNumber(lu, "") : null;
};

/** « Je vends plus de vin que de bière ? » : les ventes de chacun, et lequel passe devant. */
async function lequelSeVendLeMieux(
  ctx: AccessContext,
  [a, b, quand]: NonNullable<ReturnType<typeof deuxProduits>>,
  vue: Vue,
  now: Date,
): Promise<Reponse | null> {
  const lus = [];
  for (const nom of [a, b]) lus.push(await repondre(ctx, `ventes de ${nom} ${quand}`.trim(), vue, null, now));
  const [x, y] = lus.map((r) => r.blocs[0]!);
  if (x!.sujet === "ca" && y!.sujet === "ca") {
    const [u, v] = [x!, y!].map((k) => k.chiffres?.find((c) => c.figure.unit === "EUR")?.figure.value ?? null);
    const ecart = u && v ? toDecimal(u).comparedTo(toDecimal(v)) : null;
    const tete = ecart ? `Le plus vendu en euros : ${accentuer(ecart > 0 ? a : b)}. ` : "";
    // Le plus vendu en nombre n'est pas toujours celui qui rapporte le plus : le dire quand les deux diffèrent.
    const [m, n] = [x!, y!].map((k) => nombreVendu(k.texte));
    const compte = m && n ? toDecimal(m).comparedTo(toDecimal(n)) : 0;
    const autre = ecart && compte && ecart > 0 !== compte > 0 ? `En nombre : ${accentuer(compte > 0 ? a : b)}. ` : "";
    return {
      ...lus[0]!,
      blocs: [{ ...x!, texte: `${tete}${autre}${m ? `${majuscule(accentuer(a))} : ` : ""}${x!.texte}` }, y!],
    };
  }
  return null;
}

/** La question de sécurité relue, avec l'établissement nommé ; `null` si ce n'en est pas une. */
async function securiteDuSite(ctx: AccessContext, texteSite: string) {
  // « Et la sécurité, on en est où ? », « combien de risques on a ? » : les mots du registre, et l'établissement nommé (C06-365).
  // « La sécurité à Cantine Fictive ? » : la phrase se lit aussi sans ce nom (C06-370).
  const seule = securiteDite(texteSite);
  if (!seule && !/(?<= |^)(?:securite|hotte)(?= |$)/.test(texteSite)) return null;
  const lieu = (await listEstablishments(ctx))
    .map((r) => normaliser(r.e.name))
    .find((n) => n && ` ${texteSite} `.includes(` ${n} `) && !seule?.includes(n));
  const sansLieu = lieu
    ? ` ${texteSite} `
        .replace(` ${lieu} `, " ")
        .replace(/ (?:a|au|de|du|chez|pour) (?=(?:date|remonte) | $|$)/, " ")
        .trim()
    : null;
  const dite = seule ?? (sansLieu ? securiteDite(sansLieu) : null);
  return dite && lieu ? `${dite} a ${lieu}` : dite;
}

/** Une phrase dite à voix haute : la question sans son récit, ou plusieurs demandes à la fois. */
async function parlee(
  ctx: AccessContext,
  brut: string,
  vue: Vue,
  avant: Contexte | null,
  now: Date,
): Promise<Reponse | null> {
  // « Mon cuisinier dit qu'il manque du beurre », « hier on a fait 8 000 €, c'est bien ? » : la question sans son récit.
  const recit = sansRecit(normaliser(brut));
  if (recit) {
    const r = await repondre(ctx, recit.question, vue, avant, now);
    const [b, ...reste] = r.blocs;
    if (!recit.montant || !b || b.certitude === "absente") return r;
    const ecrit = formatEUR(Money.of(recit.montant.replace(",", ".")));
    return { ...r, blocs: [{ ...b, texte: `Vous écrivez ${ecrit}. Dans vos données : ${b.texte}` }, ...reste] };
  }
  // « Je me suis coupé, et le CA d'hier ? » : la consigne d'abord, puis le chiffre s'il est lu.
  const mele = dangerEtDemande(brut);
  if (mele) {
    const secours = await repondre(ctx, mele.danger, vue, null, now);
    const chiffre = mele.demande ? await repondre(ctx, mele.demande, vue, null, now) : null;
    const lu = chiffre?.blocs.filter((x) => !["incompris", "page"].includes(x.sujet)) ?? [];
    return lu.length ? { ...chiffre!, blocs: [...secours.blocs, ...lu] } : secours;
  }
  // « Le CA d'hier et qui travaille demain ? » : chaque demande garde sa date (C15-2577).
  const demandes = demandesDatees(brut, todayParis(now), !!avant?.sujets.length);
  if (demandes) {
    const lues: Reponse[] = [];
    for (const [i, d] of demandes.entries()) lues.push(await repondre(ctx, d, vue, i ? null : avant, now));
    // Un morceau mal lu : la phrase entière est relue, sans rien couper.
    if (lues.every((r) => r.blocs.every((x) => !["incompris", "page"].includes(x.sujet))))
      return { ...lues.at(-1)!, blocs: lues.flatMap((r) => r.blocs) };
  }
  const questions = questionsEntieres(brut);
  if (questions) {
    const lues: Reponse[] = [];
    for (const q of questions) lues.push(await repondre(ctx, q, vue, lues.at(-1)?.contexte ?? avant, now));
    const chiffree = (r: Reponse) => r.blocs.every((x) => !["incompris", "page", "definition"].includes(x.sujet));
    if (lues.every(chiffree)) return { ...lues.at(-1)!, blocs: lues.flatMap((r) => r.blocs) };
  }
  return null;
}

/** Une question dictée, une suite du même registre ou deux questions en une : elle est reposée en entier. */
async function reposee(
  ctx: AccessContext,
  brut: string,
  vue: Vue,
  avant: Contexte | null,
  now: Date,
): Promise<Reponse | null> {
  // « Euh combien euh on a fait hier » : une question dictée à voix haute, sans ses hésitations.
  const net = sansHesitations(brut);
  if (net) return repondre(ctx, net, vue, avant, now);
  // « Conbien ma raporter la terasse », « c'est quand que je dois payer la TVA déjà » : la question comme elle s'écrit.
  const ecrite = commeElleSecrit(brut);
  if (ecrite) return repondre(ctx, ecrite, vue, avant, now);
  // « Fire in the kitchen », « 厨房着火了 » : la consigne, d'abord dans la langue de la personne (chantier 17, tour 204).
  const etranger = autreLangue(brut);
  if (etranger?.danger && etranger.fr) {
    const r = await repondre(ctx, etranger.fr, vue, null, now);
    return { ...r, blocs: r.blocs.map((b, i) => (i ? b : { ...b, texte: `${etranger.dit} ${b.texte}` })) };
  }
  // « Ya quoi a jeter », « dlc creme » : la question dictée est écrite en entier avant d'être lue.
  const clair = enClair(normaliser(brut), brut.includes("?"));
  if (clair) return repondre(ctx, clair, vue, avant, now);
  // « Et jeudi ? » après « quelles réceptions hier ? » : le même registre HACCP, à l'autre date.
  const registre = avant?.refus
    ? null
    : suiteDuRegistre(normaliser(brut), avant?.derniere ?? avant?.question, avant?.sujets.includes("haccp"));
  if (registre) {
    // L'établissement nommé juste avant reste celui de la suite : sinon la réponse mêlait tous les restaurants (C01-447).
    const garde =
      avant?.etablissement && !/^(?:comment|que faire) /.test(registre) ? await listEstablishments(ctx) : [];
    const lieu = garde.length > 1 ? garde.find((r) => r.e.id === avant?.etablissement) : null;
    const nom = lieu ? normaliser(lieu.e.name) : null;
    return repondre(ctx, nom && !registre.includes(nom) ? `${registre} a ${nom}` : registre, vue, avant, now);
  }
  // « Et la hotte ? » après « quels contrôles sont en retard ? », « et s'il est allergique ? » après une piqûre (C06-357).
  const securite = suiteSecurite(normaliser(brut), avant?.derniere ?? avant?.question);
  if (securite) return repondre(ctx, securite, vue, avant, now);
  const dite = await securiteDuSite(ctx, normaliser(brut));
  if (dite) return repondre(ctx, dite, vue, null, now);
  // « Comment tu calcules le résultat ? » : le chiffre est lu, puis expliqué avec sa formule et ses sources.
  const aExpliquer = calculNomme(normaliser(brut));
  if (aExpliquer && !definir(normaliser(brut))) {
    const lu = await repondre(ctx, aExpliquer, vue, null, now);
    if (lu.contexte?.sujets.length && !lu.contexte.refus)
      return repondre(ctx, "comment tu calcules", vue, lu.contexte, now);
  }
  const enUneFois = await parlee(ctx, brut, vue, avant, now);
  if (enUneFois) return enUneFois;
  const paireDeProduits = deuxProduits(normaliser(brut));
  const deux = paireDeProduits ? await lequelSeVendLeMieux(ctx, paireDeProduits, vue, now) : null;
  if (deux) return deux;
  // « Combien d'argent entre et sort cette semaine ? » : les deux sens, chacun avec sa prévision.
  const flux = entreesEtSorties(normaliser(brut));
  if (flux !== null) {
    const entrees = await repondre(ctx, `encaissements prevus ${flux}`.trim(), vue, null, now);
    const sorties = await repondre(ctx, `sorties d argent prevues ${flux}`.trim(), vue, null, now);
    return { ...sorties, blocs: [...entrees.blocs, ...sorties.blocs] };
  }
  return null;
}

export async function repondre(
  ctx: AccessContext,
  brut: string,
  vue: Vue,
  avant: Contexte | null = null,
  now: Date = new Date(),
): Promise<Reponse> {
  const relue = await reposee(ctx, brut, vue, avant, now);
  if (relue) return relue;
  const today = todayParis(now);
  const tousSites = (await listEstablishments(ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  // « Et Café Démo ? » après « quels écarts restent à traiter ? » : le même registre HACCP, dans l'autre établissement.
  const ailleurs = avant?.refus
    ? null
    : suiteDuSite(
        normaliser(brut),
        avant?.derniere ?? avant?.question,
        tousSites.map((s) => normaliser(s.name)),
      );
  if (ailleurs) return repondre(ctx, ailleurs, vue, avant, now);
  const e = await lireEchange({ ctx, vue, now, today, tousSites }, brut, avant);
  const c = cloturer(e);
  // L'ordre compte : une urgence d'abord, puis les règles et les refus, et seulement ensuite les chiffres.
  const consigne =
    (await repondreMateriel(e, c, true)) ??
    // « Le frigo est toujours en panne » : sa panne déjà notée, avec les mêmes précautions (C06-277).
    (await repondreReparees(e, c)) ??
    repondreUrgence(e, c) ??
    (await repondreRegistres(e, c)) ??
    (await repondrePrevention(e, c)) ??
    (await repondreDepanneurs(e, c)) ??
    (await repondreReparations(e, c)) ??
    (await repondreMateriel(e, c)) ??
    // Après une règle, « qui j'appelle ? » a parfois la sienne ; sinon « c'est grave ? » parle de celle d'avant.
    (e.avant?.derniere && !e.avant.sujets.length ? (repondreRegle(e, c) ?? (await redireLaRegle(e, now))) : null) ??
    repondreSansContexte(e, c) ??
    repondreRegle(e, c);
  if (consigne) return consigne;
  const a = aidesPour(e);
  const sansChiffre =
    (await montrerPage(e, c, a)) ??
    (await repondreClients(e, c)) ??
    (await repondreAbonnements(e, c)) ??
    (await repondreClotures(e, c)) ??
    repondreFeries(e, c) ??
    (await repondreComptable(e, c)) ??
    (await repondrePlateforme(e, c)) ??
    (await repondreLimite(e, c, a)) ??
    (await refuserDonnee(e, c));
  if (sansChiffre) return jamaisAuHasard(e, c, sansChiffre, now);
  const portee = lirePortee(e, a);
  const sansSujet = await repondreSansSujet(e, c, a, portee);
  if (sansSujet) return jamaisAuHasard(e, c, sansSujet, now);
  const lire = lecteurDePeriode(e, portee);
  const p = versLAvenir(e, portee, lire);
  return jamaisAuHasard(e, c, conclure(e, c, p, await repondreAuxSujets(e, a, p, lire), lire), now);
}

const PAS_COMPRIS = bloc({
  sujet: "incompris",
  titre: "Je n'ai pas compris",
  texte: "Je ne vois pas de quoi parle cette suite. Écrivez la question en entier, avec le sujet.",
  aSavoir: [FILET_URGENCE],
});

const DEMANDE_LE_POINT = /(?<= |^)(?:point|bilan|resume|recap\w*|compte rendu|journee|semaine)(?= |$)/;
/** La question d'avant annonçait un danger pour quelqu'un. */
const danger = (e: Echange) =>
  !!e.avant?.derniere && !e.avant.sujets.length && !!dangerDit(normaliser(e.avant.derniere));

const DANGER_OU_AUTRE =
  "Si cette personne est en danger, appelez le 15, le 18 ou le 112 maintenant. Sinon, dites-moi ce qui se passe avec d'autres mots : je préfère ne pas vous donner un chiffre au hasard.";

/** Les chiffres donnés quand rien d'autre n'est reconnu : « ça m'a fait perdre combien ? » n'est pas « le CA ». */
const PAR_DEFAUT: ReadonlySet<string> = new Set(["ca", "personnel", "tresorerie", "compte_rendu"]);

/** « Je peux dire non ? » après une réponse : jamais le solde de la banque ni un guide sans rapport. */
async function jamaisAuHasard(e: Echange, c: Cloture, r: Reponse, now: Date): Promise<Reponse> {
  const [b, ...reste] = r.blocs;
  const ecrit = normaliser(e.motsEcrits);
  // « On n'arrive pas à calmer un client » : jamais le nombre de couverts (CA15-201).
  if (b && !["incompris", "definition", "page"].includes(b.sujet) && gesteSurQuelquun(ecrit))
    return c.fin([{ ...PAS_COMPRIS, texte: DANGER_OU_AUTRE }], c.propose());
  // « Le serveur est tombé amoureux » : ni une chute, ni les ventes par service.
  if (
    b &&
    !["incompris", "definition"].includes(b.sujet) &&
    /(?<= |^)tombee?s? (?:amoureu\w+|d accord)(?= |$)/.test(ecrit)
  )
    return c.fin(
      [{ ...PAS_COMPRIS, texte: "Je ne sais pas répondre à cela. Dites-moi ce que vous voulez savoir." }],
      c.propose(),
    );
  // « Une cliente suffoque », puis « je la mets comment ? » : l'urgence, jamais les ventes ni le point du jour.
  if (
    danger(e) &&
    b &&
    ecrit.split(" ").length < 9 &&
    (reste.length
      ? !DEMANDE_LE_POINT.test(ecrit)
      : b.titre === PAS_COMPRIS.titre ||
        /(?<= |^)(?:attend\w*|arrivent?)(?= |$)/.test(ecrit) ||
        nommeLeSujet(ecrit, b.sujet) === false ||
        suiteEgaree(ecrit, b))
  )
    return (await redireLaRegle(e, now, true)) ?? r;
  if (!e.avant?.derniere || e.suiteLue || !b) return r;
  const { sujets } = e.avant;
  // « Pourquoi c'était moins bien ? », jamais compris, donnait le compte rendu de toute la semaine (tour 196).
  if (reste.length)
    return b.sujet === "compte_rendu" &&
      sujets.length &&
      !sujets.includes("compte_rendu") &&
      /^(?:(?:et|mais|alors|donc) )*pourquoi (?=c |ca )/.test(ecrit) &&
      !DEMANDE_LE_POINT.test(ecrit)
      ? c.fin([PAS_COMPRIS], c.propose())
      : r;
  // Après un chiffre, seuls les sujets pris par défaut sont écartés : « il est là demain ? » reste une vraie réponse.
  const parDefaut = PAR_DEFAUT.has(b.sujet) && b.certitude === "sure" && !sujets.some((x) => x === b.sujet);
  // « Ça m'a fait perdre combien ? » après un jour sans vente redonnait ce même jour : aucune perte n'est calculée.
  const perte = b.sujet === "ca" && /(?<= |^)(?:perdre|perdu) combien(?= |$)/.test(ecrit);
  const egaree = (!sujets.length || parDefaut || perte) && suiteEgaree(ecrit, b);
  if (!egaree && !reponseAuHasard(ecrit, b)) return r;
  return (await redireLaRegle(e, now, true)) ?? c.fin([PAS_COMPRIS], c.propose());
}

/** « Ça dure combien de temps ? » après une règle du métier : la règle, sans chiffre au hasard, et en disant que le détail manque. */
async function redireLaRegle(e: Echange, now: Date, certaine = false): Promise<Reponse | null> {
  const { avant } = e;
  if (!avant?.derniere || avant.sujets.length || e.suiteLue || !(certaine || renvoieALaRegle(normaliser(e.motsEcrits))))
    return null;
  const r = await repondre(e.ctx, avant.derniere, e.vue, null, now);
  const [b, ...reste] = r.blocs;
  if (!b || reste.length || b.titre === "Je n'ai pas compris") return null;
  // « Je ne conseille pas sur un licenciement », puis « combien de temps ça prend ? » : le même refus, jamais un chiffre au hasard.
  if (b.certitude === "absente") return { ...r, contexte: avant };
  if (!["definition", "page"].includes(b.sujet)) return null;
  if (demandeLesGestes(normaliser(e.motsEcrits))) return { ...r, contexte: avant };
  const texte =
    danger(e) && /(?<= |^)(?:15|17|18|112)(?=\W)/.test(b.texte)
      ? `${b.texte} Pour ce détail, demandez aux secours au téléphone.`
      : b.sujet === "page"
        ? "Je n'ai pas ce détail. Voici le guide le plus proche."
        : `Je n'ai pas ce détail à part. Voici ce que je sais sur ce sujet. ${b.texte}`;
  return { ...r, contexte: avant, blocs: [{ ...b, texte, certitude: "partielle" }] };
}

/** Lit la question : complétée par la conversation, située, puis corrigée. */
async function lireEchange(d: Demandeur, question: string, precedent: Contexte | null): Promise<Echange> {
  const { personnes, motsEcrits, brut: complete } = await completerQuestion(d, question, precedent);
  const { l: premiere, ...situee } = situerQuestion(d, complete, precedent);
  const { l: corrigee, classe } = corrigerSujet(premiere, d.today);
  const lue = { ...d, ...situee, personnes, motsEcrits, classe };
  const { l, compte } = corrigerSelonNoms({ ...lue, l: corrigee });
  const reprise = await reprendreConversation({ ...lue, l, compte });
  return { ...lue, compte, ...reprise, ditBrut: normaliser(lue.brut) };
}

/** La réponse à chaque sujet : le droit d'abord, le calcul ensuite, puis la comparaison demandée. */

import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { SITES_MAX, TROP_BEAU } from "@/lib/services/steering/ialtair-commun";
import { DomainError } from "@/lib/errors";
import { INTENTION, type IntentionId } from "@/lib/ialtair/intentions";
import { lirePeriode, nbJours, periodeTexte, type PeriodeLue } from "@/lib/ialtair/periode";
import { demandeHeuresSup, demandeHeures, produitsVendus } from "@/lib/ialtair/precision";
import { DEJA_FAIT } from "@/lib/ialtair/deja-fait";
import { relire } from "@/lib/ialtair/relance";
import { type Bloc } from "@/lib/ialtair/reponse";
import { classerSites } from "@/lib/ialtair/classement-sites";
import { pluriel } from "@/lib/format/pluriel";
import { addDaysIso } from "@/lib/reports/period";
import { lastSalesDays } from "@/lib/services/finance/sales";
import { type DemandeVue } from "@/lib/services/steering/ialtair-synthese";
import { QUEL_SITE, UN_PAR_SITE, AVENIR, PAR_SITE, repondreSujet } from "@/lib/services/steering/ialtair-sujets";
import {
  reference,
  unAnPlusTot,
  COMPARE,
  SUR_DEUX_PERIODES,
  SE_COMPARENT,
} from "@/lib/services/steering/ialtair-periodes";
import { DEJA_VENDU, DEMANDE_POLIE, parleAuFutur } from "@/lib/ialtair/avenir";
import { bloc, sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { type Echange } from "@/lib/services/steering/ialtair-echange";
import { type Aides } from "@/lib/services/steering/ialtair-gestes";
import { type Portee } from "@/lib/services/steering/ialtair-portee";

type LirePeriode = (texte: string | null, sujet: IntentionId) => PeriodeLue | null;

/** « Quel chiffre pour Pâques ? » : la fête qui vient, tant que la vente n'est pas dite faite. */
const FETE_A_VENIR =
  /^(?!.*(?<= )(?:20\d\d|dernier|derniere)(?= |$)).*(?<= |^)pour (?:le |la |les |l )?(?:paques|pentecote|ascension|noel|nouvel an|jour de l an|reveillon|saint valentin|fete des (?:meres?|peres?)|14 juillet|8 mai|15 aout|toussaint)$/;
const pourUneFete = (texte: string) => FETE_A_VENIR.test(texte) && !DEJA_VENDU.test(texte);
/** « Quel bénéfice pour janvier ? », sans année ni « dernier ». */
const POUR_UN_MOIS =
  /(?<= |^)pour (?:le mois de |mois de )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/;
/** Ces détails ne se prévoient pas : la réponse montre le passé, et le dit. */
const DETAIL_DES_VENTES = new Set<IntentionId>(["meilleures_ventes", "ventes_detail"]);

/** Les mots écrits comptent autant que la question relue : une récriture perd parfois le futur. */
const auFutur = (e: Echange) => parleAuFutur(e.l.texte) || parleAuFutur(e.ditBrut);

/** « Combien de clients on aura en septembre ? » : des ventes à venir se prévoient, elles ne se lisent pas. */
export function versLAvenir(e: Echange, p: Portee, lire: LirePeriode): Portee {
  const vise = auFutur(e) || pourUneFete(e.l.texte);
  if (!vise || !p.sujets.some((x) => x === "ca" || x === "couverts")) return p;
  if ((lire(p.textePeriode, "ca")?.entiere.from ?? "") <= e.today) return p;
  const sujets = p.sujets.map((x) => (x === "ca" || x === "couverts" ? ("prevision_ca" as const) : x));
  return { ...p, sujets: [...new Set(sujets)] };
}

/** Lit une période comme le sujet la comprend : vers l'avenir pour un planning, vers le passé pour des ventes. */
export function lecteurDePeriode(e: Echange, p: Portee): LirePeriode {
  const { today, l } = e;
  const { reprend, deduite, suiteAVenir } = p;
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
    // « Quel bénéfice pour janvier ? », demandé en décembre : le mois qui vient, et non celui d'il y a un an (CA15-141).
    if ((sujet === "resultat" || sujet === "ca") && POUR_UN_MOIS.test(l.texte) && !DEJA_VENDU.test(l.texte)) {
      const vient = lirePeriode(texte, today, true);
      if (vient?.nature === "mois" && vient.entiere.from > today && vient.entiere.from <= addDaysIso(today, 62))
        return vient;
    }
    // « Quel chiffre pour Pâques ? » : la fête qui vient.
    if ((sujet === "ca" || sujet === "prevision_ca") && pourUneFete(l.texte)) return lirePeriode(texte, today, true);
    // « Combien je vais faire cet été ? » : l'été qui vient, jamais une période finie (CA15-144).
    if (auFutur(e) && !DEJA_FAIT.test(l.texte) && !DETAIL_DES_VENTES.has(sujet)) {
      const vient = lirePeriode(texte.replace(/(?<= |^)cet (?=ete|hiver|automne)/, "l "), today, true);
      if (vient && vient.entiere.to >= today) return vient;
    }
    // « Qui a travaillé dimanche ? » : le dimanche passé, même pour le planning.
    const futur =
      !DEJA_FAIT.test(l.texte) &&
      (INTENTION[sujet].sens === "futur" ||
        (AVENIR.test(l.texte) && !DEMANDE_POLIE.test(l.texte)) ||
        (reprend && suiteAVenir));
    const lue = lirePeriode(texte, today, futur);
    // « Solde au 15 novembre » demandé en décembre : le mois passé, et non dans onze mois.
    const passee =
      lue && (sujet === "tresorerie" || INTENTION[sujet].sens === "futur") && lue.entiere.from > addDaysIso(today, 183)
        ? lirePeriode(texte, today)
        : null;
    return passee ?? (lue && deduite ? { ...lue, parDefaut: true } : lue);
  };
  return lire;
}

/** Le module fermé, le droit absent ou le compte sans établissement : dit clairement, sans chiffre. */
function empechement(
  e: Echange,
  p: Portee,
  id: IntentionId,
  ecritPeriode: string | null,
  lire: LirePeriode,
): Bloc[] | null {
  const { ctx, vue, l } = e;
  const { garde, sites } = p;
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
  return null;
}

/** Un calcul qui échoue le dit : aucun chiffre incertain n'est donné. */
function enErreur(id: IntentionId, erreur: unknown): Bloc[] {
  const i = INTENTION[id];
  if (erreur instanceof PermissionDeniedError)
    return [
      bloc({
        sujet: "refus",
        titre: i.label,
        texte: "Votre compte n'a pas accès à toutes les données nécessaires.",
      }),
    ];
  if (erreur instanceof DomainError) return [bloc({ sujet: "erreur", titre: i.label, texte: erreur.message })];
  console.error("[ialtair]", id, erreur);
  return [
    bloc({
      sujet: "erreur",
      titre: i.label,
      texte: "Le calcul n'a pas abouti. Je ne donne pas de chiffre incertain : réessayez dans un instant.",
      liens: i.page ? [{ href: i.page, label: "Ouvrir la page" }] : [],
    }),
  ];
}

/** Le chiffre du sujet, un par établissement quand c'est demandé, et comparé à l'autre période. */
async function calculerSujet(
  e: Echange,
  p: Portee,
  id: IntentionId,
  demande: DemandeVue,
  face: PeriodeLue | null,
): Promise<Bloc[]> {
  const { rel, l } = e;
  const { principal, sites, garde } = p;
  // Le fournisseur ou le produit de la question d'avant vaut aussi pour l'autre période.
  const enEntier = [principal, garde].filter(Boolean).join(" ");
  // « La masse salariale par restaurant » : une réponse pour chacun, et non le total en silence.
  const aClasser = QUEL_SITE.test(l.texte) || / par restaurant depense le plus(?= |$)/.test(l.texte);
  const separes =
    (UN_PAR_SITE.has(id) || (id === "ca" && produitsVendus(l.texte).length > 0)) &&
    sites.length > 1 &&
    sites.length <= SITES_MAX &&
    (PAR_SITE.test(l.texte) || aClasser)
      ? sites
      : null;
  const reponses = separes
    ? await Promise.all(separes.map((s) => repondreSujet(id, { ...demande, sites: [s], ids: [s.id] })))
    : [await repondreSujet(id, demande)];
  const lus =
    separes && aClasser
      ? classerSites(
          separes.map((s) => s.name),
          reponses,
          l.texte,
          TROP_BEAU,
        )
      : reponses.flat();
  // « Et les deux ensemble ? » : une somme, et non une comparaison.
  if (id === "ca" && face && /(?<= |^)ensemble(?= |$)/.test(l.texte)) return lus;
  // Sept jours face à un mois entier : l'écart ne dit rien, et ne doit pas passer pour sûr.
  if (face && lus[0]?.certitude === "sure") {
    const [n, m] = [nbJours(demande.periode!.period), nbJours(face.period)];
    if (Math.max(n, m) > Math.min(n, m) * 1.5)
      lus[0] = {
        ...lus[0],
        texte: `${lus[0].texte} Attention : ${pluriel(n, "jour comparé", "jours comparés")} à ${pluriel(m, "jour", "jours")}, l'écart ne dit pas si c'est mieux.`,
        certitude: "partielle",
      };
  }
  if (face && !separes && !lus.some((b) => COMPARE.test([b.texte, ...(b.points ?? [])].join(" ")))) {
    // Le sujet ne se compare pas de lui-même : la même réponse sur l'autre période, plutôt qu'un oubli en silence.
    if (SUR_DEUX_PERIODES.has(id) || (id === "ca" && lus[0]?.certitude !== "absente"))
      lus.push(
        ...(await repondreSujet(id, {
          ...demande,
          texte: enEntier,
          ecrit: enEntier,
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
  // « Quel plat se vendra le mieux en janvier ? » : le dernier mois de janvier, donné comme tel.
  if (
    DETAIL_DES_VENTES.has(id) &&
    lus[0] &&
    lus[0].certitude !== "absente" &&
    !lus[0].texte.startsWith("Je ne prévois") &&
    demande.periode &&
    demande.periode.period.to < e.today &&
    auFutur(e)
  )
    lus[0] = {
      ...lus[0],
      texte: `Je ne prévois pas ce détail : voici ce qui s'est passé la dernière fois (${periodeTexte(demande.periode.period)}). ${lus[0].texte}`,
      certitude: "partielle",
    };
  return rel ? lus.map((b) => relire(b, rel.genre, e.ditBrut)) : lus;
}

/** Une réponse par sujet, et par période quand la question en nomme deux. */
export async function repondreAuxSujets(e: Echange, a: Aides, p: Portee, lire: LirePeriode): Promise<Bloc[][]> {
  const { ctx, vue, now, today, tousSites, rang, personnes, l } = e;
  const { ecrit, dansDocuments } = a;
  const { contre, sujets, seconde, textePeriode, garde, sites } = p;
  const recues = hasPermission(ctx, "sales.view")
    ? await lastSalesDays(
        ctx,
        sites.map((s) => s.id),
        { from: addDaysIso(today, -800), to: addDaysIso(today, -1) },
      )
    : new Map<string, string>();
  // Trois mois suffisent : au-delà, les ventes ne sont pas en retard, elles ne sont plus reçues.
  const ventesAu = new Map([...recues].filter(([, au]) => au >= addDaysIso(today, -92)));
  // Un mois coupé, lui, le reste : « résultat de décembre » demandé en juillet le dit encore (C19-474).
  const derniereVente = [...recues.values()].sort().at(-1) ?? "";
  const reponse = async (id: IntentionId, ecritPeriode: string | null): Promise<Bloc[]> => {
    const refus = empechement(e, p, id, ecritPeriode, lire);
    if (refus) return refus;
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
        derniereVente,
        packs: vue.view.packs,
        view: vue.view,
        isDemo: vue.isDemo,
        ...(rang ? { classer: rang } : {}),
        ...(personnes?.lus.length ? { lus: personnes.lus } : {}),
        ...(personnes?.absents.length ? { absents: personnes.absents } : {}),
      };
      return await calculerSujet(e, p, id, demande, face);
    } catch (erreur) {
      return enErreur(id, erreur);
    }
  };
  return Promise.all(
    sujets
      .flatMap((id) => (seconde ? [textePeriode, seconde] : [textePeriode]).map((t) => [id, t] as const))
      .map(([id, ecritPeriode]) => reponse(id, ecritPeriode)),
  );
}

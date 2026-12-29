/** Ce que se passent les étapes d'une réponse d'IA.LTAIR : la question lue, les réponses à rendre, la période et les sites. */

import { accentuer, normaliser } from "@/lib/ialtair/texte";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import { type AccessContext } from "@/lib/auth/permissions";
import { lireQuestion, sansFautes, INTENTION, type IntentionId } from "@/lib/ialtair/intentions";
import { moisAClasser } from "@/lib/ialtair/precision";
import { appareilDecrit } from "@/lib/ialtair/froid";
import { type HelpGuide } from "@/lib/help";
import { relance } from "@/lib/ialtair/relance";
import { type Lien, type Contexte, type Bloc, type Reponse } from "@/lib/ialtair/reponse";
import { type ModuleView } from "@/lib/modules/packs";
import * as presenceCommun from "@/lib/services/steering/ialtair-presence-commun";
import { SANS_SUITE } from "@/lib/services/steering/ialtair-sujets";
import { trouverSite } from "@/lib/services/steering/ialtair-sites";
import { suiteChiffree, suiteDe, rangDemande } from "@/lib/services/steering/ialtair-suites";
import { compteDe } from "@/lib/services/steering/ialtair-base";
import { blocDefinition, sujetPermis, exemples } from "@/lib/services/steering/ialtair-exemples";

export interface Vue {
  view: ModuleView;
  isDemo: boolean;
  /** Pages du menu de ce compte qui parlent du sujet (calculées par l'écran, qui connaît le menu). */
  chercherPages?: (q: string) => Lien[];
  /** Guides de l'Aide que ce compte peut suivre (calculés par l'écran, qui connaît ses droits et son appareil). */
  guides?: () => Promise<readonly HelpGuide[]>;
}

export type Etablissement = { id: string; name: string };
export type QuestionLue = ReturnType<typeof lireQuestion>;
export type Personnes = Awaited<ReturnType<typeof presenceCommun.personnesDites>>;

/** Qui demande, quand, et sur quels établissements. */
export interface Demandeur {
  ctx: AccessContext;
  vue: Vue;
  now: Date;
  today: string;
  tousSites: Etablissement[];
}

/** La question entièrement lue, avant d'y répondre. */
export interface Echange extends Demandeur {
  /** Les mots de la question, complétés par la conversation. */
  brut: string;
  /** Les mêmes, sans accent ni majuscule. */
  ditBrut: string;
  /** Les mots écrits, avant toute relecture, sans le nom d'un établissement. */
  motsEcrits: string;
  avant: Contexte | null;
  suiteLue: string | null;
  site: ReturnType<typeof trouverSite>;
  rel: Relance;
  rang: ReturnType<typeof rangDemande>;
  posee: string;
  personnes: Personnes;
  l: QuestionLue;
  classe: ReturnType<typeof moisAClasser>;
  compte: ReturnType<typeof compteDe>;
  /** La question d'avant, reposée telle quelle. */
  redite: string | null;
  relative: string | null;
}

/** Le lien avec la réponse d'avant : « pourquoi ? », « et la marge ? », « montre-les ». */
export type Relance = ReturnType<typeof suiteChiffree> | ReturnType<typeof suiteDe> | ReturnType<typeof relance>;

/** Les façons de rendre une réponse, et les questions proposées ensuite. */
export interface Cloture {
  fin: (blocs: Bloc[], suites: readonly string[], contexte?: Contexte | null) => Reponse;
  refuser: (b: Bloc, suites: readonly string[], sujets?: IntentionId[]) => Reponse;
  proches: () => string[];
  propose: () => string[];
}

const PROBLEME_DE_FROID =
  /(?<= |^)(?:frigos?|refrigerateurs?|congelateurs?|congelo|chambres? froides?|vitrines?)(?: \w+){0,2} (?:a|ont)(?: eu)? (?:un |des )(?:problemes?|soucis?)(?= |$)/;

/** Prépare les façons de rendre une réponse à cette question. */
const RESERVEE = "La page de ce sujet est réservée : demandez à la direction, ou au propriétaire du compte ALTAIR.";
/** Un bouton vers une page que ce compte ne peut pas ouvrir menait à « Accès refusé » (C06-323) : il s'en va, et c'est dit. */
export function sansPageRefusee(bloc: Bloc, ctx: AccessContext): Bloc {
  // Le lien d'un constat s'en va aussi, le constat reste (C11-182).
  const b: Bloc = bloc.constats
    ? {
        ...bloc,
        constats: bloc.constats.map(({ lien, ...c }) => {
          const href = lien && lienOuvrable(ctx, lien.href);
          return href ? { ...c, lien: { ...lien, href } } : c;
        }),
      }
    : bloc;
  if (!b.liens?.length) return b;
  const liens = b.liens.flatMap((x) => {
    const href = lienOuvrable(ctx, x.href);
    return href ? [{ ...x, href }] : [];
  });
  if (liens.length === b.liens.length) return { ...b, liens };
  const reste = liens.some((x) => x.href.startsWith("/"));
  return { ...b, liens, ...(reste ? {} : { aSavoir: [...(b.aSavoir ?? []), RESERVEE] }) };
}

export function cloturer(e: Echange): Cloture {
  const { ctx, vue, avant, posee, l } = e;
  /** « La chambre froide est chaude » : mesurer maintenant, jamais un ancien relevé qui rassure (CA15-87). */
  const sansReleveTrompeur = (blocs: Bloc[]): Bloc[] => {
    if (blocs.some((b) => b.sujet === "definition" || (b.sujet === "page" && b.certitude === "sure"))) return blocs;
    const decrit = appareilDecrit(posee, avant?.derniere) ?? appareilDecrit(sansFautes(posee), avant?.derniere);
    // « Le frigo a eu un problème » : les relevés sont utiles, mais ils datent d'avant (CA15-89).
    if (!decrit && PROBLEME_DE_FROID.test(normaliser(posee)))
      return blocs.map((b) =>
        b.sujet === "haccp"
          ? {
              ...b,
              certitude: "partielle",
              texte: `Mesurez d'abord la température maintenant : ces relevés sont d'avant. ${b.texte}`,
            }
          : b,
      );
    // Sans défaut reconnu, seul un relevé de température est remplacé ; un autre sujet garde sa réponse.
    return decrit && (decrit.certitude !== "partielle" || blocs.some((b) => b.sujet === "haccp"))
      ? [blocDefinition(decrit, vue.view)]
      : blocs;
  };
  const fin = (blocs: Bloc[], suites: readonly string[], contexte: Contexte | null = avant): Reponse => ({
    v: 1,
    blocs: sansReleveTrompeur(blocs)
      .map((b) => sansPageRefusee(b, ctx))
      .map((b) => ({ ...b, titre: accentuer(b.titre), texte: accentuer(b.texte) })),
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
  /** Sujets proches d'abord : une question mal lue se rattrape en un clic. */
  const proches = () =>
    l.autres
      .filter((i) => !SANS_SUITE.has(i) && sujetPermis(ctx, vue.view, i) === "oui")
      .slice(0, 3)
      .map((i) => INTENTION[i].exemples[0]!);
  const propose = () => exemples(ctx, vue.view, 4).map((e) => e.question);
  return { fin, refuser, proches, propose };
}

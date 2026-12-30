/** Première étape d'IA.LTAIR : la question est complétée par la conversation, puis lue. */

import { reposer } from "@/lib/ialtair/tournures";
import { publicHolidays } from "@/lib/forecast/calendar";
import { deuxPeriodes } from "@/lib/ialtair/tournures";
import { hasPermission } from "@/lib/auth/permissions";
import { lireQuestion, INTENTION } from "@/lib/ialtair/intentions";
import {
  nbJours,
  rangJour,
  lirePeriode,
  seulementPeriode,
  periodeParDefaut,
  periodeRelative,
} from "@/lib/ialtair/periode";
import { stockDemande, produitDeSuite, chezQui } from "@/lib/ialtair/filtres";
import {
  produitVendu,
  moisAClasser,
  demandeNouveaux,
  demandeDeparts,
  paiementDemande,
  paiementsMoisParMois,
} from "@/lib/ialtair/precision";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { memeCalcul } from "@/lib/ialtair/savoir";
import { remplacer } from "@/lib/ialtair/noms";
import { normaliser } from "@/lib/ialtair/texte";
import { relance } from "@/lib/ialtair/relance";
import { type Contexte } from "@/lib/ialtair/reponse";
import { type Avant, estimationDemandee, relireApresUneRegle, relireSuite } from "@/lib/ialtair/suites";
import { addMonths } from "@/lib/ops/rules";
import { addDaysIso } from "@/lib/reports/period";
import { todayParis } from "@/lib/web/scope";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import * as presenceCommun from "@/lib/services/steering/ialtair-presence-commun";
import { MEME_QUESTION, SUR_UNE_PERSONNE, precise, CHEZ_UN_FOURNISSEUR } from "@/lib/services/steering/ialtair-sujets";
import { motsDePeriode } from "@/lib/services/steering/ialtair-periodes";
import { sansSites, trouverSite } from "@/lib/services/steering/ialtair-sites";
import { suiteChiffree, suiteDe, rangDemande } from "@/lib/services/steering/ialtair-suites";
import { type Demandeur, type Echange } from "@/lib/services/steering/ialtair-echange";

const CHIFFRE_SEUL =
  /^(?:(?:les? |la |mes |mon |ma )?(?:ventes|ca|chiffre d affaires|salaires|masse salariale|resultat|achats|couverts|ticket moyen|charges|marge))$/;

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
  // « La semaine dernière », puis « ventes » : celles de cette semaine-là, comme « et les ventes ? ».
  if (avant.periode && CHIFFRE_SEUL.test(t)) return `et ${t}`;
  if (mots.length > 3) return null;
  if (/^(?:(?:le|ce|au) )?(?:midi|soir|matin)$/.test(t)) return `et ${t}`;
  if (!avant.sujets.some((x) => MEME_QUESTION[x]) || !/^(?:les?|la|l|des|du|de la) \w+$/.test(t)) return null;
  const seul = lireQuestion(relireRaccourci(t));
  const produit = seul.intentions.every((x) => seul.devine && MEME_QUESTION[x]);
  return produit && !relance(t, avant.sujets) && !/^le \w+di$/.test(t) ? `et ${t}` : null;
}

/** « Depuis le 1er janvier » : « du 01/01/2025 au 23/12/2025 », les mêmes jours un an plus tôt. */
function memesJoursAvant(quand: string, today: string): string | null {
  const p = quand ? lirePeriode(quand, today) : null;
  if (!p) return null;
  const jour = (iso: string) => addMonths(iso, -12).split("-").reverse().join("/");
  return `du ${jour(p.period.from)} au ${jour(p.period.to)}`;
}

/** « Ça me coûte combien ? », « combien ça rapporte par an ? » : un prix demandé sans dire de quoi. */
const PRONOM_SEUL =
  /^(?:(?:et|mais|donc|du coup) )*(?:combien (?:est ce que )?)?(?:ca|cela|il|elle|c) (?:me |m |nous |va me |va nous |va )?(?:a )?(?:coute(?:ra|rait|r)?|rapporte(?:ra|rait|r)?|revient|est paye)(?: a)?(?: combien)?(?: (?:par (?:mois|an|semaine|jour)|(?:sur|pour) l annee|en tout|au total))?$/;

const HORAIRES =
  /(?<= |^)(?:plannings?|heures?|shifts?|horaires?|services?|equipe|travaill\w*|boss\w*|presents?)(?= |$)/;
/** Les réponses qui ne parlent pas d'argent : « ça coûte combien ? » n'a rien à y reprendre. */
const SANS_PRIX: ReadonlySet<string> = new Set([
  "absences",
  "equipe_jour",
  "retards",
  "allergenes",
  "haccp",
  "avis",
  "reservations",
  "a_faire",
  "anomalies",
]);

/** La question d'avant, avec la période de sa réponse, telle que `relireSuite` la reprend. */
function avantLu(avant: Contexte, today: string): Avant {
  const dit = avant.precision ?? avant.question ?? "";
  const date = /^\d{2}\/\d{2}\/\d{4}$/.test(avant.periode ?? "");
  const quand = date ? `le ${avant.periode}` : motsDePeriode(avant.periode ?? "", today);
  const sien = motsDePeriode(dit, today);
  return {
    sujets: avant.sujets,
    quand,
    unAnAvant: memesJoursAvant(quand, today),
    avantCelle: avant.periodeAvant ? motsDePeriode(avant.periodeAvant, today) || null : null,
    contre: avant.contre ? motsDePeriode(avant.contre, today) || null : null,
    derniere: avant.derniere ?? "",
    question: !quand || sien === quand ? dit : sien ? dit.replace(sien, quand) : `${dit} ${quand}`.trim(),
    produit: avant.sujets[0] === "stock" ? stockDemande(dit) : produitVendu(dit),
    // « Hier » n'est pas un jeudi que l'on compare au jeudi d'avant ; « samedi dernier » l'est.
    nommeUnJour: date && !/(?<= |^)(?:hier|aujourd hui|demain|veille)(?= |$)/.test(dit),
  };
}

const JOURS = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ");
/** « Les réservations de la semaine prochaine », puis « et samedi ? » : le samedi de cette semaine-là, et non le premier venu. */
function jourDeCetteSemaine(t: string, avant: Contexte, today: string): string | null {
  const m = new RegExp(
    `^(?:et )?((?:pour |juste )?(?:le |du )?)(${JOURS.join("|")})((?: midi| soir)?)(?: seulement| uniquement)?$`,
  ).exec(t);
  if (!m) return null;
  const semaine = lirePeriode(normaliser(avant.periode ?? ""), today)?.entiere;
  if (!semaine || nbJours(semaine) !== 7 || (semaine.from <= today && today <= semaine.to)) return null;
  const jour = Array.from({ length: 7 }, (_, i) => addDaysIso(semaine.from, i)).find(
    (j) => rangJour(j) === JOURS.indexOf(m[2]!),
  );
  return jour ? `et le ${jour.split("-").reverse().join("/")}${m[3]}` : null;
}

/** « Le chiffre du café par rapport à la brasserie » : deux adresses comparées, et non les cafés vendus. */
function deuxAdresses(t: string, sites: readonly { name: string }[]): boolean {
  const m =
    /^(?:compare )?(?:quel est )?(?:le |les )?(?:chiffre(?: d affaires)?|ca|ventes?) (?:du |de la |de l |de )(\w+) (?:par rapport (?:au |a la |a l |a )|compare (?:au |a la |a l |a )|contre (?:le |la |l |celui (?:du |de la |de l ))|et (?:du |de la |de l ))(\w+)$/.exec(
      t,
    );
  if (!m || sites.length !== 2) return false;
  const noms = sites.map((s) => normaliser(s.name).split(" "));
  const ou = (mot: string) =>
    noms.findIndex((n) => n.includes(mot) && noms.filter((x) => x.includes(mot)).length === 1);
  const [a, b] = [ou(m[1]!), ou(m[2]!)];
  return a >= 0 && b >= 0 && a !== b;
}

const COUTE =
  /^(?:et )?(?:combien (?:ca |cela |il |elle )(?:m a |nous a |me |nous |a )?coute|(?:ca |cela |il |elle )(?:m a |nous a |me |nous |a )?coute combien|ca coute)$/;

const PROCHAIN_FERIE = /(?:le |au |du |pour le )?prochain (?:jour )?ferie/;
const EQUIPE_AU_FERIE =
  /(?<= |^)(?:qui|combien de (?:personnes?|gens|monde|salaries|serveurs|cuisiniers)|planning|equipe)(?= ).*(?<= )prochain (?:jour )?ferie$/;

/** « Qui travaille le prochain jour férié ? » : ce jour-là, et non aujourd'hui. */
function auProchainFerie(brut: string, today: string) {
  if (EQUIPE_AU_FERIE.test(normaliser(brut))) {
    const an = Number(today.slice(0, 4));
    const ferie = [an, an + 1].flatMap((a) => publicHolidays(a)).find((x) => x.date > today);
    if (ferie) brut = normaliser(brut).replace(PROCHAIN_FERIE, `le ${ferie.date.split("-").reverse().join("/")}`);
  }
  return brut;
}

/** « Il est là demain ? », « son contrat finit quand ? » : la personne de la question d'avant. */
async function deLaMemePersonne({ ctx, today, tousSites }: Demandeur, brut: string, avant: Contexte | null) {
  // « Heures de Yanis », puis « il est là demain ? » : le pronom est la personne de la question d'avant.
  const pronom =
    /^(?:et )?(?:est ce qu )?(?:il|elle) (?=(?:est|sera|a ete|etait) (?:souvent |encore |toujours )?(?:la|present|absent|en (?:conge|repos|retard))|a pointe|travaille|bosse|vient|(?:commence|finit|arrive)(?! (?:quand|a quelle heure)$))/;
  // « Heures de Yanis », puis « son contrat finit quand ? », « combien de repos ? » : toujours de lui.
  const sien =
    /^(?:et |quand finit |quand se termine )*(?:son |sa |ses |combien de (?:jours de )?)(contrat|planning|horaires|heures|retards|absences|conges|repos|visite medicale)( (?:finit|se termine|commence) quand| cette semaine| ce mois(?: ci)?| la semaine (?:derniere|prochaine))?$/.exec(
      normaliser(brut),
    );
  // « Lou est arrivée quand ? », puis « elle a combien de congés ? » : son solde.
  const sesConges =
    /^(?:et )?(?:(?:il|elle) (?:a|lui reste) combien de (?:jours de )?conges?|combien (?:de conges? (?:il|elle) a|il lui reste de (?:jours de )?conges?)|il lui reste combien de (?:jours de )?conges?)(?: restants?)?$/.test(
      normaliser(brut),
    ) ||
    // « Lou a pris combien de congés ? », puis « il lui en reste ? ».
    (/(?<= |^)(?:conges?|vacances)(?= |$)/.test(normaliser(avant?.precision ?? avant?.question ?? "")) &&
      /^(?:et )?(?:combien )?il lui (?:en )?reste(?: combien)?(?: encore)?$/.test(normaliser(brut)));
  // « Lou travaille samedi ? », puis « qui peut la remplacer ? » : son remplaçant, le même jour.
  const remplacer = /^(?:et )?qui (?:(?:peut|va|pourrait) )?(?:la |le |l )remplace(?:r|ra)?(?= |$)/.test(
    normaliser(brut),
  );
  const surQui = avant?.precision ?? avant?.question;
  if (
    surQui &&
    avant!.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) &&
    (pronom.test(normaliser(brut)) || COUTE.test(normaliser(brut)) || sien || sesConges || remplacer)
  ) {
    const d = { ctx, ids: tousSites.map((s) => s.id), today };
    const cites = (await presenceCommun.personnesDites(d, normaliser(surQui), true))?.cites ?? [];
    // « Combien ça me coûte ? » après ses heures : sa rémunération, qui reste dans sa fiche.
    if (cites.length === 1 && COUTE.test(normaliser(brut)))
      brut = `combien coute ${normaliser(presenceCommun.nomDe(cites[0]!)).split(" ")[0]}`;
    else if (cites.length === 1 && remplacer) {
      const suite = normaliser(brut).replace(/^.*?remplace(?:r|ra)? ?/, "");
      const quand = suite || motsDePeriode(avant!.periode ?? "", today);
      brut = `qui peut remplacer ${normaliser(presenceCommun.nomDe(cites[0]!)).split(" ")[0]} ${quand}`.trim();
    } else if (cites.length === 1 && sesConges)
      brut = `solde de conges de ${normaliser(presenceCommun.nomDe(cites[0]!)).split(" ")[0]}`;
    else if (cites.length === 1 && sien)
      brut = `${sien[1]} de ${normaliser(presenceCommun.nomDe(cites[0]!)).split(" ")[0]}${sien[2] ?? ""}`;
    else if (cites.length === 1)
      brut = normaliser(brut).replace(pronom, `${normaliser(presenceCommun.nomDe(cites[0]!))} `);
  }
  return brut;
}

/** Le tri ou le filtre demandé sur les factures de la réponse d'avant. */
function deCesFactures(brut: string, avant: Contexte | null, now: Date) {
  // « Factures de Metro », puis « la plus grosse » ou « et celles en retard ? » : toujours les siennes.
  if (avant?.sujets[0] === "achats" && avant.question && /(?<= |^)factures?(?= |$)/.test(avant.question)) {
    const dit = normaliser(brut);
    const tri =
      /^(?:et )?(?:(?:quelle est|c est quoi) )?la (plus (?:grosse|petite|recente)|derniere)(?: facture)?$/.exec(
        dit,
      )?.[1];
    if (tri)
      brut = `la ${tri} ${avant.question.replace(/(?<= |^)(?:la |ma )?(?:plus (?:grosse|petite|recente)|derniere) (?=facture)/, "").replace(/^(?:montre[sz]? (?:moi )?|affiche[sz]? (?:moi )?|donne[sz]? (?:moi )?|voir )?(?:les |mes |la |ma |quelles? (?:sont|est) (?:les |mes )?)?/, "")}`;
    else if (
      /^(?:et )?(?:(?:celles?|les factures) )?(?:qui sont )?(?:en retard|a payer|impayees?|pas payees?)$/.test(dit)
    ) {
      const chez = /(?<= |^)(?:chez|factures? (?:de la|de|du)) (.+)$/.exec(avant.question)?.[1];
      const nom = chez && !lirePeriode(chez, todayParis(now)) ? ` chez ${chez}` : "";
      brut = `factures a payer${nom}`;
    }
  }
  return brut;
}

/** « Et du second ? », « et l'autre ? » : le même découpage, ou l'autre adresse. */
function lautre(brut: string, avant: Contexte | null, tousSites: Demandeur["tousSites"]) {
  // « CA du premier semestre », puis « et du second ? » : le même découpage.
  const decoupage = /(?<= |^)(semestre|trimestre)(?= |$)/.exec(normaliser(avant?.periode ?? ""))?.[1];
  const ordinal =
    /^(?:et )?(?:du |le |la |au |de la |pour le |pour la )?((?:premier|second|deuxieme|troisieme|quatrieme|dernier)e?)$/.exec(
      normaliser(brut),
    )?.[1];
  // « Chiffre du café », puis « et l'autre ? » : l'autre adresse, quand il y en a deux.
  const autre =
    avant?.etablissement &&
    tousSites.length === 2 &&
    /^(?:et )?(?:pour |de |sur )?l autre(?: restaurant| adresse)?$/.test(normaliser(brut))
      ? tousSites.find((x) => ![x.id, x.name].includes(avant.etablissement!))
      : null;
  if (autre) brut = `et ${normaliser(autre.name)}`;
  if (decoupage && ordinal) brut = `et le ${ordinal} ${decoupage}`;
  return brut;
}

/** « Lequel gagne le plus ? » après deux adresses : toutes les adresses sont comparées. */
function entreLesAdresses(brut: string, avant: Contexte | null, { today, tousSites }: Demandeur) {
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
  // « CA de la brasserie hier », « et le café ? », puis « l'écart ? » : les deux adresses, côte à côte.
  if (
    avant?.etablissement &&
    avant.sujets[0] === "ca" &&
    tousSites.length > 1 &&
    // Le nom de l'autre adresse a été retiré de la question d'avant : il n'en reste que « et ».
    avant.derniere === "et" &&
    /^(?:et )?(?:l |quel(?:le)? (?:est )?(?:l |la )?|la )?(?:ecart|difference)(?: entre les deux)?$/.test(
      normaliser(brut),
    )
  )
    brut = `ca par restaurant ${motsDePeriode(avant.periode ?? "", today)}`;
  return brut;
}

/** « Il est là demain ? », « la plus grosse », « et du second ? » : la question reprend ce que la conversation sous-entend. */
export async function completerQuestion(
  d: Demandeur,
  brut: string,
  avant: Contexte | null,
): Promise<Pick<Echange, "brut" | "motsEcrits" | "personnes">> {
  const { ctx, now, today, tousSites } = d;
  brut = auProchainFerie(brut, today);
  /** Les mots écrits, avant toute relecture, sans le nom d'un établissement. */
  const motsEcrits = sansSites(normaliser(brut), tousSites);
  brut = await deLaMemePersonne(d, brut, avant);
  brut = deCesFactures(brut, avant, now);
  brut = lautre(brut, avant, tousSites);
  if (avant?.calcul) brut = memeCalcul(avant.calcul, normaliser(brut)) ?? brut;
  const personnes = await presenceCommun.personnesDites(
    { ctx, ids: tousSites.map((s) => s.id), today },
    sansSites(normaliser(brut), tousSites),
    !!avant?.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) && !!avant.precision,
  );
  // « Yaniss » : le nom de la fiche remplace celui qui a été écrit, et la réponse le dit.
  if (personnes?.lus.length) brut = remplacer(normaliser(brut), personnes.lus);
  brut = entreLesAdresses(brut, avant, d);
  if (deuxAdresses(normaliser(brut), tousSites)) brut = "ca par restaurant";
  if (avant) brut = jourDeCetteSemaine(normaliser(brut), avant, today) ?? brut;
  return { brut: reposer(normaliser(brut)) ?? brut, motsEcrits, personnes };
}

/** « Charges du café », puis « sans les salaires ? » : réécrite, la question reste sur la même adresse. */
function suiteRelue(ecrit: string, avant: Contexte | null, today: string) {
  return avant
    ? (relireApresUneRegle(ecrit, avant.derniere ?? "") ??
        (avant.sujets.length
          ? relireSuite(ecrit, avantLu(avant, today))
          : estimationDemandee(ecrit, avant.precision)
            ? `resultat estime ${motsDePeriode(avant.precision!, today)}`.trim()
            : null))
    : null;
}

/** « Ça me coûte combien ? » quand rien ne dit ce qu'est « ça ». */
function sansObjet(ecrit: string, avant: Contexte | null, dejaCompris: boolean, rel: unknown) {
  // « Trois tables ont annulé », puis « ça me coûte combien ? » : rien ne dit ce qu'est « ça », donc aucun total au hasard.
  return (
    !dejaCompris &&
    PRONOM_SEUL.test(ecrit) &&
    (avant?.sujets.length
      ? SANS_PRIX.has(avant.sujets[0]!) && !HORAIRES.test(`${avant.question} ${avant.derniere ?? ""}`)
      : !rel)
  );
}

/** L'établissement nommé et le lien avec la réponse d'avant, puis la première lecture du sujet. */
export function situerQuestion(
  d: Demandeur,
  brut: string,
  avant: Contexte | null,
): Pick<Echange, "brut" | "avant" | "suiteLue" | "site" | "rel" | "rang" | "posee" | "l"> {
  const { today, tousSites } = d;
  const ecrit = normaliser(brut);
  const suiteLue = suiteRelue(ecrit, avant, today);
  if (suiteLue) brut = suiteLue;
  if (avant?.sujets.length) brut = avecEt(normaliser(brut), avant, tousSites) ?? brut;
  const site = trouverSite(normaliser(brut), tousSites, avant !== null);
  // « Pourquoi ? », « c'est trop ? », « montre-les » : la question ne se comprend qu'avec la réponse d'avant.
  let rel = avant
    ? (suiteChiffree(normaliser(site.texte || brut), avant, today) ??
      suiteDe(normaliser(site.texte || brut), avant, today) ??
      relance(normaliser(site.texte || brut), avant.sujets))
    : null;
  const vague = sansObjet(ecrit, avant, !!suiteLue, rel);
  if (vague) {
    brut = "de quoi parlez vous";
    rel = null;
  }
  if (avant && rel?.genre === "autre" && rel.sansPeriode) avant = { ...avant, periode: null };
  const rang =
    rel?.genre === "autre" && rel.question.startsWith("et par rapport a ")
      ? rangDemande(normaliser(site.texte || brut))
      : // « Mars ou avril, lequel est le mieux ? » : le meilleur des deux est nommé.
        /(?<= |^)(?:lequel|laquelle)(?= )/.test(ecrit)
        ? rangDemande(ecrit)
        : null;
  const posee = normaliser(vague ? brut : rel?.genre === "autre" ? rel.question : site.texte || brut);
  const relu = relireRaccourci(posee);
  // « Évolution des salaires sur 6 mois », puis « et la marge » : les six mêmes mois, et non les douze d'une première question.
  const lue = lireQuestion(rel && avant?.periode && / sur les 12 derniers mois$/.test(relu) ? posee : relu);
  // « Les charges d'octobre », puis « et octobre contre septembre ? » : toujours les charges.
  const suite = posee.replace(/^(?:et|puis) (?:pour )?/, "");
  const l =
    avant?.sujets.length && deuxPeriodes(suite)
      ? { ...lue, texte: suite, intentions: [], autres: [], devine: false, incertain: false }
      : lue;
  return { brut, avant, suiteLue, site, rel, rang, posee, l };
}

const MOIS_PAR_MOIS = /(?<= |^)(?:(?:par|chaque|quel|meilleur|pire) mois|mois par mois|mensuelles)(?= |$)/;
/** « Et la semaine d'avant ? » : la période dite à partir de celle de la réponse précédente. */
function periodeDepuisLaDerniere(l: Echange["l"], avant: Contexte | null, rel: Echange["rel"], today: string) {
  // Un classement des mois n'a pas de mois de départ : « et l'an dernier ? » est l'année entière.
  // « CA par mois », puis « et l'an dernier ? » : l'année aussi, et non ce mois-ci un an avant (C19-442).
  const tableauDesMois = MOIS_PAR_MOIS.test(avant?.precision ?? "") && / (?:an|annee) /.test(l.texte);
  const base =
    avant && !rel && !tableauDesMois && !moisAClasser(avant.precision ?? "") && (!l.intentions.length || l.devine)
      ? avant.periode
        ? lirePeriode(avant.periode, today, INTENTION[avant.sujets[0]!]?.sens === "futur")
        : // Les départs se lisent sur un an : « et l'année dernière ? » n'est pas le même jour, un an avant.
          avant.precision && (demandeNouveaux(avant.precision) || demandeDeparts(avant.precision))
          ? null
          : periodeParDefaut(INTENTION[avant.sujets[0]!]?.defaut ?? "mois", today)
      : null;
  // « Septembre et le mois d'avant » dit ses deux périodes : rien ne part de la réponse précédente.
  const dite = /^(?:et )?(.+?) (?:et|contre|par rapport a|face a|compare a) /.exec(l.texte)?.[1];
  const lueRelative = base && !(dite && lirePeriode(dite, today)) ? periodeRelative(l.texte, base) : null;
  // « Hier », puis « et le 28 ? » : jamais un jour à venir quand la réponse d'avant parlait du passé.
  const aVenir = !!lueRelative && /^(?:et |puis )?(?:pour )?(?:le |du |au )(?:1er|\d{1,2})$/.test(l.texte);
  return aVenir && base!.entiere.from <= today && lirePeriode(lueRelative, today)!.entiere.from > today
    ? null
    : lueRelative;
}

/** « Et le vin ? », « et le midi ? » après une réponse : la même question, sur ce mot. */
function surCeMot(l: Echange["l"], avant: Contexte): Echange["l"] {
  const s = avant.sujets.find((x) => MEME_QUESTION[x]);
  const nom = s && (!l.intentions.length || l.devine) && !precise(l.texte) ? produitDeSuite(l.texte) : null;
  const chez = chezQui(l.texte) !== null && avant.sujets.some((x) => CHEZ_UN_FOURNISSEUR.has(x));
  if (nom || chez || (!l.intentions.length && precise(l.texte)))
    return { ...l, intentions: [...avant.sujets], autres: [], texte: nom ? `${MEME_QUESTION[s!]} ${nom}` : l.texte };
  return l;
}

/** « Et Yanis ? » : la même question, pour l'autre personne. */
async function pourCettePersonne(
  { ctx, tousSites, brut }: Pick<Echange, "ctx" | "tousSites" | "brut">,
  l: Echange["l"],
  avant: Contexte,
): Promise<Echange["l"]> {
  const equipe = (
    await listEmployees(
      ctx,
      tousSites.map((s) => s.id),
    )
  ).map((x) => x.employee);
  const dit = normaliser(brut);
  if (presenceCommun.nommees(equipe, dit).length) {
    // Le nom d'avant est retiré : la réponse ne porte que sur la personne qui vient d'être nommée.
    const nom = dit.replace(/^(?:et|puis) (?:pour |de |d )?/, "");
    const ancien = (avant.precision ?? "").split(" ").map((w) => (presenceCommun.nommees(equipe, w).length ? null : w));
    const place = ancien.indexOf(null);
    const texte = place < 0 ? nom : ancien.flatMap((w, i) => (i === place ? [nom] : w === null ? [] : [w])).join(" ");
    return { ...l, intentions: [...avant.sujets], autres: [], texte, devine: false };
  }
  return l;
}

/** « Et en novembre ? », « et le vin ? », « et Yanis ? » : la question d'avant, sur ce qui change. */
export async function reprendreConversation(
  e: Omit<Echange, "redite" | "relative" | "ditBrut">,
): Promise<Pick<Echange, "l" | "redite" | "relative">> {
  const { ctx, today, avant, rel } = e;
  let l = e.l;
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
  const relative = periodeDepuisLaDerniere(l, avant, rel, today);
  // « Et le vin ? », « et le midi ? » après une réponse : la même question, sur ce mot.
  if (avant && l.suite && !relative && lirePeriode(l.texte, today) === null) l = surCeMot(l, avant);
  // « Combien d'heures Camille a fait ? », puis « et Yanis ? » : la même question, pour l'autre personne.
  if (
    avant &&
    l.suite &&
    !relative &&
    (!l.intentions.length || l.devine) &&
    avant.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) &&
    hasPermission(ctx, "team.view")
  )
    l = await pourCettePersonne(e, l, avant);
  // « Espèces par mois », puis « et la carte ? » : encore le tableau des mois, pour cet autre moyen (C19-446).
  if (
    avant?.sujets.includes("paiements") &&
    paiementsMoisParMois(avant.precision ?? "") &&
    l.suite &&
    !relative &&
    paiementDemande(l.texte) &&
    lirePeriode(l.texte, today) === null
  )
    l = { ...l, texte: `${l.texte} mensuelles` };
  return { l, redite, relative };
}

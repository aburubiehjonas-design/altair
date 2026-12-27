/**
 * Les questions dont la réponse est dans la balance du comptable (C19-268, C19-269) : excédent brut d'exploitation, emprunts
 * et intérêts. Mêmes calculs que la page Chiffres du comptable, lecture seule dans Pennylane. Sans Pennylane relié, sans le
 * droit ou sans le module, rien n'est dit ici : IA.LTAIR garde ses réponses habituelles.
 */
import { hasPermission } from "@/lib/auth/permissions";
import { type Period, Money, formatEUR, sigFigure, yearLabel } from "@/lib/finance";
import { lirePeriode, periodeTexte } from "@/lib/ialtair/periode";
import { type Bloc, type Lien, type Reponse, chiffre, evolution, valeur } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
import { pathHidden } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { type CompanyLoans, accountingView, companyLoans } from "@/lib/services/finance/accounting-balance";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { pct1 } from "@/lib/services/steering/ialtair-commun";
import { bloc } from "@/lib/services/steering/ialtair-exemples";

const PAGE = "/finance/comptable";
const EBE = /(?<= |^)(?:ebitda|ebe|excedent brut(?: d exploitation)?|capacite d autofinancement|caf)(?= |$)/;
/** « Mon résultat net comptable » (C19-289) : celui du comptable, et non l'estimation d'ALTAIR. */
const RESULTAT_NET =
  /(?<= |^)(?:resultat|benefice)(?: net)? (?:comptable|(?:du|de mon|chez (?:le|mon)|d apres (?:le|mon)|selon (?:le|mon)|pour (?:le|mon)) comptable)(?= |$)/;
const INTERETS =
  /(?<= |^)interets?(?= |$)(?! (?:a|de (?:faire|passer|venir|changer)|pour|que)(?= |$))(?<!(?:un|quel|aucun|l|d|mon|centres? d) interet)/;
const EMPRUNTS =
  /^(?:combien (?:me )?coute|combien je (?:paie|paye|rembourse)) (?:mon |mes |le |pour mon )(?:credits?|prets?)(?= |$)|(?<= |^)(?:emprunts?|(?:dois|doit|devons|rembourse\w*) (?:\w+ ){0,3}(?:banque|credits?|prets?)|capital (?:\w+ )?restant)(?= |$)/;
/** Un calcul demandé (« 30 000 € sur 5 ans »), une échéance ou un projet : la balance ne les donne pas. */
const AUTRE_DEMANDE =
  /(?<= |^)(?!20\d\d(?= |$))\d{2,}|(?<= |^)(?:mensualites?|echeances?|echeanciers?|simul\w*|calcul\w*|comment|pourquoi|faire un|obtenir|demander|prochaine?s?|quand|peux|puis)(?= |$)/;

const fr = (iso: string) => iso.split("-").reverse().join("/");

/** EBE, emprunts ou intérêts, lus dans la balance du comptable ; null quand elle ne répond pas à la question. */
export async function repondreComptable(posee: Echange, c: Cloture): Promise<Reponse | null> {
  const suite = suiteComptable(posee);
  const e = suite ?? posee;
  const { ctx, vue, l, compte } = e;
  if (compte || AUTRE_DEMANDE.test(l.texte)) return null;
  if (!hasPermission(ctx, "accounting.view") || !hasPermission(ctx, "finance.view") || pathHidden(PAGE, vue.view))
    return null;
  const lire =
    EBE.test(l.texte) || RESULTAT_NET.test(l.texte)
      ? solde
      : INTERETS.test(l.texte) || EMPRUNTS.test(l.texte)
        ? emprunts
        : null;
  if (!lire) return null;
  const b = await lire(e);
  if (b)
    return c.fin([b], [], { sujets: [], periode: null, precision: l.texte, question: null, etablissement: e.site.id });
  // « Et à la Brasserie ? » sans Pennylane : le manque est dit, au lieu de changer de sujet. De même pour « mon résultat net
  // comptable » : l'estimation d'ALTAIR passait pour le chiffre du comptable (CA19-242).
  const net = RESULTAT_NET.test(l.texte);
  return suite || net
    ? c.refuser(
        bloc({
          sujet: "incompris",
          titre: "Chiffres du comptable",
          texte: `Donnée manquante : Pennylane n'est pas relié pour ${etendue(e).noms.join(", ")}.${
            net
              ? " Le résultat net de votre comptable n'est donc pas connu. ALTAIR a seulement sa propre estimation."
              : ""
          }`,
          liens: [
            { href: PAGE, label: "Voir les chiffres du comptable" },
            ...(net && !pathHidden("/finance/resultat", vue.view)
              ? [{ href: "/finance/resultat", label: "Voir l'estimation d'ALTAIR" }]
              : []),
          ],
        }),
        [],
      )
    : null;
}

const EN_PART =
  /^(?:et )?(?:ca fait |c est )?(?:combien )?(?:en (?:pourcentage|%|pour cent)|quel pourcentage)(?: (?:du|de mon) (?:ca|chiffre(?: d affaires)?))?$/;

/** « Et en octobre ? », « et au Café ? » après une de ces réponses : la même demande, avec la période ou le lieu nommé (C19-279). */
function suiteComptable(e: Echange): Echange | null {
  const { l, avant, site, today } = e;
  const demande = avant?.precision && [EBE, RESULTAT_NET, INTERETS, EMPRUNTS].find((x) => x.test(avant.precision!));
  // « Mon EBE », puis « en pourcentage » : la part du chiffre d'affaires est dans la même réponse (C19-358).
  const part = (demande === EBE || demande === RESULTAT_NET) && EN_PART.test(l.texte);
  if (!demande || (!part && (!l.suite || (l.intentions.length && !l.devine)))) return null;
  if (EBE.test(l.texte) || RESULTAT_NET.test(l.texte) || INTERETS.test(l.texte) || EMPRUNTS.test(l.texte)) return null;
  const p = lirePeriode(l.texte, today);
  if (!p && !site.id && !part) return null;
  const mot =
    demande === EBE
      ? "ebe"
      : demande === RESULTAT_NET
        ? "resultat net comptable"
        : demande === INTERETS
          ? "interets"
          : "emprunts";
  const quand = p ?? lirePeriode(avant.precision!, today);
  const texte = quand ? `${mot} ${normaliser(periodeTexte(quand.entiere))}` : mot;
  return { ...e, l: { ...l, texte }, site: { ...site, id: site.id ?? avant.etablissement } };
}

/** Le restaurant nommé, sinon tous ceux de ce compte, et ce qu'il faut dire de l'étendue lue. */
function etendue(e: Echange) {
  const sites = e.site.id ? e.tousSites.filter((s) => s.id === e.site.id) : e.tousSites;
  return {
    ids: sites.map((s) => s.id),
    noms: sites.map((s) => s.name),
    dit: sites.length === 1 ? sites[0]!.name : "tous les établissements",
  };
}

function lien(e: Echange, p: Period): Lien[] {
  const q = new URLSearchParams({ from: p.from, to: p.to });
  if (e.site.id && e.tousSites.length > 1) q.set("e", e.site.id);
  return [{ href: `${PAGE}?${q}`, label: "Voir les chiffres du comptable" }];
}

/** Les sociétés dont la balance n'a pas pu être lue : leurs chiffres manquent, et la réponse n'est plus complète. */
const illisibles = (lues: readonly { name: string; error: string | null }[]) =>
  lues.flatMap((x) => (x.error ? [`${x.name} n'est pas comprise : ${x.error}`] : []));

/** L'EBE ou le résultat net des soldes de gestion du comptable. */
async function solde(e: Echange): Promise<Bloc | null> {
  const { ids, dit } = etendue(e);
  // Le mois en cours n'est presque jamais saisi chez le comptable : le dernier mois entier, sauf période écrite.
  const p = lirePeriode(e.l.texte, e.today) ?? lirePeriode("le mois dernier", e.today)!;
  const v = await accountingView(e.ctx, ids, p.period, { today: e.today, now: e.now.getTime() });
  if (!v.connected) return null;
  const [cle, titre, court] = RESULTAT_NET.test(e.l.texte)
    ? (["resultatNet", "Résultat net du comptable", "résultat net"] as const)
    : (["ebe", "Excédent brut d'exploitation (EBE)", "EBE"] as const);
  const f = sigFigure(v.sig, cle, titre, v.period);
  const avant = sigFigure(v.sigPrevious, cle, `${titre}, un an plus tôt`, v.previousPeriod);
  const manques = illisibles(v.companies);
  const ca = v.sig ? Money.of(String(v.sig.chiffreAffaires)).amount : null;
  const part =
    f.value !== null && ca?.gt(0)
      ? `, soit ${pct1(Money.of(f.value).amount.div(ca).times(100)).replace(/^-/, "−")} du chiffre d'affaires du comptable`
      : "";
  const bouge = evolution(f, avant, "la même période un an plus tôt");
  const autre = /(?<= |^)(?:capacite d autofinancement|caf)(?= |$)/.test(e.l.texte)
    ? "La capacité d'autofinancement n'est pas calculée ici. Le plus proche est l'EBE. "
    : "";
  return bloc({
    sujet: "resultat",
    titre: f.label,
    portee: `${periodeTexte(v.period)} · ${dit}`,
    texte:
      f.value === null
        ? manques.length
          ? "Je n'ai pas pu lire les chiffres de votre comptable dans Pennylane."
          : "Donnée manquante : aucune écriture dans Pennylane sur cette période."
        : `${autre}Votre ${court} est de ${valeur(f)}${part}${bouge ? `, ${bouge}` : ""}, d'après les écritures de votre comptable.`,
    chiffres:
      f.value === null
        ? []
        : [{ figure: f, ...(avant.value === null ? {} : { avant, avantDit: yearLabel(v.previousPeriod) }) }],
    // Des écritures arrivent encore après la fin du mois : jamais présenté comme définitif.
    certitude: f.value === null ? "absente" : "partielle",
    aSavoir: [
      ...manques,
      ...(f.value === null ? [] : f.warnings),
      ...v.companies.flatMap((x) =>
        x.gap
          ? [`${x.name} : débits et crédits diffèrent de ${formatEUR(Money.of(x.gap))}, il manque une écriture.`]
          : [],
      ),
      ...(v.notLinked > illisiblesNb(v.companies) ? ["Un établissement sans Pennylane relié n'est pas compris."] : []),
      ...(v.sharedBooks
        ? ["La société tient aussi les comptes d'un autre restaurant : ses chiffres sont compris."]
        : []),
    ],
    sources: f.value === null ? [] : f.sources,
    liens: lien(e, v.period),
  });
}

const illisiblesNb = (lues: readonly { establishments: number; error: string | null }[]) =>
  lues.reduce((n, x) => n + (x.error ? x.establishments : 0), 0);

const SOURCE = "Balance comptable Pennylane (GET /trial_balance, lecture seule)";

async function emprunts(e: Echange): Promise<Bloc | null> {
  const { ids, dit } = etendue(e);
  const demandee = lirePeriode(e.l.texte, e.today)?.period ?? null;
  const au = demandee?.to ?? addDaysIso(e.today, -1);
  const lues = await companyLoans(e.ctx, ids, au, { now: e.now.getTime() });
  if (!lues.length) return null;
  return blocEmprunts(lues, { au, demandee, dit, surInterets: INTERETS.test(e.l.texte), liens: (p) => lien(e, p) });
}

/** Ce que la balance de chaque société dit de ses emprunts. */
export function blocEmprunts(
  lues: readonly CompanyLoans[],
  o: { au: string; demandee: Period | null; dit: string; surInterets: boolean; liens: (p: Period) => Lien[] },
): Bloc {
  const { au, demandee, dit, surInterets } = o;
  const connues = lues.filter(
    (x): x is CompanyLoans & { summary: NonNullable<CompanyLoans["summary"]> } => !!x.summary,
  );
  const manques = illisibles(lues);
  // Deux sociétés peuvent avoir deux exercices : la plus ancienne date de départ est dite, le détail reste sur la page.
  const from = lues.map((x) => x.period.from).sort()[0]!;
  const period = { from, to: au };
  const base = {
    sujet: "resultat" as const,
    portee: `Du ${fr(from)} au ${fr(au)} · ${dit}`,
    liens: o.liens(period),
  };
  if (!connues.length)
    return bloc({
      ...base,
      titre: "Emprunts",
      texte: "Je n'ai pas pu lire vos emprunts dans Pennylane.",
      aSavoir: manques,
    });
  const figure = (key: string, label: string, value: string | null, formula: string) =>
    chiffre({
      key,
      label,
      value,
      unit: "EUR",
      formula,
      sources: [SOURCE],
      period,
      isDemo: false,
      reliability: manques.length ? "low" : "high",
    });
  const somme = (lire: (x: (typeof connues)[number]["summary"]) => string) =>
    Money.sum(connues.map((x) => Money.of(lire(x.summary)))).toFixed();
  const avecEmprunt = connues.filter((x) => x.summary.loans.length);
  const interets = figure(
    "loan_interest",
    "Intérêts et charges d'emprunt",
    somme((s) => s.interest),
    "Comptes 661, débits − crédits depuis le début de l'exercice.",
  );
  // Un seul capital inconnu rend le total inconnu : un total partiel ferait croire à une dette plus faible.
  const du = avecEmprunt.some((x) => x.summary.remaining === null)
    ? null
    : Money.sum(avecEmprunt.map((x) => Money.of(x.summary.remaining!))).toFixed();
  const reste = figure(
    "loan_remaining",
    "Capital restant dû",
    du,
    "Comptes d'emprunt (classe 16), crédits − débits depuis le début de l'exercice.",
  );
  const rembourse = figure(
    "loan_repaid",
    "Capital remboursé",
    somme((s) => s.repaid),
    "Comptes d'emprunt (classe 16), débits depuis le début de l'exercice.",
  );
  const sansInteret = Money.of(interets.value!).isZero();
  const phraseInterets = sansInteret
    ? "Aucun intérêt d'emprunt n'est enregistré depuis le début de l'exercice."
    : `${valeur(interets)} d'intérêts et de charges d'emprunt depuis le début de l'exercice.`;
  const phraseReste = !avecEmprunt.length
    ? "Aucun compte d'emprunt dans la balance de votre comptable."
    : `${
        du === null
          ? "Le capital restant dû est une donnée manquante : les soldes d'ouverture ne sont pas dans la balance."
          : `Il vous reste ${valeur(reste)} de capital à rembourser.`
      } ${valeur(rembourse)} remboursés depuis le début de l'exercice.`;
  return bloc({
    ...base,
    titre: surInterets ? "Intérêts d'emprunt" : "Emprunts",
    texte: surInterets
      ? phraseInterets
      : avecEmprunt.length || !sansInteret
        ? `${phraseReste} ${phraseInterets}`
        : phraseReste,
    chiffres: surInterets
      ? [{ figure: interets, baisseBonne: true }]
      : avecEmprunt.length
        ? [{ figure: reste }, { figure: rembourse }, { figure: interets, baisseBonne: true }]
        : sansInteret
          ? []
          : [{ figure: interets, baisseBonne: true }],
    certitude: "partielle",
    aSavoir: [
      ...manques,
      ...(demandee && demandee.from !== from
        ? ["La balance se lit depuis le début de l'exercice, et non sur la seule période demandée."]
        : []),
      ...(lues.some((x) => x.assumedCalendarYear)
        ? ["Le mois de clôture n'est pas renseigné : l'exercice est supposé commencer le 1er janvier."]
        : []),
      "Chiffres du comptable à date. L'échéancier exact se demande à votre banque.",
    ],
    sources: [SOURCE],
  });
}

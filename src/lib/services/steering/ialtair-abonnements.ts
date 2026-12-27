/**
 * « Combien je paie d'abonnements par mois ? » (C19-362) : le même total que la page Abonnements, lu dans les factures et les
 * charges. Lecture seule. Sans le droit ou sans la page, IA.LTAIR garde sa réponse habituelle.
 */
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { SUBSCRIPTION_FREQUENCIES } from "@/lib/finance/subscriptions";
import { pluriel } from "@/lib/format/pluriel";
import { type Reponse, chiffre } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
import { pathHidden } from "@/lib/modules/packs";
import { subscriptionsOverview } from "@/lib/services/finance/subscriptions";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc } from "@/lib/services/steering/ialtair-exemples";

const PAGE = "/finance/abonnements";
const DEMANDE =
  /^(?:(?:quel|quels|quelle|est|sont|c est|donne moi|montre moi|combien|j ai|ai je|je|on|nous|paie|paye|payons|me|coutent?|depense|le|la|les|mes|nos|mon|de|d|des|total|cout|montant|liste|en|tous|tout) )*abonnements?(?: (?:me|nous|coutent?|combien|au total|en tout|par mois|par an|chaque mois|chaque annee|mensuels?|annuels?|en cours|actifs?|du mois|ce mois ci|j ai|je paie|je paye))*$/;
const PAR_AN = /(?<= |^)(?:an|annee|annuels?)(?= |$)/;
const LIGNES = 8;
const eur = (v: string) => formatEUR(Money.of(v));
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "Donnée manquante");

export async function repondreAbonnements(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, today, tousSites, avant, brut } = e;
  const dit = [l.texte, normaliser(brut)];
  const suite = !!avant?.precision && DEMANDE.test(avant.precision);
  // « Et au Bistrot Neuf ? » après cette réponse : encore les abonnements, et non toutes les charges.
  const ailleurs = suite && !!e.site.id && !l.intentions.length;
  const demande = dit.find((x) => DEMANDE.test(x)) ?? (ailleurs ? avant!.precision! : null);
  if (!demande || !hasPermission(ctx, "finance.view") || pathHidden(PAGE, vue.view)) return null;
  const siteId = e.site.id ?? (suite ? avant!.etablissement : null);
  const sites = siteId ? tousSites.filter((s) => s.id === siteId) : tousSites;
  if (!sites.length) return null;
  const { list, totals, sources } = await subscriptionsOverview(
    ctx,
    sites.map((s) => s.id),
    today,
  );
  if (!sources.invoices && !sources.expenses) return null;
  const actifs = list.filter((x) => x.status === "actif");
  const annuel = PAR_AN.test(demande);
  const [un, deux] = annuel
    ? ([`${eur(totals.yearlyHt)} HT par an`, `${eur(totals.monthlyHt)} par mois`] as const)
    : ([`${eur(totals.monthlyHt)} HT par mois`, `${eur(totals.yearlyHt)} par an`] as const);
  const figure = chiffre({
    key: "ialtair.abonnements",
    label: annuel ? "Abonnements, par an" : "Abonnements, par mois",
    value: annuel ? totals.yearlyHt : totals.monthlyHt,
    unit: "EUR",
    status: "estimated",
    formula: "Somme des abonnements actifs, chacun ramené à la même durée",
    sources: ["Factures d'achat et charges des 26 derniers mois"],
    period: { from: today, to: today },
    isDemo: false,
    reliability: "low",
  });
  const b = bloc({
    sujet: "charges",
    titre: "Abonnements",
    portee: sites.length === 1 ? sites[0]!.name : "tous les établissements",
    texte: actifs.length
      ? `Environ ${un} pour ${pluriel(actifs.length, "abonnement")}, soit ${deux}. Le plus cher : ${actifs[0]!.label}, ${eur(actifs[0]!.monthlyHt)} par mois.`
      : "Je ne vois aucun abonnement en cours dans vos factures et vos charges.",
    chiffres: actifs.length ? [{ figure }] : [],
    certitude: "partielle",
    ...(actifs.length
      ? {
          tableau: {
            colonnes: ["Abonnement", "Rythme", "Par mois HT", "Prochaine échéance"],
            nombres: [2],
            lignes: actifs
              .slice(0, LIGNES)
              .map((x) => [
                x.label,
                SUBSCRIPTION_FREQUENCIES.find((f) => f.code === x.frequency)?.label ?? x.frequency,
                eur(x.monthlyHt),
                fr(x.nextDate),
              ]),
            ...(actifs.length > LIGNES
              ? { reste: `${pluriel(actifs.length - LIGNES, "autre abonnement", "autres abonnements")}.` }
              : {}),
          },
        }
      : {}),
    aSavoir: [
      "Loyer, assurances, salaires et impôts ne sont pas des abonnements : ils ne sont pas dans ce total.",
      ...(totals.toCheck ? [`${pluriel(totals.toCheck, "abonnement")} à vérifier, hors du total.`] : []),
      ...(!sources.invoices
        ? ["Votre rôle ne donne pas accès aux factures d'achat : seules les charges sont lues."]
        : []),
      ...(!sources.expenses ? ["Votre rôle ne donne pas accès aux charges : seules les factures sont lues."] : []),
    ],
    sources: ["Factures d'achat", "Charges"],
    liens: [{ href: siteId && tousSites.length > 1 ? `${PAGE}?e=${siteId}` : PAGE, label: "Voir mes abonnements" }],
  });
  return c.fin([b], [], {
    sujets: ["charges"],
    periode: null,
    precision: demande,
    question: demande,
    etablissement: siteId,
  });
}

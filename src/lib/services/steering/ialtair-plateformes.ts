/**
 * « Combien me prend Uber Eats ? » (C19-280) : la commission estimée d'une plateforme, avec les taux notés dans Commissions et le
 * même calcul que cette page. Sans taux noté, sans le droit ou sans le module, IA.LTAIR garde sa réponse habituelle.
 */
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { lirePeriode, periodeTexte } from "@/lib/ialtair/periode";
import { type Reponse, chiffre, valeur } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
import { pathHidden } from "@/lib/modules/packs";
import { KNOWN_PLATFORMS, feeOverview, listFeeRules } from "@/lib/services/purchasing/fee-rules";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc } from "@/lib/services/steering/ialtair-exemples";

const PAGE = "/finance/commissions";
const NOM = "(?:uber(?: eats)?|deliveroo|just eat)";
const COUT = "(?:cout\\w*|commissions?|prend|prennent|frais)";
/** La demande de coût d'une seule plateforme. Deux plateformes nommées : la réponse habituelle. */
export const COUT_PLATEFORME = new RegExp(
  `(?<= |^)${COUT}(?= |$).*(?<= |^)${NOM}(?= |$)|(?<= |^)${NOM}(?= |$).*(?<= |^)${COUT}(?= |$)`,
);
const SUITE = new RegExp(`^(?:et |puis )(?:(?:pour|chez|avec|sur) )?${NOM}(?= |$)`);

const plateformeDe = (texte: string) => {
  const nommees = KNOWN_PLATFORMS.filter((x) => new RegExp(`(?<= |^)${x.key}(?= |$)`).test(texte));
  return nommees.length === 1 ? nommees[0]! : null;
};

export async function repondrePlateforme(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, avant, site, today, tousSites, compte } = e;
  if (compte || !hasPermission(ctx, "finance.view") || pathHidden(PAGE, vue.view)) return null;
  const derniere = avant?.precision && COUT_PLATEFORME.test(avant.precision) ? avant.precision : null;
  const demande = COUT_PLATEFORME.test(l.texte);
  // « Et Deliveroo ? », « et en octobre ? », « et au Café ? » : la même demande, avec ce qui change.
  const dite = lirePeriode(l.texte, today);
  const suite =
    !!derniere &&
    // Les mots écrits : la question relue porte déjà le nom de l'autre plateforme.
    (SUITE.test(normaliser(e.motsEcrits)) || (!demande && l.suite && !l.intentions.length && (!!dite || !!site.id)));
  if (!demande && !suite) return null;
  const plateforme = plateformeDe(l.texte) ?? (suite ? plateformeDe(derniere!) : null);
  if (!plateforme) return null;
  // Sans période, le dernier mois entier : celui de la dernière facture de la plateforme.
  const p = dite ?? (suite ? lirePeriode(derniere!, today) : null) ?? lirePeriode("le mois dernier", today)!;
  const etablissement = site.id ?? (suite ? avant!.etablissement : null);
  const sites = etablissement ? tousSites.filter((s) => s.id === etablissement) : tousSites;
  const ids = sites.map((s) => s.id);
  const regles = (await listFeeRules(ctx, ids))
    .map((x) => x.rule)
    .filter(
      (r) => r.kind === "plateforme" && normaliser(`${r.label} ${r.matchPayment ?? ""}`).includes(plateforme.key),
    );
  const precision = `commission ${plateforme.key} ${normaliser(periodeTexte(p.period))}`;
  const lien = { href: `${PAGE}?from=${p.period.from}&to=${p.period.to}`, label: "Voir les commissions" };
  if (!regles.length)
    return suite
      ? c.refuser(
          bloc({
            sujet: "incompris",
            titre: `Commission ${plateforme.label}`,
            texte: `Donnée manquante : aucun taux ${plateforme.label} n'est noté dans Commissions${etablissement ? ` pour ${sites[0]!.name}` : ""}.`,
            liens: [lien],
          }),
          [],
        )
      : null;
  const { detail } = await feeOverview(ctx, ids, p.period, today);
  const lues = detail.filter((x) => regles.some((r) => r.id === x.ruleId));
  const montant = Money.sum(lues.map((x) => Money.of(x.amountHt))).round();
  const ventes = Money.sum(lues.map((x) => Money.of(x.base))).round();
  const sansTaux = sites.filter((s) => !regles.some((r) => r.establishmentId === s.id));
  const figure = chiffre({
    key: "ialtair.commission_plateforme",
    label: `Commission ${plateforme.label}, estimation`,
    value: montant.toFixed(),
    unit: "EUR",
    formula: "Ventes de la plateforme × taux noté dans Commissions, plus le forfait du mois s'il y en a un",
    sources: ["Finance › Commissions et redevances", "Ventes de caisse"],
    period: p.period,
    status: "estimated",
    reliability: "low",
    isDemo: vue.isDemo,
  });
  const vide = montant.isZero() && ventes.isZero();
  const b = bloc({
    sujet: "charges",
    titre: `Commission ${plateforme.label}`,
    portee: `${periodeTexte(p.period)} · ${sites.length === 1 ? sites[0]!.name : "tous les établissements"}`,
    texte: vide
      ? `Aucune vente ${plateforme.label} n'est connue sur cette période : pas de commission à estimer.`
      : `Environ ${valeur(figure)} HT de commission, pour ${formatEUR(ventes)} de ventes ${plateforme.label}.`,
    chiffres: vide ? [] : [{ figure, baisseBonne: true }],
    certitude: vide ? "absente" : "partielle",
    aSavoir: [
      "Estimation avec le taux de votre contrat. La facture de la plateforme fait foi, et la remplace dans votre résultat.",
      ...(sansTaux.length ? [`Aucun taux noté pour : ${sansTaux.map((s) => s.name).join(", ")}.`] : []),
    ],
    sources: figure.sources,
    liens: [lien],
  });
  return c.fin([b], [], { sujets: [], periode: null, precision, question: null, etablissement });
}

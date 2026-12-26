/** IA.LTAIR : les ventes de chaque serveur, quand le fichier de caisse porte son nom (CA15-98). Lecture seule. */
import { hasPermission } from "@/lib/auth/permissions";
import { formatEUR, Money, toDecimal } from "@/lib/finance";
import { formatFigure } from "@/components/finance/figure";
import { lirePeriode, periodeTexte } from "@/lib/ialtair/periode";
import { motsPropres } from "@/lib/ialtair/precision";
import { normaliser } from "@/lib/ialtair/texte";
import type { Bloc } from "@/lib/ialtair/reponse";
import { pathHidden } from "@/lib/modules/packs";
import type { Demandeur } from "@/lib/services/steering/ialtair-echange";
import { bloc, sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { salesGrouped } from "@/lib/services/finance/sales";
import { getServerProductivity } from "@/lib/services/team/server-productivity";

const PAGE = "/ventes/serveurs";
const LIGNES = 12;

/**
 * Le classement des serveurs, ou `null` si la caisse n'envoie pas leur nom sur la période.
 * Un compte sans droit sur les ventes ou sur l'équipe reçoit un refus, sans aucun nom.
 */
export async function ventesDesServeurs(
  d: Demandeur,
  sites: readonly { id: string; name: string }[],
  texte: string,
  personnes: readonly { id: string; firstName: string }[],
  /** « Le chiffre de Rose » : le vin ou la personne ? Sans vente à ce nom, une autre réponse prend la suite. */
  nomSeul = false,
): Promise<Bloc | null> {
  const { ctx, vue, today } = d;
  if (sujetPermis(ctx, vue.view, "ca") !== "oui") return null;
  if (!hasPermission(ctx, "team.view"))
    return bloc({
      sujet: "incompris",
      titre: "Ventes par serveur",
      texte: "Votre compte n'a pas accès à l'équipe : je ne peux pas donner les ventes de chaque serveur.",
    });
  const p = lirePeriode(texte, today) ?? lirePeriode("ce mois ci", today)!;
  const { rows } = await getServerProductivity(
    ctx,
    sites.map((s) => s.id),
    p.period,
  );
  const tous = rows.filter((r) => r.ht.value !== null);
  if (!tous.length) return null;
  const portee = `${periodeTexte(p.period)} · ${sites.length === 1 ? sites[0]!.name : "tous les établissements"}`;
  const liens = pathHidden(PAGE, vue.view) ? [] : [{ href: PAGE, label: "Voir les ventes par serveur" }];
  const nom = (r: (typeof tous)[number]) => r.employeeName ?? r.serverLabel;
  const vus = personnes.length ? tous.filter((r) => personnes.some((x) => x.id === r.employeeId)) : tous;
  if (!vus.length && nomSeul) return null;
  if (!vus.length)
    return bloc({
      sujet: "ca",
      titre: "Ventes par serveur",
      portee,
      texte: "Aucune vente de la période ne porte le nom de cette personne dans votre caisse.",
      liens,
    });
  // « Le meilleur ticket moyen », « le plus à l'heure » : le classement suit la mesure demandée.
  const mesure = /(?<= |^)ticket moyen(?= |$)/.test(texte)
    ? { nom: "ticket moyen TTC", fig: (r: (typeof tous)[number]) => r.averageTicketTtc, fin: " TTC par ticket" }
    : /(?<= |^)(?:par heure|a l heure|productivite|productif)(?= |$)/.test(texte)
      ? { nom: "CA HT par heure", fig: (r: (typeof tous)[number]) => r.htPerHour, fin: " par heure" }
      : { nom: "ventes", fig: (r: (typeof tous)[number]) => r.ht, fin: " HT" };
  const valeur = (r: (typeof tous)[number]) => Money.of(mesure.fig(r).value ?? "0");
  const mesures = vus.filter((r) => mesure.fig(r).value !== null);
  if (!mesures.length)
    return bloc({
      sujet: "ca",
      titre: "Ventes par serveur",
      portee,
      texte: `Donnée manquante : ${mesure.nom} de chaque serveur sur la période.`,
      liens,
    });
  const rangs = mesures.sort((a, b) => valeur(b).compare(valeur(a)) || nom(a).localeCompare(nom(b), "fr"));
  const moins = /(?<= |^)(?:moins|pire)(?= |$)/.test(texte);
  const tete = moins ? rangs.at(-1)! : rangs[0]!;
  const site = new Map(sites.map((s) => [s.id, s.name]));
  const somme = (xs: typeof tous) => Money.sum(xs.map((r) => Money.of(r.ht.value!)));
  const total = Money.sum(
    (
      await salesGrouped(
        ctx,
        sites.map((s) => s.id),
        p.period,
        "article",
      )
    ).map((x) => Money.of(x.amountHt)),
  );
  const part = (m: Money) =>
    `${toDecimal(m.amount).div(total.amount).times(100).toDecimalPlaces(1).toString().replace(".", ",")} %`;
  const sansNom = total.sub(somme(tous));
  const dite: string[] = [];
  if (
    !total.isZero() &&
    personnes.length &&
    /(?<= |^)(?:part|poids|pourcentage|represente\w*|pese\w*)(?= |$)/.test(texte)
  )
    dite.push(`C'est ${part(somme(vus))} du CA HT de la période.`);
  if (/(?<= |^)(?:especes?|liquide|cash|cartes?|cb|cheques?|tickets? restos?)(?= |$)/.test(texte))
    dite.push("Je n'ai pas le détail par moyen de paiement pour une personne : c'est le total de ses ventes.");
  // Sans cette phrase, « le plus de ventes » cacherait que la plus grande part n'est à aucun nom (CA15-99).
  if (sansNom.compare(Money.of("0")) > 0)
    dite.push(`Attention : ${part(sansNom)} des ventes de la période n'ont pas de nom de serveur.`);
  const sansVente = personnes.filter((x) => !vus.some((r) => r.employeeId === x.id)).map((x) => x.firstName);
  if (sansVente.length) dite.push(`Aucune vente à ce nom sur la période : ${sansVente.join(", ")}.`);
  const connus = personnes.map((x) => normaliser(x.firstName));
  const inconnu = personnes.length ? /(?<= )(?:et|ou) ([a-z]{3,})(?= |$)/.exec(texte)?.[1] : undefined;
  if (inconnu && motsPropres(inconnu).length && !connus.includes(inconnu))
    dite.push(`Je ne trouve pas « ${inconnu} » dans l'équipe.`);
  const unSeul = !personnes.length && new Set(tous.map(nom)).size === 1;
  const produit = /(?<= )(?:plus|moins|assez) (?:de |d )(?!tout|monde|clients?|couverts?)[a-z]{3,}/.test(texte);
  // « Quel serveur a fait le plus de couverts ? » : la caisse ne les range par personne nulle part.
  const couverts = /(?<= |^)(?:couverts?|clients?)(?= |$)/.test(texte);
  const parJour =
    /(?<= |^)(?:par jour|(?:quel|quels|meilleur|pire) jours?|jour (?:ou|par jour)|jours? de la semaine)(?= |$)/.test(
      texte,
    );
  return bloc({
    sujet: "ca",
    titre: "Ventes par serveur",
    portee,
    certitude: "partielle",
    texte: `${produit ? "Je n'ai pas le détail d'un produit par serveur : voici toutes leurs ventes. " : ""}${
      parJour ? "Je n'ai pas le détail jour par jour pour une personne : voici le total de la période. " : ""
    }${couverts ? "Je n'ai pas les couverts de chaque serveur : voici leurs ventes. " : ""}${
      unSeul
        ? `Un seul nom de serveur est dans vos ventes : ${nom(tete)}, ${formatEUR(valeur(tete))}${mesure.fin}.`
        : personnes.length && rangs.length === 1
          ? `${nom(tete)} : ${formatEUR(valeur(tete))}${mesure.fin}.`
          : `${
              mesure.nom === "ventes"
                ? moins
                  ? "Le moins de ventes"
                  : "Le plus de ventes"
                : `${mesure.nom[0]!.toUpperCase()}${mesure.nom.slice(1)}, le plus ${moins ? "bas" : "haut"}`
            } : ${nom(tete)}, ${formatEUR(valeur(tete))}${mesure.fin}.`
    }${dite.map((x) => ` ${x}`).join("")}`,
    tableau: {
      colonnes: [
        "Serveur",
        ...(sites.length > 1 ? ["Établissement"] : []),
        "CA HT",
        "Tickets",
        "Ticket moyen TTC",
        "CA HT par heure",
      ],
      nombres: sites.length > 1 ? [2, 3, 4, 5] : [1, 2, 3, 4],
      lignes: rangs
        .slice(0, LIGNES)
        .map((r) => [
          nom(r),
          ...(sites.length > 1 ? [site.get(r.establishmentId) ?? ""] : []),
          formatFigure(r.ht),
          formatFigure(r.tickets),
          formatFigure(r.averageTicketTtc),
          formatFigure(r.htPerHour),
        ]),
      ...(rangs.length > LIGNES ? { reste: `${rangs.length - LIGNES} autres serveurs.` } : {}),
    },
    sources: ["Ventes importées de la caisse", "Heures de l'équipe"],
    aSavoir: [
      "Seules les ventes qui portent un nom de serveur dans la caisse sont comptées. Un service du soir ou une grande salle change beaucoup ce chiffre : il ne juge pas une personne à lui seul.",
    ],
    liens,
  });
}

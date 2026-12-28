/** Ce que coûte une embauche par mois : le brut, plus le coefficient de charges patronales enregistré. Lecture seule. */
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, chargeRateAt, formatEUR, toDecimal } from "@/lib/finance";
import type { Embauche } from "@/lib/ialtair/embauche";
import type { Bloc } from "@/lib/ialtair/reponse";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { smicOn } from "@/lib/team/minimum-wage";

/** Ce qui reste d'un salaire brut non cadre : la part du SMIC officiel au 1er décembre 2026, 1 501,94 € sur 1 897,35 €
 * (entreprendre.service-public.gouv.fr, actualité A17008, lue le 27/12/2026). Jamais un bulletin. */
const NET_SUR_BRUT = "0.7916";

const pct = (v: string) => `${toDecimal(v).toString().replace(".", ",")} %`;

export async function coutEmbauche(
  ctx: AccessContext,
  sites: readonly { id: string; name: string }[],
  today: string,
  e: Embauche,
): Promise<Bloc> {
  const base = {
    sujet: "definition" as const,
    titre: e.prime ? "Coût d'une prime" : e.augmentation ? "Coût d'une augmentation" : "Coût d'une embauche",
    portee: null,
    points: [] as string[],
    aSavoir: [] as string[],
    sources: [] as string[],
    liens: [{ href: "/finance/simulations", label: "Ouvrir Simulations" }],
    certitude: "partielle" as const,
  };
  const quand = e.prime ? "une seule fois" : "par mois";
  const payees = Math.min(e.heures, 35);
  const duree = Number.isInteger(payees) ? `${payees} h` : `${Math.floor(payees)} h 30`;
  const smic = smicOn(today);
  const taux1h = e.horaire ?? smic;
  if (!e.brut && !taux1h) return { ...base, certitude: "absente", texte: "Écrivez le salaire brut par mois." };
  if (e.net && e.brut)
    return {
      ...base,
      texte: `${formatEUR(Money.of(e.brut))} nets coûtent plus que ce montant : il faut y ajouter les cotisations du salarié, puis vos charges patronales. Je ne calcule pas le brut à partir du net. Demandez-le à votre cabinet de paie, puis reposez la question avec le montant brut.`,
    };
  const brut = e.brut
    ? Money.of(e.brut)
    : Money.of(taux1h!)
        .mul(toDecimal(String(payees)).times(52).div(12))
        .round();
  if (e.recu)
    return {
      ...base,
      titre: "Salaire net estimé",
      texte: `Environ ${formatEUR(Money.of(toDecimal(brut.toFixed()).times(NET_SUR_BRUT).div(10).toDecimalPlaces(0).times(10).toFixed(2)))} net par mois avant impôt, pour ${formatEUR(brut)} brut${e.brut ? "" : ` au SMIC et ${payees} h par semaine`}. Je compte environ 21 % de cotisations du salarié, l'ordre de grandeur pour un salarié non cadre. Pour un cadre, comptez plutôt 25 %.`,
      aSavoir: [
        "Estimation : la mutuelle, les repas, les primes et l'impôt changent la somme versée. Seul le bulletin de paie fait foi. Le convertisseur officiel est sur mon-entreprise.urssaf.fr.",
      ],
      liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
    };
  const droit = hasPermission(ctx, "team.sensitive") || hasPermission(ctx, "finance.view");
  const taux = droit
    ? await Promise.all(
        sites.map(async (s) => ({
          nom: s.name,
          pct: chargeRateAt(await getPayrollParameters(ctx, s.id), s.id, today)?.employerChargePct ?? null,
        })),
      )
    : [];
  const connus = taux.filter((t): t is { nom: string; pct: string } => t.pct !== null);
  const differents = [...new Map(connus.map((t) => [toDecimal(t.pct).toString(), t])).values()];
  const complet = (p: string) => formatEUR(brut.mul(new D(1).plus(toDecimal(p).div(100))).round());
  const salaire = e.brut
    ? `${formatEUR(brut)} brut ${quand}`
    : `${formatEUR(brut)} brut par mois ${e.horaire ? `à ${formatEUR(Money.of(e.horaire))} de l'heure` : "au SMIC"}, pour ${duree} par semaine`;
  const parAn = e.parAn
    ? ` Sur un an : ${formatEUR(brut.mul(12))} brut${
        differents.length === 1
          ? `, soit environ ${formatEUR(
              brut
                .mul(new D(1).plus(toDecimal(differents[0]!.pct).div(100)))
                .mul(12)
                .round(),
            )} avec les charges`
          : ""
      }.`
    : "";
  return {
    ...base,
    texte: `${e.augmentation && e.pourTous ? `Pour chaque personne ${e.prime ? "qui la reçoit" : "augmentée"} : ` : ""}${parAn ? parAn.trim() + " " : ""}${
      differents.length === 1
        ? `Environ ${complet(differents[0]!.pct)} ${quand} : ${salaire}, plus ${pct(differents[0]!.pct)} de charges patronales, votre coefficient enregistré.`
        : differents.length
          ? `${salaire}, plus les charges patronales de chaque établissement.`
          : `${salaire}, auxquels s'ajoutent les charges patronales. ${droit ? "Votre coefficient n'est pas enregistré : je ne donne donc pas le coût complet." : "Votre accès ne me permet pas de lire le coefficient de charges."}`
    }`,
    points: [
      ...(differents.length > 1
        ? connus.map((t) => `${t.nom} : environ ${complet(t.pct)} ${quand}, avec ${pct(t.pct)} de charges.`)
        : []),
      ...(e.heures < 24
        ? [
            "Un contrat à temps partiel prévoit en général 24 h par semaine au moins. En dessous, il faut une exception, comme la demande écrite du salarié.",
          ]
        : []),
      ...(e.heures > 35 ? [`Les heures au-delà de 35 sont majorées : je ne les compte pas ici.`] : []),
    ],
    aSavoir: [
      ...(!e.dit && (e.brut || e.horaire)
        ? [
            e.brut
              ? `Je lis ${formatEUR(brut)} comme ${e.augmentation ? "un montant" : "un salaire"} brut${e.prime ? "" : " par mois"}.`
              : `Je lis ${formatEUR(Money.of(e.horaire!))} comme un taux horaire brut.`,
          ]
        : []),
      ...(e.brut || e.horaire
        ? []
        : ["Sans salaire dans la question, je prends le SMIC : la convention HCR peut prévoir plus."]),
      "Estimation : les aides, les repas, la mutuelle et les primes ne sont pas comptés. Votre cabinet de paie donne le coût exact.",
    ],
    ...(differents.length || !droit
      ? {}
      : { liens: [{ href: "/rh/masse-salariale", label: "Enregistrer le coefficient" }, ...base.liens] }),
  };
}

import { D, Money, NO_PAYMENT_METHOD, type Period, formatEUR, toDecimal } from "@/lib/finance";
import { hasPermission } from "@/lib/auth/permissions";
import { addDaysIso } from "@/lib/reports/period";
import { type PeriodeLue, periodeTexte, lirePeriode } from "@/lib/ialtair/periode";
import { moyenneParJour, paiementDemande, paiementsDemandes, paiementsMoisParMois } from "@/lib/ialtair/precision";
import { normaliser, majuscule } from "@/lib/ialtair/texte";
import { valeur, chiffre } from "@/lib/ialtair/reponse";
import { cashPosition } from "@/lib/services/finance/cash-position";
import {
  type Demande,
  type Reponseur,
  periodeDe,
  aVenir,
  blocChiffres,
  absent,
  lienSite,
  lienPeriode,
} from "@/lib/services/steering/ialtair-commun";
import { frDate, nomMois, metriques, moisDe } from "@/lib/services/steering/ialtair-finance-commun";
import { paiementParJour, paiementsParMois } from "@/lib/services/steering/ialtair-mois";

/** « La TVA à reverser », « à mettre de côté » : ce qui sort de la banque, et non la TVA encaissée sur les ventes. */
const demandeTvaDue = (texte: string) =>
  /(?<= |^)(?:credit|pay(?:e|er|e?rai|ons)|paie|revers\w*|dois|doit|devons|dus?|due|devoir|cote|declarer?)(?= |$)/.test(
    texte,
  );

/**
 * C19-162 : la TVA à payer estimée par la page Trésorerie (ventes moins achats, régime renseigné). La période nommée
 * d'abord ; sans période, la prochaine échéance. Un établissement sans estimation : aucun total, chacun est nommé.
 */
async function tvaDue(d: Demande, p: PeriodeLue) {
  const lus = await Promise.all(
    d.sites.map(async (s) => {
      const { settings, vat } = await cashPosition(d.ctx, s.id, d.today, 90);
      const v = vat.find((x) =>
        p.parDefaut
          ? x.dueDate >= d.today
          : x.dueDate >= d.today &&
            ((x.period.from <= p.entiere.from && x.period.to >= p.entiere.to) ||
              (x.period.from >= p.entiere.from && x.period.to <= p.entiere.to)),
      );
      return { s, regle: !!settings.vatRegime, v: v?.net ? { ...v, net: Money.of(v.net) } : null };
    }),
  );
  const connus = lus.flatMap(({ s, v }) => (v ? [{ s, v }] : []));
  const premier = connus[0]?.v;
  const ensemble =
    premier &&
    connus.length === lus.length &&
    connus.every(
      ({ v }) =>
        v.dueDate === premier.dueDate && v.period.from === premier.period.from && v.period.to === premier.period.to,
    );
  return {
    sansRegime: lus.filter((x) => !x.regle).map((x) => x.s.name),
    connus,
    total: ensemble ? { ...premier, net: Money.sum(connus.map(({ v }) => v.net)) } : null,
  };
}
const phraseTva = (v: { net: Money; dueDate: string; period: Period }) =>
  v.net.isNegative()
    ? `environ ${formatEUR(v.net.negate())} de TVA en votre faveur (${periodeTexte(v.period)})`
    : `environ ${formatEUR(v.net)} de TVA à payer le ${frDate(v.dueDate)} (${periodeTexte(v.period)})`;

/** « La TVA à 10 % » : ce taux-là seulement (C19-275). Deux taux nommés : le tableau de tous les taux répond. */
function tauxDemande(texte: string): string | null {
  const lus = [...texte.matchAll(/(?<= |^)(\d{1,2}(?:,\d{1,2})?) ?(?:%|pour ?cent)(?= |$)/g)].map((m) => m[1]!);
  return lus.length === 1 ? lus[0]!.replace(",", ".") : null;
}

/** Un mois sans année, où la TVA se paie. */
const TVA_DU_MOIS =
  /(?<= |^)tva (?:\w+ ){0,4}?(?:payer|verser|regler|declarer|reverser) (?:en |pour |au mois d(?:e )?)(?!.*(?:20\d\d|dernier|passe))/;

/** Le mois demandé ; pour un mois à venir, celui dont les ventes seront déclarées. */
async function moisDeLaTva(d: Demande) {
  const lue = periodeDe(d, "tva");
  // « TVA à payer en janvier », demandée en décembre : le mois de janvier qui vient, et non le dernier passé (CA15-51).
  const prochain =
    lue.nature === "mois" && TVA_DU_MOIS.test(d.texte) && addDaysIso(lue.entiere.to, 180) < d.today
      ? lirePeriode(normaliser(nomMois(addDaysIso(lue.entiere.from, 367))), d.today)
      : null;
  const voulue: typeof lue = prochain ? { ...prochain, parDefaut: false } : lue;
  // « La TVA que je vais payer en janvier » : celle des ventes du mois d'avant, quand la déclaration est mensuelle.
  // Le 4 janvier, sans vente reçue : même réponse, le mois commencé n'a encore rien à déclarer (C19-492).
  const vierge = voulue.enCours && demandeTvaDue(d.texte) && absent((await metriques(d, voulue.period)).vatCollected);
  const deja =
    (vierge || aVenir(d, voulue)) && voulue.nature === "mois"
      ? lirePeriode(normaliser(nomMois(addDaysIso(voulue.entiere.from, -1))), d.today)
      : null;
  const p = deja && !aVenir(d, deja) ? deja : voulue;
  return { voulue, p };
}

/** « Mon taux de TVA moyen » : la TVA rapportée aux ventes hors taxes (C19-415). */
function tauxMoyen(texte: string, m: Awaited<ReturnType<typeof metriques>>) {
  const ht = Money.sum(m.vatByRate.map((r) => Money.of(r.ht.value ?? "0")));
  return /(?<= |^)taux (?:de (?:la )?tva )?moyen|(?<= |^)tva moyenne(?= |$)/.test(texte) &&
    !absent(m.vatCollected) &&
    ht.amount.gt(0)
    ? `Votre taux moyen est de ${Money.of(m.vatCollected.value!).amount.div(ht.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2).replace(".", ",")} % des ventes HT. `
    : "";
}

/** La TVA à payer estimée ; en faveur du restaurant, son montant sans le signe. */
const tvaAPayer = (total: NonNullable<NonNullable<Awaited<ReturnType<typeof tvaDue>>>["total"]>, isDemo: boolean) =>
  chiffre({
    key: "ialtair.tva_a_payer",
    label: total.net.isNegative() ? "TVA en votre faveur, estimation" : "TVA à payer, estimation",
    value: (total.net.isNegative() ? total.net.negate() : total.net).toFixed(),
    unit: "EUR",
    formula:
      "TVA collectée (ventes de caisse + factures clients) − TVA déductible (factures fournisseurs) de la période, prolongée si elle est en cours",
    sources: ["Ventes de caisse", "Factures fournisseurs", "Pennylane, s'il est relié"],
    period: total.period,
    status: "estimated",
    reliability: "low",
    isDemo,
  });

/** « La TVA à 10 % » : ce taux seul, et le total de tous les taux. */
function tvaAuTaux(d: Demande, p: PeriodeLue, m: Awaited<ReturnType<typeof metriques>>, taux: string) {
  const auTaux = m.vatByRate.find((r) => toDecimal(r.rate).times(100).eq(taux));
  const dit = `${taux.replace(".", ",")} %`;
  return blocChiffres("tva", d, p, {
    titre: `TVA à ${dit}`,
    texte: auTaux
      ? `${valeur(auTaux.vat)} de TVA à ${dit}, sur ${valeur(auTaux.ht)} HT de ventes. Tous taux compris : ${valeur(m.vatCollected)}.`
      : `Aucune vente à ${dit} n'est connue sur cette période. Tous taux compris : ${valeur(m.vatCollected)} de TVA.`,
    chiffres: auTaux ? [{ figure: auTaux.vat }, { figure: auTaux.ht }] : [],
    aSavoir: [
      ...(demandeTvaDue(d.texte)
        ? ["La TVA à payer se calcule tous taux ensemble : demandez « Combien de TVA je dois payer ? »."]
        : []),
      "C'est la TVA des ventes seulement, avant de retirer celle de vos achats.",
    ],
    ...(demandeTvaDue(d.texte) ? { certitude: "partielle" as const } : {}),
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

export const tva: Reponseur = async (d) => {
  const { voulue, p } = await moisDeLaTva(d);
  const [m, due] = await Promise.all([
    metriques(d, p.period),
    demandeTvaDue(d.texte) && hasPermission(d.ctx, "bank.view") ? tvaDue(d, p) : null,
  ]);
  const taux = tauxDemande(d.texte);
  if (taux !== null && !absent(m.vatCollected)) return tvaAuTaux(d, p, m, taux);
  const moyen = tauxMoyen(d.texte, m);
  // « TVA par taux », « ventilation de la TVA » : chaque taux dans la phrase, et non le seul total (C19-432).
  const parTaux =
    /(?<= |^)(?:par taux|taux par taux|repartition|ventilation|ventilee?|details? (?:de (?:la |ma )?)?tva)(?= |$)/.test(
      d.texte,
    ) && m.vatByRate.length > 1
      ? ` ${majuscule(m.vatByRate.map((r) => `${r.label} : ${valeur(r.vat)}`).join(" ; "))}.`
      : "";
  const aPayerTva = due?.total ? `${majuscule(phraseTva(due.total))}, estimation. ` : "";
  return blocChiffres("tva", d, p, {
    ...(due?.connus.length ? { titre: "TVA à payer, estimation" } : {}),
    points: due && !due.total ? due.connus.map(({ s, v }) => `${s.name} : ${phraseTva(v)}, estimation.`) : [],
    texte: absent(m.vatCollected)
      ? aPayerTva ||
        (demandeTvaDue(d.texte) && p.entiere.to >= d.today
          ? `Je ne peux pas encore le dire : la TVA se calcule sur les ventes, et aucune n'est reçue (${periodeTexte(p.entiere)}).`
          : "Aucune vente importée sur cette période : pas de TVA à calculer.")
      : `${moyen}${aPayerTva || (due || demandeTvaDue(d.texte) ? "La TVA à payer n'est pas connue ici. " : "")}${valeur(m.vatCollected)} de TVA encaissée sur vos ventes${due?.total && p.enCours && p === voulue ? " jusqu'à hier" : ""}${p === voulue ? "" : ` (${periodeTexte(p.period)}), celles que vous déclarez le mois suivant si votre déclaration est mensuelle`}.${parTaux}`,
    chiffres: [
      ...(due?.total
        ? [
            {
              figure: tvaAPayer(due.total, d.isDemo),
            },
          ]
        : []),
      ...(absent(m.vatCollected) ? [] : [{ figure: m.vatCollected }]),
    ],
    // La TVA à payer demandée, mais seule celle des ventes connue : la réponse n'est pas celle attendue.
    certitude:
      absent(m.vatCollected) && !due?.connus.length ? "absente" : due || demandeTvaDue(d.texte) ? "partielle" : "sure",
    ...(m.vatByRate.length
      ? {
          tableau: {
            colonnes: ["Taux", "Ventes HT", "TVA"],
            nombres: [1, 2],
            lignes: m.vatByRate.map((r) => [r.label, valeur(r.ht), valeur(r.vat)]),
          },
        }
      : {}),
    aSavoir: [
      ...(due?.connus.length
        ? [
            "TVA à payer : celle des ventes moins celle des achats connus. La déclaration officielle se fait dans Pennylane ou avec votre expert-comptable.",
            ...new Set(
              due.connus.flatMap(({ s, v }) => v.warnings.map((w) => (d.sites.length > 1 ? `${s.name} : ${w}` : w))),
            ),
          ]
        : [
            "C'est la TVA des ventes seulement. La TVA à déclarer retire celle de vos achats : elle se lit dans Pennylane, votre comptabilité officielle.",
          ]),
      ...(due?.sansRegime.length
        ? [
            `Pour estimer la TVA à payer, renseignez le régime et le jour d'échéance dans les réglages de Trésorerie (${due.sansRegime.join(", ")}).`,
          ]
        : []),
    ],
    liens: [
      ...(due ? [lienSite(d, "/banque", "Voir la trésorerie")] : []),
      lienPeriode(d, "/ventes", "Voir les ventes", p),
    ],
  });
};

type Encaissement = Awaited<ReturnType<typeof metriques>>["paymentSplit"][number];

/** La part d'un moyen de paiement dans le total encaissé. */
function partDesPaiements(rows: Encaissement[], trouves: Encaissement[], montant: Money) {
  // La carte écrite de deux façons par la caisse (« CB », « Carte »), ou un moyen négatif à cause d'un remboursement : la part se
  // lit sur le total encaissé, au lieu d'un montant seul (C19-409).
  const encaisse = Money.sum(rows.map((r) => Money.of(r.ttc.value!)));
  return trouves.length === 1 && !absent(trouves[0]!.sharePct)
    ? valeur(trouves[0]!.sharePct)
    : encaisse.amount.gt(0) && !montant.isNegative() && montant.amount.lte(encaisse.amount)
      ? `${montant.amount.div(encaisse.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2).replace(".", ",")} %`
      : null;
}

export const paiements: Reponseur = async (d) => {
  const p = periodeDe(d, "paiements");
  // « Espèces par mois », « combien d'espèces en moyenne par jour » : le tableau ou la moyenne, et non un seul total (C19-446).
  const nomme = paiementDemande(d.texte);
  if (paiementsMoisParMois(d.texte) && (p.enCours || moisDe(p).length > 1)) return paiementsParMois(d, nomme);
  const parJour = nomme && moyenneParJour(d.texte) ? await paiementParJour(d, p, nomme) : null;
  if (parJour) return parJour;
  const m = await metriques(d, p.period);
  const rows = m.paymentSplit.filter((r) => r.ttc.value !== null);
  const connu = rows.length > 0 && m.paymentCoverage.value !== null;
  // Des ventes sans moyen de paiement : jamais « le moyen le plus utilisé », et le montant demandé est un minimum (C19-311).
  const inconnu = rows.find((r) => r.method === NO_PAYMENT_METHOD && !Money.of(r.ttc.value!).isZero());
  // « Mixte » n'est pas un moyen de paiement : le premier vrai moyen est nommé, et ce montant est dit à part (C19-447).
  const estMixte = (r: { method: string }) => /mixte/.test(normaliser(r.method));
  const vraisMoyens = rows.filter((r) => r.method !== NO_PAYMENT_METHOD && !estMixte(r));
  const tete = (vraisMoyens.length ? vraisMoyens : rows.filter((r) => r.method !== NO_PAYMENT_METHOD)).sort((a, b) =>
    toDecimal(b.ttc.value!).comparedTo(toDecimal(a.ttc.value!)),
  )[0];
  // Un moyen nommé reçoit son montant, pas celui du moyen le plus utilisé.
  const voulu = nomme;
  const trouves = voulu ? rows.filter((r) => voulu.libelle.test(normaliser(r.method))) : [];
  const nommes = voulu ? [voulu] : paiementsDemandes(d.texte);
  const mixte = nommes.length || vraisMoyens.length ? rows.find(estMixte) : undefined;
  // « Combien de CB et combien d'espèces ? » : un montant pour chacun.
  const plusieurs = (voulu ? [] : nommes).map((x) => {
    const lignes = rows.filter((r) => x.libelle.test(normaliser(r.method)));
    return lignes.length
      ? `${majuscule(x.dit)} : ${formatEUR(Money.sum(lignes.map((r) => Money.of(r.ttc.value!))))} TTC.`
      : `${majuscule(x.dit)} : aucun encaissement connu.`;
  });
  const montant = Money.sum(trouves.map((r) => Money.of(r.ttc.value!)));
  const part = partDesPaiements(rows, trouves, montant);
  return blocChiffres("paiements", d, p, {
    texte:
      connu && voulu
        ? trouves.length
          ? `${formatEUR(montant)} TTC en ${voulu.dit}${part ? `, soit ${part} des encaissements` : ""}.`
          : `Aucun encaissement en ${voulu.dit} n'est connu sur cette période.`
        : connu && plusieurs.length
          ? plusieurs.join(" ")
          : connu && tete
            ? `Moyen le plus utilisé : ${tete.method}, ${valeur(tete.ttc)} TTC${absent(tete.sharePct) ? "" : ` (${valeur(tete.sharePct)})`}.`
            : rows.length
              ? "Vos ventes importées ne disent pas comment les clients ont payé."
              : "Je n'ai aucune vente sur cette période.",
    chiffres: [],
    certitude:
      !connu || (voulu && !trouves.length) ? "absente" : mixte || (inconnu && nommes.length) ? "partielle" : "sure",
    ...(connu && (mixte || inconnu)
      ? {
          aSavoir: [
            ...(mixte
              ? [
                  `${valeur(mixte.ttc)} sont notés « ${mixte.method} » par la caisse : ${nommes.length ? `la part en ${nommes.map((x) => x.dit).join(" et en ")}` : "la part de chaque moyen"} n'y est pas connue.`,
                ]
              : []),
            ...(inconnu ? [`${valeur(inconnu.ttc)} de ventes ne disent pas comment les clients ont payé.`] : []),
          ],
        }
      : {}),
    sources: tete?.ttc.sources ?? [],
    ...(connu
      ? {
          tableau: {
            colonnes: ["Paiement", "Montant TTC", "Part"],
            nombres: [1, 2],
            lignes: rows.map((r) => [r.method, valeur(r.ttc), valeur(r.sharePct)]),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
};

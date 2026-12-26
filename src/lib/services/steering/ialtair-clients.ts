/**
 * « Qui me doit de l'argent ? » (C19-274) : les factures client lues dans Pennylane, avec le même reste à encaisser que la page
 * Factures client. Lecture seule. Sans le droit, sans le module ou sans Pennylane lu, IA.LTAIR garde sa réponse habituelle.
 */
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { type Reponse, chiffre } from "@/lib/ialtair/reponse";
import { pathHidden } from "@/lib/modules/packs";
import { SALE_STATES, saleState, toCollect } from "@/lib/pennylane/sale-state";
import { listCustomerInvoices } from "@/lib/services/finance/customer-invoices";
import { neverReadInPennylane } from "@/lib/services/finance/pennylane-commun";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc } from "@/lib/services/steering/ialtair-exemples";

const PAGE = "/finance/factures/clients";
const DEMANDE =
  /^(?:est ce que )?(?:combien (?:d argent )?(?:me |nous )(?:doivent|doit) (?:encore )?(?:mes |les |nos )clients?|(?:mes|les|nos) clients (?:me |nous )?doivent(?: encore)?(?: combien| de l argent)?|qui (?:me |nous )doit (?:encore )?(?:de l argent|des sous)|quels? clients? (?:me |nous )?doi(?:ven)?t (?:encore )?(?:de l argent|payer|me payer)|(?:combien (?:de |d )|quelles? (?:sont )?|mes |les |nos )?(?:mes |les )?factures? (?:de |des |a |aux )?(?:mes |nos )?clients?(?: (?:sont |encore )?(?:impayee?s?|en retard|pas payee?s?|non payee?s?|en attente|a encaisser))?|combien de clients (?:n ont|ont) pas (?:encore )?paye|quels clients (?:n ont|ont) pas (?:encore )?paye)$/;
/** « Lesquelles sont en retard ? », relu « factures en retard » : la suite parle encore des mêmes factures. */
const EN_RETARD = "factures en retard";
const LIGNES = 8;
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "Donnée manquante");

export async function repondreClients(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, today, tousSites, avant } = e;
  // « Et au Café Démo ? » après cette réponse : encore les clients, et non les factures des fournisseurs.
  const retard = l.texte === EN_RETARD;
  const suite = !!avant?.precision && DEMANDE.test(avant.precision) && (l.suite || !!e.rel || retard);
  const demande = DEMANDE.test(l.texte)
    ? l.texte
    : suite && (!l.intentions.length || l.devine || retard)
      ? avant!.precision!
      : null;
  const site = { id: e.site.id ?? (suite ? avant!.etablissement : null) };
  if (!demande || !hasPermission(ctx, "finance.view") || pathHidden(PAGE, vue.view)) return null;
  const sites = site.id ? tousSites.filter((s) => s.id === site.id) : tousSites;
  const ids = sites.map((s) => s.id);
  const jamaisLus = await neverReadInPennylane(ctx, ids);
  if (!ids.length || jamaisLus.length === ids.length)
    return suite && ids.length
      ? c.refuser(
          bloc({
            sujet: "incompris",
            titre: "Factures de vos clients",
            texte: `Donnée manquante : Pennylane n'est pas lu pour ${sites.map((s) => s.name).join(", ")}.`,
            liens: [{ href: PAGE, label: "Voir les factures client" }],
          }),
          [],
        )
      : null;
  const ouvertes = (await listCustomerInvoices(ctx, ids)).filter(
    (r) => r.paymentStatus === "unpaid" || r.paymentStatus === "partial",
  );
  const { total, unknown } = toCollect(ouvertes);
  const retards = ouvertes.filter((r) => saleState(r, today) === "en_retard");
  // La plus ancienne échéance d'abord : c'est la première à relancer.
  const rang = [...ouvertes].sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  const reste = (r: (typeof ouvertes)[number]) =>
    r.remaining ?? (r.paymentStatus === "unpaid" ? r.amount : null) ?? null;
  const manque = unknown > 0 || jamaisLus.length > 0;
  const figure = chiffre({
    key: "ialtair.a_encaisser",
    label: "À encaisser, factures client",
    value: total.toFixed(),
    unit: "EUR",
    formula: "Somme des restes à payer des factures client non soldées",
    sources: ["Pennylane, factures client"],
    period: { from: today, to: today },
    isDemo: false,
    reliability: manque ? "low" : "high",
  });
  const b = bloc({
    sujet: "a_payer",
    titre: "Factures de vos clients",
    portee: sites.length === 1 ? sites[0]!.name : "tous les établissements",
    texte: ouvertes.length
      ? `${formatEUR(total)} TTC à encaisser sur ${pluriel(ouvertes.length, "facture")}, ${retards.length ? `dont ${retards.length} en retard` : "aucune en retard"}.`
      : "Aucune facture client n'attend un paiement.",
    chiffres: ouvertes.length ? [{ figure }] : [],
    certitude: manque ? "partielle" : "sure",
    ...(ouvertes.length
      ? {
          tableau: {
            colonnes: ["Client", "Échéance", "Reste TTC", "État"],
            nombres: [2],
            lignes: rang.slice(0, LIGNES).map((r) => {
              const du = reste(r);
              return [
                r.thirdParty ?? "Client",
                fr(r.dueDate),
                du === null ? "Donnée manquante" : formatEUR(Money.of(du)),
                SALE_STATES[saleState(r, today)].label,
              ];
            }),
            ...(rang.length > LIGNES
              ? { reste: `${pluriel(rang.length - LIGNES, "autre facture", "autres factures")}.` }
              : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(unknown ? [`${pluriel(unknown, "facture")} au reste inconnu : le total est plus élevé.`] : []),
      ...(jamaisLus.length
        ? [
            `Pennylane n'est pas lu pour : ${sites
              .filter((s) => jamaisLus.includes(s.id))
              .map((s) => s.name)
              .join(", ")}.`,
          ]
        : []),
    ],
    sources: ["Pennylane, factures client"],
    liens: [
      { href: site.id && tousSites.length > 1 ? `${PAGE}?e=${site.id}` : PAGE, label: "Voir les factures client" },
    ],
  });
  return c.fin([b], [], {
    sujets: ["a_payer"],
    periode: null,
    precision: demande,
    question: demande,
    etablissement: site.id,
  });
}

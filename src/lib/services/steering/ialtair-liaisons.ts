/** Réponses d'IA.LTAIR sur les services reliés (Pennylane, caisse…) et sur les acomptes de l'équipe. Lecture seule. */
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { frDate, frDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import type { Bloc } from "@/lib/ialtair/reponse";
import { HEALTH_HELP, HEALTH_LABEL } from "@/lib/integrations/health";
import { periodeParDefaut } from "@/lib/ialtair/periode";
import { pathHidden } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { connectOverview, SETUP_HREF } from "@/lib/services/account/connect";
import { listSalesTotals } from "@/lib/services/finance/sales";
import { LIGNES_MAX, SITES_MAX, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import type { DemandeVue } from "@/lib/services/steering/ialtair-synthese";
import { listPayrollBonuses } from "@/lib/services/team/payroll-bonuses";
import { listAdvances } from "@/lib/services/team/payroll-deductions";

/** Les services qu'une question peut nommer, avec leur code dans le registre des connecteurs. */
const NOMMES: readonly [mots: RegExp, provider: string][] = [
  [/(?<= |^)(?:pennylane|comptabilite|compta)(?= |$)/, "pennylane"],
  [/(?<= |^)(?:cashpad|caisse)(?= |$)/, "cashpad"],
  [/(?<= |^)(?:gmail|e ?mails?|mails?)(?= |$)/, "gmail"],
  [/(?<= |^)google(?= |$)/, "google_account"],
];

/** « Est-ce que Pennylane est relié ? », « mes données sont-elles à jour ? » : l'état réel de chaque liaison. */
export async function connexions(d: DemandeVue): Promise<Bloc> {
  const { items } = await connectOverview(d.ctx, d.now);
  const visibles = (id: string | null) => id === null || d.ids.includes(id);
  const nomme = NOMMES.find(([re]) => re.test(d.texte))?.[1];
  const vises = items.filter((i) => (nomme ? i.def.provider === nomme : i.connections.some((c) => c.hasSecret)));
  const lignes = vises.flatMap((i) =>
    i.connections.filter((c) => c.hasSecret && visibles(c.establishmentId)).map((c) => ({ nom: i.def.name, c })),
  );
  const mauvais = lignes.filter(({ c }) => c.health !== "healthy");
  const seule = lignes.length === 1 ? lignes[0]! : null;
  const service = nomme ? vises[0]?.def.name : null;
  // « Ma caisse est-elle reliée ? » : la personne n'a pas forcément Cashpad.
  const uneCaisse = nomme === "cashpad" && !d.texte.includes("cashpad");
  // La dernière vente connue dit mieux que tout si les chiffres sont à jour, même sans caisse reliée.
  const ventes = hasPermission(d.ctx, "sales.view")
    ? await listSalesTotals(d.ctx, d.ids, { from: addDaysIso(d.today, -60), to: d.today })
    : null;
  const derniere = ventes
    ?.map((v) => v.businessDate)
    .sort()
    .at(-1);
  const page = nomme ? SETUP_HREF[nomme] : "/administration/connexions";
  return blocChiffres("connexions", d, null, {
    titre: uneCaisse ? "Liaison : caisse" : service ? `Liaison : ${service}` : "Services reliés",
    texte: !lignes.length
      ? uneCaisse
        ? "Aucune caisse n'est reliée à ALTAIR."
        : service
          ? `${service} n'est pas relié à ALTAIR.`
          : "Aucun service n'est relié à ALTAIR."
      : seule
        ? `${seule.nom} : ${HEALTH_LABEL[seule.c.health].toLowerCase()}. ${HEALTH_HELP[seule.c.health]}`
        : mauvais.length
          ? `${pluriel(lignes.length, "liaison")}, dont ${mauvais.length} à regarder.`
          : `${pluriel(lignes.length, "liaison")}, toutes en bonne santé.`,
    points: [
      ...(seule?.c.lastSyncAt ? [`Dernière lecture réussie : ${frDateTime(seule.c.lastSyncAt)}.`] : []),
      ...(ventes && (!nomme || nomme === "cashpad")
        ? [
            derniere
              ? `Dernier jour de ventes connu : ${derniere.split("-").reverse().join("/")}.`
              : "Aucune vente connue ces 60 derniers jours.",
          ]
        : []),
    ],
    chiffres: [],
    certitude: "sure",
    sources: ["Réglages › connexions"],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Service", "Pour", "État", "Dernière lecture"],
            lignes: [...mauvais, ...lignes.filter((l) => !mauvais.includes(l))]
              .slice(0, LIGNES_MAX)
              .map(({ nom, c }) => [
                nom,
                c.establishmentName ?? "Tous",
                HEALTH_LABEL[c.health],
                c.lastSyncAt ? frDate(c.lastSyncAt) : "—",
              ]),
            ...(lignes.length > LIGNES_MAX ? { reste: `${lignes.length - LIGNES_MAX} autres liaisons.` } : {}),
          },
        }
      : {}),
    liens:
      page && !pathHidden(page, d.view)
        ? [{ href: page, label: uneCaisse ? "Ouvrir Caisse" : service ? `Ouvrir ${service}` : "Ouvrir les connexions" }]
        : [],
  });
}

/** « Combien j'ai donné de primes cette année ? » : les primes notées dans ALTAIR, sans les noms. */
async function primes(d: Demande): Promise<Bloc> {
  const p = d.periode ?? periodeParDefaut("mois", d.today);
  const lus = d.sites.slice(0, SITES_MAX);
  const rows = (await Promise.all(lus.map((s) => listPayrollBonuses(d.ctx, s.id, p.entiere)))).flat();
  const gens = new Set(rows.map((r) => r.employeeId)).size;
  return blocChiffres("acomptes", d, p, {
    titre: "Primes versées",
    texte: rows.length
      ? `${pluriel(rows.length, "prime notée", "primes notées")} pour ${pluriel(gens, "personne", "personnes")} : ${formatEUR(Money.sum(rows.map((r) => Money.of(r.amountGross))))} brut.`
      : "Aucune prime notée dans ALTAIR sur cette période. Cela ne veut pas dire que vous n'en avez pas versé : vos bulletins de paie font foi.",
    chiffres: [],
    certitude: rows.length ? "partielle" : "absente",
    sources: ["RH › Masse salariale"],
    aSavoir: [
      "Je compte les primes saisies à la main, en brut, sans les cotisations.",
      "Je ne donne pas les noms ici : ils sont dans RH › Masse salariale.",
      ...(d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : []),
    ],
    liens: [lienSite(d, "/rh/masse-salariale", "Voir les primes")],
  });
}

/** « Combien d'acomptes versés ? », « qui a demandé un acompte ? » : comptes et montants, les noms restent dans RH. */
export async function acomptes(d: Demande): Promise<Bloc> {
  if (/(?<= |^)primes?(?= |$)/.test(d.texte) && !/(?<= |^)acomptes?(?= |$)/.test(d.texte)) return primes(d);
  const lus = d.sites.slice(0, SITES_MAX);
  const mois = d.periode?.nature === "mois" ? d.periode.entiere.from.slice(0, 7) : null;
  const rows = (
    await Promise.all(lus.map(async (s) => (await listAdvances(d.ctx, s.id, { month: mois })).rows))
  ).flat();
  const total = (xs: typeof rows) => Money.sum(xs.map((x) => Money.of(x.d.amount)));
  const groupes = [
    { nom: "À traiter", xs: rows.filter((r) => r.d.status === "demande") },
    { nom: "Acceptés, à verser", xs: rows.filter((r) => r.d.status === "accepte" && !r.d.paidOn) },
    { nom: "Versés", xs: rows.filter((r) => r.d.status === "accepte" && r.d.paidOn) },
  ].filter((g) => g.xs.length);
  const n = (nom: string) => groupes.find((g) => g.nom === nom)?.xs ?? [];
  const verses = n("Versés"),
    attente = n("À traiter"),
    aVerser = n("Acceptés, à verser");
  return blocChiffres("acomptes", d, mois ? d.periode : null, {
    texte: !groupes.length
      ? "Aucun acompte demandé ni versé."
      : `${attente.length ? `${pluriel(attente.length, "demande")} à traiter. ` : "Aucune demande à traiter. "}${aVerser.length ? `${formatEUR(total(aVerser))} à verser. ` : ""}${verses.length ? `${pluriel(verses.length, "acompte versé", "acomptes versés")}, pour ${formatEUR(total(verses))}.` : "Aucun acompte versé."}`,
    chiffres: [],
    certitude: "sure",
    sources: ["RH › Acomptes"],
    ...(groupes.length > 1
      ? {
          tableau: {
            colonnes: ["État", "Nombre", "Montant"],
            nombres: [1, 2],
            lignes: groupes.map((g) => [g.nom, String(g.xs.length), formatEUR(total(g.xs))]),
          },
        }
      : {}),
    aSavoir: [
      ...(d.periode && !mois ? ["Les acomptes se comptent par mois : je les donne tous."] : []),
      "Je ne garde pas les noms ici : ils sont dans RH › Acomptes.",
      ...(d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : []),
    ],
    liens: [lienSite(d, "/rh/acomptes", "Voir les acomptes")],
  });
}

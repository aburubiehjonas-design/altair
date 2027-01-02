/** Réponses d'IA.LTAIR sur un registre HACCP précis (tour 132) : les mêmes lectures que les pages de l'appli. */
import type { ImportKind } from "@/lib/imports/haccp-history";
import { correspond } from "@/lib/ialtair/precision";
import { frDate, fmtTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { correctiveSourceLabel, type CorrectiveSource } from "@/lib/haccp/automation";
import { dureeMinutes, minutesEntamees, serviceDay } from "@/lib/haccp/service-time";
import { addDaysIso } from "@/lib/reports/period";
import { lirePeriode, periodeImpossible, periodeTexte } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";
import { sansSite } from "@/lib/ialtair/registres-suite";
import type { IntentionId } from "@/lib/ialtair/intentions";
import { DUREE_FROID, lotCherche, produitEtiquete, registreDemande, type Registre } from "@/lib/ialtair/registres";
import { nommeDansRegistre } from "@/lib/ialtair/registres-nommes";
import { registrePasse } from "@/lib/ialtair/registres-passes";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { listCorrectiveActions, openGaps } from "@/lib/services/haccp/haccp-corrective";
import { dureesDesEcarts } from "@/lib/services/haccp/haccp-pannes-sonde";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { receptionProblemText } from "@/lib/services/haccp/haccp-livraisons";
import { badProductsRefused } from "@/lib/services/haccp/reception-haccp";
import { listReceptionControls, receptionLinesFor } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { openedProductsLater, openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import { datesLimites, joursDeDlc, pertes } from "@/lib/services/steering/ialtair-achats";
import { avecSite, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import { LUES_MAX, lignesDe, lus, nonLus, importees } from "@/lib/services/steering/ialtair-registres-commun";
import { relire } from "@/lib/services/steering/ialtair-registres-passes";
import * as controle from "@/lib/services/steering/ialtair-registres-controle";
import { groupe } from "@/lib/services/steering/ialtair-registres-groupe";
import * as equipe from "@/lib/services/steering/ialtair-registres-equipe";
import * as nommes from "@/lib/services/steering/ialtair-registres-nommes";
import * as suivis from "@/lib/services/steering/ialtair-registres-suivis";
import type { Cloture, Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc, sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { huiles, temperatures } from "@/lib/services/steering/ialtair-hygiene";
import { haccp, haccpBilan, haccpOublis } from "@/lib/services/steering/ialtair-terrain-haccp";
import { livraisons } from "@/lib/services/steering/ialtair-terrain-achats";

const jour = (iso: string) => iso.split("-").reverse().join("/");
const quand = (at: Date) => `${frDate(at)} ${fmtTime(at)}`;
/** Lignes d'écarts lues au plus sur une période. */
const ECARTS_LUS = 5000;
/** Pour compter par mois ou par origine : au-delà, la réponse dit « au moins ». */
const ECARTS_COMPTES = 5000;
const nomDuMois = (mois: string) =>
  new Date(`${mois}-01T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });

/** « Les écarts sur les frigos » : les origines que ce mot désigne (C01-435). */
const ORIGINES: readonly [RegExp, readonly CorrectiveSource[]][] = [
  [
    /(?<= |^)(?:frigos?|congelateurs?|chambres? froides?|temperatures?|releves?)(?= |$)/,
    ["sonde_hors_plage", "releve_hors_plage", "releves_manquants", "temperature_produit"],
  ],
  [/(?<= |^)sondes?(?= |$)/, ["sonde_hors_plage", "sonde_muette"]],
  [/(?<= |^)(?:huiles?|friture|friteuses?)(?= |$)/, ["huile"]],
  [/(?<= |^)nettoyages?(?= |$)/, ["nettoyage_manquant"]],
  [/(?<= |^)(?:receptions?|livraisons?)(?= |$)/, ["reception"]],
  [/(?<= |^)nuisibles?(?= |$)/, ["nuisibles"]],
  [/(?<= |^)refroidissements?(?= |$)/, ["refroidissement"]],
  [/(?<= |^)thermometres?(?= |$)/, ["thermometre"]],
  [/(?<= |^)labo\w*(?= |$)/, ["laboratoire"]],
  [/(?<= |^)rappels?(?= |$)/, ["rappel_fournisseur", "rappel_produit"]],
  [/(?<= |^)(?:checklists?|listes? de controle)(?= |$)/, ["liste_controle"]],
];
const venu = (d: Demande) => {
  const dites = ORIGINES.find(([re]) => re.test(d.texte))?.[1] as readonly string[] | undefined;
  return (source: string) => !dites || dites.includes(source);
};
/** « Depuis plus d'un mois » : le dernier jour où l'écart a pu être constaté. */
function constateAvant(d: Demande): string | null {
  const lu = /depuis plus (?:de |d )(une?|deux|trois|\d{1,3}) (jour|semaine|mois)/.exec(d.texte);
  if (!lu) return null;
  const n = { un: 1, une: 1, deux: 2, trois: 3 }[lu[1]!] ?? Number(lu[1]);
  return addDaysIso(d.today, -n * (lu[2] === "mois" ? 30 : lu[2] === "semaine" ? 7 : 1));
}

/** « Les non-conformités de novembre » : tout ce qui a été noté ces jours-là, clos ou non (CA15-192). */
async function ecartsNotes(d: Demande, p: { from: string; to: string }): Promise<Bloc> {
  const lignes = await listCorrectiveActions(
    d.ctx,
    lus(d).map((s) => s.id),
    { status: "toutes", period: p, limit: ECARTS_LUS },
  );
  // Le registre rend aussi les écarts d'avant, encore ouverts au début de la période.
  const duRegistre = venu(d);
  // « Combien sont encore ouverts ? » après « les écarts de novembre » : ceux-là d'abord (C01-561).
  const restants = /(?<= |^)ouverts?(?= |$)/.test(d.texte);
  const xs = lignes
    .filter(({ action: a }) => serviceDay(a.detectedAt) >= p.from && duRegistre(a.source))
    .sort((a, b) => (restants ? Number(!!a.action.closedAt) - Number(!!b.action.closedAt) : 0));
  const ouverts = xs.filter(({ action: a }) => !a.closedAt).length;
  const plus = lignes.length === ECARTS_LUS ? "Au moins " : "";
  return blocChiffres("haccp", d, null, {
    titre: "Écarts notés",
    texte: xs.length
      ? `${plus}${pluriel(xs.length, "écart noté", "écarts notés")} : ${periodeTexte(p)}. ${ouverts ? `${pluriel(ouverts, "reste", "restent")} à traiter.` : "Tous sont clos."}`
      : `Aucun écart ${ORIGINES.some(([re]) => re.test(d.texte)) ? "de ce type " : ""}n'est noté : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › actions correctives"],
    ...lignesDe(
      xs.map(({ action: a, establishmentName }) => [
        avecSite(d, establishmentName, a.title),
        correctiveSourceLabel(a.source),
        frDate(a.detectedAt),
        a.closedAt ? "Clos" : "À traiter",
      ]),
      ["Écart", "Origine", "Constaté le", "État"],
      "écarts",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/actions-correctives", "Voir les écarts")],
  });
}

/** « Les écarts les plus fréquents », « combien d'écarts par mois » : comptés par origine sur 90 jours, ou par mois sur 6 mois (C01-454). */
async function ecartsComptes(d: Demande, parMois: boolean): Promise<Bloc> {
  const debut = new Date(`${d.today.slice(0, 7)}-01T12:00:00Z`);
  debut.setUTCMonth(debut.getUTCMonth() - 5);
  // « Les écarts les plus fréquents cette année » : la période dite, sinon les 90 derniers jours (C01-632).
  const dite = parMois ? null : d.periode?.entiere;
  const p = dite
    ? { from: dite.from, to: dite.to < d.today ? dite.to : d.today }
    : { from: parMois ? debut.toISOString().slice(0, 10) : addDaysIso(d.today, -89), to: d.today };
  const lignes = await listCorrectiveActions(
    d.ctx,
    lus(d).map((s) => s.id),
    { status: "toutes", period: p, limit: ECARTS_COMPTES },
  );
  const xs = lignes.filter(({ action: a }) => {
    const le = serviceDay(a.detectedAt);
    return le >= p.from && le <= p.to;
  });
  const par = new Map<string, number>();
  if (parMois)
    for (let i = 0; i < 6; i++) {
      const m = new Date(debut);
      m.setUTCMonth(m.getUTCMonth() + i);
      par.set(m.toISOString().slice(0, 7), 0);
    }
  for (const { action: a } of xs) {
    const cle = parMois ? serviceDay(a.detectedAt).slice(0, 7) : correctiveSourceLabel(a.source);
    par.set(cle, (par.get(cle) ?? 0) + 1);
  }
  const rangs = [...par].sort((a, b) => (parMois ? b[0].localeCompare(a[0]) : b[1] - a[1]));
  const partiel = lignes.length === ECARTS_COMPTES;
  return blocChiffres("haccp", d, null, {
    titre: parMois ? "Écarts par mois" : "Écarts les plus fréquents",
    texte: !xs.length
      ? `Aucun écart n'est noté : ${periodeTexte(p)}.`
      : `${partiel ? "Au moins " : ""}${pluriel(xs.length, "écart noté", "écarts notés")} : ${periodeTexte(p)}.${parMois ? "" : ` Le plus fréquent : ${rangs[0]![0]} (${rangs[0]![1]}).`}`,
    chiffres: [],
    certitude: partiel ? "partielle" : "sure",
    sources: ["HACCP › actions correctives"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: [parMois ? "Mois" : "Origine", "Écarts"],
            nombres: [1],
            lignes: rangs.map(([cle, n]) => [parMois ? nomDuMois(cle) : cle, String(n)]),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/actions-correctives", "Voir les écarts")],
  });
}

/** « Combien d'écarts sont ouverts ? » : les actions correctives pas encore closes, et non les anomalies de ventes. */
async function ecarts(d: Demande): Promise<Bloc> {
  const sites = lus(d);
  const avant = constateAvant(d);
  if (d.periode && !avant) return ecartsNotes(d, d.periode.entiere);
  const duRegistre = venu(d);
  const tous = await openGaps(
    d.ctx,
    sites.map((s) => s.id),
  );
  const xs = tous.filter((x) => duRegistre(x.source) && (!avant || serviceDay(x.detectedAt) < avant));
  const aValider = xs.filter((x) => x.proposed).length;
  const ancien = xs.at(-1);
  return blocChiffres("haccp", d, null, {
    titre: "Écarts à traiter",
    texte: xs.length
      ? `${pluriel(xs.length, "écart est encore ouvert", "écarts sont encore ouverts")}${aValider ? `, dont ${aValider} à valider par un responsable` : ""}. Le plus ancien date du ${frDate(ancien!.detectedAt)}.`
      : tous.length
        ? `Aucun écart de ce type n'est ouvert, sur ${tous.length} en tout.`
        : "Aucun écart n'est ouvert : toutes les actions correctives sont closes.",
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › actions correctives"],
    ...lignesDe(
      xs.map((x) => [
        avecSite(d, sites.find((s) => s.id === x.establishmentId)!.name, x.title),
        correctiveSourceLabel(x.source),
        frDate(x.detectedAt),
        x.proposed ? "À valider" : "À traiter",
      ]),
      ["Écart", "Origine", "Constaté le", "État"],
      "écarts",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/actions-correctives", "Voir les écarts")],
  });
}

/** « Le dernier écart, c'était quoi ? » : le plus récent, clos ou non ; « des malades signalés ? » : les seules suspicions (C01-427). */
async function ecartsRecents(d: Demande, quoi: "dernier" | "malades"): Promise<Bloc> {
  const p = d.periode?.entiere ?? { from: addDaysIso(d.today, -90), to: d.today };
  const xs = (
    await listCorrectiveActions(
      d.ctx,
      lus(d).map((s) => s.id),
      { status: "toutes", period: p, limit: ECARTS_LUS },
    )
  )
    .filter(({ action: a }) => quoi === "dernier" || a.source === "tiac")
    .sort((a, b) => b.action.detectedAt.getTime() - a.action.detectedAt.getTime());
  const x = xs[0];
  const vus = quoi === "dernier" ? xs.slice(0, 1) : xs;
  const ouverts = xs.filter(({ action: a }) => !a.closedAt).length;
  return blocChiffres("haccp", d, null, {
    titre: quoi === "dernier" ? "Dernier écart noté" : "Clients malades signalés",
    texte: !x
      ? `${quoi === "dernier" ? "Aucun écart n'est noté" : "Aucune suspicion d'intoxication n'est notée dans HACCP"} : ${periodeTexte(p)}.`
      : quoi === "dernier"
        ? `${avecSite(d, x.establishmentName, x.action.title)}, constaté le ${quand(x.action.detectedAt)}. ${x.action.closedAt ? `Clos le ${frDate(x.action.closedAt)}.` : "Il reste à traiter."}`
        : `${pluriel(xs.length, "suspicion notée", "suspicions notées")} : ${periodeTexte(p)}. ${ouverts ? `${pluriel(ouverts, "reste", "restent")} à traiter.` : "Toutes sont closes."}`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › actions correctives"],
    ...lignesDe(
      vus.map(({ action: a, establishmentName }) => [
        avecSite(d, establishmentName, a.title),
        correctiveSourceLabel(a.source),
        frDate(a.detectedAt),
        a.closedAt ? "Clos" : "À traiter",
      ]),
      ["Écart", "Origine", "Constaté le", "État"],
      "écarts",
    ),
    aSavoir: [
      ...(quoi === "malades" ? ["Un arrêt maladie d'un salarié est dans les absences, pas ici."] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/actions-correctives", "Voir les écarts")],
  });
}

/** « Combien de temps le frigo est resté trop chaud ? » : la même phrase que sur l'écart et dans le dossier (C01-484). */
async function dureesFroid(d: Demande): Promise<Bloc> {
  const p = d.periode?.entiere ?? { from: addDaysIso(d.today, -30), to: d.today };
  // « Le frigo » vaut pour tous ; « le frigo du bar », « la vitrine » pour ceux qui portent ce nom.
  const nom = DUREE_FROID.exec(d.texte)
    ?.slice(1)
    .find(Boolean)
    ?.replace(/^(?:frigos?|appareils?)(?= |$)/, "")
    .replace(/^ ?(?:de la|de l|du|des|de)(?= )/, "")
    .trim();
  const lignes = (
    await listCorrectiveActions(
      d.ctx,
      lus(d).map((s) => s.id),
      { status: "toutes", period: p, limit: ECARTS_LUS },
    )
  )
    .filter(
      ({ action: a }) =>
        (a.source === "sonde_hors_plage" || a.source === "releve_hors_plage") && (!nom || correspond(a.title, nom)),
    )
    .sort((a, b) => b.action.detectedAt.getTime() - a.action.detectedAt.getTime());
  const durees = await dureesDesEcarts(
    d.ctx,
    lignes.map(({ action: a }) => a),
  );
  const xs = lignes.filter(({ action: a }) => durees.has(a.id));
  const x = xs[0];
  return blocChiffres("haccp", d, null, {
    titre: "Durée hors plage",
    texte: x
      ? `${avecSite(d, x.establishmentName, x.action.title)}. ${durees.get(x.action.id)}${xs.length > 1 ? ` ${xs.length} écarts de température au total : ${periodeTexte(p)}.` : ""}`
      : `Aucun écart de température n'est noté${nom ? ` pour « ${nom} »` : ""} : ${periodeTexte(p)}. Si un appareil est trop chaud, relevez-le maintenant.`,
    chiffres: [],
    certitude: x ? "sure" : "absente",
    sources: ["HACCP › actions correctives", "HACCP › températures"],
    ...lignesDe(
      xs.map(({ action: a, establishmentName }) => [
        avecSite(d, establishmentName, a.title),
        quand(a.detectedAt),
        durees.get(a.id)!,
      ]),
      ["Écart", "Constaté le", "Durée"],
      "écarts",
    ),
    aSavoir: [
      ...(x ? ["Sans certitude sur la durée, ne servez pas un produit fragile : jetez-le."] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/actions-correctives", "Voir les écarts")],
  });
}

/** « Les écarts clos cette semaine » : à la date de clôture, sur 30 jours sans date écrite (C01-412). */
async function ecartsClos(d: Demande): Promise<Bloc> {
  const p = d.periode?.entiere ?? { from: addDaysIso(d.today, -30), to: d.today };
  const lignes = await listCorrectiveActions(
    d.ctx,
    lus(d).map((s) => s.id),
    { status: "closes", limit: ECARTS_LUS },
  );
  const xs = lignes.filter(({ action: a }) => {
    const le = serviceDay(a.closedAt!);
    return le >= p.from && le <= p.to;
  });
  // La liste s'arrête aux clôtures les plus récentes : au-delà, le nombre est un minimum.
  // « Combien de temps pour fermer un écart ? » : du constat à la clôture, en moyenne.
  const minutes = xs.reduce((n, { action: a }) => n + minutesEntamees(a.detectedAt, a.closedAt!), 0);
  const moyenne =
    xs.length && /(?<= |^)combien de temps(?= |$)/.test(d.texte)
      ? ` En moyenne, ${dureeMinutes(Math.round(minutes / xs.length))} entre le constat et la clôture.`
      : "";
  const plus = lignes.length === ECARTS_LUS && serviceDay(lignes.at(-1)!.action.closedAt!) >= p.from ? "Au moins " : "";
  return blocChiffres("haccp", d, null, {
    titre: "Écarts clos",
    texte: xs.length
      ? `${plus}${pluriel(xs.length, "écart clos", "écarts clos")} : ${periodeTexte(p)}.${moyenne}`
      : `Aucun écart n'a été clos : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › actions correctives"],
    ...lignesDe(
      xs.map(({ action: a, establishmentName }) => [
        avecSite(d, establishmentName, a.title),
        correctiveSourceLabel(a.source),
        frDate(a.detectedAt),
        frDate(a.closedAt!),
      ]),
      ["Écart", "Origine", "Constaté le", "Clos le"],
      "écarts",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/actions-correctives", "Voir les écarts")],
  });
}

/** « Quels produits périment aujourd'hui ? » : les entamés, préparations et décongelés étiquetés. */
async function entames(d: Demande): Promise<Bloc> {
  const xs = (
    await Promise.all(lus(d).map(async (s) => (await openedProductsWatch(d.ctx, s.id, d.now)).map((x) => ({ s, x }))))
  ).flat();
  const n = (etat: string) => xs.filter(({ x }) => x.status === etat).length;
  // « Cette semaine » : la surveillance s'arrête à demain, les jours suivants sont lus à part (C01-430).
  // « Avant le 5 janvier », « en janvier » : une date à venir, et non celle de l'an dernier (C01-618).
  const fin = (joursDeDlc(d.texte, d.today) ?? d.periode?.entiere)?.to;
  const ensuite =
    fin && fin > addDaysIso(d.today, 1)
      ? (
          await Promise.all(
            lus(d).map(async (s) => (await openedProductsLater(d.ctx, s.id, fin, d.now)).map((x) => ({ s, x }))),
          )
        )
          .flat()
          // Déjà donnés plus haut : ceux d'une fermeture qui approche.
          .filter(({ x }) => !xs.some((y) => y.x.id === x.id))
      : [];
  const veille = /(?<= |^)(?<!apres )demain(?= |$)/.test(d.texte);
  const [depasses, ceJour, demain, fermeture] = [n("depassee"), n("aujourdhui"), n("demain"), n("fermeture")];
  const parts = [
    ...(depasses ? [`${pluriel(depasses, "produit")} à jeter, date dépassée`] : []),
    ...(ceJour ? [`${pluriel(ceJour, "produit")} à utiliser aujourd'hui au plus tard`] : []),
    ...(demain ? [`${pluriel(demain, "produit")} pour demain`] : veille && xs.length ? ["aucun pour demain"] : []),
    ...(fermeture ? [`${pluriel(fermeture, "produit")} pendant la fermeture`] : []),
    ...(ensuite.length
      ? [`${pluriel(ensuite.length, "produit")} de plus jusqu'au ${jour(fin!)}`]
      : // « Et après-demain ? » : dire aussi qu'il n'y a rien, au lieu de ne donner que les produits dépassés (C01-580).
        xs.length && fin && fin > addDaysIso(d.today, 1)
        ? [`aucun autre d'ici le ${jour(fin)}`]
        : []),
  ];
  return blocChiffres("haccp", d, null, {
    titre: "Produits entamés et préparations",
    texte: parts.length
      ? `${parts.join(" ; ")}.`
      : `Aucun produit entamé ni préparation étiquetée n'arrive à sa date limite d'ici ${fin && fin > addDaysIso(d.today, 1) ? `le ${jour(fin)}` : "demain"}.`,
    chiffres: [],
    certitude: "partielle",
    sources: ["HACCP › étiquettes et traçabilité"],
    ...lignesDe(
      [
        ...xs.map(({ s, x }) => [
          avecSite(d, s.name, x.productionName ?? x.productLabel),
          jour(x.dlc),
          { depassee: "À jeter", aujourdhui: "Dernier jour", demain: "Demain", fermeture: "Pendant la fermeture" }[
            x.status
          ],
        ]),
        ...ensuite.map(({ s, x }) => [
          avecSite(d, s.name, x.productionName ?? x.productLabel),
          jour(x.dlc),
          "Plus tard",
        ]),
      ],
      ["Produit", "Date limite", "État"],
      "produits",
    ),
    aSavoir: ["Seuls les produits étiquetés avec une date limite sont vus.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/tracabilite", "Voir la traçabilité")],
  });
}

/** « Quels refroidissements sont en cours ? », ou ceux d'une date. */
async function refroidissements(d: Demande): Promise<Bloc> {
  // « Lesquels ont été ratés ? » : les non conformes des 30 derniers jours, quand aucune date n'est écrite.
  const rates = /(?<= |^)(?:ratee?s?|loupee?s?|non conformes?|pas conformes?|hors delai|depassee?s?)(?= |$)/.test(
    d.texte,
  );
  const p = d.periode ?? (rates ? lirePeriode("30 derniers jours", d.today) : null);
  const xs = (
    await listCoolings(
      d.ctx,
      lus(d).map((s) => s.id),
      p ? { from: p.entiere.from, to: rates && !d.periode ? d.today : p.entiere.to } : { from: d.today, to: d.today },
      p ? { limit: LUES_MAX } : { inProgressOnly: true },
    )
  ).filter((x) => !x.row.cancelledAt && (!rates || x.row.conform === false));
  const enCours = xs.filter((x) => x.row.status === "en_cours").length;
  const mauvais = xs.filter((x) => x.row.conform === false).length;
  return blocChiffres("haccp", d, p, {
    titre: p ? "Refroidissements" : "Refroidissements en cours",
    texte: !xs.length
      ? p
        ? `Aucun refroidissement ${rates ? "non conforme " : ""}n'est noté ${rates && !d.periode ? "depuis 30 jours" : "sur cette période"}.`
        : "Aucun refroidissement n'est en cours."
      : p
        ? `${pluriel(xs.length, "refroidissement noté", "refroidissements notés")}${mauvais ? `, dont ${mauvais} non ${mauvais > 1 ? "conformes" : "conforme"}` : ""}${enCours ? `, ${enCours} encore en cours` : ""}.`
        : `${pluriel(xs.length, "refroidissement est en cours", "refroidissements sont en cours")}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › refroidissements"],
    ...lignesDe(
      xs.map((x) => [
        avecSite(d, x.establishmentName, x.row.productLabel),
        quand(x.row.startAt),
        x.row.status === "en_cours" ? "En cours" : x.row.conform ? "Conforme" : "Non conforme",
      ]),
      ["Produit", "Début", "État"],
      "refroidissements",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/refroidissement", "Voir les refroidissements")],
  });
}

/** Ces mots suivent « refusée » sans nommer un fournisseur. */
const PAS_UN_FOURNISSEUR =
  /^(?:(?:et|ou|a|au|aux|en|par|pour|sur|dans|avec|cause|depuis|moi|nous|on|j|y|il|ce|cette|la|le|les|temperatures?|livraisons?|receptions?|produits?|semaine|mois|jours?|matin|midi|soir|recemment|dernierement|recent\w*|dernier\w*) ?)+/;

/** « Quelles livraisons ont été refusées ? » : les réceptions refusées ou non conformes, sur 30 jours sans date écrite. */
async function refusees(d: Demande): Promise<Bloc> {
  // « 30 derniers jours » s'arrête hier : la livraison refusée ce matin compte aussi.
  const p = d.periode?.entiere ?? { from: addDaysIso(d.today, -30), to: d.today };
  const notees = (
    await listReceptionControls(
      d.ctx,
      lus(d).map((s) => s.id),
      p,
      undefined,
      LUES_MAX,
    )
  ).filter((x) => !x.control.cancelledAt);
  // « Les livraisons refusées de Marée » donnait celles de tous les fournisseurs, sans le dire (C01-467).
  const cite = /(?<= )(?:refusee?s?|conformes?|refus|chez) (?:de chez |chez |de la |de l |du |des |de |d )?([a-z].*)$/
    .exec(d.texte)?.[1]
    ?.replace(
      / (?:hier|avant hier|aujourd hui|ce matin|cette semaine|ce mois(?: ci)?|la semaine derniere|le mois dernier)$/,
      "",
    );
  const nom = cite && !PAS_UN_FOURNISSEUR.test(cite) && !lirePeriode(cite, d.today) ? cite : null;
  const duNom = nom ? notees.filter((x) => correspond(x.control.supplierName, nom)) : [];
  const toutes = duNom.length ? duNom : notees;
  const dabord =
    !nom || !notees.length
      ? ""
      : duNom.length
        ? `${duNom[0]!.control.supplierName} : `
        : `Aucune réception de « ${nom} » n'est notée. Tous fournisseurs confondus : `;
  const xs = toutes.filter((x) => x.control.decision === "refuse" || !x.control.conform);
  const refus = xs.filter((x) => x.control.decision === "refuse").length;
  const detail = new Map((await receptionLinesFor(xs)).map((x) => [x.control.id, x.lines]));
  const enPartie = xs.filter(
    (x) => x.control.decision !== "refuse" && badProductsRefused(detail.get(x.control.id) ?? []),
  );
  const acceptees = xs.length - refus - enPartie.length;
  // « Quel fournisseur a le plus de refus ? » donnait les achats (C01-427).
  const parFournisseur = new Map<string, number>();
  const comptes =
    refus && /(?<= |^)refus(?= |$)/.test(d.texte) ? xs.filter((x) => x.control.decision === "refuse") : xs;
  for (const x of comptes)
    parFournisseur.set(x.control.supplierName, (parFournisseur.get(x.control.supplierName) ?? 0) + 1);
  const plus = Math.max(0, ...parFournisseur.values());
  const pires = [...parFournisseur].filter(([, n]) => n === plus).map(([f]) => f);
  const classement =
    plus && !duNom.length && /(?<= |^)(?:le plus|fournisseurs?|qui)(?= |$)/.test(d.texte)
      ? ` Le plus souvent : ${pires.slice(0, 3).join(", ")}${pires.length > 3 ? ` et ${pluriel(pires.length - 3, "autre")}` : ""} (${plus} fois).`
      : "";
  return blocChiffres("haccp", d, null, {
    titre: "Livraisons refusées",
    texte: !toutes.length
      ? `Aucune réception n'est notée dans HACCP : ${periodeTexte(p)}.`
      : !xs.length
        ? `${dabord}${dabord ? "aucune" : "Aucune"} livraison refusée ni non conforme sur ${pluriel(toutes.length, "réception notée", "réceptions notées")} : ${periodeTexte(p)}.`
        : `${dabord}${refus ? pluriel(refus, "livraison refusée", "livraisons refusées") : `${dabord ? "aucune" : "Aucune"} livraison refusée`}${enPartie.length ? `, ${pluriel(enPartie.length, "autre avec un produit refusé", "autres avec un produit refusé")}` : ""}${acceptees ? `, ${pluriel(acceptees, "autre acceptée malgré un problème", "autres acceptées malgré un problème")}` : ""} : ${periodeTexte(p)}.${classement}`,
    chiffres: [],
    certitude: toutes.length ? "sure" : "absente",
    sources: ["HACCP › réceptions"],
    ...lignesDe(
      xs.map(({ control: c, establishmentName }) => [
        avecSite(d, establishmentName, c.supplierName),
        frDate(c.receivedAt),
        receptionProblemText(c, detail.get(c.id) ?? []) ?? "Donnée manquante",
        c.decision === "refuse"
          ? "Refusée"
          : enPartie.some((x) => x.control.id === c.id)
            ? "Produit refusé"
            : "Acceptée",
      ]),
      ["Fournisseur", "Reçue le", "Problème", "Décision"],
      "livraisons",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/receptions", "Voir les réceptions")],
  });
}

/** « Le nettoyage est-il fait ? » : ce qui reste à faire maintenant dans le plan. */
async function nettoyage(d: Demande): Promise<Bloc> {
  const plans = await Promise.all(
    lus(d).map(async (s) => {
      const [zones, jourLu] = await Promise.all([
        cleaningPlan(d.ctx, s.id, { now: d.now }),
        haccpNow(d.ctx, s.id, d.now),
      ]);
      return { s, zones, ouvert: jourLu.open };
    }),
  );
  // Un jour de fermeture, le plan attend toujours ses passages, mais rien n'est à faire (CA15-192).
  const fermes = plans.filter((x) => !x.ouvert).length;
  const plansOuverts = plans.filter((x) => x.ouvert);
  const sansPlan = plans.every(({ zones }) => !zones.some((z) => z.tasks.some((t) => !t.archivedAt)));
  const tous = plansOuverts.flatMap(({ s, zones }) =>
    zones.flatMap((z) => z.tasks.filter((t) => !t.archivedAt).map((t) => ({ s, zone: z.zone.name, t }))),
  );
  const restent = tous.filter((x) => x.t.due).sort((a, b) => Number(b.t.late) - Number(a.t.late));
  const retard = restent.filter((x) => x.t.late).length;
  // Le total du jour, comme sur l'accueil : un nettoyage du mois déjà fait n'est pas « fait aujourd'hui ».
  const jour = serviceDay(d.now);
  const duJour = tous.filter((x) => x.t.due || (x.t.lastDoneAt && serviceDay(x.t.lastDoneAt) === jour)).length;
  return blocChiffres("haccp", d, null, {
    titre: "Nettoyage",
    texte: sansPlan
      ? "Aucun plan de nettoyage n'est créé dans ALTAIR."
      : !plansOuverts.length
        ? "Établissement fermé aujourd'hui : aucun nettoyage n'est à faire."
        : !tous.length
          ? "Aucun plan de nettoyage n'est créé pour vos restaurants ouverts aujourd'hui."
          : restent.length
            ? `Pas encore : ${pluriel(restent.length, "nettoyage reste", "nettoyages restent")} à faire sur ${duJour}${retard ? `, dont ${retard} en retard` : ""}.`
            : "Oui, tous les nettoyages à faire à cette heure sont notés.",
    chiffres: [],
    certitude: sansPlan ? "absente" : "sure",
    sources: ["HACCP › plan de nettoyage"],
    ...lignesDe(
      restent.map(({ s, zone, t }) => [
        avecSite(d, s.name, t.name),
        zone,
        t.lastDoneAt ? quand(t.lastDoneAt) : "Jamais noté",
        t.late ? "En retard" : "À faire",
      ]),
      ["Poste", "Zone", "Dernier nettoyage", "État"],
      "postes",
    ),
    aSavoir: [
      "Je lis ce qui a été noté dans HACCP. Un nettoyage fait sans être noté n'y est pas.",
      ...(fermes && plansOuverts.length
        ? [
            `${pluriel(fermes, "restaurant fermé", "restaurants fermés")} aujourd'hui, non compté${fermes > 1 ? "s" : ""}.`,
          ]
        : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/nettoyage", "Voir le nettoyage")],
  });
}

const ALERTES =
  /^(?:est ce qu )?(?:il )?(?:y a t il |y a |on a )(?:des |une? )?(?:alertes?|ecarts?|problemes?|anomalies?)(?: haccp| hygiene| en cuisine| aujourd hui)?$/;

const QUI = "Le nom de la personne est dans l'historique, pas ici.";

/** Un registre relu sur des dates ou pour un nom ; un lot, une personne ou un contrat ont leur propre lecture. */
function passeDit(dit: string, numero: string | null, nom: ReturnType<typeof nommeDansRegistre>) {
  const ailleurs = numero || nom?.quoi === "formation" || nom?.quoi === "signature" || nom?.quoi === "contrat";
  return ailleurs ? null : registrePasse(dit);
}

/** Le registre de l'historique importé qui répond à la même question ; les relevés le disent déjà eux-mêmes. */
const IMPORTE: Partial<Record<Registre | "nettoyages", ImportKind>> = {
  receptions: "receptions",
  refusees: "receptions",
  nettoyes: "nettoyage",
  nettoyages: "nettoyage",
  listes: "checklists",
  huiles: "huiles",
  plats: "produit",
  traces: "tracabilite",
};

async function avecImport(d: Demande, registre: Registre | null, passe: string | undefined, blocs: Bloc[]) {
  const kind = IMPORTE[(passe ?? registre) as keyof typeof IMPORTE];
  if (!kind || !d.periode) return blocs;
  const [premier, ...suite] = blocs;
  const dits = await importees(d, kind, d.periode.entiere);
  return [{ ...premier!, aSavoir: [...dits, ...(premier!.aSavoir ?? [])] }, ...suite];
}

/** Ces registres ne contiennent que du passé : rien n'y est noté pour la semaine prochaine. */
const DEJA_FAITS: ReadonlySet<Registre> = new Set<Registre>([
  "ecarts",
  "clos",
  "refusees",
  "nettoyes",
  "etiquettes",
  "traces",
  "releves",
  "refroidissements",
  "thermometres",
  "huiles",
  "plats",
]);
/** « Les écarts du 31 novembre » répondait pour le 31 octobre, « les relevés de la semaine prochaine » par ceux du jour (C01-562). */
function dateRefusee(dit: string, registre: Registre | null, jourHaccp: string): Bloc | null {
  const impossible = periodeImpossible(dit, jourHaccp);
  if (impossible) return bloc({ sujet: "incompris", titre: "Date à vérifier", texte: impossible });
  const p = registre && DEJA_FAITS.has(registre) ? lirePeriode(dit, jourHaccp)?.entiere : null;
  if (!p || p.from <= jourHaccp) return null;
  return bloc({
    sujet: "haccp",
    titre: "Période à venir",
    texte: `Rien n'est encore noté : ${periodeTexte(p)}. Ce registre se remplit au fur et à mesure des contrôles.`,
  });
}

/** Une seule fiche demandée : un relevé passé, un lot, une chose nommée ou un produit étiqueté. */
async function ficheDemandee(
  d: Demande,
  q: {
    passe: ReturnType<typeof passeDit>;
    numero: ReturnType<typeof lotCherche>;
    nom: ReturnType<typeof nommeDansRegistre>;
    article: ReturnType<typeof produitEtiquete>;
  },
): Promise<Bloc | null> {
  if (q.passe) return relire(d, q.passe);
  if (q.numero) return controle.lot(d, q.numero);
  const nommee = q.nom ? await nommes.nomme(d, q.nom) : null;
  return nommee ?? (q.article ? suivis.produit(d, q.article.nom, q.article.quoi) : null);
}

/** Une question sur un registre HACCP, ou `null` : elle suit alors son chemin habituel. */
export async function repondreRegistres(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, site, tousSites, today, now } = e;
  // « Les écarts du mois à Café Démo » : l'établissement est déjà lu, la suite se lit sans lui (C01-448).
  const dit = site.id
    ? sansSite(
        e.ditBrut,
        tousSites.map((s) => normaliser(s.name)),
      )
    : e.ditBrut;
  // « Où est le lot L-T33 ? » demande le lot lui-même, pas le chemin de la page.
  const numero = lotCherche(e.brut, e.ditBrut);
  if (l.ordre || (l.ouComment && !numero)) return null;
  if (sujetPermis(ctx, vue.view, "haccp") !== "oui") return null;
  const ferme = (id: IntentionId) => sujetPermis(ctx, vue.view, id) !== "oui";
  // Un cuisinier n'a ni les achats ni les chiffres : « les réceptions », « des alertes ? » lisent alors le HACCP (tour 135).
  const nom = numero ? null : nommeDansRegistre(dit);
  // Une question sur quelqu'un ne lit ici que sa formation et sa signature.
  const personne = nom?.quoi === "formation" || nom?.quoi === "signature";
  if (e.personnes?.cites.length && !personne) return null;
  const registre = registreDemande(dit) ?? (ALERTES.test(dit) && ferme("anomalies") ? ("ecarts" as const) : null);
  const article = registre || numero ? null : produitEtiquete(dit);
  const passe = passeDit(dit, numero, nom);
  if (!registre && !article && !numero && !nom && !passe) return null;
  const sites = site.id ? tousSites.filter((s) => s.id === site.id) : tousSites;
  if (!sites.length) return null;
  // « Les écarts du 31 novembre » : une date qui n'existe pas est dite, et non remplacée par une autre.
  const impossible = periodeImpossible(dit, today);
  if (impossible) return c.refuser(bloc({ sujet: "incompris", titre: "Date à vérifier", texte: impossible }), []);
  // Fermeture à 1 h du matin : « aujourd'hui » reste la journée HACCP commencée la veille, comme sur les pages (C01-393).
  const jourHaccp = serviceDay(now);
  const refus = numero ? null : dateRefusee(dit, registre, jourHaccp);
  if (refus) return c.refuser(refus, ["Que reste-t-il à faire en HACCP aujourd'hui ?"]);
  const d: Demande = {
    ctx,
    sites,
    ids: sites.map((s) => s.id),
    total: tousSites.length,
    today: jourHaccp,
    now,
    texte: dit,
    ecrit: dit,
    periode: lirePeriode(dit, jourHaccp),
    contre: null,
    packs: [],
    isDemo: vue.isDemo,
  };
  const REPONSES: Record<Registre, () => Promise<Bloc[]>> = {
    ecarts: async () => [
      /(?<= |^)dernier ecart(?= |$)/.test(d.texte)
        ? await ecartsRecents(d, "dernier")
        : /(?<= )(?:par|chaque) mois$/.test(d.texte)
          ? await ecartsComptes(d, true)
          : /(?<= )plus (?:frequent|courant|souvent)/.test(d.texte)
            ? await ecartsComptes(d, false)
            : await ecarts(d),
    ],
    malades: async () => [await ecartsRecents(d, "malades")],
    bilan: async () => {
      // « Mieux que le mois dernier ? » : les deux bilans, l'un après l'autre, sans conclure à leur place (C01-453).
      const compare = /(?<= )(?:mieux|pire|moins bien)(?= )/.test(d.texte);
      const semaine = /(?<= )semaine derniere(?= |$)/.test(d.texte);
      const quand = (dit: string) => lirePeriode(dit, jourHaccp)!;
      if (compare)
        return [
          await haccpBilan(d, quand(semaine ? "cette semaine" : "ce mois ci")),
          await haccpBilan(d, quand(semaine ? "la semaine derniere" : "le mois dernier")),
        ];
      const large = /(?<= |^)(?:taux|non conformes?|pas conformes?)(?= |$)/.test(d.texte);
      return [await haccpBilan(d, d.periode ?? quand(large ? "ce mois ci" : "cette semaine"))];
    },
    oublis: async () =>
      // Un lundi, « on a oublié des nettoyages cette semaine ? » : ceux d'aujourd'hui, encore à faire (C01-508).
      d.periode && d.periode.period.from >= jourHaccp && /(?<= )nettoyages?(?= |$)/.test(d.texte)
        ? [await nettoyage(d)]
        : [await haccpOublis(d, d.periode ?? lirePeriode("7 derniers jours", jourHaccp)!)],
    temoins: async () => [await suivis.temoins(d)],
    // Les pertes du stock en plus, pour qui peut les voir : les deux saisies ne se recouvrent pas toujours.
    sortis: async () => {
      const notes = await suivis.sortis(d);
      if (/(?<= |^)finie?s?(?= |$)/.test(d.texte) || sujetPermis(ctx, vue.view, "stock") !== "oui") return [notes];
      const perdus = await pertes({ ...d, today, periode: d.periode ?? lirePeriode("7 derniers jours", today) });
      return perdus.certitude === "absente" ? [notes] : [notes, perdus];
    },
    durees: async () => [await dureesFroid(d)],
    a_identifier: async () => [await suivis.aIdentifier(d)],
    huiles: async () => [await huiles(d)],
    clos: async () => [await ecartsClos(d)],
    a_relever: async () => [await haccp({ ...d, texte: "temperatures", ecrit: "temperatures", periode: null })],
    // Les dates du stock en plus, quand ce module suit des lots et que la personne peut le voir.
    entames: async () => {
      const stock = sujetPermis(ctx, vue.view, "stock") === "oui" ? await datesLimites({ ...d, today }) : null;
      const ouverts = await entames(d);
      if (!stock?.tableau) return [ouverts];
      return ouverts.tableau ? [ouverts, stock] : [stock];
    },
    refroidissements: async () => [await refroidissements(d)],
    refusees: async () => [await refusees(d)],
    nettoyage: async () => [await nettoyage(d)],
    nettoyes: async () => [await suivis.nettoyes(d)],
    receptions: async () => {
      const controlees = await suivis.receptions(d);
      if (ferme("livraisons")) return [controlees];
      // Les commandes réceptionnées en plus, pour qui les voit. Sans contrôle noté, la question reste aux Achats (C01-465).
      if (controlees.certitude === "absente")
        return /(?<= )(?:controle|note|verifie)e?s?(?= |$)|^qui a /.test(d.texte) ? [controlees] : [];
      const commandes = await livraisons({ ...d, today, texte: `livraisons recues ${d.texte}` });
      return commandes.tableau ? [controlees, commandes] : [controlees];
    },
    analyses: async () => [await suivis.analyses(d)],
    pret: async () => [await controle.pret(d)],
    pms: async () => [await controle.pms(d)],
    personnel: async () => [await equipe.personnel(d)],
    sondes: async () => [await equipe.sondes(d)],
    thermometres: async () => [await suivis.thermometres(d)],
    heures: async () => [await suivis.heures(d)],
    a_nettoyer: async () => [await suivis.aNettoyer(d)],
    listes: async () => [await suivis.listes(d)],
    decongelations: async () => [await suivis.decongelations(d)],
    plats: async () => [await suivis.plats(d)],
    etiquettes: async () => [await suivis.etiquettes(d)],
    traces: async () => [await suivis.traces(d)],
    // Un seul restaurant : rien à comparer, la question garde sa réponse habituelle.
    groupe: async () => {
      // « Et au Café Démo ? » : le même sujet, pour cette adresse seulement.
      if (site.id)
        return /(?<= |^)ecarts?(?= |$)/.test(d.texte)
          ? [await ecarts(d)]
          : /(?<= |^)(?:releves?|temperatures?)(?= |$)/.test(d.texte)
            ? REPONSES.a_relever()
            : REPONSES.pret();
      return tousSites.length > 1 ? [await groupe(d)] : [];
    },
    releves: async () => [
      await temperatures(
        /(?<= |^)le plus(?= |$)/.test(d.texte) ? d : { ...d, texte: "temperatures", ecrit: "temperatures" },
      ),
    ],
  };
  // « Qui a rempli la liste ? » : le registre est donné, et où lire le nom.
  const signe = (b: Bloc): Bloc =>
    /^qui a (?!pas )/.test(e.ditBrut) && !personne && registre !== "personnel" && nom?.quoi !== "origine"
      ? { ...b, aSavoir: [...new Set([...(b.aSavoir ?? []), QUI])] }
      : b;
  const fiche = await ficheDemandee(d, { passe, numero, nom, article });
  if (!fiche && (!registre || e.personnes?.cites.length)) return null;
  const blocs = fiche || !registre ? [fiche!] : await REPONSES[registre]();
  if (!blocs.length) return null;
  return c.fin(
    (await avecImport(d, registre, passe?.quoi, blocs)).map(signe),
    ["Que reste-t-il à faire en HACCP aujourd'hui ?"],
    {
      sujets: ["haccp"],
      periode: null,
      precision: null,
      question: e.ditBrut,
      etablissement: site.id,
    },
  );
}

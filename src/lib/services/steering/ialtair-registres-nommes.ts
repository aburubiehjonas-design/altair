/**
 * Suite des réponses d'IA.LTAIR sur les registres HACCP : un produit, un fournisseur, un poste, une personne ou un contrat nommé
 * dans la question. Chaque lecture rend `null` quand le nom n'est dans aucun registre. Lecture seule.
 */
import { formatPhone } from "@/lib/contact";
import { frDate, fmtTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { hygieneTrainingState } from "@/lib/haccp/personnel";
import {
  cleaningFrequencyLabel,
  formatTemperature,
  RECEPTION_GOODS,
  receptionCategoryLabel,
  type ReceptionCategory,
} from "@/lib/haccp/rules";
import { dureeMinutes, minutesEntamees } from "@/lib/haccp/service-time";
import { ALIMENT } from "@/lib/ialtair/constats";
import { periodeTexte } from "@/lib/ialtair/periode";
import { correspond } from "@/lib/ialtair/precision";
import type { Nomme } from "@/lib/ialtair/registres-nommes";
import type { Bloc } from "@/lib/ialtair/reponse";
import { accentuer, normaliser } from "@/lib/ialtair/texte";
import { addDaysIso } from "@/lib/reports/period";
import { listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { listReceptionControls, receptionLinesFor } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { listTraces } from "@/lib/services/haccp/haccp-trace-lecture";
import { labOverview } from "@/lib/services/haccp/lab-sampling";
import { pestOverview } from "@/lib/services/haccp/pest-control";
import { avecSite, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import { dernierNettoyage } from "@/lib/services/steering/ialtair-hygiene";
import { LUES_MAX, lignesDe, lus, nonLus } from "@/lib/services/steering/ialtair-registres-commun";
import { produit } from "@/lib/services/steering/ialtair-registres-suivis";
import { todayParis } from "@/lib/web/scope";

const jour = (iso: string) => iso.split("-").reverse().join("/");
const quand = (at: Date) => `${frDate(at)} ${fmtTime(at)}`;
const ids = (d: Demande) => lus(d).map((s) => s.id);
/** Durée relue sans date écrite, comme pour les étiquettes d'un produit. */
const JOURS = 90;
const relu = (d: Demande) => d.periode?.entiere ?? { from: addDaysIso(d.today, -JOURS), to: d.today };

/** Sans nom : le dernier de la cuisine (C01-477). « La blanquette a refroidi ? » : ses refroidissements, et non ceux de toute la cuisine (C01-414). */
async function refroidi(d: Demande, nom: string): Promise<Bloc | null> {
  const p = relu(d);
  const xs = (await listCoolings(d.ctx, ids(d), p, { limit: LUES_MAX })).filter(
    (x) => !x.row.cancelledAt && (nom ? correspond(x.row.productLabel, nom) : x.row.status !== "en_cours"),
  );
  const x = xs[0];
  if (!x) return null;
  const mis = (y: typeof x) =>
    y.row.endAt ? dureeMinutes(minutesEntamees(y.row.startAt, y.row.endAt)) : "Donnée manquante";
  const etat =
    x.row.status === "en_cours"
      ? `refroidissement encore en cours, commencé le ${quand(x.row.startAt)}`
      : `refroidissement ${x.row.conform ? "conforme" : "non conforme"}, commencé le ${quand(x.row.startAt)}${x.row.endAt ? `, terminé en ${mis(x)}` : ""}`;
  return blocChiffres("haccp", d, null, {
    titre: "Refroidissement",
    texte: `${avecSite(d, x.establishmentName, x.row.productLabel)} : ${etat}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › refroidissements"],
    ...lignesDe(
      xs.map((y) => [
        avecSite(d, y.establishmentName, y.row.productLabel),
        quand(y.row.startAt),
        y.row.status === "en_cours" ? "—" : mis(y),
        y.row.status === "en_cours" ? "En cours" : y.row.conform ? "Conforme" : "Non conforme",
      ]),
      ["Produit", "Début", "Durée", "État"],
      "refroidissements",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/refroidissement", "Voir les refroidissements")],
  });
}

/** « Quel fournisseur a livré la mozzarella ? » : les réceptions et les étiquettes qui nomment ce produit (C01-415). */
async function origine(d: Demande, nom: string): Promise<Bloc | null> {
  const p = relu(d);
  const [controles, traces] = await Promise.all([
    listReceptionControls(d.ctx, ids(d), p, undefined, LUES_MAX),
    listTraces(d.ctx, ids(d), p, { search: nom, limit: LUES_MAX }),
  ]);
  const recus = await receptionLinesFor(controles.filter((x) => !x.control.cancelledAt));
  const xs = [
    ...recus.flatMap((x) =>
      x.lines
        .filter((l) => correspond(l.label, nom))
        .map((l) => ({
          site: x.establishmentName,
          produit: l.label,
          fournisseur: x.control.supplierName,
          at: x.control.receivedAt,
          lot: l.lotNumber,
          ou: x.control.decision === "refuse" ? "Réception refusée" : "Réception",
        })),
    ),
    ...traces.flatMap((t) =>
      t.supplierName && !t.cancelledAt && correspond(t.productLabel, nom)
        ? [
            {
              site: t.establishmentName,
              produit: t.productLabel,
              fournisseur: t.supplierName,
              at: t.takenAt,
              lot: t.lotNumber,
              ou: "Étiquette",
            },
          ]
        : [],
    ),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const x = xs[0];
  // « D'où vient le poulet ? » sans aucune trace demandait « de quel produit voulez-vous le prix ? » (C01-438).
  if (!x && /^(?:d ou |quels? lots? )/.test(d.texte) && new RegExp(`(?<= |^)(?:${ALIMENT})(?= |$)`).test(nom))
    return blocChiffres("haccp", d, null, {
      titre: "Fournisseur de ce produit",
      texte: `Aucune réception ni étiquette ne nomme « ${nom} » : ${periodeTexte(p)}.`,
      chiffres: [],
      certitude: "absente",
      sources: ["HACCP › réceptions et traçabilité"],
      aSavoir: ["Un produit noté sous un autre nom n'est pas retrouvé.", ...nonLus(d)],
      liens: [lienSite(d, "/haccp/tracabilite", "Voir la traçabilité")],
    });
  if (!x) return null;
  const noms = [...new Set(xs.map((y) => y.fournisseur))];
  return blocChiffres("haccp", d, null, {
    titre: "Fournisseur de ce produit",
    texte: `${avecSite(d, x.site, x.produit)} : ${x.fournisseur}, ${x.ou === "Étiquette" ? "étiquette faite" : x.ou === "Réception" ? "réception notée" : "réception refusée"} le ${quand(x.at)}.${noms.length > 1 ? ` ${pluriel(noms.length, "fournisseur noté", "fournisseurs notés")} pour ce produit : ${noms.slice(0, 5).join(", ")}${noms.length > 5 ? "…" : ""}.` : ""}`,
    chiffres: [],
    certitude: "partielle",
    sources: ["HACCP › réceptions et traçabilité"],
    ...lignesDe(
      xs.map((y) => [avecSite(d, y.site, y.produit), y.fournisseur, quand(y.at), y.lot ?? "Donnée manquante", y.ou]),
      ["Produit", "Fournisseur", "Noté le", "Lot", "Où"],
      "traces",
    ),
    aSavoir: ["Je lis les réceptions et les étiquettes notées dans HACCP.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/tracabilite", "Voir la traçabilité")],
  });
}

/** « Poisson », « viande » : une famille de la réception, que le nom du produit n'écrit pas (« Saumon »). */
const FAMILLES: Partial<Record<string, readonly ReceptionCategory[]>> = {
  poisson: ["poisson"],
  // La viande hachée est de la viande : sans elle, « aucune réception de viande » était faux (C01-540).
  viande: ["viande", "viande_hachee"],
  "viande hachee": ["viande_hachee"],
  volaille: ["volaille"],
  laitier: ["laitier"],
  laitage: ["laitier"],
  "produits laitier": ["laitier"],
  surgele: ["surgele"],
  abat: ["abats"],
};

type Recue = {
  control: { id: string; supplierName: string; goods: string[] };
  lines: readonly { label: string; category: string }[];
};

/**
 * Le contrôle rapide note « Produits frais de la livraison », sans dire lesquels : une telle réception peut contenir ce qu'on
 * cherche. La compter et nommer ses fournisseurs, au lieu d'un « aucune » trop sûr (C01-540).
 */
function sansProduit(receptions: readonly Recue[], trouvees: readonly Recue[], cherche: string | null) {
  const vues = new Set(trouvees.map((x) => x.control.id));
  const globale = (l: Recue["lines"][number]) =>
    RECEPTION_GOODS.some((g) => g.category === l.category) && l.label === receptionCategoryLabel(l.category);
  // Une livraison d'épicerie seule n'a ni viande ni surgelé ; une livraison sans surgelé non plus.
  const possible = (goods: string[]) =>
    !cherche || !goods.length || goods.some((g) => g === "autres" || g === (cherche === "surgele" ? cherche : "frais"));
  const muettes = receptions.filter(
    (x) => !vues.has(x.control.id) && (!x.lines.length || x.lines.some(globale)) && possible(x.control.goods),
  );
  if (!muettes.length) return null;
  const noms = [...new Set(muettes.map((x) => x.control.supplierName))];
  const qui = `${noms.slice(0, 3).join(", ")}${noms.length > 3 ? "…" : ""}`;
  return muettes.length === 1
    ? `Une réception de ces dates ne précise pas ses produits : ${qui}.${cherche ? " Elle peut en contenir." : ""}`
    : `${muettes.length} réceptions de ces dates ne précisent pas leurs produits : ${qui}.${cherche ? " Elles peuvent en contenir." : ""}`;
}

/** « La dernière livraison de Halles », « quelle température avait la livraison de Marée ? » (C01-415). */
async function livraisons(d: Demande, nom: string | null, temperature: boolean): Promise<Bloc | null> {
  const p = relu(d);
  const tous = (await listReceptionControls(d.ctx, ids(d), p, undefined, LUES_MAX)).filter(
    (x) => !x.control.cancelledAt,
  );
  const duFournisseur = nom ? tous.filter((x) => correspond(x.control.supplierName, nom)) : tous;
  // C01-500 : « la dernière réception de poisson » nomme un produit ou une famille, pas un fournisseur.
  const parProduit = !!nom && !duFournisseur.length;
  const famille = nom ? FAMILLES[nom.replace(/s$/, "")] : undefined;
  const detail = await receptionLinesFor(parProduit ? tous : duFournisseur);
  const xs = parProduit
    ? detail.flatMap((x) => {
        const lines = x.lines.filter((l) => famille?.some((c) => c === l.category) || correspond(l.label, nom));
        // Une autre marchandise du camion ne répond pas de celle-ci : seules les lignes nommées restent.
        return lines.length ? [{ ...x, lines, control: { ...x.control, truckTemperature: null } }] : [];
      })
    : detail;
  const muettes = parProduit ? sansProduit(detail, xs, famille?.[0] ?? null) : null;
  const x = xs[0];
  // « Dernière livraison de viande » sans réception contrôlée : les commandes reçues répondent encore.
  // « Les réceptions de crème fraîche » sans aucune : le dire, et non donner toutes les réceptions (C01-540).
  const aliment = !!nom && new RegExp(`(?<= |^)(?:${ALIMENT})(?= |$)`).test(nom);
  const cite =
    !!nom &&
    !lus(d).some((e) => correspond(e.name, nom)) &&
    /^(?:les |mes |nos )?(?:dernieres? )?receptions? (?:de chez |chez |de |d )/.test(d.texte) &&
    !/\d|(?<= |^)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|hier|jours?|journee|semaines?|mois|annee|service|matin|midi|soir|cuisine|restaurant|marchandises?|commandes?|fournisseurs?|haccp|hygiene|refus\w*|conformes?|sites?|equipe)(?= |$)/.test(
      nom,
    );
  if (!x && (famille || aliment || cite) && (temperature || /(?<= |^)receptions?(?= |$)/.test(d.texte)))
    return blocChiffres("haccp", d, null, {
      titre: `Réceptions : ${accentuer(nom!)}`,
      texte: `${
        famille
          ? `Aucune réception de ${accentuer(nom!)} n'est notée dans HACCP`
          : `Aucune réception ne nomme « ${accentuer(nom!)} » dans HACCP`
      } : ${periodeTexte(p)}.${muettes ? ` ${muettes}` : ""}`,
      chiffres: [],
      certitude: "absente",
      sources: ["HACCP › réceptions"],
      aSavoir: [...(famille ? [] : ["Un produit noté sous un autre nom n'est pas retrouvé."]), ...nonLus(d)],
      liens: [lienSite(d, "/haccp/receptions", "Voir les réceptions")],
    });
  if (!x) return null;
  const degres = (y: (typeof xs)[number]) =>
    [
      ...(y.control.truckTemperature !== null ? [`camion ${formatTemperature(y.control.truckTemperature)}`] : []),
      ...y.lines.flatMap((l) => (l.temperature !== null ? [`${l.label} ${formatTemperature(l.temperature)}`] : [])),
    ].join(", ") || "Donnée manquante";
  const etat = (c: (typeof xs)[number]["control"]) =>
    c.decision === "refuse" ? "Refusée" : c.conform ? "Conforme" : "Non conforme";
  const lu = degres(x);
  return blocChiffres("haccp", d, null, {
    titre: temperature
      ? "Température à la réception"
      : parProduit
        ? `Réceptions : ${accentuer(nom)}`
        : "Réceptions de ce fournisseur",
    texte: temperature
      ? `${avecSite(d, x.establishmentName, x.control.supplierName)}, réception du ${quand(x.control.receivedAt)} : ${lu === "Donnée manquante" ? "aucune température n'est notée" : lu}.`
      : `${pluriel(xs.length, "réception notée", "réceptions notées")} : ${periodeTexte(p)}. La dernière : ${x.control.supplierName}, le ${quand(x.control.receivedAt)}, ${etat(x.control).toLowerCase()}.`,
    chiffres: [],
    certitude: temperature && lu === "Donnée manquante" ? "absente" : "sure",
    sources: ["HACCP › réceptions"],
    ...lignesDe(
      xs.map((y) => [
        avecSite(d, y.establishmentName, y.control.supplierName),
        quand(y.control.receivedAt),
        degres(y),
        etat(y.control),
      ]),
      ["Fournisseur", "Reçue le", "Température", "Résultat"],
      "réceptions",
    ),
    aSavoir: [
      ...(muettes ? [muettes] : []),
      "Je lis les réceptions notées dans HACCP, pas les commandes en attente.",
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/receptions", "Voir les réceptions")],
  });
}

/** « Le contrat du labo se termine quand ? » : la date de fin et le contact du prestataire (C01-416). */
async function contrat(d: Demande, de: "labo" | "nuisibles"): Promise<Bloc> {
  const lire = de === "labo" ? labOverview : pestOverview;
  const vus = await Promise.all(lus(d).map(async (s) => ({ s, r: await lire(d.ctx, s.id, d.now) })));
  const connus = vus.flatMap(({ s, r }) => (r.contract ? [{ s, c: r.contract, r }] : []));
  const quoi = de === "labo" ? "de laboratoire" : "contre les nuisibles";
  return blocChiffres("haccp", d, null, {
    titre: de === "labo" ? "Contrat du laboratoire" : "Contrat nuisibles",
    texte: connus.length
      ? connus
          .map(({ s, c, r }) => {
            const fin = !c.endsOn
              ? "aucune date de fin notée"
              : r.contractExpired
                ? `contrat terminé depuis le ${jour(c.endsOn)}`
                : `contrat jusqu'au ${jour(c.endsOn)}`;
            const numero =
              "certibiocideNumber" in c && /certibiocide/.test(d.texte)
                ? `, certibiocide ${c.certibiocideNumber ?? "non noté"}`
                : "";
            const contact = c.contactPhone ? formatPhone(c.contactPhone) : c.contactEmail;
            return `${avecSite(d, s.name, c.providerName)}${numero} : ${fin}${contact ? `, contact ${contact}` : ", contact non noté"}.`;
          })
          .join(" ")
      : `Aucun contrat ${quoi} n'est enregistré dans ALTAIR.`,
    chiffres: [],
    certitude: connus.length ? "sure" : "absente",
    sources: [de === "labo" ? "HACCP › laboratoire" : "HACCP › nuisibles"],
    aSavoir: nonLus(d),
    liens: [lienSite(d, de === "labo" ? "/haccp/laboratoire" : "/haccp/nuisibles", "Voir le contrat")],
  });
}

/** « Lina est formée à l'hygiène ? » : cette personne seulement. `null` si personne n'est nommé (C01-417). */
async function deLaPersonne(d: Demande, quoi: "formation" | "signature"): Promise<Bloc | null> {
  const today = todayParis(d.now);
  const mots = new Set(d.texte.split(" "));
  const dits = (nom: string) =>
    normaliser(nom)
      .split(" ")
      .filter((w) => w.length > 2 && mots.has(w)).length;
  const tous = (
    await Promise.all(
      lus(d).map(async (s) => {
        const b = await personnelBoard(d.ctx, s.id, today);
        return b.rows.map((r) => ({ s, r, version: b.version, n: dits(r.name) }));
      }),
    )
  ).flat();
  // « Lina Martin » : le prénom et le nom désignent une seule personne, pas tous les Martin.
  const mieux = Math.max(0, ...tous.map((x) => x.n));
  if (!mieux) return null;
  const xs = tous.filter((x) => x.n === mieux);
  const phrase = ({ s, r, version }: (typeof xs)[number]) => {
    const nom = avecSite(d, s.name, r.name);
    if (quoi === "signature")
      return r.signedAt
        ? r.signedVersion === version
          ? `${nom} a signé les règles d'hygiène le ${frDate(r.signedAt)}.`
          : `${nom} a signé une ancienne version des règles d'hygiène, le ${frDate(r.signedAt)} : à signer de nouveau.`
        : `${nom} n'a pas encore signé les règles d'hygiène.`;
    const t = r.training;
    if (!t) return `${nom} : aucune formation à l'hygiène n'est notée.`;
    const rappel =
      t.validUntil && hygieneTrainingState(t.validUntil, today) !== "a_jour" ? `, rappel le ${jour(t.validUntil)}` : "";
    return `${nom} : formation à l'hygiène notée ${t.doneOn ? `le ${jour(t.doneOn)}` : "sans date"}${rappel}, attestation ${t.hasFile ? "gardée" : "manquante"}.`;
  };
  return blocChiffres("haccp", d, null, {
    titre: quoi === "signature" ? "Règles d'hygiène signées" : "Formation à l'hygiène",
    texte: xs.slice(0, 5).map(phrase).join(" "),
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › personnel"],
    aSavoir: [
      "Je lis ce qui est noté dans ALTAIR. Une formation faite sans être notée n'y est pas.",
      ...(xs.length > 5 ? [`${xs.length - 5} autres personnes portent ce nom.`] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/personnel", "Voir le personnel")],
  });
}

/** « Le nettoyage de la trancheuse est fait ? » : ce poste, au lieu du reste à faire de toute la cuisine (C01-418). */
async function poste(d: Demande, nom: string): Promise<Bloc | null> {
  const xs = (
    await Promise.all(
      lus(d).map(async (s) =>
        (await cleaningPlan(d.ctx, s.id, { now: d.now })).flatMap((z) =>
          z.tasks.filter((t) => !t.archivedAt && correspond(t.name, nom)).map((t) => ({ s, t })),
        ),
      ),
    )
  ).flat();
  const seul = xs.length === 1 ? xs[0]! : null;
  // La hotte, sans poste au plan : le passage de la société est au registre de sécurité.
  if (!xs.length && !/(?<= |^)hottes?(?= |$)/.test(nom)) return null;
  const b = await dernierNettoyage({ ...d, texte: `nettoye ${nom}`, ecrit: `nettoye ${nom}` });
  if (!xs.length) return b.certitude === "sure" ? b : null;
  if (!seul) return b;
  const { t } = seul;
  const etat = !t.due ? "Oui, à jour." : t.late ? "Non, en retard." : "Non, encore à faire.";
  return { ...b, texte: `${etat} ${b.texte}` };
}

/** « Avec quel produit nettoyer la hotte ? » : ce que le plan de nettoyage écrit pour ce poste (C01-494). */
async function methode(d: Demande, nom: string): Promise<Bloc | null> {
  const xs = (
    await Promise.all(
      lus(d).map(async (s) =>
        (await cleaningPlan(d.ctx, s.id, { now: d.now })).flatMap((z) =>
          z.tasks
            .filter((t) => !t.archivedAt && (correspond(t.name, nom) || correspond(z.zone.name, nom)))
            .map((t) => ({ s, t })),
        ),
      ),
    )
  ).flat();
  const x = xs[0];
  if (!x) return null;
  const produitDe = (m: string | null) => m?.trim() || "Donnée manquante";
  return blocChiffres("haccp", d, null, {
    titre: `Plan de nettoyage : ${nom}`,
    texte:
      xs.length > 1
        ? `${xs.length} postes du plan de nettoyage portent ce nom.`
        : `${avecSite(d, x.s.name, x.t.name)} : ${cleaningFrequencyLabel(x.t.frequency).toLowerCase()}. ${x.t.method?.trim() ? `Produit et méthode : ${x.t.method.trim().replace(/\.$/, "")}.` : "Le produit n'est pas écrit dans le plan : ajoutez-le à ce poste."}`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › plan de nettoyage"],
    ...(xs.length > 1
      ? lignesDe(
          xs.map(({ s, t }) => [avecSite(d, s.name, t.name), cleaningFrequencyLabel(t.frequency), produitDe(t.method)]),
          ["Poste", "Fréquence", "Produit et méthode"],
          "postes",
        )
      : {}),
    aSavoir: ["Suivez le dosage écrit sur le bidon et ne mélangez jamais deux produits.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/nettoyage", "Voir le nettoyage")],
  });
}

export async function nomme(d: Demande, n: Nomme): Promise<Bloc | null> {
  switch (n.quoi) {
    case "refroidi":
      return refroidi(d, n.nom);
    case "origine":
      return origine(d, n.nom);
    case "livraisons":
      return livraisons(d, n.nom, n.temperature);
    case "contrat":
      return contrat(d, n.de);
    case "servir":
      return produit(d, n.nom, "date");
    case "poste":
      return poste(d, n.nom);
    case "methode":
      return methode(d, n.nom);
    default:
      return deLaPersonne(d, n.quoi);
  }
}

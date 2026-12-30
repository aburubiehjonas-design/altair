/**
 * Suite des réponses d'IA.LTAIR sur les registres HACCP : un registre relu sur les dates demandées, ou pour un seul nom
 * (tour 144). Un nom absent est dit, jamais remplacé par la liste entière. Lecture seule.
 */
import { frDate, fmtTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { correctiveSourceLabel } from "@/lib/haccp/automation";
import { serviceDay } from "@/lib/haccp/service-time";
import { periodeTexte } from "@/lib/ialtair/periode";
import { correspond } from "@/lib/ialtair/precision";
import type { Passe } from "@/lib/ialtair/registres-passes";
import type { Bloc } from "@/lib/ialtair/reponse";
import { accentuer } from "@/lib/ialtair/texte";
import { addDaysIso } from "@/lib/reports/period";
import { listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { listOilChecks } from "@/lib/services/haccp/haccp-huiles";
import { listCleaningRecords } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { listKitchenLabels } from "@/lib/services/haccp/kitchen-labels";
import { pestOverview } from "@/lib/services/haccp/pest-control";
import { avecSite, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import { LUES_MAX, lignesDe, lus, nonLus } from "@/lib/services/steering/ialtair-registres-commun";

const jour = (iso: string) => iso.split("-").reverse().join("/");
const quand = (at: Date) => `${frDate(at)} ${fmtTime(at)}`;
const ids = (d: Demande) => lus(d).map((s) => s.id);
/** Durée relue sans date écrite, comme pour les étiquettes d'un produit. */
const JOURS = 90;
const relu = (d: Demande) => d.periode?.entiere ?? { from: addDaysIso(d.today, -JOURS), to: d.today };
const dont = (n: number) => (n ? `, dont ${n} non ${n > 1 ? "conformes" : "conforme"}` : "");

type Lu = {
  titre: string;
  /** « nettoyage noté », « nettoyages notés » ; `aucun` : la phrase quand rien n'est trouvé. */
  un: string;
  des: string;
  aucun: string;
  source: string;
  colonnes: string[];
  lignes: string[][];
  mauvais?: number;
  aSavoir?: string[];
  /** Lignes reçues du registre, avant le tri par nom. */
  lues?: number[];
  lien: [string, string];
};

function dire(d: Demande, nom: string | null, x: Lu): Bloc {
  const p = relu(d);
  const n = x.lignes.length;
  return blocChiffres("haccp", d, null, {
    titre: nom ? `${x.titre} : ${accentuer(nom)}` : x.titre,
    texte: n
      ? `${pluriel(n, x.un, x.des)} : ${periodeTexte(p)}${dont(x.mauvais ?? 0)}.`
      : `${x.aucun}${nom ? ` pour « ${accentuer(nom)} »` : ""} : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: n ? "sure" : "absente",
    sources: [`HACCP › ${x.source}`],
    ...lignesDe(x.lignes, x.colonnes, "lignes"),
    aSavoir: [
      ...(!n && nom ? ["Un nom écrit autrement dans HACCP n'est pas retrouvé."] : []),
      ...(x.aSavoir ?? []),
      ...nonLus(d, ...(x.lues ?? [])),
    ],
    liens: [lienSite(d, x.lien[0], x.lien[1])],
  });
}

async function nettoyages(d: Demande, nom: string): Promise<Bloc> {
  const lues = await listCleaningRecords(d.ctx, ids(d), relu(d), undefined, LUES_MAX);
  const xs = lues.filter((x) => !x.record.cancelledAt && (correspond(x.task, nom) || correspond(x.zone, nom)));
  return dire(d, nom, {
    titre: "Nettoyages notés",
    un: "nettoyage noté",
    des: "nettoyages notés",
    aucun: "Aucun nettoyage n'est noté",
    source: "nettoyage",
    colonnes: ["Poste", "Zone", "Fait le"],
    lignes: xs.map((x) => [avecSite(d, x.establishmentName, x.task), x.zone, quand(x.record.doneAt)]),
    aSavoir: ["Le nom de la personne est dans l'historique, pas ici."],
    lues: [lues.length],
    lien: ["/haccp/historique?m=nettoyage", "Voir l'historique"],
  });
}

async function etiquettes(d: Demande, nom: string | null, decongelation: boolean): Promise<Bloc> {
  const p = relu(d);
  const days = Math.round((d.now.getTime() - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000) + 2;
  const kind = decongelation ? ({ kind: "decongelation" } as const) : {};
  const parSite = await Promise.all(
    lus(d).map(async (s) =>
      (await listKitchenLabels(d.ctx, s.id, { ...kind, days: Math.max(2, days), limit: LUES_MAX }, d.now)).map((x) => ({
        s,
        x,
      })),
    ),
  );
  const xs = parSite
    .flat()
    .filter(
      ({ x }) =>
        !x.cancelledAt &&
        serviceDay(x.producedAt) >= p.from &&
        serviceDay(x.producedAt) <= p.to &&
        (!nom || correspond(x.productLabel, nom)),
    );
  return dire(d, nom, {
    titre: decongelation ? "Décongélations" : "Étiquettes",
    un: decongelation ? "décongélation étiquetée" : "étiquette enregistrée",
    des: decongelation ? "décongélations étiquetées" : "étiquettes enregistrées",
    aucun: decongelation ? "Aucune décongélation n'est étiquetée" : "Aucune étiquette n'est enregistrée",
    source: decongelation ? "décongélation" : "étiquettes",
    colonnes: ["Produit", decongelation ? "Sorti le" : "Faite le", "Date limite"],
    lignes: xs.map(({ s, x }) => [avecSite(d, s.name, x.productLabel), quand(x.producedAt), jour(x.dlc)]),
    lues: parSite.map((r) => r.length),
    lien: decongelation
      ? ["/haccp/decongelation", "Voir la décongélation"]
      : ["/haccp/etiquettes", "Voir les étiquettes"],
  });
}

async function refroidissements(d: Demande, nom: string): Promise<Bloc> {
  const lues = await listCoolings(d.ctx, ids(d), relu(d), { limit: LUES_MAX });
  const xs = lues.filter((x) => !x.row.cancelledAt && correspond(x.row.productLabel, nom));
  const etat = (r: (typeof xs)[number]["row"]) =>
    r.status === "en_cours" ? "En cours" : r.conform ? "Conforme" : "Non conforme";
  return dire(d, nom, {
    titre: "Refroidissements",
    un: "refroidissement noté",
    des: "refroidissements notés",
    aucun: "Aucun refroidissement n'est noté",
    source: "refroidissements",
    colonnes: ["Produit", "Début", "État"],
    lignes: xs.map((x) => [avecSite(d, x.establishmentName, x.row.productLabel), quand(x.row.startAt), etat(x.row)]),
    mauvais: xs.filter((x) => etat(x.row) === "Non conforme").length,
    lues: [lues.length],
    lien: ["/haccp/refroidissement", "Voir les refroidissements"],
  });
}

async function huiles(d: Demande): Promise<Bloc> {
  const lues = await listOilChecks(d.ctx, ids(d), relu(d), undefined, LUES_MAX);
  const xs = lues.filter((x) => !x.check.cancelledAt);
  return dire(d, null, {
    titre: "Contrôles d'huile",
    un: "contrôle ou changement d'huile noté",
    des: "contrôles ou changements d'huile notés",
    aucun: "Aucun contrôle d'huile n'est noté",
    source: "huiles de friture",
    colonnes: ["Friteuse", "Noté le", "Résultat"],
    lignes: xs.map((x) => [
      avecSite(d, x.establishmentName, x.fryer),
      quand(new Date(x.check.checkedAt)),
      x.check.kind === "changement" ? "Huile changée" : x.check.conform ? "Conforme" : "Non conforme",
    ]),
    mauvais: xs.filter((x) => !x.check.conform).length,
    lues: [lues.length],
    lien: ["/haccp/huiles", "Voir les huiles"],
  });
}

async function nuisibles(d: Demande): Promise<Bloc> {
  const p = relu(d);
  const xs = (await Promise.all(lus(d).map(async (s) => ({ s, r: await pestOverview(d.ctx, s.id, d.now) })))).flatMap(
    ({ s, r }) =>
      r.visits.filter((v) => !v.cancelledAt && v.visitOn >= p.from && v.visitOn <= p.to).map((v) => ({ s, v })),
  );
  return dire(d, null, {
    titre: "Passages contre les nuisibles",
    un: "passage noté",
    des: "passages notés",
    aucun: "Aucun passage n'est noté",
    source: "nuisibles",
    colonnes: ["Passage du", "Type"],
    lignes: xs.map(({ s, v }) => [
      avecSite(d, s.name, jour(v.visitOn)),
      v.kind === "curatif" ? "Intervention ponctuelle" : "Passage du contrat",
    ]),
    lien: ["/haccp/nuisibles", "Voir le registre"],
  });
}

async function ecarts(d: Demande, nom: string): Promise<Bloc> {
  const p = relu(d);
  const lignes = await listCorrectiveActions(d.ctx, ids(d), { status: "toutes", period: p, limit: LUES_MAX });
  const xs = lignes.filter(({ action: a }) => serviceDay(a.detectedAt) >= p.from && correspond(a.title, nom));
  return dire(d, nom, {
    titre: "Écarts notés",
    un: "écart noté",
    des: "écarts notés",
    aucun: "Aucun écart n'est noté",
    source: "actions correctives",
    colonnes: ["Écart", "Origine", "Constaté le", "État"],
    lignes: xs.map(({ action: a, establishmentName }) => [
      avecSite(d, establishmentName, a.title),
      correctiveSourceLabel(a.source),
      frDate(a.detectedAt),
      a.closedAt ? "Clos" : "À traiter",
    ]),
    lues: [lignes.length],
    lien: ["/haccp/actions-correctives", "Voir les écarts"],
  });
}

export function relire(d: Demande, x: Passe): Promise<Bloc> {
  switch (x.quoi) {
    case "nettoyages":
      return nettoyages(d, x.nom);
    case "etiquettes":
      return etiquettes(d, x.nom, false);
    case "decongelations":
      return etiquettes(d, x.nom, true);
    case "refroidissements":
      return refroidissements(d, x.nom);
    case "ecarts":
      return ecarts(d, x.nom);
    case "huiles":
      return huiles(d);
    case "nuisibles":
      return nuisibles(d);
  }
}

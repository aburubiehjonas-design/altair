/** Suite des réponses d'IA.LTAIR sur les registres HACCP : prêt pour un contrôle, plan de maîtrise sanitaire, où est un lot. */
import { frDate } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { lotPattern } from "@/lib/haccp/lot-number";
import { LEVELS, severityLabel } from "@/lib/haccp/visite-blanche";
import type { Bloc } from "@/lib/ialtair/reponse";
import { recalledLots } from "@/lib/services/haccp/haccp-alerts";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { haccpPms } from "@/lib/services/haccp/haccp-pms";
import { haccpVisiteBlanche, VISITE_WINDOW_DAYS } from "@/lib/services/haccp/haccp-visite-blanche";
import { avecSite, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import { lignesDe, lus, nonLus } from "@/lib/services/steering/ialtair-registres-commun";

const jour = (iso: string) => iso.split("-").reverse().join("/");

/** « Suis-je prêt pour un contrôle ? » : la visite blanche, et non les seuls contrôles qui restent aujourd'hui (C01-410). */
export async function pret(d: Demande): Promise<Bloc> {
  const vus = await Promise.all(lus(d).map(async (s) => ({ s, v: await haccpVisiteBlanche(d.ctx, s.id, d.now) })));
  const points = vus.flatMap(({ s, v }) => v.gaps.filter((g) => g.severity !== "conseil").map((g) => ({ s, g })));
  const phrases = vus.map(({ s, v }) => {
    const niveau = LEVELS.find((l) => l.code === v.level)!;
    return `${avecSite(d, s.name, niveau.label)}.`;
  });
  return blocChiffres("haccp", d, null, {
    titre: "Prêt pour un contrôle",
    texte: `${phrases.join(" ")} ${points.length ? `${pluriel(points.length, "point")} à reprendre avant un contrôle.` : "Aucun point à reprendre dans ce qui est noté."}`,
    chiffres: [],
    certitude: "partielle",
    sources: ["HACCP › visite blanche"],
    ...lignesDe(
      points.map(({ s, g }) => [avecSite(d, s.name, g.title), severityLabel[g.severity], g.todo]),
      ["Point", "Gravité", "À faire"],
      "points",
    ),
    aSavoir: [
      `Je relis ce qui a été noté sur ${VISITE_WINDOW_DAYS} jours. C'est un entraînement, pas l'avis d'un inspecteur : il regarde aussi la cuisine elle-même.`,
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/visite-blanche", "Voir la visite blanche")],
  });
}

/** « Le PMS est validé ? » : la validation, les changements depuis, la revue de l'année et ce qui manque (C01-409). */
export async function pms(d: Demande): Promise<Bloc> {
  const vus = await Promise.all(lus(d).map(async (s) => ({ s, p: await haccpPms(d.ctx, s.id, d.now) })));
  const etat = ({ validation: v, review: r, counts }: (typeof vus)[number]["p"]) =>
    [
      !v
        ? "pas encore validé"
        : !v.upToDate
          ? `validé le ${frDate(v.at)}, mais vos réglages ont changé depuis : relisez-le et validez-le de nouveau`
          : r.overdue
            ? `validé le ${frDate(v.at)}, sa revue annuelle est à faire`
            : `validé le ${frDate(v.at)} et à jour`,
      ...(counts.manquant ? [`${pluriel(counts.manquant, "partie")} à compléter`] : []),
    ].join(" ; ");
  const manques = vus.flatMap(({ s, p }) =>
    p.sections
      .filter((x) => x.status === "manquant")
      .map((x) => [avecSite(d, s.name, `${x.number}. ${x.title}`), "Donnée manquante"]),
  );
  return blocChiffres("haccp", d, null, {
    titre: "Plan de maîtrise sanitaire",
    texte: vus
      .map(({ s, p }) => {
        const phrase = avecSite(d, s.name, etat(p));
        return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}.`;
      })
      .join(" "),
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › plan de maîtrise sanitaire"],
    ...lignesDe(manques, ["Partie du plan", "État"], "parties"),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/pms", "Voir le plan")],
  });
}

const USAGE: Record<string, string> = {
  reception: "Reçu",
  etiquette: "Étiquette",
  stock: "En stock",
  cuisine: "Cuisine",
};
/** « Où est le lot L-T33 ? » : tous les registres où ce numéro est écrit. `null` : trop court pour être cherché (C01-411). */
export async function lot(d: Demande, numero: string): Promise<Bloc | null> {
  if (!lotPattern(numero)) return null;
  const r = await searchLot(
    d.ctx,
    lus(d).map((s) => s.id),
    numero,
  );
  const lignes = [
    ...r.receptions.map((x) => ({
      cle: "reception",
      produit: x.line.label,
      lot: x.line.lotNumber,
      site: x.establishmentName,
      detail: `Le ${frDate(x.receivedAt)}, ${x.supplierName}${x.decision === "refuse" ? ", refusé" : ""}`,
    })),
    ...r.lots.map((x) => ({
      cle: "stock",
      produit: x.item,
      lot: x.lotNumber,
      site: x.establishmentName,
      detail: x.closedReason ? "N'est plus en stock" : `Date limite ${jour(x.expiresOn)}`,
    })),
    ...r.labels.map((x) => ({
      cle: "etiquette",
      produit: x.productLabel,
      lot: x.lotNumber,
      site: x.establishmentName,
      detail: `Le ${frDate(x.takenAt)}${x.dlc ? `, à utiliser avant le ${jour(x.dlc)}` : ""}`,
    })),
    ...r.preparations.map((x) => ({
      cle: "cuisine",
      produit: x.productLabel,
      lot: x.supplierLot ?? x.lotNumber,
      site: x.establishmentName,
      detail: `Le ${frDate(x.producedAt)}, à utiliser avant le ${jour(x.dlc)}${x.link === "lot" ? "" : " (lien à vérifier)"}`,
    })),
  ];
  const rappeles = lignes.length
    ? await recalledLots(
        d.ctx,
        lignes.map((x) => x.lot),
      )
    : [];
  return blocChiffres("haccp", d, null, {
    titre: `Lot ${r.query}`,
    texte: lignes.length
      ? `${pluriel(lignes.length, "trace")} de ce lot dans vos registres${r.incomplete ? ", et d'autres sur la page" : ""}.`
      : `Aucun registre ne porte le lot « ${r.query} ». Vérifiez le numéro sur l'emballage : un lot jamais noté ne peut pas être retrouvé.`,
    chiffres: [],
    certitude: lignes.length ? "sure" : "absente",
    ...(rappeles.length
      ? { points: [`Lot rappelé par le fournisseur : ${rappeles.join(", ")}. Ne l'utilisez pas, mettez-le à part.`] }
      : {}),
    sources: ["HACCP › réceptions, étiquettes et traçabilité"],
    ...lignesDe(
      lignes.map((x) => [avecSite(d, x.site, x.produit), x.lot ?? "Donnée manquante", USAGE[x.cle]!, x.detail]),
      ["Produit", "Lot", "Où", "Détail"],
      "traces",
    ),
    aSavoir: nonLus(d),
    liens: [{ href: `/haccp/tracabilite/lot?q=${encodeURIComponent(r.query)}`, label: "Voir tout le parcours du lot" }],
  });
}

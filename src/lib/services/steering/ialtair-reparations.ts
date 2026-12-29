/**
 * Devis à valider, garantie et numéro de série d'un équipement (audit 360°, chantier 06, tour 82, C06-219 et C06-220) :
 * IA.LTAIR ne comprenait pas, ou renvoyait vers la fiche d'un fournisseur. Lecture seule.
 */
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { pluriel } from "@/lib/format/pluriel";
import { type EquipmentKind } from "@/lib/haccp/rules";
import { normaliser } from "@/lib/ialtair/texte";
import { type Bloc, type Reponse } from "@/lib/ialtair/reponse";
import { pendingQuotes, seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { eur } from "@/lib/services/compliance/maintenance-repairs-commun";
import { LIGNES_MAX } from "@/lib/services/steering/ialtair-commun";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc, sujetPermis } from "@/lib/services/steering/ialtair-exemples";

export const lire = (motif: string) => new RegExp(`(?<= |^)(?:${motif})(?= |$)`);
const DEVIS = lire("devis");
const A_VALIDER = lire(
  "attend\\w*|attente|valider|validee?s?|accepter|signer|accord|approuver|en cours|recus?|repondre",
);
const GARANTIE = lire("garanties?");
const SERIE = lire("numeros? de serie|n de serie");
/** Un groupe, un contrat d'assurance ou une règle : une autre réponse s'en charge. */
export const AUTRE_DEVIS = lire(
  "clients?|groupes?|traiteurs?|mariages?|assurances?|assureurs?|sinistres?|decennale|legale|comment|c est quoi|acomptes?|obligatoires?|loyers?|bail|baux|depots?|cautions?|locatives?|bancaires?|prets?",
);

export function reparationDemandee(texte: string): "devis" | "garantie" | "serie" | null {
  if (AUTRE_DEVIS.test(texte)) return null;
  if (DEVIS.test(texte)) return A_VALIDER.test(texte) ? "devis" : null;
  if (SERIE.test(texte)) return "serie";
  return GARANTIE.test(texte) ? "garantie" : null;
}

const fr = (d: string) => d.split("-").reverse().join("/");
/** « Les fours » trouve « Four mixte ». */
const mots = (t: string) =>
  normaliser(t)
    .split(" ")
    .filter((m) => m.length > 2)
    .map((m) => m.replace(/[sx]$/, ""))
    // « Quels équipements… » ne vise pas « Équipement 12 ».
    .filter((m) => !/^(?:equipement|appareil|machine|materiel|des|les|numero|serie|garantie|sou|est|encore)$/.test(m));

/** Les mots du métier pour un type d'équipement : « frigo » trouve « Réfrigérateur bar » et se dit même s'il n'est pas noté. */
const TYPES: [RegExp, EquipmentKind[]][] = [
  [lire("frigos?|refrigerateurs?"), ["refrigerateur"]],
  [lire("chambres? froides?"), ["chambre_positive", "chambre_negative"]],
  [lire("congelateurs?|congelos?"), ["congelateur"]],
  [lire("vitrines?"), ["vitrine"]],
  [lire("saladettes?"), ["saladette"]],
  [lire("cellules?"), ["cellule"]],
  [lire("bains? maries?|etuves?"), ["maintien_chaud"]],
  [lire("friteuses?"), ["friteuse"]],
  [lire("fours?"), ["four"]],
  [lire("pianos?|plaques?|grills?|salamandres?"), ["cuisson"]],
  [lire("lave (?:vaisselles?|verres?)"), ["lave_vaisselle"]],
  [lire("hottes?"), ["hotte"]],
  [lire("machines? a cafe"), ["machine_cafe"]],
  [lire("machines? a glacons?"), ["machine_glacons"]],
  [lire("clim|climatisations?|climatiseurs?|chauffages?|chaudieres?"), ["climatisation"]],
];

/** Le type d'équipement écrit dans la question (« frigo »), même si aucun n'est noté. */
export const typeEcrit = (texte: string): string | null =>
  TYPES.find(([motif]) => motif.test(texte))?.[0].exec(texte)?.[0] ?? null;

/** Tous les équipements du type écrit, quel que soit leur nom : « combien de frigos » compte aussi le « Tiroir réfrigéré » (C01-522). */
export function equipementsDuType<T extends { kind: string }>(texte: string, tous: readonly T[]): T[] {
  const type = TYPES.find(([motif]) => motif.test(texte));
  return tous.filter((x) => type?.[1].some((k) => k === x.kind));
}

/** Un emplacement seul (« en cuisine ») ne désigne pas le « Frigo cuisine » (CA06-02). */
const LIEU = /^(?:cuisine|bar|salle|reserve|cave|terrasse|plonge|etage|comptoir|office|entree|vestiaire|bureau)$/;

const LIEU_DIT = lire(
  "(?:du |de la |de l |au |a la |dans la |en )(bar|cuisine|salle|reserve|cave|terrasse|plonge|comptoir|office|bureau)",
);

/** « Le frigo du bar » : celui du bar seulement ; s'il n'est pas dans les fiches, `dabord` le dit avant de parler d'un autre. */
export function auLieuDit<T>(texte: string, lus: T[], ou: (x: T) => string): { vises: T[]; dabord: string } {
  const lieu = LIEU_DIT.exec(normaliser(texte))?.[1];
  if (!lieu || !lus.length) return { vises: lus, dabord: "" };
  const la = lus.filter((x) => normaliser(ou(x)).split(" ").includes(lieu));
  return la.length
    ? { vises: la, dabord: "" }
    : { vises: lus, dabord: `Je ne trouve pas d'appareil « ${lieu} » dans vos fiches. Voici le plus proche. ` };
}

/** Équipement vraiment nommé : son nom entier, son premier mot ou son type. Un autre mot du nom ne suffit pas. */
export function equipementsNommes<T extends { name: string; kind: string }>(texte: string, tous: readonly T[]): T[] {
  // « Combien a coûté le poulet au four ? » parle du plat.
  const t = texte.replace(/(?<= |^)(?:au|aux|a la) (?:four|grill|plancha|friteuse)(?= |$)/g, "");
  const dits = new Set(mots(t));
  return equipementsVises(t, tous).filter((x) => {
    const siens = mots(x.name);
    return (
      !!typeEcrit(t) ||
      (dits.has(siens[0] ?? "") && !LIEU.test(siens[0]!)) ||
      (siens.length > 0 && siens.every((m) => dits.has(m)))
    );
  });
}

/** Équipements nommés dans la question : par leur nom, sinon par leur type. */
export function equipementsVises<T extends { name: string; kind: string }>(texte: string, tous: readonly T[]): T[] {
  const dits = new Set(mots(texte));
  const nommes = tous.filter((x) => {
    const siens = mots(x.name);
    return siens.some((m) => dits.has(m) && !LIEU.test(m)) || (siens.length > 0 && siens.every((m) => dits.has(m)));
  });
  if (nommes.length) return nommes;
  return equipementsDuType(texte, tous);
}

type Site = { id: string; name: string };

async function devis(e: Echange, sites: Site[], nomme: (id: string, nom: string) => string): Promise<Partial<Bloc>> {
  const xs = await pendingQuotes(
    e.ctx,
    sites.map((s) => s.id),
  );
  const montant = (x: (typeof xs)[number]) =>
    x.amountHt !== null
      ? `${eur(x.amountHt)} HT`
      : x.amountTtc !== null
        ? `${eur(x.amountTtc)} TTC`
        : "Donnée manquante";
  return {
    titre: "Devis de réparation à valider",
    texte: xs.length
      ? `${pluriel(xs.length, "devis attend", "devis attendent")} votre accord.`
      : "Aucun devis de réparation n'attend votre accord.",
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Équipement", "Réparateur", "Montant", "Reçu le"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((x) => [
                nomme(x.establishmentId, x.equipmentName),
                x.repairer,
                montant(x),
                x.receivedOn ? fr(x.receivedOn) : "—",
              ]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres devis.` } : {}),
          },
        }
      : {}),
  };
}

async function fiche(
  e: Echange,
  sites: Site[],
  nomme: (id: string, nom: string) => string,
  quoi: "garantie" | "serie",
): Promise<Partial<Bloc> | null> {
  const Q = schema.equipment;
  const tous = await db
    .select({
      id: Q.id,
      name: Q.name,
      location: Q.location,
      kind: Q.kind,
      establishmentId: Q.establishmentId,
      until: Q.warrantyUntil,
      serial: Q.serialNumber,
    })
    .from(Q)
    .where(
      and(
        eq(Q.organizationId, e.ctx.organizationId),
        inArray(
          Q.establishmentId,
          sites.map((s) => s.id),
        ),
        isNull(Q.archivedAt),
      ),
    )
    .orderBy(asc(Q.position), asc(Q.name));
  const dit = typeEcrit(e.l.texte);
  const serie = quoi === "serie";
  const place = auLieuDit(e.l.texte, equipementsVises(e.l.texte, tous), (x) => `${x.name} ${x.location ?? ""}`);
  let vises = place.vises;
  // « La garantie couvre la panne ? » : les équipements en panne en ce moment (C06-246).
  if (!vises.length && !serie && !dit && lire("pannes?").test(e.l.texte)) {
    const P = schema.maintenanceIssues;
    const enPanne = await db
      .selectDistinct({ id: P.equipmentId })
      .from(P)
      .where(
        and(
          eq(P.organizationId, e.ctx.organizationId),
          inArray(
            P.establishmentId,
            sites.map((s) => s.id),
          ),
          ne(P.status, "resolu"),
        ),
      );
    vises = tous.filter((x) => enPanne.some((p) => p.id === x.id));
  }
  // Sans équipement reconnu : la liste de ce qui est sous garantie, mais jamais tous les numéros de série.
  // « Lesquels ne sont plus sous garantie ? » : les garanties terminées, et non celles en cours (C06-234).
  const finie = lire(
    "(?:plus|pas) (?:\\w+ )?sous garantie|garanties? (?:terminees?|finies?|expirees?|depassees?)",
  ).test(e.l.texte);
  const general = lire("quels?|quelles?|equipements?|appareils?|machines?|materiels?").test(e.l.texte);
  if (!vises.length && (serie || dit)) {
    return {
      titre: serie ? "Numéro de série" : "Garantie du matériel",
      texte: dit
        ? `Aucun équipement « ${dit} » n'est noté dans ALTAIR : je ne peux pas donner ${serie ? "son numéro de série" : "sa garantie"}.`
        : "Je ne reconnais pas cet équipement dans votre liste : écrivez son nom comme sur sa fiche.",
      certitude: "absente",
      aSavoir: [
        "Un équipement s'ajoute depuis la page Pannes et entretien ; sa garantie et son numéro de série s'écrivent ensuite sur sa fiche.",
      ],
    };
  }
  if (!vises.length && !general) return null;
  const valeur = (x: (typeof tous)[number]) =>
    serie
      ? (x.serial ?? "Donnée manquante")
      : !x.until
        ? "Donnée manquante"
        : x.until >= e.today
          ? `Jusqu'au ${fr(x.until)}`
          : `Terminée le ${fr(x.until)}`;
  const xs = vises.length ? vises : tous.filter((x) => x.until && x.until >= e.today !== finie);
  const seul = vises.length === 1 ? vises[0]! : null;
  const connus = xs.filter((x) => (serie ? x.serial : x.until)).length;
  const texte = seul
    ? serie
      ? seul.serial
        ? `${nomme(seul.establishmentId, seul.name)} : numéro de série ${seul.serial}.`
        : `Le numéro de série de « ${seul.name} » n'est pas noté.`
      : !seul.until
        ? `La fin de garantie de « ${seul.name} » n'est pas notée : je ne peux pas dire s'il est couvert.`
        : seul.until >= e.today
          ? `Oui, « ${seul.name} » est sous garantie jusqu'au ${fr(seul.until)}.`
          : `Non, la garantie de « ${seul.name} » est terminée depuis le ${fr(seul.until)}.`
    : vises.length
      ? `${pluriel(vises.length, "équipement correspond", "équipements correspondent")} à votre question.`
      : finie
        ? xs.length
          ? `La garantie de ${pluriel(xs.length, "équipement")} est terminée.`
          : "Aucune garantie terminée n'est notée."
        : xs.length
          ? `${pluriel(xs.length, "équipement est encore", "équipements sont encore")} sous garantie.`
          : "Aucun équipement n'a de garantie en cours notée.";
  return {
    titre: serie ? "Numéro de série" : "Garantie du matériel",
    texte: `${place.dabord}${texte}`,
    certitude: vises.length && !connus ? "absente" : place.dabord ? "partielle" : "sure",
    ...(!seul && xs.length
      ? {
          tableau: {
            colonnes: ["Équipement", serie ? "Numéro de série" : "Garantie"],
            lignes: xs.slice(0, LIGNES_MAX).map((x) => [nomme(x.establishmentId, x.name), valeur(x)]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres équipements.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Ces informations s'écrivent sur la fiche de chaque équipement."],
  };
}

export async function repondreReparations(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, site, tousSites, compte } = e;
  const quoi = compte || l.ordre || l.ouComment ? null : reparationDemandee(l.texte);
  if (!quoi || sujetPermis(ctx, vue.view, "pannes") !== "oui") return null;
  // Les montants suivent la même règle que la page : l'équipe suit une panne sans voir les devis.
  if (quoi === "devis" && !seesRepairCosts(ctx)) return null;
  const sites = site.id ? tousSites.filter((s) => s.id === site.id) : tousSites;
  if (!sites.length) return null;
  const nomme = (id: string, nom: string) =>
    sites.length > 1 ? `${sites.find((s) => s.id === id)?.name} : ${nom}` : nom;
  const b = quoi === "devis" ? await devis(e, sites, nomme) : await fiche(e, sites, nomme, quoi);
  if (!b) return null;
  return c.fin(
    [
      bloc({
        sujet: "pannes",
        titre: "",
        texte: "",
        portee: sites.length > 1 ? "tous les établissements" : sites[0]!.name,
        certitude: "sure",
        sources: ["Administratif › pannes et entretien"],
        liens: [{ href: "/administratif/pannes", label: "Pannes et entretien" }],
        ...b,
      }),
    ],
    [],
  );
}

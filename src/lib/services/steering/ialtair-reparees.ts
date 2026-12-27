/**
 * « Le four est toujours en panne » (audit 360°, chantier 06, tour 109, C06-277). IA.LTAIR donnait un conseil général, sans lire
 * la panne notée réparée. Lecture seule.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { hasPermission } from "@/lib/auth/permissions";
import { db, schema } from "@/lib/db/pool";
import { panneRevenue, sansAppareil } from "@/lib/ialtair/reparees";
import { type Bloc, type Reponse } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
import { isPremises } from "@/lib/maintenance/rules";
import { issueStatusLabel } from "@/lib/ops/rules";
import { canSayStillBroken } from "@/lib/services/compliance/maintenance-suivi";
import { LIGNES_MAX } from "@/lib/services/steering/ialtair-commun";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc, sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { equipementsNommes, typeEcrit } from "@/lib/services/steering/ialtair-reparations";

type Site = { id: string; name: string };
type Lu = Partial<Bloc> & { texte: string };
const E = schema.equipment,
  P = schema.maintenanceIssues;
const jour = (x: Date) => x.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
const FROID = new Set(["refrigerateur", "congelateur", "chambre_positive", "chambre_negative", "vitrine", "saladette"]);

const parcDe = (e: Echange, sites: Site[]) =>
  db
    .select({
      id: E.id,
      name: E.name,
      kind: E.kind,
      site: E.establishmentId,
    })
    .from(E)
    .where(
      and(
        eq(E.organizationId, e.ctx.organizationId),
        inArray(
          E.establishmentId,
          sites.map((s) => s.id),
        ),
        isNull(E.archivedAt),
      ),
    )
    .orderBy(asc(E.position), asc(E.name));
type Appareil = Awaited<ReturnType<typeof parcDe>>[number];

/** Dernière panne de chaque appareil : celle encore en cours d'abord, sinon la dernière réparée. */
async function dernieresPannes(e: Echange, appareils: readonly Appareil[]) {
  if (!appareils.length) return [];
  const lues = await db
    .select({ id: P.id, equipmentId: P.equipmentId, status: P.status, at: P.reportedAt, resolvedAt: P.resolvedAt })
    .from(P)
    .where(
      and(
        eq(P.organizationId, e.ctx.organizationId),
        inArray(
          P.equipmentId,
          appareils.map((x) => x.id),
        ),
      ),
    )
    .orderBy(desc(P.reportedAt));
  const poids = (x: (typeof lues)[number]) => (x.status === "resolu" ? (x.resolvedAt ?? x.at).getTime() : Infinity);
  return appareils
    .flatMap((x) => {
      const siennes = lues.filter((p) => p.equipmentId === x.id);
      const p = siennes.find((y) => y.status !== "resolu") ?? siennes.sort((a, b) => poids(b) - poids(a))[0];
      return p ? [{ x, p }] : [];
    })
    .sort((a, b) => poids(b.p) - poids(a.p));
}

async function revenue(e: Echange, sites: Site[], t: string): Promise<Lu | null> {
  const parc = await parcDe(e, sites);
  const nommes = equipementsNommes(t, parc);
  const libre = !nommes.length && !typeEcrit(t) && sansAppareil(t);
  if (!nommes.length && !libre) return null;
  const vues = await dernieresPannes(e, libre ? parc.filter((x) => !isPremises(x)) : nommes);
  const recente = (p: (typeof vues)[number]["p"]) => canSayStillBroken({ ...p, retired: false }, e.now);
  // Sans appareil nommé, seule une panne réparée depuis peu peut être « revenue ».
  const xs = libre ? vues.filter(({ p }) => recente(p)) : vues;
  const nom = (x: Appareil) => (sites.length > 1 ? `${sites.find((s) => s.id === x.site)!.name} : ${x.name}` : x.name);
  if (!xs.length) return null;
  const dit = ({ x, p }: (typeof xs)[number]) =>
    p.status !== "resolu"
      ? `La panne de « ${nom(x)} », signalée le ${jour(p.at)}, n'est pas encore notée réparée (état : ${issueStatusLabel(p.status).toLowerCase()}).`
      : p.resolvedAt
        ? `La panne de « ${nom(x)} » est notée réparée le ${jour(p.resolvedAt)}.`
        : `La panne de « ${nom(x)} » est notée réparée, sans date.`;
  const [seul] = xs as [(typeof xs)[number]];
  const froid = xs.some(({ x }) => FROID.has(x.kind));
  const suite = [
    xs.length > 1
      ? "Ouvrez la bonne panne pour dire ce qui ne va pas."
      : seul.p.status !== "resolu"
        ? "Ouvrez-la pour ajouter ce que vous voyez."
        : recente(seul.p)
          ? "Si elle est revenue, ouvrez-la : vous pourrez la rouvrir sans tout ressaisir."
          : "Si l'appareil est de nouveau en panne, signalez une nouvelle panne.",
    froid
      ? "En attendant, gardez la porte fermée, mesurez les produits et déplacez-les dans un autre appareil froid."
      : "En attendant, laissez l'appareil à l'arrêt et prévenez l'équipe.",
  ].join(" ");
  const fiche = (p: (typeof xs)[number]["p"]) =>
    p.status === "resolu" && !recente(p)
      ? { href: "/maintenance/panne", label: "Signaler une panne" }
      : { href: `/maintenance/pannes/${p.id}`, label: "Ouvrir la panne" };
  return {
    titre: "Panne revenue",
    texte: [xs.length === 1 ? dit(seul) : `${xs.length} appareils ont une panne notée.`, suite].join(" "),
    ...(xs.length > 1
      ? {
          tableau: {
            colonnes: ["Appareil", "Signalée le", "Réparée le"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map(({ x, p }) => [
                nom(x),
                jour(p.at),
                p.status !== "resolu" ? "Pas encore" : p.resolvedAt ? jour(p.resolvedAt) : "Donnée manquante",
              ]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres appareils.` } : {}),
          },
        }
      : { liens: [fiche(seul.p)] }),
  };
}

export async function repondreReparees(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, site, tousSites, compte } = e;
  if (compte || l.ordre) return null;
  const t = normaliser(e.motsEcrits);
  if (!panneRevenue(t) || !hasPermission(ctx, "maintenance.view") || sujetPermis(ctx, vue.view, "pannes") !== "oui")
    return null;
  const sites = site.id ? tousSites.filter((s) => s.id === site.id) : tousSites;
  if (!sites.length) return null;
  const lu = await revenue(e, sites, t);
  if (!lu) return null;
  return c.fin(
    [
      bloc({
        sujet: "pannes",
        titre: "",
        portee: sites.length > 1 ? "tous les établissements" : sites[0]!.name,
        certitude: "sure",
        sources: ["Administratif › pannes et entretien"],
        liens: [{ href: "/administratif/pannes", label: "Pannes et entretien" }],
        ...lu,
      }),
    ],
    [],
  );
}

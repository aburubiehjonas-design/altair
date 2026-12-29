/**
 * Passages des dépanneurs, faits ou prévus, suite des devis et attestations de vigilance (audit 360°, chantier 06, tour 95,
 * C06-249 à C06-251). « Un passage est prévu cette semaine ? » donnait la prévision du chiffre d'affaires. Lecture seule.
 */
import { and, desc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { type AccessContext, hasPermission } from "@/lib/auth/permissions";
import { db, schema } from "@/lib/db/pool";
import { pluriel } from "@/lib/format/pluriel";
import { lirePeriode } from "@/lib/ialtair/periode";
import { passagesDemandes, suiviDevis, vigilanceDemandee } from "@/lib/ialtair/reparateurs";
import { dayWords } from "@/lib/maintenance/passage";
import { type Bloc } from "@/lib/ialtair/reponse";
import { supplierVigilance } from "@/lib/services/administratif/administratif-remises";
import { equipmentRegister } from "@/lib/services/compliance/maintenance";
import { listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { closureOn } from "@/lib/services/administratif/administratif-fermetures";
import { reglagesJour } from "@/lib/services/haccp/reglages-jour";
import { plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { amountText, costAwaited } from "@/lib/services/compliance/maintenance-repairs-commun";
import { LIGNES_MAX } from "@/lib/services/steering/ialtair-commun";
import { type Echange } from "@/lib/services/steering/ialtair-echange";
import { sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { equipementsNommes, lire, typeEcrit } from "@/lib/services/steering/ialtair-reparations";
import { addDays } from "@/lib/team/planning";

type Site = { id: string; name: string };
type Lu = Partial<Bloc> & { texte: string };
const E = schema.equipment,
  P = schema.maintenanceIssues,
  Q = schema.maintenanceQuotes,
  V = schema.maintenanceInterventions;
const fr = (d: string) => d.split("-").reverse().join("/");
const ids = (sites: Site[]) => sites.map((s) => s.id);
const nomme = (sites: Site[], site: string, nom: string) =>
  sites.length > 1 ? `${sites.find((s) => s.id === site)!.name} : ${nom}` : nom;
const suite = (n: number, quoi: string) => (n > LIGNES_MAX ? { reste: `${n - LIGNES_MAX} autres ${quoi}.` } : {});

const pannesOuvertes = (e: Echange, sites: Site[]) =>
  db
    .select({ id: P.id, site: P.establishmentId, name: E.name, kind: E.kind, titre: P.title })
    .from(P)
    .innerJoin(E, eq(E.id, P.equipmentId))
    .where(
      and(
        eq(P.organizationId, e.ctx.organizationId),
        inArray(P.establishmentId, ids(sites)),
        ne(P.status, "resolu"),
        isNull(E.archivedAt),
      ),
    )
    .orderBy(P.reportedAt);

/** Rendez-vous pris avec les dépanneurs, pannes et entretiens confondus ; `null` si aucun n'est noté (C06-214). */
export async function passagesPrevus(
  ctx: AccessContext,
  sites: Site[],
  today: string,
  now: Date,
  jusqua: string | null = null,
) {
  const org = ctx.organizationId;
  const lus = await Promise.all(
    sites.map(async (s) => {
      const [ouvertes, parc] = await Promise.all([
        listIssues(ctx, s.id, { openOnly: true }),
        equipmentRegister(ctx, s.id, now),
      ]);
      const [reparations, entretiens] = await Promise.all([
        plannedVisits(
          org,
          "maintenance_issue",
          ouvertes.map((x) => x.id),
        ),
        plannedVisits(
          org,
          "equipment",
          parc.map((x) => x.equipment.id),
        ),
      ]);
      const st = await reglagesJour(db, s.id);
      return [
        ...ouvertes.map((x) => ({ nom: x.equipmentName, pour: `Panne : ${x.title}`, le: reparations.get(x.id) })),
        ...parc.map((x) => ({ nom: x.equipment.name, pour: "Entretien", le: entretiens.get(x.equipment.id) })),
      ].flatMap(({ nom, pour, le }) =>
        le ? [{ nom: nomme(sites, s.id, nom), pour, le, ferme: !!closureOn(st, le) }] : [],
      );
    }),
  );
  const passages = lus
    .flat()
    .filter((p) => !jusqua || p.le <= jusqua)
    .sort((a, b) => a.le.localeCompare(b.le));
  if (!passages.length) return null;
  // Un jour dépassé sans intervention notée n'est pas un passage à venir : il se dit à part.
  const suivant = passages.find((p) => p.le >= today);
  const depasses = passages.filter((p) => p.le < today).length;
  return {
    titre: "Passages prévus",
    texte: [
      suivant
        ? `Prochain passage ${dayWords(suivant.le)}, pour « ${suivant.nom} ».${suivant.ferme ? " Le restaurant est noté fermé ce jour-là : prévoyez quelqu'un pour ouvrir." : ""}`
        : "Aucun passage à venir n'est noté.",
      depasses
        ? `${pluriel(depasses, "passage prévu", "passages prévus")} à une date dépassée, sans intervention notée.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    tableau: {
      colonnes: ["Équipement", "Pour", "Prévu le"],
      lignes: passages.slice(0, LIGNES_MAX).map((p) => [p.nom, p.pour, p.ferme ? `${fr(p.le)}, fermé` : fr(p.le)]),
      ...suite(passages.length, "passages"),
    },
  };
}

/** « Un passage est prévu cette semaine ? » : jusqu'à dimanche, même si la période lue s'arrête hier pour les ventes. */
async function aVenir(e: Echange, sites: Site[], t: string): Promise<Lu> {
  const semaine = lire("cette semaine").test(t) ? lirePeriode(t, e.today)?.period.from : null;
  return (
    (await passagesPrevus(e.ctx, sites, e.today, e.now, semaine ? addDays(semaine, 6) : null)) ?? {
      titre: "Passages prévus",
      texte: `Aucun passage de dépanneur n'est noté${semaine ? " cette semaine" : ""}.`,
      certitude: "absente",
      aSavoir: ["Le jour d'un passage se note sur la panne, ou sur la fiche de l'équipement."],
    }
  );
}

/** Interventions notées, sur la période dite ou les douze derniers mois. */
async function faits(e: Echange, sites: Site[], t: string): Promise<Lu> {
  const lue = lirePeriode(t, e.today)?.period;
  const du = lue?.from ?? addDays(e.today, -364),
    au = lue && lue.to < addDays(e.today, -1) ? lue.to : e.today;
  const lus = await db
    .select({
      on: V.performedOn,
      site: V.establishmentId,
      id: E.id,
      name: E.name,
      kind: E.kind,
      qui: V.provider,
      quoi: V.description,
    })
    .from(V)
    .innerJoin(E, eq(E.id, V.equipmentId))
    .where(
      and(
        eq(V.organizationId, e.ctx.organizationId),
        inArray(V.establishmentId, ids(sites)),
        isNull(V.cancelledAt),
        gte(V.performedOn, du),
        lte(V.performedOn, au),
      ),
    )
    .orderBy(desc(V.performedOn), desc(V.createdAt));
  const vises = equipementsNommes(t, lus);
  const ecrit = typeEcrit(t);
  const xs = vises.length || ecrit ? vises : lus;
  const quand = du === au ? `le ${fr(du)}` : `du ${fr(du)} au ${fr(au)}`;
  if (!xs.length)
    return {
      titre: "Interventions",
      texte: `Aucune intervention n'est notée ${quand}${ecrit ? ` pour « ${ecrit} »` : ""}.`,
      certitude: "absente",
    };
  const [x] = xs as [(typeof xs)[number]];
  return {
    titre: "Interventions",
    texte: `${xs.length > 1 ? `${pluriel(xs.length, "intervention notée", "interventions notées")} ${quand}. La dernière` : "Dernière intervention"} : le ${fr(x.on)} sur « ${nomme(sites, x.site, x.name)} », ${
      x.qui ? `par ${x.qui}` : "réparateur non noté"
    } (${x.quoi}).`,
    ...(xs.length > 1
      ? {
          tableau: {
            colonnes: ["Jour", "Équipement", "Réparateur", "Travail"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((y) => [fr(y.on), nomme(sites, y.site, y.name), y.qui ?? "—", y.quoi.slice(0, 80)]),
            ...suite(xs.length, "interventions"),
          },
        }
      : { liens: [{ href: `/administratif/pannes/${x.id}`, label: "Ouvrir sa fiche" }] }),
  };
}

async function refuses(e: Echange, sites: Site[]): Promise<Lu> {
  const xs = await db
    .select({
      site: Q.establishmentId,
      name: E.name,
      repairer: Q.repairer,
      ht: Q.amountHt,
      ttc: Q.amountTtc,
      motif: Q.decisionNote,
    })
    .from(Q)
    .innerJoin(P, eq(P.id, Q.issueId))
    .innerJoin(E, eq(E.id, P.equipmentId))
    .where(
      and(
        eq(Q.organizationId, e.ctx.organizationId),
        inArray(Q.establishmentId, ids(sites)),
        eq(Q.status, "refuse"),
        gte(Q.decidedAt, new Date(`${addDays(e.today, -364)}T00:00:00Z`)),
      ),
    )
    .orderBy(desc(Q.decidedAt));
  return {
    titre: "Devis refusés",
    texte: xs.length
      ? `${pluriel(xs.length, "devis refusé", "devis refusés")} sur les douze derniers mois.`
      : "Aucun devis de réparation refusé sur les douze derniers mois.",
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Équipement", "Réparateur", "Montant", "Motif"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((x) => [nomme(sites, x.site, x.name), x.repairer, amountText(x.ht, x.ttc), x.motif ?? "—"]),
            ...suite(xs.length, "devis"),
          },
        }
      : {}),
  };
}

async function sansDevis(e: Echange, sites: Site[]): Promise<Lu> {
  const pannes = await pannesOuvertes(e, sites);
  const avec = pannes.length
    ? await db
        .selectDistinct({ id: Q.issueId })
        .from(Q)
        .where(
          and(
            inArray(
              Q.issueId,
              pannes.map((p) => p.id),
            ),
            ne(Q.status, "refuse"),
          ),
        )
    : [];
  const xs = pannes.filter((p) => !avec.some((q) => q.id === p.id));
  return {
    titre: "Pannes sans devis",
    texte: !pannes.length
      ? "Aucune panne n'est en cours."
      : xs.length
        ? `${pluriel(xs.length, "panne")} en cours sans devis, sur ${pannes.length}.`
        : "Chaque panne en cours a un devis.",
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Équipement", "Problème"],
            lignes: xs.slice(0, LIGNES_MAX).map((x) => [nomme(sites, x.site, x.name), x.titre]),
            ...suite(xs.length, "pannes"),
          },
          aSavoir: ["Un devis n'est pas toujours utile : sous garantie ou sous contrat, appelez d'abord la société."],
        }
      : {}),
  };
}

/** Devis acceptés dont le coût reste à venir : la même liste que sur la page des coûts. */
async function sansFacture(e: Echange, sites: Site[]): Promise<Lu> {
  const xs = await db
    .select({ site: Q.establishmentId, name: E.name, repairer: Q.repairer, ht: Q.amountHt, ttc: Q.amountTtc })
    .from(Q)
    .innerJoin(P, eq(P.id, Q.issueId))
    .innerJoin(E, eq(E.id, P.equipmentId))
    .where(
      and(
        eq(Q.organizationId, e.ctx.organizationId),
        inArray(Q.establishmentId, ids(sites)),
        eq(Q.status, "valide"),
        costAwaited,
      ),
    )
    .orderBy(desc(Q.decidedAt));
  return {
    titre: "Factures de réparation attendues",
    texte: xs.length
      ? `${pluriel(xs.length, "devis accepté attend", "devis acceptés attendent")} sa facture.`.replace(
          /attendent sa facture/,
          "attendent leur facture",
        )
      : "Aucune facture de réparation n'est attendue.",
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Équipement", "Réparateur", "Devis accepté"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((x) => [nomme(sites, x.site, x.name), x.repairer, amountText(x.ht, x.ttc)]),
            ...suite(xs.length, "devis"),
          },
        }
      : {}),
    aSavoir: ["Une réparation faite sans devis accepté n'est pas comptée ici."],
    liens: [{ href: "/administratif/pannes/couts", label: "Coûts de réparation" }],
  };
}

async function vigilance(e: Echange, sites: Site[]): Promise<Lu> {
  const lus = await Promise.all(sites.map((s) => supplierVigilance(e.ctx, s.id, e.today)));
  if (lus.every((x) => !x))
    return {
      titre: "Attestations de vigilance",
      texte: "Aucune attestation de vigilance n'est notée, et aucun prestataire n'est suivi dans les Achats.",
      certitude: "absente",
      liens: [{ href: "/administratif/securite", label: "Ouvrir le registre de sécurité" }],
      sources: ["Administratif › Registre de sécurité"],
    };
  // L'attestation vaut pour toute l'organisation : une société suivie à deux adresses ne compte qu'une fois.
  const par = new Map(lus.flatMap((x) => x?.rows ?? []).map((r) => [r.supplierId, r]));
  const suivis = [...par.values()].filter((r) => r.concerned || r.performedOn);
  const xs = suivis.filter((r) => !r.dueOn || r.dueOn < e.today);
  return {
    titre: "Attestations de vigilance",
    texte: !suivis.length
      ? "Aucun prestataire ne dépasse le seuil d'achats, et aucune attestation n'est notée."
      : xs.length
        ? `${pluriel(xs.length, "attestation")} à demander, sur ${pluriel(suivis.length, "prestataire suivi", "prestataires suivis")}.`
        : `Rien à demander : ${pluriel(suivis.length, "prestataire suivi est", "prestataires suivis sont")} à jour.`,
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Prestataire", "Attestation"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((r) => [r.name, r.dueOn ? `À renouveler depuis le ${fr(r.dueOn)}` : "Jamais notée"]),
            ...suite(xs.length, "prestataires"),
          },
        }
      : {}),
    liens: [{ href: "/administratif/securite#vigilance", label: "Ouvrir les attestations" }],
    sources: ["Administratif › Registre de sécurité"],
  };
}

/** `t` : la question écrite, normalisée. `null` : une autre réponse s'en charge. */
export async function repondrePassages(e: Echange, sites: Site[], t: string): Promise<Lu | null> {
  const { ctx, vue } = e;
  if (vigilanceDemandee(t) && hasPermission(ctx, "compliance.manage")) return vigilance(e, sites);
  if (sujetPermis(ctx, vue.view, "pannes") !== "oui") return null;
  const quel = suiviDevis(t);
  if (quel && seesRepairCosts(ctx))
    return quel === "refuses" ? refuses(e, sites) : quel === "sans_devis" ? sansDevis(e, sites) : sansFacture(e, sites);
  const passages = passagesDemandes(t);
  if (!passages) return null;
  return passages === "a_venir" ? aVenir(e, sites, t) : faits(e, sites, t);
}

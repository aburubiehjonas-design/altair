/**
 * Devis d'une panne, société de dépannage nommée, annuaire et dégraissage de la hotte (audit 360°, chantier 06, tour 94,
 * C06-243 à C06-248). « Le numéro de Froid Fictif » donnait les températures, « le devis du four est accepté ? » un guide.
 * Lecture seule ; les montants suivent la règle des pages.
 */
import { and, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { companyKey, formatPhone, tradeOf } from "@/lib/administratif/directory";
import { hasPermission } from "@/lib/auth/permissions";
import { db, schema } from "@/lib/db/pool";
import { Money, formatEUR } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { controlesDemandes } from "@/lib/ialtair/controles";
import { lirePeriode } from "@/lib/ialtair/periode";
import {
  demandeReparateur,
  hotteNettoyee,
  metierDemande,
  prestatairesDemandes,
  regleReparateur,
  societesNommees,
  type DemandeReparateur,
} from "@/lib/ialtair/reparateurs";
import { type Bloc, type Reponse } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
import { contactDirectory } from "@/lib/services/administratif/administratif-annuaire";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { formerCompanyNames, retiredCompanies } from "@/lib/services/compliance/maintenance-contacts";
import { costLines } from "@/lib/services/compliance/maintenance-couts";
import { seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { amountText } from "@/lib/services/compliance/maintenance-repairs-commun";
import { LIGNES_MAX } from "@/lib/services/steering/ialtair-commun";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc, blocDefinition, sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { repondrePassages } from "@/lib/services/steering/ialtair-passages";
import { AUTRE_DEVIS, equipementsNommes, lire } from "@/lib/services/steering/ialtair-reparations";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

type Site = { id: string; name: string };
type Lu = Partial<Bloc> & { texte: string };
const E = schema.equipment,
  P = schema.maintenanceIssues,
  Q = schema.maintenanceQuotes,
  V = schema.maintenanceInterventions;
const fr = (d: string) => d.split("-").reverse().join("/");
const ids = (sites: Site[]) => sites.map((s) => s.id);
const ANNUAIRE = { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" };
const FICHE = (id: string) => ({ href: `/administratif/pannes/${id}`, label: "Ouvrir sa fiche" });

const DEVIS = lire("devis");
const UN_REPARATEUR = lire("reparateurs?|depanneurs?|techniciens?|reparations?|pannes?");
const DECISIONS: Record<string, string> = {
  a_valider: "attend votre accord",
  valide: "est accepté",
  refuse: "est refusé",
};

/** Où en est le devis d'un équipement nommé, ou celui « du réparateur » pour les pannes en cours. */
async function devis(e: Echange, sites: Site[], t: string): Promise<Lu | null> {
  if (!DEVIS.test(t) || AUTRE_DEVIS.test(t)) return null;
  const org = e.ctx.organizationId;
  const materiel = await db
    .select({ id: E.id, name: E.name, kind: E.kind })
    .from(E)
    .where(and(eq(E.organizationId, org), inArray(E.establishmentId, ids(sites)), isNull(E.archivedAt)));
  const vises = equipementsNommes(t, materiel);
  // « Refuse le devis de Froid Fictif » n'était pas compris : la société désigne aussi le devis (C06-257).
  const [societe] = vises.length
    ? []
    : societesNommees(
        t,
        (
          await db
            .selectDistinct({ name: Q.repairer })
            .from(Q)
            .where(and(eq(Q.organizationId, org), inArray(Q.establishmentId, ids(sites))))
        ).map((x) => x.name),
      );
  const general =
    !vises.length && UN_REPARATEUR.test(t) && lire("envoye\\w*|recu\\w*|arrive\\w*|donne\\w*|accepte\\w*").test(t);
  if (!vises.length && !societe && !general) return null;
  const tous = await db
    .select({
      name: E.name,
      site: Q.establishmentId,
      panne: P.id,
      repairer: Q.repairer,
      status: Q.status,
      ht: Q.amountHt,
      ttc: Q.amountTtc,
      recu: Q.receivedOn,
      decide: Q.decidedAt,
    })
    .from(Q)
    .innerJoin(P, eq(P.id, Q.issueId))
    .innerJoin(E, eq(E.id, P.equipmentId))
    .where(
      and(
        eq(Q.organizationId, org),
        inArray(Q.establishmentId, ids(sites)),
        isNull(E.archivedAt),
        vises.length
          ? inArray(
              E.id,
              vises.map((x) => x.id),
            )
          : societe
            ? undefined
            : ne(P.status, "resolu"),
      ),
    )
    .orderBy(desc(Q.receivedOn), desc(Q.createdAt))
    .limit(200);
  const lus = societe ? tous.filter((x) => companyKey(x.repairer) === companyKey(societe)) : tous;
  const nom = vises.length === 1 ? `« ${vises[0]!.name} »` : null;
  const titre = "Devis de réparation";
  if (!lus.length)
    return {
      titre,
      texte: nom ? `Aucun devis n'est noté pour ${nom}.` : "Aucun devis n'est noté pour les pannes en cours.",
      certitude: "absente",
      aSavoir: ["Un devis reçu s'ajoute sur la fiche de la panne : ALTAIR lit le PDF."],
      ...(nom ? { liens: [FICHE(vises[0]!.id)] } : {}),
    };
  const [x] = lus as [(typeof lus)[number]];
  const montant = (q: typeof x) => amountText(q.ht, q.ttc);
  return {
    titre,
    texte: `Le ${lus.length > 1 ? "dernier devis" : "devis"} pour « ${sites.length > 1 ? `${sites.find((s) => s.id === x.site)!.name} : ${x.name}` : x.name} » ${DECISIONS[x.status]}${
      x.decide && x.status !== "a_valider" ? ` depuis le ${fr(todayParis(x.decide))}` : ""
    } : ${x.repairer}, ${montant(x)}, reçu le ${fr(x.recu)}.`,
    ...(lus.length > 1
      ? {
          tableau: {
            colonnes: ["Équipement", "Réparateur", "Montant", "État"],
            lignes: lus
              .slice(0, LIGNES_MAX)
              .map((q) => [
                sites.length > 1 ? `${sites.find((s) => s.id === q.site)!.name} : ${q.name}` : q.name,
                q.repairer,
                montant(q),
                q.status === "a_valider" ? "À valider" : q.status === "valide" ? "Accepté" : "Refusé",
              ]),
            ...(lus.length > LIGNES_MAX ? { reste: `${lus.length - LIGNES_MAX} autres devis.` } : {}),
          },
        }
      : {}),
    ...(x.status === "a_valider"
      ? { aSavoir: ["Il s'accepte ou se refuse sur la fiche de la panne, jamais ici."] }
      : {}),
    liens: [{ href: `/maintenance/pannes/${x.panne}`, label: "Ouvrir la panne" }],
  };
}

/** Sociétés citées par les visites, les fiches et les devis : leurs noms seulement, pour les reconnaître dans la question. */
async function nomsDeSocietes(org: string, ici: string[]): Promise<string[]> {
  const lus = await Promise.all([
    db
      .selectDistinct({ name: E.servicePartner })
      .from(E)
      .where(and(eq(E.organizationId, org), inArray(E.establishmentId, ici))),
    db
      .selectDistinct({ name: V.provider })
      .from(V)
      .where(and(eq(V.organizationId, org), inArray(V.establishmentId, ici))),
    db
      .selectDistinct({ name: Q.repairer })
      .from(Q)
      .where(and(eq(Q.organizationId, org), inArray(Q.establishmentId, ici))),
  ]);
  return lus.flat().flatMap((x) => (x.name ? [x.name] : []));
}

/**
 * « Le numéro de Froid Bastille », avec un restaurant « Café Bastille » : le mot commun faisait chercher dans cette seule
 * adresse, et retirait la moitié du nom de la société (C06-260).
 */
async function societePlutotQueSite(e: Echange): Promise<boolean> {
  const { site, tousSites, ditBrut } = e;
  if (!DEVIS.test(ditBrut) && !demandeReparateur(ditBrut)) return false;
  const nom = tousSites.find((s) => s.id === site.id)?.name;
  if (!nom || ` ${ditBrut} `.includes(` ${normaliser(nom)} `)) return false;
  return societesNommees(ditBrut, await nomsDeSocietes(e.ctx.organizationId, ids(tousSites))).length > 0;
}

/** Une société de dépannage écrite en toutes lettres : son numéro, son dernier passage ou ce qu'elle a coûté. */
async function societe(e: Echange, sites: Site[], t: string, quoi: DemandeReparateur): Promise<Lu | null> {
  const { ctx } = e;
  const org = ctx.organizationId;
  const montants = seesRepairCosts(ctx);
  const C = schema.directoryContacts,
    F = schema.maintenanceInvoices;
  const ici = ids(sites);
  const [materiel, passages, devises, factures, annuaire, anciens] = await Promise.all([
    db
      .select({ name: E.servicePartner, phone: E.servicePhone })
      .from(E)
      .where(and(eq(E.organizationId, org), inArray(E.establishmentId, ici), isNotNull(E.servicePartner))),
    db
      .select({ name: V.provider, on: V.performedOn, quoi: V.description, id: E.id, sur: E.name })
      .from(V)
      .innerJoin(E, eq(E.id, V.equipmentId))
      .where(
        and(eq(V.organizationId, org), inArray(V.establishmentId, ici), isNull(V.cancelledAt), isNotNull(V.provider)),
      )
      .orderBy(desc(V.performedOn), desc(V.createdAt)),
    montants
      ? db
          .selectDistinct({ name: Q.repairer })
          .from(Q)
          .where(and(eq(Q.organizationId, org), inArray(Q.establishmentId, ici)))
      : [],
    montants
      ? db
          .selectDistinct({ name: F.repairer })
          .from(F)
          .where(and(eq(F.organizationId, org), inArray(F.establishmentId, ici), isNull(F.cancelledAt)))
      : [],
    db
      .select({ name: C.name, phone: C.phone })
      .from(C)
      .where(and(eq(C.organizationId, org), inArray(C.establishmentId, ici), isNull(C.archivedAt))),
    Promise.all(ici.map((id) => formerCompanyNames(org, id, db))).then((l) => new Map(l.flatMap((m) => [...m]))),
  ]);
  // Renommée dans l'annuaire : ses passages et ses factures gardent l'ancien nom, c'est la même société (C06-387).
  const actuel = (nom: string) => anciens.get(companyKey(nom)) ?? nom;
  // Une société notée dans l'annuaire seulement : son numéro se donne aussi, à qui peut ouvrir l'annuaire (C06-367).
  const auRepertoire = quoi === "numero" && hasPermission(ctx, "compliance.view") ? annuaire : [];
  const noms = [...materiel, ...passages, ...devises, ...factures, ...auRepertoire].flatMap((x) =>
    x.name ? [x.name, actuel(x.name)] : [],
  );
  const nommees = [...new Map(societesNommees(t, noms).map((x) => [companyKey(actuel(x)), actuel(x)])).values()];
  if (nommees.length !== 1) return null;
  const nom = nommees[0]!,
    cle = companyKey(nom);
  const elle = (x: { name: string | null }) => !!x.name && companyKey(actuel(x.name)) === cle;
  if (quoi === "numero") {
    const brut = [...annuaire, ...materiel].find((x) => elle(x) && x.phone)?.phone ?? null;
    const tel = formatPhone(brut) ?? brut;
    // Retirée partout où l'on regarde : son numéro vient alors d'une fiche d'équipement (C06-414).
    const retraits = annuaire.some(elle) ? [] : await Promise.all(ici.map((id) => retiredCompanies(org, id, db)));
    const retiree = retraits
      .flatMap((m) => m.get(cle) ?? [])
      .sort()
      .at(-1);
    return {
      titre: nom,
      texte: tel ? `${nom} : ${tel}.` : `${nom} : son numéro n'est pas noté dans ALTAIR.`,
      certitude: tel ? "sure" : "absente",
      ...(tel
        ? retiree
          ? { aSavoir: [`Retiré de l'annuaire le ${fr(retiree)} : vérifiez qu'il vient encore.`] }
          : {}
        : { aSavoir: ["Il s'écrit dans l'annuaire, ou sur la fiche de l'équipement suivi par cette société."] }),
      ...(hasPermission(ctx, "compliance.view") ? { liens: [ANNUAIRE] } : {}),
    };
  }
  if (quoi === "venu") {
    const xs = passages.filter(elle);
    const [x] = xs;
    return x
      ? {
          titre: nom,
          texte: `${nom}, dernier passage : le ${fr(x.on)}, pour « ${x.sur} » (${x.quoi}).${xs.length > 1 ? ` ${xs.length} passages sont notés en tout.` : ""}`,
          liens: [FICHE(x.id)],
        }
      : { titre: nom, texte: `${nom} : aucun passage n'est noté.`, certitude: "absente" };
  }
  if (!montants) return null;
  // Un fournisseur de marchandises du même nom : ses factures d'achat répondent.
  const S = schema.suppliers;
  const fournisseurs = await db
    .select({ name: S.name })
    .from(S)
    .where(and(eq(S.organizationId, org), isNull(S.deletedAt)));
  if (fournisseurs.some(elle)) return null;
  const lue = lirePeriode(e.l.texte, e.today)?.period;
  const du = lue?.from ?? addDays(e.today, -364),
    au = lue && lue.to < addDays(e.today, -1) ? lue.to : e.today;
  const lignes = (await Promise.all(ici.map((id) => costLines(ctx, id, du, au))))
    .flat()
    .filter((x) => elle({ name: x.repairer }));
  const ht = lignes.filter((x) => x.amountHt !== null);
  const total = ht.reduce((n, x) => n.add(Money.of(x.amountHt!)), Money.zero());
  const quand = `du ${fr(du)} au ${fr(au)}`;
  return {
    titre: nom,
    texte: ht.length
      ? `${nom} : ${formatEUR(total)} HT ${quand}, pour ${pluriel(ht.length, "dépense notée", "dépenses notées")}.`
      : `Aucun montant hors taxes n'est noté pour ${nom} ${quand}.`,
    certitude: !ht.length ? "absente" : ht.length < lignes.length ? "partielle" : "sure",
    aSavoir: [
      "Je compte ses factures rattachées aux équipements et ses passages chiffrés, payés ou non.",
      ...(ht.length < lignes.length
        ? [`${pluriel(lignes.length - ht.length, "facture")} sans montant HT, hors de ce total.`]
        : []),
    ],
    liens: [{ href: "/administratif/pannes/couts", label: "Coûts de réparation" }],
  };
}

/** « Liste des prestataires », « quel est mon frigoriste ? » : l'annuaire et les sociétés déjà citées ailleurs. */
async function annuaire(e: Echange, sites: Site[], metier: ReturnType<typeof metierDemande>): Promise<Lu> {
  const fournisseurs = new Set<string>();
  const lus = (
    await Promise.all(
      sites.map(async (s) => {
        const d = await contactDirectory(e.ctx, s.id);
        for (const x of d.linked) if (x.source === "Achats") fournisseurs.add(x.id);
        return [
          ...d.contacts.map((x) => ({ ...x, ou: "Annuaire" })),
          ...d.linked.filter((x) => x.source === "HACCP").map((x) => ({ ...x, ou: "HACCP" })),
          ...d.leads.map((x) => ({ ...x, ou: "Pas encore dans l'annuaire" })),
        ].map((x) => ({ site: s.name, nom: x.name, metier: x.trade as string, tel: x.phone, ou: x.ou }));
      }),
    )
  ).flat();
  const xs = metier ? lus.filter((x) => x.metier === metier.code) : lus;
  const titre = metier ? tradeOf(metier.code).label : "Vos prestataires";
  if (!xs.length)
    return {
      titre: metier ? "Coordonnées utiles" : titre,
      texte: metier
        ? `Aucun ${metier.dit.replace(/s$/, "")} n'est noté dans votre annuaire.`
        : "Votre annuaire est vide.",
      certitude: "absente",
      liens: [ANNUAIRE],
    };
  const seul = xs.length === 1 ? xs[0]! : null;
  return {
    titre,
    texte: seul
      ? `${seul.nom} : ${seul.tel ?? "numéro non noté"}.`
      : `${pluriel(xs.length, "société notée", "sociétés notées")}.`,
    ...(seul
      ? {}
      : {
          tableau: {
            colonnes: ["Société", "Métier", "Téléphone"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((x) => [sites.length > 1 ? `${x.site} : ${x.nom}` : x.nom, tradeOf(x.metier).label, x.tel ?? "—"]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres sociétés.` } : {}),
          },
        }),
    ...(!metier && fournisseurs.size
      ? { aSavoir: [`${pluriel(fournisseurs.size, "fournisseur")} de marchandises en plus, dans le module Achats.`] }
      : {}),
    liens: [ANNUAIRE],
  };
}

const NETTOYAGE_DE_HOTTE =
  "Le nettoyage de la hotte et de ses conduits se fait au moins une fois par an, par un professionnel.";

/** Le dernier nettoyage écrit au registre, restaurant par restaurant ; null quand la personne ne peut pas l'ouvrir. */
async function hottesDuRegistre(e: Echange, sites: Site[]): Promise<{ name: string; on: string | null }[] | null> {
  if (!hasPermission(e.ctx, "compliance.view")) return null;
  return Promise.all(
    sites.map(async (s) => ({
      name: s.name,
      on: (await safetyRegister(e.ctx, s.id, e.today)).due.find((d) => d.topic === "hotte")?.last?.performedOn ?? null,
    })),
  );
}

/** Aucun entretien sur la fiche : la date du registre, ou le dire. « La hotte est aux normes ? » restait incompris (C06-464). */
async function hotteAuRegistre(e: Echange, sites: Site[]): Promise<Lu> {
  const titre = "Entretien de la hotte";
  const lus = await hottesDuRegistre(e, sites);
  // Le registre fermé à cette personne : on le dit, sans affirmer que rien n'est noté (C06-466).
  if (!lus)
    return {
      titre,
      texte:
        "Je ne peux pas le dire : la fiche de la hotte ne porte aucun entretien, et votre compte n'ouvre pas le registre de sécurité. Demandez à la direction.",
      certitude: "absente",
      aSavoir: [NETTOYAGE_DE_HOTTE],
    };
  const liens = [{ href: "/administratif/securite", label: "Ouvrir le registre de sécurité" }];
  const dates = lus.filter((x) => x.on);
  if (!dates.length)
    return {
      titre,
      texte: "Aucun entretien de hotte n'est noté : je ne peux pas dire si elle est à jour.",
      certitude: "absente",
      aSavoir: [NETTOYAGE_DE_HOTTE],
      liens,
    };
  const lignes = lus.map(
    (x) =>
      `${lus.length > 1 ? `${x.name} : ` : ""}${x.on ? `dernier nettoyage le ${fr(x.on)}` : "aucun nettoyage noté"}`,
  );
  return {
    titre,
    texte: `Au registre de sécurité, ${lignes.join(" ; ")}. Seul le rapport du professionnel dit si elle est conforme.`,
    ...(dates.length < lus.length ? { certitude: "partielle" as const } : {}),
    liens,
  };
}

/** Les restaurants sans entretien sur une fiche : leur date au registre, ou rien de noté (C06-466). */
async function autresHottes(e: Echange, sites: Site[]): Promise<string[]> {
  if (!sites.length) return [];
  const lus = await hottesDuRegistre(e, sites);
  return lus
    ? lus.map((x) => `${x.name} : ${x.on ? `nettoyage au registre le ${fr(x.on)}` : "aucun entretien de hotte noté"}.`)
    : [`Rien sur la fiche de la hotte pour ${sites.map((s) => s.name).join(", ")}.`];
}

/** Le dégraissage noté sur la fiche de chaque hotte, quand il est plus récent que la ligne du registre de sécurité. */
async function hotte(e: Echange, sites: Site[], t: string): Promise<Lu | null> {
  const lues = await db
    .selectDistinctOn([V.equipmentId], {
      on: V.performedOn,
      qui: V.provider,
      suite: V.nextDueOn,
      id: E.id,
      name: E.name,
      site: V.establishmentId,
    })
    .from(V)
    .innerJoin(E, eq(E.id, V.equipmentId))
    .where(
      and(
        eq(V.organizationId, e.ctx.organizationId),
        inArray(V.establishmentId, ids(sites)),
        isNull(V.cancelledAt),
        isNull(E.archivedAt),
        eq(E.kind, "hotte"),
        // Une réparation du moteur n'est pas un dégraissage.
        inArray(V.kind, ["preventive", "reglementaire"]),
      ),
    )
    .orderBy(V.equipmentId, desc(V.performedOn), desc(V.createdAt));
  if (!lues.length) return /(?<= |^)a jour(?= |$)/.test(t) ? await hotteAuRegistre(e, sites) : null;
  // Le registre sait répondre et il est au moins aussi récent : sa réponse dit aussi l'état du contrôle.
  if (hasPermission(e.ctx, "compliance.view") && controlesDemandes(t)) {
    const registres = await Promise.all(
      sites.map(async (s) => ({ id: s.id, r: await safetyRegister(e.ctx, s.id, e.today) })),
    );
    const auRegistre = (x: (typeof lues)[number]) =>
      registres
        .find((r) => r.id === x.site)!
        .r.due.some((d) => d.topic === "hotte" && d.last && d.last.performedOn >= x.on);
    if (lues.every(auRegistre)) return null;
  }
  const xs = lues.sort((a, b) => b.on.localeCompare(a.on));
  const nom = (x: (typeof lues)[number]) =>
    sites.length > 1 ? `${sites.find((s) => s.id === x.site)!.name} : ${x.name}` : x.name;
  const suite = (x: (typeof lues)[number]) =>
    !x.suite
      ? "aucune prochaine date n'est notée"
      : `${x.suite < e.today ? "à refaire depuis le" : "prochaine date le"} ${fr(x.suite)}`;
  const [x] = xs as [(typeof xs)[number]];
  return {
    titre: "Entretien de la hotte",
    texte:
      xs.length === 1
        ? `« ${nom(x)} » : dernier entretien le ${fr(x.on)}, par ${x.qui ?? "une société dont le nom n'est pas noté"} ; ${suite(x)}.`
        : `${xs.length} hottes ont un entretien noté.`,
    ...(xs.length > 1
      ? {
          tableau: {
            colonnes: ["Hotte", "Dernier entretien", "Par", "Prochaine date"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((y) => [nom(y), fr(y.on), y.qui ?? "—", y.suite ? fr(y.suite) : "Non notée"]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres hottes.` } : {}),
          },
        }
      : { liens: [FICHE(x.id)] }),
    aSavoir: [
      "Je lis les passages notés sur la fiche de la hotte.",
      ...(await autresHottes(
        e,
        sites.filter((s) => !lues.some((y) => y.site === s.id)),
      )),
    ],
  };
}

export async function repondreDepanneurs(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, site, tousSites, compte } = e;
  if (compte || l.ordre) return null;
  const t = normaliser(e.motsEcrits);
  const regle = regleReparateur(t);
  if (regle && sujetPermis(ctx, vue.view, "pannes") === "oui") return c.fin([blocDefinition(regle, vue.view)], []);
  if (l.ouComment && !prestatairesDemandes(t)) return null;
  const partout = !site.id || (await societePlutotQueSite(e));
  const sites = partout ? tousSites : tousSites.filter((s) => s.id === site.id);
  if (!sites.length) return null;
  // La question entière : le nom d'une société y est encore complet.
  const dit = site.id && partout ? e.ditBrut : t;
  const metier = metierDemande(t);
  let lu: Lu | null = await repondrePassages(e, sites, t);
  let sources = ["Administratif › pannes et entretien"];
  if (!lu && sujetPermis(ctx, vue.view, "pannes") === "oui") {
    const quoi = demandeReparateur(dit);
    if (seesRepairCosts(ctx)) lu = await devis(e, sites, dit);
    if (!lu && quoi) lu = await societe(e, sites, dit, quoi);
    if (!lu && hotteNettoyee(t)) lu = await hotte(e, sites, t);
  }
  if (!lu && (metier || prestatairesDemandes(t)) && hasPermission(ctx, "compliance.view")) {
    lu = await annuaire(e, sites, metier);
    // « J'ai besoin d'un plombier », annuaire vide : le guide montre comment noter ses numéros utiles.
    if (lu.certitude === "absente" && /(?<= |^)besoin d(?= )/.test(t)) return null;
    sources = ["Administratif › Annuaire"];
  }
  if (!lu) return null;
  return c.fin(
    [
      bloc({
        sujet: "pannes",
        titre: "",
        portee: sites.length > 1 ? "tous les établissements" : sites[0]!.name,
        certitude: "sure",
        sources,
        liens: [{ href: "/administratif/pannes", label: "Pannes et entretien" }],
        ...lu,
      }),
    ],
    [],
  );
}

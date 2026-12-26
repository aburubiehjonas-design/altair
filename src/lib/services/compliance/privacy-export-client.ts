import { and, eq, asc, inArray, isNull, or } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { type ZipEntry } from "@/lib/files/zip";
import { writeAudit } from "@/lib/services/core/audit";
import { memesCoordonnees } from "@/lib/services/reservations/customers";
import { todayParis } from "@/lib/web/scope";
import { lecteurReel } from "@/lib/services/core/assistance-guard";
import {
  type PersonalExport,
  checkRequest,
  json,
  csvEntry,
  iso,
  requestsCsv,
  readme,
  CUSTOMER_EXPORT_TABLES,
  slug,
} from "@/lib/services/compliance/privacy-export-commun";
import { isUuid, PrivacyError, P } from "@/lib/services/compliance/privacy-commun";

/**
 * Export RGPD d'un client : fiche (consentements, anonymisation), réservations, devis, demandes commerciales, campagnes reçues.
 * privacy.manage ET customers.manage, et accès à toute l'organisation (un export complet est impossible pour un périmètre limité, K-137).
 * Montants repris tels qu'en base (texte), sans conversion en nombre à virgule flottante.
 */
export async function exportCustomerData(
  ctx: AccessContext,
  customerId: string,
  opts: { requestId?: string | null; ip?: string | null } = {},
  dbx: DB = defaultDb,
): Promise<PersonalExport> {
  assertPermission(ctx, "privacy.manage");
  assertPermission(ctx, "customers.manage");
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("establishment");
  if (!isUuid(customerId)) throw new PrivacyError("Client introuvable.", { code: "introuvable" });
  const org = ctx.organizationId;
  const [c] = await dbx
    .select()
    .from(schema.customers)
    .where(and(eq(schema.customers.id, customerId), eq(schema.customers.organizationId, org)));
  if (!c) throw new PrivacyError("Client introuvable.", { code: "introuvable" });
  const requestId = await checkRequest(ctx, opts.requestId, { customerId: c.id }, dbx);
  const entries: ZipEntry[] = [json("fiche.json", c)];
  const estName = new Map(
    (
      await dbx
        .select({ id: schema.establishments.id, name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, org))
    ).map((x) => [x.id, x.name]),
  );

  const R = schema.reservations;
  const res = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, org), eq(R.customerId, c.id)))
    .orderBy(asc(R.day), asc(R.time));
  entries.push(
    csvEntry(
      "reservations.csv",
      [
        "Établissement",
        "Date",
        "Heure",
        "Couverts",
        "Statut",
        "Origine",
        "Nom",
        "Téléphone",
        "E-mail",
        "Demande du client",
        "Note de l'équipe",
        "Créée le",
        "Annulée le",
        "Motif d'annulation",
      ],
      res.map((r) => [
        estName.get(r.establishmentId) ?? "",
        r.day,
        r.time,
        r.covers,
        r.status,
        r.source,
        r.name,
        r.phone,
        r.email,
        r.request,
        r.internalNote,
        iso(r.createdAt),
        iso(r.cancelledAt),
        r.cancelReason,
      ]),
    ),
  );

  const Q = schema.quotes;
  const quotes = await dbx
    .select()
    .from(Q)
    .where(and(eq(Q.organizationId, org), eq(Q.customerId, c.id)))
    .orderBy(asc(Q.issuedOn));
  entries.push(
    csvEntry(
      "devis.csv",
      [
        "Numéro",
        "Établissement",
        "Intitulé",
        "Événement le",
        "Invités",
        "Statut",
        "Émis le",
        "Valable jusqu'au",
        "Nom",
        "Société",
        "E-mail",
        "Téléphone",
        "Adresse",
        "Total HT",
        "TVA",
        "Total TTC",
        "Acompte",
      ],
      quotes.map((q) => [
        q.number,
        estName.get(q.establishmentId) ?? "",
        q.title,
        q.eventDate,
        q.guests,
        q.status,
        q.issuedOn,
        q.validUntil,
        q.clientName,
        q.clientCompany,
        q.clientEmail,
        q.clientPhone,
        q.clientAddress,
        q.totalHt,
        q.totalVat,
        q.totalTtc,
        q.depositAmount,
      ]),
    ),
  );
  // Sans l'empreinte du lien de signature : elle ne dit rien de la personne.
  entries.push(
    json(
      "devis.json",
      quotes.map(({ tokenHash: _lien, ...q }) => q),
    ),
  );

  const L = schema.leads;
  const sansFiche = memesCoordonnees(c, L.email, L.phone);
  const leads = await dbx
    .select()
    .from(L)
    // Une demande de groupe faite en ligne n'est liée à aucune fiche : retrouvée par l'adresse ou le numéro du client.
    .where(
      and(
        eq(L.organizationId, org),
        sansFiche ? or(eq(L.customerId, c.id), and(isNull(L.customerId), sansFiche)) : eq(L.customerId, c.id),
      ),
    )
    .orderBy(asc(L.createdAt));
  entries.push(
    csvEntry(
      "demandes_commerciales.csv",
      [
        "Établissement",
        "Intitulé",
        "Événement le",
        "Invités",
        "Budget annoncé TTC",
        "Contact",
        "Société",
        "E-mail",
        "Téléphone",
        "Étape",
        "Notes de l'équipe",
        "Créée le",
      ],
      leads.map((l) => [
        estName.get(l.establishmentId) ?? "",
        l.title,
        l.eventDate,
        l.guests,
        l.budgetTtc,
        l.contactName,
        l.company,
        l.email,
        l.phone,
        l.stage,
        l.notes,
        iso(l.createdAt),
      ]),
    ),
  );

  const LA = schema.leadActivities;
  const suivi = leads.length
    ? await dbx
        .select({ title: L.title, kind: LA.kind, text: LA.text, at: LA.createdAt })
        .from(LA)
        .innerJoin(L, eq(L.id, LA.leadId))
        .where(
          and(
            eq(LA.organizationId, org),
            inArray(
              LA.leadId,
              leads.map((l) => l.id),
            ),
          ),
        )
        .orderBy(asc(LA.createdAt))
    : [];
  entries.push(
    csvEntry(
      "demandes_suivi.csv",
      ["Demande", "Type", "Texte", "Le"],
      suivi.map((x) => [x.title, x.kind, x.text, iso(x.at)]),
    ),
  );

  const W = schema.reservationWaitlist;
  const reservees = res.map((r) => r.id);
  const attendu = or(
    memesCoordonnees(c, W.email, W.phone),
    reservees.length ? inArray(W.reservationId, reservees) : undefined,
  );
  const attente = attendu
    ? await dbx
        .select()
        .from(W)
        .where(and(eq(W.organizationId, org), attendu))
        .orderBy(asc(W.day), asc(W.timeFrom))
    : [];
  entries.push(
    csvEntry(
      "liste_attente.csv",
      ["Établissement", "Date", "De", "À", "Couverts", "Nom", "Téléphone", "E-mail", "Note", "Statut", "Créée le"],
      attente.map((x) => [
        estName.get(x.establishmentId) ?? "",
        x.day,
        x.timeFrom,
        x.timeTo,
        x.covers,
        x.name,
        x.phone,
        x.email,
        x.note,
        x.status,
        iso(x.createdAt),
      ]),
    ),
  );

  const CR = schema.campaignRecipients,
    MC = schema.marketingCampaigns;
  const camp = await dbx
    .select({
      email: CR.email,
      at: CR.createdAt,
      unsub: CR.unsubscribedAt,
      title: MC.title,
      subject: MC.subject,
      sentAt: MC.sentAt,
    })
    .from(CR)
    .innerJoin(MC, and(eq(MC.id, CR.campaignId), eq(MC.organizationId, org)))
    .where(and(eq(CR.organizationId, org), eq(CR.customerId, c.id)))
    .orderBy(asc(CR.createdAt));
  entries.push(
    csvEntry(
      "campagnes.csv",
      ["Campagne", "Objet", "Envoyée le", "Adresse", "Désabonné le"],
      camp.map((x) => [x.title, x.subject, iso(x.sentAt), x.email, iso(x.unsub)]),
    ),
  );

  const WS = schema.whatsappSends;
  const wa = await dbx
    .select()
    .from(WS)
    .where(and(eq(WS.organizationId, org), eq(WS.customerId, c.id)))
    .orderBy(asc(WS.createdAt));
  entries.push(
    csvEntry(
      "whatsapp.csv",
      ["Établissement", "Modèle", "Numéro", "Statut", "Créé le", "Envoyé le"],
      wa.map((x) => [
        estName.get(x.establishmentId) ?? "",
        x.template,
        x.phone,
        x.status,
        iso(x.createdAt),
        iso(x.sentAt),
      ]),
    ),
  );

  const LE = schema.loyaltyEvents;
  const loyalty = await dbx
    .select()
    .from(LE)
    .where(and(eq(LE.organizationId, org), eq(LE.customerId, c.id)))
    .orderBy(asc(LE.createdAt));
  entries.push(
    csvEntry(
      "fidelite.csv",
      ["Établissement", "Mouvement", "Visites", "Libellé", "Le"],
      loyalty.map((x) => [
        estName.get(x.establishmentId) ?? "",
        x.kind === "recompense" ? "Récompense remise" : "Ajustement",
        x.visits,
        x.label,
        iso(x.createdAt),
      ]),
    ),
  );

  const LC = schema.loyaltyCards;
  const cards = await dbx
    .select()
    .from(LC)
    .where(and(eq(LC.organizationId, org), eq(LC.customerId, c.id)))
    .orderBy(asc(LC.createdAt));
  entries.push(
    csvEntry(
      "carte_fidelite.csv",
      ["Établissement", "Carte", "Créée par", "Créée le", "Dernier tampon", "Apple Wallet", "Google Wallet"],
      cards.map((x) => [
        estName.get(x.establishmentId) ?? "",
        x.code,
        x.source === "inscription" ? "Le client (QR)" : "L'équipe",
        iso(x.createdAt),
        iso(x.lastStampAt),
        iso(x.appleWalletAt),
        iso(x.googleWalletAt),
      ]),
    ),
  );

  entries.push(await requestsCsv(ctx, eq(P.customerId, c.id), dbx));
  entries.unshift(
    await readme(
      ctx,
      dbx,
      c.anonymizedAt ? "client anonymisé" : `client ${[c.firstName, c.lastName].filter(Boolean).join(" ")}`,
      CUSTOMER_EXPORT_TABLES,
      [
        "notes de l'équipe et suivi des demandes : à relire avant remise, ils peuvent parler d'une autre personne",
        ...(c.anonymizedAt
          ? [
              `fiche anonymisée le ${c.anonymizedAt.toISOString()} : seules les données restantes figurent dans l'export`,
            ]
          : []),
      ],
    ),
  );

  const fileName = `rgpd-client-${slug(c.anonymizedAt ? "anonymise" : `${c.firstName ?? ""}-${c.lastName}`)}-${todayParis()}.zip`;
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.fileDownloads).values({
      organizationId: org,
      userId: lecteurReel(ctx),
      source: "privacy_export",
      entityId: c.id,
      fileName,
      sensitivity: "confidentiel",
      disposition: "zip",
      ip: opts.ip ?? null,
    });
    await writeAudit(tx, {
      organizationId: org,
      userId: ctx.userId,
      action: "privacy.export_customer",
      entityType: "customer",
      entityId: c.id,
      after: { customerId: c.id, requestId, files: entries.length },
      ip: opts.ip ?? null,
    });
  });
  return { fileName, entries, count: entries.length };
}

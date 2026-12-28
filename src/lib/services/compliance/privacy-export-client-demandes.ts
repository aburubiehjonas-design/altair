/** Export RGPD d'un client : réservations, devis, demandes de groupe et liste d'attente. */
import { and, eq, asc, inArray, isNull, or } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { type ZipEntry } from "@/lib/files/zip";
import { memesCoordonnees } from "@/lib/services/reservations/customers-effacement";
import { json, csvEntry, iso } from "@/lib/services/compliance/privacy-export-commun";

/** Client exporté, son organisation et le nom de ses établissements. */
export type Dossier = {
  org: string;
  c: typeof schema.customers.$inferSelect;
  estName: Map<string, string>;
  dbx: DB;
};

/** Les réservations, et leurs numéros pour retrouver la liste d'attente. */
export async function reservationsDuClient({ org, c, estName, dbx }: Dossier) {
  const entries: ZipEntry[] = [];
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
  return { entries, reservees: res.map((r) => r.id) };
}

/** Les devis, en tableau et en entier. */
export async function devisDuClient({ org, c, estName, dbx }: Dossier) {
  const entries: ZipEntry[] = [];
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
  return entries;
}

/** Les demandes commerciales et leur suivi. */
export async function demandesDuClient({ org, c, estName, dbx }: Dossier) {
  const entries: ZipEntry[] = [];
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
  return entries;
}

/** La liste d'attente, retrouvée par les coordonnées ou par une réservation. */
export async function attenteDuClient({ org, c, estName, dbx }: Dossier, reservees: string[]) {
  const entries: ZipEntry[] = [];
  const W = schema.reservationWaitlist;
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
  return entries;
}

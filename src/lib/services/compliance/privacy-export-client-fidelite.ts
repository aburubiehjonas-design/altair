/** Export RGPD d'un client : campagnes et messages reçus, fidélité. */
import { and, eq, asc } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { type ZipEntry } from "@/lib/files/zip";
import { csvEntry, iso } from "@/lib/services/compliance/privacy-export-commun";
import type { Dossier } from "./privacy-export-client-demandes";

/** Les campagnes reçues par e-mail. */
export async function campagnesDuClient({ org, c, dbx }: Dossier) {
  const entries: ZipEntry[] = [];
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
  return entries;
}

/** Les messages WhatsApp envoyés. */
export async function whatsappDuClient({ org, c, estName, dbx }: Dossier) {
  const entries: ZipEntry[] = [];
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
  return entries;
}

/** Les mouvements de fidélité et les cartes. */
export async function fideliteDuClient({ org, c, estName, dbx }: Dossier) {
  const entries: ZipEntry[] = [];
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
  return entries;
}

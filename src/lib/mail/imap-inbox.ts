/**
 * Lecture IMAP de la boîte Gmail d'ALTAIR pour les mercuriales reçues par e-mail (v0.694).
 *
 * - Lecture seule : la boîte est ouverte en `readOnly` (EXAMINE) ; rien n'est marqué lu, déplacé ni supprimé.
 * - Seuls les e-mails adressés à un alias « +m-<jeton> » sont téléchargés (en-têtes lus d'abord) ; les autres ne sont pas ouverts.
 * - Identification : adresse et mot de passe d'application Google de la boîte d'envoi (le même mot de passe ouvre l'IMAP).
 */
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import type { InboxMessage } from "@/lib/services/purchasing/price-list-inbox";
import {
  INBOX_MAX_ATTACHMENT_BYTES,
  senderAuthenticated,
  tokensFromRecipients,
} from "@/lib/purchasing/price-list-inbox";

/** E-mails lus au plus par passage (une boîte de plateforme reçoit peu de mercuriales). */
const MAX_MESSAGES = 60;
/** Taille d'un e-mail téléchargé au plus (pièces jointes comprises). */
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;

/** Options de lecture : aucune conversion du corps (HTML → texte, texte → HTML, liens). */
export const SAFE_PARSE = {
  skipHtmlToText: true,
  skipTextToHtml: true,
  skipTextLinks: true,
  skipImageLinks: true,
} as const;

const addresses = (a: AddressObject | AddressObject[] | undefined): string[] =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value.map((v) => v.address ?? "")).filter(Boolean);

export async function fetchInboxMessages(box: { user: string; pass: string }, since: Date): Promise<InboxMessage[]> {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: box.user, pass: box.pass },
    logger: false,
    socketTimeout: 60_000,
  });
  const out: InboxMessage[] = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      const uids = (await client.search({ since }, { uid: true })) || [];
      // En-têtes d'abord : on ne télécharge que les e-mails adressés à un alias de mercuriales.
      const wanted: number[] = [];
      for await (const m of client.fetch(
        uids.slice(-400),
        { uid: true, envelope: true, size: true, headers: ["delivered-to", "x-original-to"] },
        { uid: true },
      )) {
        const env = m.envelope;
        const rcpt = [
          ...(env?.to ?? []).map((a) => a.address ?? ""),
          ...(env?.cc ?? []).map((a) => a.address ?? ""),
          m.headers?.toString() ?? "",
        ];
        if (tokensFromRecipients(rcpt).length && (m.size ?? 0) <= MAX_SOURCE_BYTES) wanted.push(m.uid);
      }
      for (const uid of wanted.slice(-MAX_MESSAGES)) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        // Le corps HTML n'est jamais lu (seules les pièces jointes servent) : mailparser ne le convertit pas,
        // htmlparser2/domutils ne voient donc jamais un HTML piégé envoyé par un inconnu (GHSA-42h4-gpjh-8xhf).
        const p = await simpleParser(msg.source, SAFE_PARSE);
        out.push({
          messageId: p.messageId ?? `uid-${uid}`,
          from: p.from?.text ?? null,
          // Premier en-tête Authentication-Results (écrit par Gmail à la réception) : seul lui prouve l'expéditeur.
          senderVerified: senderAuthenticated(
            p.headerLines.find((h) => h.key === "authentication-results")?.line.replace(/^[^:]*:/, "") ?? null,
            p.from?.text ?? null,
          ),
          subject: p.subject ?? null,
          date: p.date ?? new Date(),
          recipients: [
            ...addresses(p.to),
            ...addresses(p.cc),
            String(p.headers.get("delivered-to") ?? ""),
            String(p.headers.get("x-original-to") ?? ""),
          ],
          attachments: p.attachments
            .filter((a) => a.size <= INBOX_MAX_ATTACHMENT_BYTES)
            .map((a) => ({
              fileName: a.filename ?? "piece-jointe",
              mime: a.contentType,
              size: a.size,
              content: new Uint8Array(a.content),
            })),
        });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return out;
}

/**
 * Lecture IMAP de la boîte Gmail d'ALTAIR pour les mercuriales reçues par e-mail (v0.694).
 *
 * - Lecture seule : la boîte est ouverte en `readOnly` (EXAMINE) ; rien n'est marqué lu, déplacé ni supprimé.
 * - Seuls les e-mails adressés à un alias « +m-<jeton> » sont téléchargés (en-têtes lus d'abord) ; les autres ne sont pas ouverts.
 * - Identification : adresse et mot de passe d'application Google de la boîte d'envoi (le même mot de passe ouvre l'IMAP).
 */
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { InboxFetcher, InboxMessage } from "@/lib/services/purchasing/price-list-inbox";
import {
  INBOX_MAX_ATTACHMENT_BYTES,
  senderAuthenticated,
  tokensFromRecipients,
  tooHeavyPriceList,
} from "@/lib/purchasing/price-list-inbox";

/** E-mails lus au plus par passage (une boîte de plateforme reçoit peu de mercuriales). */
const MAX_MESSAGES = 60;
/** Taille d'un e-mail téléchargé au plus (pièces jointes comprises). */
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
/** Poids téléchargé au plus par passage : tout tient en mémoire à la fois. Le reste attend le passage suivant. */
const MAX_PASS_BYTES = 40 * 1024 * 1024;
/** En-têtes lus au plus par passage : un flot de courrier sans rapport ne cache pas une mercuriale. */
const MAX_HEADERS = 2000;

/** Options de lecture : aucune conversion du corps (HTML → texte, texte → HTML, liens). */
export const SAFE_PARSE = {
  skipHtmlToText: true,
  skipTextToHtml: true,
  skipTextLinks: true,
  skipImageLinks: true,
} as const;

export const fetchInboxMessages: InboxFetcher = async (box, since, aLire) => {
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
      const seen: {
        uid: number;
        size: number;
        messageId: string;
        rcpt: string[];
        tokens: string[];
        /** E-mail trop lourd pour être téléchargé : signalé au restaurant d'après ses seuls en-têtes (C03-199). */
        tropLourd: { from: string | null; subject: string | null; date: Date } | null;
      }[] = [];
      for await (const m of client.fetch(
        uids.slice(-MAX_HEADERS),
        { uid: true, envelope: true, size: true, headers: ["delivered-to", "x-original-to"] },
        { uid: true },
      )) {
        const env = m.envelope;
        const rcpt = [
          ...(env?.to ?? []).map((a) => a.address ?? ""),
          ...(env?.cc ?? []).map((a) => a.address ?? ""),
          m.headers?.toString() ?? "",
        ];
        const tokens = tokensFromRecipients(rcpt),
          size = m.size ?? 0;
        if (tokens.length)
          seen.push({
            uid: m.uid,
            size: size <= MAX_SOURCE_BYTES ? size : 0,
            messageId: env?.messageId ?? `uid-${m.uid}`,
            rcpt,
            tokens,
            tropLourd:
              size <= MAX_SOURCE_BYTES
                ? null
                : {
                    from: env?.from?.[0]?.address ?? null,
                    subject: env?.subject ?? null,
                    date: env?.date instanceof Date ? env.date : new Date(),
                  },
          });
      }
      const keep = await aLire(seen);
      let bytes = 0;
      // Les plus anciens d'abord : ce qui ne tient pas dans ce passage est pris au suivant, jamais oublié.
      for (const { uid, size, messageId, rcpt, tropLourd } of seen.filter((_, i) => keep[i]).slice(0, MAX_MESSAGES)) {
        if (tropLourd) {
          out.push({ messageId, ...tropLourd, recipients: rcpt, attachments: [], tooHeavy: { fileName: null } });
          continue;
        }
        if (bytes && bytes + size > MAX_PASS_BYTES) break;
        bytes += size;
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        // Le corps HTML n'est jamais lu (seules les pièces jointes servent) : mailparser ne le convertit pas.
        // E-mail fabriqué que la lecture refuse : noté sans pièce jointe, il n'arrête pas les mercuriales des autres.
        const p = await simpleParser(msg.source, SAFE_PARSE).catch(() => null);
        if (!p) {
          out.push({ messageId, from: null, subject: null, date: new Date(), recipients: rcpt, attachments: [] });
          continue;
        }
        // Un seul expéditeur, avec une vraie adresse : un « De » sans adresse ou à plusieurs ne désigne personne.
        const from = p.from?.value.length === 1 && p.from.value[0]!.address ? p.from.text : null;
        const lourde = p.attachments
          .map((a) => ({ fileName: a.filename ?? "piece-jointe", mime: a.contentType, size: a.size }))
          .find(tooHeavyPriceList);
        out.push({
          ...(lourde ? { tooHeavy: { fileName: lourde.fileName } } : {}),
          // Identifiant et destinataires du tri : relus autrement, un e-mail fabriqué serait téléchargé à chaque passage.
          messageId,
          from,
          // Premier en-tête Authentication-Results (écrit par Gmail à la réception) : seul lui prouve l'expéditeur.
          senderVerified: senderAuthenticated(
            p.headerLines.find((h) => h.key === "authentication-results")?.line.replace(/^[^:]*:/, "") ?? null,
            from,
          ),
          subject: p.subject ?? null,
          date: p.date ?? new Date(),
          recipients: rcpt,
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
};

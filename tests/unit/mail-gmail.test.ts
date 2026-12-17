import { describe, expect, it } from "vitest";
import {
  getMessage,
  htmlToText,
  listMessageIds,
  parseAddress,
  parseGmailMessage,
  type GmailFetcher,
} from "@/lib/mail/gmail-api";
import { classifyAttachment, classifyMessage, keepAttachment, senderLabel } from "@/lib/mail/classify";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

describe("lecture de la boîte Gmail", () => {
  const response =
    (body: unknown): GmailFetcher =>
    async () => ({ ok: true, status: 200, json: async () => body });

  it("accepte une boîte vide et poursuit une réponse paginée", async () => {
    await expect(listMessageIds(response({ resultSizeEstimate: 0 }), "jeton", 0, 3)).resolves.toEqual([]);
    const fetcher: GmailFetcher = (url) =>
      new URL(url).searchParams.has("pageToken")
        ? response({ messages: [{ id: "m2" }] })(url)
        : response({ messages: [{ id: "m1" }], nextPageToken: "page2" })(url);
    await expect(listMessageIds(fetcher, "jeton", 0, 3)).resolves.toEqual(["m1", "m2"]);
  });

  it("distingue un corps illisible d'une boîte vide", async () => {
    const fetcher: GmailFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Réponse HTML");
      },
    });
    await expect(listMessageIds(fetcher, "jeton", 0, 3)).rejects.toMatchObject({ code: "retryable" });
    await expect(listMessageIds(response(null), "jeton", 0, 3)).rejects.toMatchObject({ code: "retryable" });
    await expect(listMessageIds(response([]), "jeton", 0, 3)).rejects.toMatchObject({ code: "retryable" });
  });

  it("refuse une liste invalide ou un détail qui ne correspond pas au message demandé", async () => {
    for (const body of [{ messages: {} }, { messages: [{ id: "m1" }, {}] }, { nextPageToken: 2 }]) {
      await expect(listMessageIds(response(body), "jeton", 0, 3)).rejects.toMatchObject({ code: "retryable" });
    }
    await expect(getMessage(response({ id: "autre" }), "jeton", "m1")).rejects.toMatchObject({ code: "retryable" });
    await expect(getMessage(response({ id: "m1" }), "jeton", "m1")).resolves.toMatchObject({ id: "m1" });
  });
});

describe("analyse d'un e-mail Gmail (format full)", () => {
  it("en-têtes, texte, pièces jointes et date", () => {
    const p = parseGmailMessage({
      id: "m1",
      threadId: "t1",
      labelIds: ["INBOX"],
      snippet: "Votre facture &amp; le détail",
      internalDate: "1796112000000",
      payload: {
        mimeType: "multipart/mixed",
        headers: [
          { name: "From", value: '"Froid Services" <Compta@Froid.fr>' },
          { name: "Subject", value: "Votre facture F-12" },
          { name: "To", value: "resto@gmail.com" },
        ],
        parts: [
          {
            partId: "0",
            mimeType: "multipart/alternative",
            parts: [
              { partId: "0.0", mimeType: "text/plain", body: { data: b64("Bonjour,\nci-joint la facture.") } },
              { partId: "0.1", mimeType: "text/html", body: { data: b64("<p>HTML</p>") } },
            ],
          },
          {
            partId: "1",
            mimeType: "application/pdf",
            filename: "Facture-F-12.pdf",
            body: { attachmentId: "att1", size: 52000 },
          },
        ],
      },
    })!;
    expect(p).toMatchObject({
      id: "m1",
      fromName: "Froid Services",
      fromEmail: "compta@froid.fr",
      subject: "Votre facture F-12",
      bodyText: "Bonjour,\nci-joint la facture.",
      snippet: "Votre facture & le détail",
    });
    expect(p.receivedAt.toISOString()).toBe(new Date(1796112000000).toISOString());
    expect(p.attachments).toEqual([
      {
        partId: "1",
        attachmentId: "att1",
        inlineData: null,
        fileName: "Facture-F-12.pdf",
        mime: "application/pdf",
        size: 52000,
      },
    ]);
  });
  it("HTML seul réduit au texte, sans balise ni script", () => {
    expect(
      htmlToText("<style>x{}</style><p>Bonjour&nbsp;Jonas</p><script>alert(1)</script><div>Ligne 2<br>Ligne 3</div>"),
    ).toBe("Bonjour Jonas\nLigne 2\nLigne 3");
    const p = parseGmailMessage({
      id: "m2",
      payload: { mimeType: "text/html", body: { data: b64("<b>Réservation</b> pour 12") } },
    })!;
    expect(p.bodyText).toBe("Réservation pour 12");
  });
  it("adresses", () => {
    expect(parseAddress("jean@x.fr")).toEqual({ name: null, email: "jean@x.fr" });
    expect(parseAddress("Jean Dupont <JEAN@X.FR>")).toEqual({ name: "Jean Dupont", email: "jean@x.fr" });
    expect(parseGmailMessage({})).toBeNull();
  });
});

describe("tri par règles (sans IA)", () => {
  it("catégories", () => {
    expect(classifyMessage({ subject: "Votre facture de novembre", fileNames: [], body: null })).toBe("facture");
    expect(classifyMessage({ subject: "Document", fileNames: ["Devis_2026.pdf"], body: null })).toBe("devis");
    expect(
      classifyMessage({
        subject: "Passage du technicien",
        fileNames: ["Rapport de vérification extincteurs.pdf"],
        body: null,
      }),
    ).toBe("attestation");
    expect(
      classifyMessage({
        subject: "Demande",
        fileNames: [],
        body: "Bonjour, je souhaite une privatisation pour un groupe de 30",
      }),
    ).toBe("reservation");
    expect(
      classifyMessage({ subject: "Confirmation", fileNames: ["BL-778.pdf"], body: "Votre bon de livraison" }),
    ).toBe("commande");
    expect(classifyMessage({ subject: "Newsletter de décembre", fileNames: [], body: "Nos nouveautés" })).toBe("autre");
  });
  it("pièces gardées : PDF ou photo utiles, jamais les logos", () => {
    expect(classifyAttachment("scan.pdf", "facture")).toBe("facture");
    expect(classifyAttachment("INV-2026-3.pdf", "autre")).toBe("facture");
    expect(classifyAttachment("photo.jpg", "autre")).toBe("autre");
    expect(keepAttachment({ mime: "application/pdf", size: 80_000, fileName: "f.pdf" }, "facture")).toBe(true);
    expect(keepAttachment({ mime: "application/octet-stream", size: 80_000, fileName: "f.PDF" }, "facture")).toBe(true);
    expect(keepAttachment({ mime: "image/png", size: 4_000, fileName: "logo.png" }, "facture")).toBe(false);
    expect(keepAttachment({ mime: "application/zip", size: 80_000, fileName: "f.zip" }, "facture")).toBe(false);
    expect(keepAttachment({ mime: "application/pdf", size: 6_000_000, fileName: "f.pdf" }, "facture")).toBe(false);
    expect(keepAttachment({ mime: "application/pdf", size: 80_000, fileName: "cgv.pdf" }, "autre")).toBe(false);
    expect(senderLabel(null, "factures@metro.fr")).toBe("Metro");
  });
});

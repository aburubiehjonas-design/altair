/**
 * Scellement d'un document signé électroniquement (signature électronique simple) :
 * mention de signature en bas de chaque page et page « Certificat de signature » ajoutée à la fin
 * (empreinte SHA-256 du document d'origine, signataire, méthode, journal horodaté).
 */
import { canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { createHash } from "node:crypto";
import { StandardFonts, rgb } from "pdf-lib";
import { openPdf } from "@/lib/pdf-engine/open-pdf";
import { signedAtCaption } from "./drawn-signature";
import { embedPngSafe } from "@/lib/images/safe-image";
import { pluriel } from "@/lib/format/pluriel";
import { logged } from "@/lib/fallback";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

export interface SealInput {
  requestId: string;
  title: string;
  originalSha256: string;
  /** « Société X, représentée par Y » */
  issuer: string;
  sentAt: Date;
  signer: { name: string; typedName: string; email: string };
  signedAt: Date;
  ip: string | null;
  userAgent: string | null;
  events: { at: string; event: string; ip?: string | null }[];
  /** Preuve réellement apportée : code reçu par e-mail et nom saisi, ou compte connecté et signature enregistrée. */
  proof: "code" | "compte";
  /** Signature tracée à l'écran (PNG déjà vérifié), reproduite sur la dernière page du document et sur le certificat. */
  drawing?: Uint8Array | null;
}

const EVENT_LABEL: Record<string, string> = {
  envoi: "Document envoyé pour signature",
  renvoi: "Nouveau lien envoyé",
  relance: "Relance automatique envoyée",
  ouverture: "Lien ouvert par le signataire",
  lecture: "Document consulté",
  code_envoye: "Code de signature envoyé par e-mail",
  code_errone: "Code erroné saisi",
  signature: "Document signé",
  refus: "Signature refusée",
  annulation: "Demande annulée",
  expiration: "Lien expiré sans signature",
};
export const signatureEventLabel = (e: string) => EVENT_LABEL[e] ?? e;

const paris = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }) + " (heure de Paris)";

export async function sealSignedPdf(original: Uint8Array, s: SealInput): Promise<Uint8Array> {
  const doc = await openPdf(original);
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, s, reg, bold);
  const charset = new Set(reg.getCharacterSet());
  const clean = (t: string) =>
    [...pdfCompose(t).replace(/[   ]/g, " ").replace(/[‘’]/g, "'")]
      .map((c) => (charset.has(c.codePointAt(0)!) || canDraw(reg, c) ? c : pdfFallback(c, charset)))
      .join("");
  const stamp = clean(
    `Signé électroniquement par ${s.signer.name} le ${paris(s.signedAt)} · réf. ${s.requestId.slice(0, 8)}`,
  );
  for (const p of doc.getPages()) drawText(p, stamp, { x: 56, y: 20, size: 7, font: reg, color: rgb(0.1, 0.35, 0.75) });
  const img = s.drawing
    ? await embedPngSafe(doc, s.drawing).catch(logged("signature tracée absente du PDF signé", null))
    : null;
  if (img) {
    // Dernière page du document : la signature tracée, en bas à droite (zone libre sous la marge basse).
    const last = doc.getPages()[doc.getPageCount() - 1]!;
    const k = Math.min(110 / img.width, 28 / img.height, 1);
    last.drawImage(img, {
      x: last.getWidth() - 56 - img.width * k,
      y: 40,
      width: img.width * k,
      height: img.height * k,
    });
    // v0.272 : date et heure de la signature sous la signature tracée.
    const cap = clean(signedAtCaption(s.signedAt));
    drawText(last, cap, {
      x: last.getWidth() - 56 - textWidth(reg, cap, 7),
      y: 31,
      size: 7,
      font: reg,
      color: rgb(0.35, 0.35, 0.4),
    });
  }

  const page = doc.addPage([595.28, 841.89]);
  const left = 56,
    width = 595.28 - 112;
  let y = 841.89 - 64;
  const wrap = (text: string, size: number, font = reg) => {
    const out: string[] = [];
    let line = "";
    for (const w of clean(text).split(/ +/)) {
      const t = line ? `${line} ${w}` : w;
      if (textWidth(font, t, size) <= width - 150 || !line) line = t;
      else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
    return out;
  };
  const title = (t: string) => {
    drawText(page, clean(t), { x: left, y, size: 15, font: bold });
    y -= 28;
  };
  const row = (label: string, value: string) => {
    drawText(page, clean(label), { x: left, y, size: 9, font: bold, color: rgb(0.35, 0.35, 0.4) });
    for (const l of wrap(value, 9)) {
      drawText(page, l, { x: left + 150, y, size: 9, font: reg });
      y -= 13;
    }
    y -= 4;
  };
  title("CERTIFICAT DE SIGNATURE ÉLECTRONIQUE");
  row("Document", s.title);
  row("Référence", s.requestId);
  row("Empreinte SHA-256", `${s.originalSha256} (document envoyé)`);
  row("Émis par", `${s.issuer}, le ${paris(s.sentAt)}`);
  row("Signataire", `${s.signer.name} <${s.signer.email}>`);
  if (s.proof === "code") row("Mention saisie", `« Lu et approuvé », ${s.signer.typedName}`);
  if (img) {
    drawText(page, clean("Signature tracée"), { x: left, y, size: 9, font: bold, color: rgb(0.35, 0.35, 0.4) });
    const k = Math.min(200 / img.width, 60 / img.height, 1);
    page.drawImage(img, { x: left + 150, y: y - img.height * k + 9, width: img.width * k, height: img.height * k });
    y -= img.height * k + 8;
  }
  row("Date de signature", paris(s.signedAt));
  row("Adresse IP", s.ip ?? "non transmise");
  row("Appareil", (s.userAgent ?? "non transmis").slice(0, 180));
  row(
    "Méthode",
    `Signature électronique simple (règlement eIDAS n° 910/2014, art. 3 ; Code civil, art. 1366 et 1367) : ${
      s.proof === "code"
        ? `lien personnel envoyé à l'adresse e-mail du signataire, code à usage unique envoyé à la même adresse, consentement exprès et saisie du nom${img ? ", signature tracée à l'écran" : ""}`
        : "signataire connecté à son compte personnel ALTAIR, signature tracée à l'écran, enregistrée dans son espace et apposée à sa demande"
    }.`,
  );
  y -= 6;
  drawText(page, clean("Journal"), { x: left, y, size: 11, font: bold });
  y -= 18;
  // Les étapes qui ne tiennent pas sont les plus anciennes, et le certificat le dit : la signature reste toujours lisible.
  const lines = Math.max(1, Math.floor((y - 70) / 12) + 1);
  const shown = s.events.length > lines ? s.events.slice(-Math.max(1, lines - 1)) : s.events;
  if (shown.length < s.events.length) {
    const hidden = s.events.length - shown.length;
    drawText(
      page,
      clean(`${pluriel(hidden, "étape plus ancienne non reprise ici", "étapes plus anciennes non reprises ici")}`),
      {
        x: left,
        y,
        size: 8,
        font: reg,
        color: rgb(0.35, 0.35, 0.4),
      },
    );
    y -= 12;
  }
  for (const e of shown) {
    drawText(page, clean(paris(new Date(e.at))), { x: left, y, size: 8, font: reg, color: rgb(0.35, 0.35, 0.4) });
    drawText(page, clean(`${signatureEventLabel(e.event)}${e.ip ? ` · IP ${e.ip}` : ""}`), {
      x: left + 180,
      y,
      size: 8,
      font: reg,
    });
    y -= 12;
  }
  drawText(
    page,
    clean(
      "Les pages précédentes sont identiques au document envoyé, à la mention de signature près. Document généré par ALTAIR.",
    ),
    { x: left, y: 40, size: 7, font: reg, color: rgb(0.45, 0.45, 0.5) },
  );
  drawText(page, stamp, { x: 56, y: 20, size: 7, font: reg, color: rgb(0.1, 0.35, 0.75) });
  doc.setSubject(`Signé électroniquement · ${s.title}`);
  doc.setModificationDate(s.signedAt);
  return enregistrerPdf(doc);
}

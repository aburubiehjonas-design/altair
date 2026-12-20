/**
 * Corpus synthétique d'ALTAÏR PDF : documents fabriqués à la volée (aucun document réel dans le dépôt public).
 * Texte avec accents et montants, scan (image seule), chiffré, abîmé, avec script, avec pièce jointe, signé.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import forge from "node-forge";
import { PDFDocument, PDFName, PDFNumber, PDFHexString, PDFString, StandardFonts, rgb } from "pdf-lib";

export const INVOICE_LINES = [
  "FACTURE N° F-2026-118",
  "Date de facture : 12/12/2026",
  "Échéance : 11/01/2027",
  "Tomates grappe 12 2,35 28,20",
  "Crème entière 6 4,10 24,60",
  "Beurre doux 3 10,50 31,50",
  "Huile d'olive 2 38,00 76,00",
  "Total HT 160,30",
  "TVA 5,5 % 160,30 8,82",
  "Total TTC 169,12 €",
];

/** PDF texte de `pages` pages (accents, €, montants). */
export async function textPdf(pages = 3, lines = INVOICE_LINES): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = d.addPage([595.28, 841.89]);
    page.drawText(`Page ${p + 1} — Carte du déjeuner`, { x: 50, y: 790, size: 16, font: f });
    lines.forEach((l, i) => page.drawText(l, { x: 50, y: 740 - i * 22, size: 12, font: f, color: rgb(0.1, 0.1, 0.1) }));
  }
  d.setTitle("Document de test");
  d.setAuthor("Auteur de test");
  return d.save();
}

/** Image PNG d'un texte (pour les scans et l'OCR). */
export async function textImage(lines: string[], scale = 2): Promise<Buffer> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const w = (1240 * scale) / 2,
    h = Math.max(400, ((lines.length * 46 + 120) * scale) / 2);
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#111";
  ctx.font = `${(30 * scale) / 2}px DejaVu Sans`;
  lines.forEach((l, i) => ctx.fillText(l, (60 * scale) / 2, ((90 + i * 46) * scale) / 2));
  return c.encode("png");
}

/** PDF « scanné » : une image par page, aucun texte natif. */
export async function scannedPdf(lines = INVOICE_LINES, pages = 1): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  for (let p = 0; p < pages; p++) {
    const png = await d.embedPng(await textImage(lines, 2));
    const page = d.addPage([595.28, 841.89]);
    const s = 595.28 / png.width;
    page.drawImage(png, { x: 0, y: 841.89 - png.height * s, width: png.width * s, height: png.height * s });
  }
  return d.save();
}

const tmp = () => mkdtempSync(join(tmpdir(), "corpus-"));

export function encrypted(bytes: Uint8Array, user: string, owner: string, extra: string[] = []): Uint8Array {
  const dir = tmp();
  writeFileSync(join(dir, "in.pdf"), bytes);
  execFileSync("qpdf", ["--encrypt", user, owner, "256", ...extra, "--", join(dir, "in.pdf"), join(dir, "out.pdf")]);
  return readFileSync(join(dir, "out.pdf"));
}

/** PDF abîmé : table des références et fin de fichier coupées. */
export function damaged(bytes: Uint8Array): Uint8Array {
  const s = Buffer.from(bytes).toString("latin1");
  const cut = s.lastIndexOf("xref");
  const base = cut > 0 ? bytes.slice(0, cut) : bytes.slice(0, bytes.length - 200);
  return new Uint8Array(Buffer.concat([Buffer.from(base), Buffer.from("\nxref\n0 3\ngarbage\n")]));
}

/** PDF avec JavaScript à l'ouverture et pièce jointe. */
export async function activePdf(): Promise<Uint8Array> {
  const d = await PDFDocument.load(await textPdf(1));
  const js = d.context.obj({ Type: "Action", S: "JavaScript", JS: PDFString.of("app.alert('x')") });
  d.catalog.set(PDFName.of("OpenAction"), d.context.register(js));
  await d.attach(Buffer.from("secret,1\n"), "donnees.csv", { mimeType: "text/csv" });
  return d.save({ useObjectStreams: false });
}

const SIG_LEN = 8192;

/** PDF signé (PKCS#7 détaché, certificat auto-signé de test). `tamper` : octets ajoutés après signature. */
export async function signedPdf(tamper = false): Promise<Uint8Array> {
  const d = await PDFDocument.load(await textPdf(1));
  const placeholder = "0".repeat(SIG_LEN * 2);
  const sig = d.context.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "adbe.pkcs7.detached",
    ByteRange: [PDFNumber.of(0), PDFName.of("BR1________"), PDFName.of("BR2________"), PDFName.of("BR3________")],
    Contents: PDFHexString.of(placeholder),
    M: PDFString.fromDate(new Date("2026-12-20T10:00:00Z")),
  });
  const sigRef = d.context.register(sig);
  const widget = d.context.register(
    d.context.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Sig",
      Rect: [0, 0, 0, 0],
      V: sigRef,
      T: PDFString.of("Signature1"),
      F: 4,
      P: d.getPage(0).ref,
    }),
  );
  d.getPage(0).node.set(PDFName.of("Annots"), d.context.obj([widget]));
  d.catalog.set(PDFName.of("AcroForm"), d.context.obj({ Fields: [widget], SigFlags: 3 }));
  let pdf = Buffer.from(await d.save({ useObjectStreams: false }));
  let s = pdf.toString("latin1");
  const contentsAt = s.indexOf(`<${placeholder}>`);
  const a = 0,
    b = contentsAt,
    c = contentsAt + placeholder.length + 2,
    dd = pdf.length - c;
  const br = `[0 ${b} ${c} ${dd}]`;
  const brOld = s.match(/\[\s*0\s+\/BR1_+\s+\/BR2_+\s+\/BR3_+\s*\]/)![0];
  s = s.replace(brOld, br.padEnd(brOld.length, " "));
  pdf = Buffer.from(s, "latin1");
  const signed = Buffer.concat([pdf.subarray(a, b), pdf.subarray(c, c + dd)]);
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date("2026-01-01");
  cert.validity.notAfter = new Date("2028-01-01");
  const attrs = [{ name: "commonName", value: "Signataire de test" }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(signed.toString("binary"));
  p7.addCertificate(cert);
  p7.addSigner({
    key: keys.privateKey,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256!,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType!, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest! },
      { type: forge.pki.oids.signingTime!, value: new Date("2026-12-20T10:00:00Z") as unknown as string },
    ],
  });
  p7.sign({ detached: true });
  const hex = forge.util.bytesToHex(forge.asn1.toDer(p7.toAsn1()).getBytes());
  const out = Buffer.from(pdf);
  out.write(hex.padEnd(placeholder.length, "0"), contentsAt + 1, "latin1");
  return tamper
    ? new Uint8Array(Buffer.concat([out, Buffer.from("\n% ajout après signature\n")]))
    : new Uint8Array(out);
}

/** Convertit un fichier d'essai avec LibreOffice (corpus bureautique fabriqué, aucun vrai document). */
export function viaLibreOffice(name: string, bytes: Uint8Array, to: string, infilter?: string): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "corpus-lo-"));
  try {
    writeFileSync(join(dir, name), bytes);
    execFileSync(
      "soffice",
      [
        "--headless",
        "--norestore",
        `-env:UserInstallation=file://${join(dir, "profil")}`,
        ...(infilter ? [`--infilter=${infilter}`] : []),
        "--convert-to",
        to,
        "--outdir",
        join(dir, "out"),
        join(dir, name),
      ],
      { stdio: "ignore", timeout: 120_000 },
    );
    const ext = to.split(":")[0]!;
    return new Uint8Array(readFileSync(join(dir, "out", name.replace(/\.[^.]+$/, `.${ext}`))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

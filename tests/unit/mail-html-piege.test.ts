import { describe, expect, it } from "vitest";
import { simpleParser } from "mailparser";
import { SAFE_PARSE } from "@/lib/mail/imap-inbox";

// Failles domutils du 22/12/2026 (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr…) : un HTML très imbriqué envoyé par un inconnu
// à l'adresse des mercuriales ne doit jamais être analysé ; seules les pièces jointes servent.
describe("E-mails reçus : le corps HTML n'est jamais analysé", () => {
  it("HTML piégé (200 000 niveaux) lu sans conversion, pièce jointe gardée", async () => {
    const html = "<b>".repeat(200_000) + "x";
    const raw = [
      "From: a@b.fr",
      "To: box+m-abcd2345@gmail.com",
      "Subject: tarifs",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="X"',
      "",
      "--X",
      "Content-Type: text/html; charset=utf-8",
      "",
      html,
      "--X",
      'Content-Type: text/csv; name="tarifs.csv"',
      'Content-Disposition: attachment; filename="tarifs.csv"',
      "",
      "produit;prix",
      "--X--",
      "",
    ].join("\r\n");
    const t0 = Date.now();
    const p = await simpleParser(Buffer.from(raw), SAFE_PARSE);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(p.text ?? "").toBe("");
    expect(p.attachments.map((a) => a.filename)).toEqual(["tarifs.csv"]);
  });
});

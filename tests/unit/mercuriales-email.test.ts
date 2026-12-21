import { describe, expect, it } from "vitest";
import {
  attachmentKind,
  autoDecision,
  senderAuthenticated,
  bareEmail,
  inboxAddress,
  newInboxToken,
  pickPriceListAttachment,
  supplierFromSender,
  tokensFromRecipients,
} from "@/lib/purchasing/price-list-inbox";

describe("Mercuriales par e-mail : règles", () => {
  it("adresse = alias de la boîte d'ALTAIR, jeton relu dans les destinataires", () => {
    const t = newInboxToken();
    expect(t).toMatch(/^[a-z0-9]{8}$/);
    expect(inboxAddress("Altair.Box@Gmail.com", "abcd2345")).toBe("Altair.Box+m-abcd2345@gmail.com");
    expect(inboxAddress("box+envoi@gmail.com", "abcd2345")).toBe("box+m-abcd2345@gmail.com");
    expect(inboxAddress("", "abcd2345")).toBeNull();
    expect(
      tokensFromRecipients(["box+m-abcd2345@gmail.com", "Delivered-To: box+M-ABCD2345@gmail.com", "x@y.fr", null]),
    ).toEqual(["abcd2345"]);
    expect(tokensFromRecipients(["box+m-short@gmail.com"])).toEqual([]);
  });

  it("choisit le tableau, puis le PDF, puis la photo ; ignore logos et fichiers inconnus", () => {
    const a = (fileName: string, mime: string, size = 50_000) => ({ fileName, mime, size });
    expect(attachmentKind(a("tarifs.xlsx", "application/octet-stream"))).toBe("table");
    expect(attachmentKind(a("scan.PDF", "application/octet-stream"))).toBe("scan");
    expect(attachmentKind(a("note.docx", "application/msword"))).toBeNull();
    expect(
      pickPriceListAttachment([
        a("logo.png", "image/png", 3000),
        a("photo.jpg", "image/jpeg"),
        a("m.pdf", "application/pdf"),
      ])?.fileName,
    ).toBe("m.pdf");
    expect(pickPriceListAttachment([a("m.pdf", "application/pdf"), a("m.csv", "text/csv")])?.fileName).toBe("m.csv");
    expect(pickPriceListAttachment([a("logo.png", "image/png", 3000)])).toBeNull();
    expect(pickPriceListAttachment([a("gros.pdf", "application/pdf", 6 * 1024 * 1024)])).toBeNull();
  });

  it("reconnaît le fournisseur par son adresse, puis par le domaine de son entreprise (jamais gmail.com)", () => {
    const s = [
      { id: "1", email: "contact@martin-mer.fr", orderEmail: null },
      { id: "2", email: "primeur.dupont@gmail.com", orderEmail: null },
      { id: "3", email: null, orderEmail: "Commandes <cde@halles.fr>" },
    ];
    expect(bareEmail("Pêcherie <Commandes@Martin-Mer.fr>")).toBe("commandes@martin-mer.fr");
    expect(supplierFromSender(s, "Pêcherie <commandes@martin-mer.fr>")?.id).toBe("1");
    expect(supplierFromSender(s, "cde@halles.fr")?.id).toBe("3");
    expect(supplierFromSender(s, "primeur.dupont@gmail.com")?.id).toBe("2");
    expect(supplierFromSender(s, "autre@gmail.com")).toBeNull();
    expect(supplierFromSender(s, null)).toBeNull();
  });

  it("n'applique seul qu'un prix reconnu, lisible et à moins de 30 % du dernier prix", () => {
    const l = (
      status: string,
      variation: string | null,
      itemId: string | null = "i",
      newPrice: string | null = "1",
    ) => ({
      status,
      variation,
      itemId,
      newPrice,
    });
    expect(autoDecision(l("hausse", "12.5"))).toBe("appliquer");
    expect(autoDecision(l("baisse", "-30"))).toBe("appliquer");
    expect(autoDecision(l("hausse_forte", "30.01"))).toBe("ecart");
    expect(autoDecision(l("baisse", "-75"))).toBe("ecart");
    expect(autoDecision(l("nouveau", null))).toBe("appliquer");
    expect(autoDecision(l("non_reconnu", null, null))).toBe("non_reconnu");
    expect(autoDecision(l("prix_illisible", null, "i", null))).toBe("prix_illisible");
    expect(autoDecision(l("sans_colis", null))).toBe("sans_colis");
  });
});

describe("expéditeur prouvé par Gmail (audit sécurité du 21/12/2026)", () => {
  const GOOD =
    " mx.google.com;\r\n       dkim=pass header.i=@martin-mer.fr header.s=s1 header.b=abc;\r\n       spf=pass (google.com: domain of commandes@martin-mer.fr designates 1.2.3.4 as permitted sender) smtp.mailfrom=commandes@martin-mer.fr;\r\n       dmarc=pass (p=QUARANTINE sp=NONE dis=NONE) header.from=martin-mer.fr";
  it("DMARC, DKIM ou SPF qui passent pour le domaine de « De »", () => {
    expect(senderAuthenticated(GOOD, "Pêcherie Martin <commandes@martin-mer.fr>")).toBe(true);
    expect(senderAuthenticated(" mx.google.com; dkim=pass header.i=@mail.martin-mer.fr", "a@martin-mer.fr")).toBe(true);
    expect(senderAuthenticated(" mx.google.com; spf=pass smtp.mailfrom=x@martin-mer.fr", "a@martin-mer.fr")).toBe(true);
  });
  it("refusé : autre domaine, échec, en-tête absent ou pas écrit par Gmail", () => {
    expect(senderAuthenticated(GOOD, "commandes@autre.fr")).toBe(false);
    expect(
      senderAuthenticated(
        " mx.google.com; dkim=fail header.i=@martin-mer.fr; spf=softfail smtp.mailfrom=x@pirate.io; dmarc=fail header.from=martin-mer.fr",
        "commandes@martin-mer.fr",
      ),
    ).toBe(false);
    expect(
      senderAuthenticated(
        " mx.google.com; dkim=pass header.i=@pirate.io; dmarc=none header.from=martin-mer.fr",
        "commandes@martin-mer.fr",
      ),
    ).toBe(false);
    expect(senderAuthenticated(null, "commandes@martin-mer.fr")).toBe(false);
    expect(senderAuthenticated(" pirate.io; dmarc=pass header.from=martin-mer.fr", "commandes@martin-mer.fr")).toBe(
      false,
    );
    expect(senderAuthenticated(" mx.google.com; dkim=pass header.d=fr", "commandes@martin-mer.fr")).toBe(false);
  });
  it("rien ne s'applique seul sans expéditeur prouvé ; un prix inchangé ne demande rien", () => {
    const line = { status: "hausse", itemId: "i", newPrice: "10", variation: "5" };
    expect(autoDecision({ ...line, trusted: false })).toBe("non_verifie");
    expect(autoDecision({ ...line, status: "nouveau", variation: null, trusted: false })).toBe("non_verifie");
    expect(autoDecision({ ...line, status: "identique", variation: "0", trusted: false })).toBe("appliquer");
    expect(autoDecision({ ...line, trusted: true })).toBe("appliquer");
  });
});

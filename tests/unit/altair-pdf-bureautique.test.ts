import { describe, expect, it } from "vitest";
import { contentChecks, detectOffice, officeRefusal, toUtf8 } from "@/lib/pdf-engine/office";
import { structureDetail } from "@/lib/pdf-engine/qc";

const read = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);
const ansi = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
const ole = (stream: string) =>
  new Uint8Array(
    Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      Buffer.alloc(504),
      Buffer.from(stream, "utf16le"),
      Buffer.alloc(64),
    ]),
  );

describe("textes enregistrés par Excel et le Bloc-notes", () => {
  it("un CSV français (Windows-1252) garde ses accents et l'euro", () => {
    expect(read(toUtf8("carte.csv", ansi("Crème;4,50 \x80")))).toBe("Crème;4,50 €");
  });
  it("« Texte Unicode » (UTF-16) est lu, dans les deux sens d'écriture", () => {
    const le = Buffer.from("\ufeffPâté\t3", "utf16le");
    expect(read(toUtf8("a.txt", new Uint8Array(le)))).toBe("Pâté\t3");
    expect(read(toUtf8("a.txt", new Uint8Array(Buffer.from(le).swap16())))).toBe("Pâté\t3");
  });
  it("une page web ne garde pas l'annonce de son ancien codage", () => {
    const html = ansi('<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"><p>Été</p>');
    expect(read(toUtf8("a.html", html))).toContain("charset=utf-8");
    expect(read(toUtf8("a.html", html))).toContain("Été");
  });
  it("un fichier binaire renommé en .txt n'est pas pris pour un texte", () => {
    expect(toUtf8("a.txt", new Uint8Array([1, 2, 200, 0, 5]))).toBeNull();
    expect(toUtf8("a.bin", ansi("Crème"))).toBeNull();
    expect(toUtf8("a.txt", new Uint8Array())).toBeNull();
  });
});

describe("ancien format Office", () => {
  it("reconnu d'après son contenu quand le nom est faux", () => {
    expect(detectOffice("a.docx", ole("WordDocument"))?.ext).toBe("doc");
    expect(detectOffice("a", ole("Workbook"))?.ext).toBe("xls");
    expect(detectOffice("a.xls", ole("Workbook"))?.ext).toBe("xls");
    expect(detectOffice("a.msg", ole("autre chose"))).toBeNull();
  });
});

describe("refus expliqués", () => {
  it("dit pourquoi et quoi faire", () => {
    expect(officeRefusal("a.docx", ole("EncryptedPackage"))).toMatch(/mot de passe/);
    expect(detectOffice("a.xls", ole("EncryptedPackage"))).toBeNull();
    expect(officeRefusal("a.docx", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0]))).toMatch(/abîmé, incomplet/);
    expect(officeRefusal("a.txt", new Uint8Array())).toMatch(/vide/);
    expect(officeRefusal("a.pdf", ansi("%PDF-1.7\n"))).toMatch(/déjà un PDF/);
    expect(officeRefusal("a.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toMatch(/image/);
  });
});

describe("contrôle du résultat", () => {
  it("deux colonnes voisines ne se lisent pas comme un seul montant", async () => {
    const checks = await contentChecks("Produit 100 100 100,50", "Produit 100\n100\n100,50", 0.98);
    expect(checks.every((c) => c.status === "ok")).toBe(true);
    expect((await contentChecks("Total 100,50", "Total 100,05", 0.98)).at(-1)?.status).toBe("echec");
  });
  it("un défaut de structure est dit en français, sans chemin du serveur", () => {
    const seen = structureDetail("avertissements", ["WARNING: /tmp/x/images.pdf: invalid jpeg data reading"]);
    expect(seen).toMatch(/image du document est incomplète/);
    expect(seen).not.toMatch(/tmp|WARNING/);
    expect(structureDetail("avertissements", ["WARNING: file is damaged"])).toMatch(/s'ouvre/);
  });
});

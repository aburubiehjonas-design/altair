import { deflateSync } from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { PdfSandboxError, itemsText, readPdfSandboxed, readPdfsSandboxed } from "@/lib/files/pdf-sandbox";

/** PDF d'une page dont le flux de contenu se décompresse en `size` octets d'espaces (bombe de décompression). */
function bombPdf(size: number): Uint8Array {
  const z = deflateSync(Buffer.alloc(size, 0x20), { level: 9 });
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << >> >>",
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n")];
  const offsets: number[] = [];
  let pos = parts[0]!.length;
  const push = (b: Buffer) => {
    parts.push(b);
    pos += b.length;
  };
  objs.forEach((o, i) => {
    offsets.push(pos);
    push(Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`));
  });
  offsets.push(pos);
  push(Buffer.from(`4 0 obj\n<< /Length ${z.length} /Filter /FlateDecode >>\nstream\n`));
  push(z);
  push(Buffer.from("\nendstream\nendobj\n"));
  const xref = pos;
  push(
    Buffer.from(
      `xref\n0 5\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}` +
        `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
    ),
  );
  return new Uint8Array(Buffer.concat(parts));
}

describe("lecture des PDF dans un processus borné (audit cyber 20/12, CX-08)", () => {
  it("lit le texte, les pages et les éléments d'un PDF normal", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    d.addPage().drawText("Total HT 12,50", { x: 50, y: 700, font });
    d.addPage().drawText("Seconde page", { x: 50, y: 700, font });
    const r = await readPdfSandboxed(await d.save(), { merged: true, pages: true, items: true, attachments: true });
    expect(r.numPages).toBe(2);
    expect(r.merged).toContain("Total HT 12,50");
    expect(r.pages).toHaveLength(2);
    expect(r.pages?.[1]).toContain("Seconde page");
    expect(r.items?.[0]?.[0]).toMatchObject({ str: "Total HT 12,50", x: 50, y: 700 });
    expect(itemsText(r.items ?? [])).toContain("Seconde page");
    expect(r.attachments).toEqual([]);
  }, 30_000);

  it("une bombe de décompression est arrêtée sans faire grossir le serveur", async () => {
    const bomb = bombPdf(1_500_000_000);
    expect(bomb.length).toBeLessThan(2_000_000);
    const before = process.memoryUsage().rss;
    const t = Date.now();
    await expect(readPdfSandboxed(bomb, { merged: true })).rejects.toBeInstanceOf(PdfSandboxError);
    expect(Date.now() - t).toBeLessThan(45_000);
    expect(process.memoryUsage().rss - before).toBeLessThan(300_000_000);
  }, 60_000);

  it("plusieurs PDF d'un coup : la bombe au milieu est illisible, les autres sont lus", async () => {
    const one = async (t: string) => {
      const d = await PDFDocument.create();
      d.addPage().drawText(t, { x: 50, y: 700, font: await d.embedFont(StandardFonts.Helvetica) });
      return d.save();
    };
    const r = await readPdfsSandboxed(
      [await one("Premier"), new TextEncoder().encode("abîmé"), bombPdf(1_500_000_000), await one("Dernier")],
      { merged: true },
    );
    expect(r.map((x) => x?.merged ?? null)).toEqual(["Premier", null, null, "Dernier"]);
  }, 60_000);

  it("un fichier qui n'est pas un PDF est refusé", async () => {
    await expect(readPdfSandboxed(new TextEncoder().encode("pas un pdf"), { merged: true })).rejects.toBeInstanceOf(
      PdfSandboxError,
    );
  }, 30_000);
});

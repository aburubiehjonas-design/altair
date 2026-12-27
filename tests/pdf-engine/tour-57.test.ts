/** Tour 57 : PDF réécrits par Ghostscript relus signe par signe, documents Office protégés. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pdfwrite } from "@/lib/pdf-engine/pdfwrite";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { viaLibreOffice } from "./corpus";

const owner = { organizationId: "org-t57", userId: "u1" };
const TEXT = "L’étude “difficile” du flan – 12,50 €";
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "t57-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** PDF dont la police n'embarque que ses lettres utiles, avec des flux non compressés pour que « Compresser » y gagne. */
async function subsetFont(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(readFileSync("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"), { subset: true });
  const page = doc.addPage([400, 700]);
  for (let i = 0; i < 40; i++) page.drawText(TEXT, { x: 20, y: 660 - i * 16, size: 12, font });
  const [plain, big] = [join(dir, "police.pdf"), join(dir, "police-lourde.pdf")];
  writeFileSync(plain, await doc.save());
  execFileSync("qpdf", ["--stream-data=uncompress", plain, big]);
  return new Uint8Array(readFileSync(big));
}
const read = (path: string) => execFileSync("pdftotext", ["-q", "-enc", "UTF-8", path, "-"]).toString();

describe("Compresser : le texte se copie et se cherche comme avant", () => {
  it("apostrophes, guillemets et lettres liées gardés, aux deux réglages", async () => {
    const bytes = await subsetFont();
    for (const niveau of ["equilibre", "maximal"]) {
      const r = await runPdfTool(owner, "compresser", [{ name: "a.pdf", bytes }], { niveau });
      expect(r.verdict).toBe("ok");
      const out = join(dir, `${niveau}.pdf`);
      writeFileSync(out, (await readResult(owner, r.token!, 0))!.data);
      expect(read(out).trim().split("\n")).toEqual(Array(40).fill(TEXT));
    }
  });
  it("la réécriture dit ce qu'elle n'a pas su garder", async () => {
    writeFileSync(join(dir, "s.pdf"), await subsetFont());
    const done = await pdfwrite(dir, [], join(dir, "s.pdf"), join(dir, "s2.pdf"));
    expect(done).toEqual({ code: 0, changed: { count: 0, signs: [] } });
  });
});

describe("Office en PDF : document protégé", () => {
  it("le refus parle du mot de passe, pas d'un document abîmé", async () => {
    // Classeur OpenDocument dont la liste de fichiers annonce un contenu chiffré, comme l'écrit LibreOffice.
    const files = unzipSync(viaLibreOffice("carte.csv", new TextEncoder().encode("Flan;4,50\n"), "ods"));
    const list = "META-INF/manifest.xml";
    const algorithm = `<manifest:algorithm manifest:algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" manifest:initialisation-vector="AAAAAAAAAAAAAAAAAAAAAA=="/><manifest:key-derivation manifest:key-derivation-name="PBKDF2" manifest:key-size="32" manifest:iteration-count="1000" manifest:salt="AAAAAAAAAAAAAAAAAAAAAA=="/>`;
    files[list] = strToU8(
      strFromU8(files[list]!).replace(
        /(<manifest:file-entry[^>]*content\.xml"[^>]*)\/>/,
        `$1 manifest:size="900"><manifest:encryption-data manifest:checksum-type="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k" manifest:checksum="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=">${algorithm}</manifest:encryption-data></manifest:file-entry>`,
      ),
    );
    const bytes = zipSync(files);
    await expect(runPdfTool(owner, "office-vers-pdf", [{ name: "carte.ods", bytes }], {})).rejects.toThrow(
      /mot de passe/,
    );
  });
});

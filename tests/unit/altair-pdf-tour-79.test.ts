/** Tour 79 : une signature à la plage mal écrite n'est pas « aucune signature ». */
import { expect, it } from "vitest";
import { signatureVerdict } from "@/lib/pdf-engine/signature-verdict";
import { verifySignatures } from "@/lib/pdf-engine/signatures";

const read = async (range: string) =>
  (await verifySignatures(Buffer.from(`%PDF-1.7\n1 0 obj <</Type/Sig ${range} /Contents <00>>> endobj\n%%EOF`)))
    .signatures;

it.each(["/ByteRange [ 0 690 ]", "/ByteRange[]", "/ByteRange [0 690 /Autre 503]"])(
  "%s : dite invalide",
  async (range) => {
    const found = await read(range);
    expect(found).toHaveLength(1);
    expect(signatureVerdict(found[0]!)).toEqual({ status: "inconnu", label: "Plage signée invalide" });
  },
);

it("document sans signature : rien n'est inventé", async () => {
  expect(await read("")).toEqual([]);
});

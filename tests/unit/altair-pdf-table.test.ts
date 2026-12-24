import { expect, it } from "vitest";
import { withFoundTable } from "@/lib/pdf-engine/xref-rescue";

const target = (pdf: Buffer) => {
  const text = pdf.toString("latin1");
  return text.slice(Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1])).split("<<")[0];
};

it("retrouve la table des objets : la dernière d'abord, puis la première, sans doublon", () => {
  const two = Buffer.from("%PDF-1.7\n12 0 obj<</Type /XRef>>endobj\n3 0 obj<<>>endobj\n40 0 obj<</Type /XRef>>endobj");
  expect(withFoundTable(two).map(target)).toEqual(["40 0 obj", "12 0 obj"]);
  expect(withFoundTable(Buffer.from("%PDF-1.7\n7 0 obj<</Type/XRef>>")).map(target)).toEqual(["7 0 obj"]);
});

it("ne propose rien quand il n'y a pas de table", () => {
  expect(withFoundTable(Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj"))).toEqual([]);
  expect(withFoundTable(Buffer.from("/XRef sans objet"))).toEqual([]);
});

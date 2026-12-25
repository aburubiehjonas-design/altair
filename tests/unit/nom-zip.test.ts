import { describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import { nomDansZip } from "@/lib/files/nom-zip";
import { fileProductName, nameWords } from "@/lib/services/purchasing/product-photo-lot-rules";

/** ZIP dont le nom est écrit octet par octet, sans annoncer son alphabet (Finder du Mac, Explorateur de Windows). */
function zipSansAlphabet(nom: Uint8Array): Uint8Array {
  const provisoire = "a".repeat(nom.length);
  const zip = zipSync({ [provisoire]: strToU8("image") }, { level: 0 });
  const cherche = strToU8(provisoire);
  for (let i = 0; i <= zip.length - cherche.length; i++) if (cherche.every((b, k) => zip[i + k] === b)) zip.set(nom, i);
  return zip;
}
const lu = (nom: Uint8Array) => nomDansZip(Object.keys(unzipSync(zipSansAlphabet(nom)))[0]!);

describe("noms accentués lus dans un ZIP (C14-120)", () => {
  it("ZIP du Mac : UTF-8 non annoncé, accents décomposés", () => {
    const nom = lu(strToU8("Légumes/crème brûlée.jpg".normalize("NFD")));
    expect(nom).toBe("Légumes/crème brûlée.jpg");
    expect(nameWords(fileProductName(nom))).toEqual(nameWords("Crème brûlée 1kg"));
  });
  it("ZIP de Windows : page 850", () => {
    // « crème brûlée, à Çà ÉÈ.jpg »
    const octets = [
      ..."cr",
      0x8a,
      ..."me br",
      0x96,
      ..."l",
      0x82,
      ..."e, ",
      0x85,
      ..." ",
      0x80,
      0x85,
      ..." ",
      0x90,
      0xd4,
    ];
    const nom = Uint8Array.from([...octets, ...".jpg"].map((c) => (typeof c === "number" ? c : c.charCodeAt(0))));
    expect(lu(nom)).toBe("crème brûlée, à Çà ÉÈ.jpg");
  });
  it("nom annoncé en UTF-8 ou sans accent : inchangé", () => {
    for (const nom of ["crème brûlée.jpg", "bœuf.png", "饺子.webp", "Légumes/aneth.webp", "aneth.webp"])
      expect(nomDansZip(Object.keys(unzipSync(zipSync({ [nom]: strToU8("x") })))[0]!)).toBe(nom);
  });
});

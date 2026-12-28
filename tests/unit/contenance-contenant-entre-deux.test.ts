import { expect, it } from "vitest";
import { contentInName, writtenContent } from "@/lib/purchasing/written-content";

/** C03-393 : le nom du contenant entre la contenance et le nombre cachait le colis, et le prix au litre était six fois trop grand. */
it.each([
  ["Lait UHT 1L brique x6", "6 x 1 L"],
  ["Eau 50cl PET x24", "24 x 50 cl"],
  ["Beurre 250g plaquette x20", "20 x 250 g"],
  ["Huile 5L bidon", "5 L"],
  ["Lait 1L x6", "6 x 1 L"],
])("%s : %s", (name, content) => expect(writtenContent(name)).toBe(content));
it("le prix du lait est ramené au litre", () => expect(contentInName("Lait UHT 1L brique x6", "L")).toBe("6 x 1 L"));

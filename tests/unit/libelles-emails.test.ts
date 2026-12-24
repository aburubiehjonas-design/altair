import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAIL_KIND_LABEL, mailKindLabel } from "@/lib/mail/kinds";

/** C07-043 : « Derniers e-mails » ne montre jamais un code technique (« commande_fournisseur »). */
describe("noms des e-mails envoyés", () => {
  it("chaque sorte d'e-mail mise en file par un service a un nom", () => {
    const missing = new Set<string>();
    let seen = 0;
    for (const f of readdirSync("src/lib/services", { recursive: true, encoding: "utf8" })) {
      if (!f.endsWith(".ts")) continue;
      const src = readFileSync(`src/lib/services/${f}`, "utf8");
      for (const m of src.matchAll(/enqueueMail(?:Id)?\(/g)) {
        const kind = src.slice(m.index, m.index + 300).match(/kind: "([a-z_]+)"/)?.[1];
        if (!kind) continue;
        seen++;
        if (!MAIL_KIND_LABEL[kind]) missing.add(kind);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect([...missing]).toEqual([]);
  });

  it("un code inconnu devient « Notification »", () => expect(mailKindLabel("dlc_proche")).toBe("Notification"));
});

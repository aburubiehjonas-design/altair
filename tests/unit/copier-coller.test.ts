import { describe, expect, it } from "vitest";
import { asForm } from "@/lib/web/action-args";
import { normalizePhone as smsPhone } from "@/lib/notify/catalog";
import { normalizePhone as clientPhone } from "@/lib/reservations/rules";
import { normalizeIban } from "@/lib/team/hr";
import { waNumber } from "@/lib/whatsapp/rules";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};

describe("valeurs copiées-collées", () => {
  it("les caractères invisibles sont retirés, sauf dans un mot de passe", () => {
    const f = asForm(
      form({
        email: "jean@exemple.fr\u200b",
        phone: "\u202a+33 6 12 34 56 78\u202c",
        password: "a\u200bb",
        note: "Merci 👨‍🍳 à tous",
      }),
    );
    expect(f.get("email")).toBe("jean@exemple.fr");
    expect(f.get("phone")).toBe("+33 6 12 34 56 78");
    expect(f.get("password")).toBe("a\u200bb");
    expect(f.get("note")).toBe("Merci 👨‍🍳 à tous");
  });

  it("le caractère nul d'un texte copié d'un PDF est retiré : la base le refusait", () => {
    expect(asForm(form({ note: "Frigo\u0000 2" })).get("note")).toBe("Frigo 2");
  });

  it("listes et fichiers gardés, dans l'ordre", async () => {
    const f = form({ nom: "Zoé\ufeff" });
    f.append("jour", "1");
    f.append("jour", "2");
    f.append("photo", new File(["x"], "a.jpg", { type: "image/jpeg" }));
    const g = asForm(f);
    expect(g.get("nom")).toBe("Zoé");
    expect(g.getAll("jour")).toEqual(["1", "2"]);
    expect((g.get("photo") as File).name).toBe("a.jpg");
  });

  it("un formulaire sans rien d'invisible est rendu tel quel", () => {
    const f = form({ nom: "Léa" });
    expect(asForm(f)).toBe(f);
    expect([...asForm("texte").keys()]).toEqual([]);
  });

  it("« +33 (0)6 … » donne le vrai numéro partout", () => {
    for (const v of ["+33 (0)6 12 34 56 78", "0033 (0)6 12 34 56 78", "06.12.34.56.78"]) {
      expect(smsPhone(v)).toBe("+33612345678");
      expect(clientPhone(v)).toBe("+33612345678");
      expect(waNumber(v)).toMatch(/^\+?33612345678$/);
    }
  });

  it("un IBAN copié avec son titre et ses tirets", () => {
    expect(normalizeIban("IBAN : FR14 2004-1010-0505-0001-3M02-606")).toBe("FR1420041010050500013M02606");
    expect(normalizeIban("FR14 2004 1010 0505 0001 3M02 607")).toBeNull();
  });
});

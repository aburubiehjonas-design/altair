import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isRedirect, readKeptForm, writeKeptForm } from "@/lib/purchasing/offline-send";
import { addLoss, parseLosses } from "@/lib/purchasing/loss-queue";
import { auteurDe, compteToujoursOuvert } from "@/lib/web/compte-ouvert";

const moi = "u1:soc1";
const renvoi = (url: string) => Object.assign(new Error("x"), { digest: `NEXT_REDIRECT;push;${url};307;` });

describe("saisies Achats gardées sans réseau (audit 360°, chantier 13, tour 35)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("un renvoi vers la connexion ou un refus de droit n'est pas un envoi réussi", () => {
    for (const url of [
      "/login",
      "/login?retour=%2Fachats",
      "/acces-refuse?permission=purchases.manage",
      "/sans-organisation",
      "/tablette?retire=1",
      "/profil?2fa=obligatoire",
      "/",
      "/?masque=1",
    ])
      expect(isRedirect(renvoi(url)), url).toBe(false);
    for (const url of ["/achats/commandes/1?ok=recue", "/achats/factures", "/haccp/checklists?ok=1", "/menus/a;b"])
      expect(isRedirect(renvoi(url)), url).toBe(true);
  });

  it("reconnaît la personne, un collègue et une autre société", () => {
    expect(auteurDe(moi, moi)).toBe("moi");
    expect(auteurDe("u2:soc1", moi)).toBe("collegue");
    expect(auteurDe("u1:soc2", moi)).toBe("ailleurs");
    expect(auteurDe("tablette:d1", moi)).toBe("ailleurs");
    expect(auteurDe("tablette:d1", "tablette:d1")).toBe("moi");
    expect(auteurDe("tablette:d1", "tablette:d2")).toBe("ailleurs");
    // Saisie gardée avant ce tour : personne n'est noté, elle part comme avant.
    expect(auteurDe(null, moi)).toBe("moi");
  });

  it("garde le compte avec le formulaire, et lit encore l'ancien format", () => {
    const fields: [string, string][] = [["id", "c1"]];
    expect(readKeptForm(writeKeptForm({ account: moi, fields }))).toEqual({ account: moi, fields });
    expect(readKeptForm(JSON.stringify(fields))).toEqual({ account: null, fields });
    for (const raw of ["{", "null", "3", '{"fields":[1]}', "{}"]) expect(readKeptForm(raw), raw).toBeNull();
    expect(parseLosses(addLoss(null, { key: "a", label: "Beurre", fields, account: moi }))[0]!.account).toBe(moi);
  });

  it("n'envoie rien si un autre compte s'est ouvert à côté, si la session a expiré ou sans réseau", async () => {
    const session = (owner: string | null) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ owner })),
      );
    session(moi);
    expect(await compteToujoursOuvert(moi)).toBe(true);
    session("u2:soc1");
    expect(await compteToujoursOuvert(moi)).toBe(false);
    session(null);
    expect(await compteToujoursOuvert(moi)).toBe(false);
    expect(await compteToujoursOuvert("tablette:d1")).toBe(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    expect(await compteToujoursOuvert(moi)).toBe(false);
  });

  it("les deux files vérifient le compte avant d'envoyer, et la page porte ce compte", async () => {
    for (const f of ["offline-queue", "kept-losses"]) {
      const code = await readFile(`src/components/purchasing/${f}.tsx`, "utf8");
      const envoi = code.search(/enFond\(\(\) => (?:send|recordLossAction)\(/);
      expect(code.indexOf("auteurDe(")).toBeGreaterThan(-1);
      expect(code.lastIndexOf("compteToujoursOuvert(", envoi), f).toBeGreaterThan(code.indexOf("busy.current = true"));
    }
    expect(await readFile("src/components/shell/keep-input.tsx", "utf8")).toContain("<meta name={META_COMPTE}");
  });
});

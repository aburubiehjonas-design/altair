import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

const envoi = vi.hoisted(() => vi.fn(async () => ({ error: null, email: "" })));
vi.mock("@/app/login/actions", () => ({ loginAction: envoi }));
import { connexion } from "@/app/login/login-form";

afterEach(() => vi.unstubAllGlobals());
const essai = (cookieEnabled: boolean) => {
  vi.stubGlobal("navigator", { cookieEnabled });
  vi.stubGlobal("window", { location: { hash: "#a-declarer" } });
  const f = new FormData();
  f.set("email", "a@exemple.test");
  return connexion({ error: null, email: "" }, f);
};

it("cookies bloqués : la page le dit, garde l'identifiant et n'envoie pas le mot de passe", async () => {
  const r = await essai(false);
  expect(r.error).toContain("Votre navigateur bloque les cookies");
  expect(r.email).toBe("a@exemple.test");
  expect(envoi).not.toHaveBeenCalled();
});

it("cookies acceptés : la connexion part comme avant", async () => {
  await essai(true);
  expect(envoi).toHaveBeenCalledOnce();
  // L'endroit visé par une alerte part avec la connexion (C16-361).
  expect((envoi.mock.calls[0] as unknown[])[1]).toSatisfy((f: FormData) => f.get("ancre") === "#a-declarer");
  expect(readFileSync("src/app/login/login-form.tsx", "utf8")).toContain("sansCoupureErreur(connexion,");
});

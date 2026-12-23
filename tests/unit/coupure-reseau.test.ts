import { describe, expect, it } from "vitest";
import { MESSAGE_COUPURE, estCoupureReseau, sansCoupure } from "@/lib/web/coupure-reseau";

type S = { status: string; message: string | null };
const idle: S = { status: "idle", message: null };
const failing = (e: unknown) => sansCoupure<S>(() => Promise.reject(e))(idle, new FormData());

describe("Coupure de réseau pendant un envoi", () => {
  it("reconnaît l'erreur de Chrome, Safari et Firefox, et garde la saisie avec un message", async () => {
    for (const m of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])
      expect(await failing(new TypeError(m))).toEqual({ status: "error", message: MESSAGE_COUPURE });
  });
  it("laisse passer les redirections, les vraies pannes et le changement de version", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/idees;307;" });
    for (const e of [redirect, new Error("Failed to fetch"), new TypeError("x is not a function")])
      await expect(failing(e)).rejects.toBe(e);
    expect(estCoupureReseau(new TypeError("Failed to fetch dynamically imported module: https://x/a.js"))).toBe(false);
  });
  it("rend tel quel le retour d'une action qui aboutit", async () => {
    const done = { status: "success", message: "Enregistré" };
    expect(await sansCoupure<S>(async () => done)(idle, new FormData())).toBe(done);
  });
});

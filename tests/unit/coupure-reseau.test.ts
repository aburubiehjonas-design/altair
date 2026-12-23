import { describe, expect, it } from "vitest";
import {
  GESTE_COUPURE,
  MESSAGE_COUPURE,
  envoiSansCoupure,
  estCoupureReseau,
  gesteSansCoupure,
  sansCoupure,
} from "@/lib/web/coupure-reseau";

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
  it("garde les autres champs de l'état (erreurs par champ lues par les formulaires)", async () => {
    const before = { ...idle, fieldErrors: {} };
    const r = await sansCoupure<typeof before>(() => Promise.reject(new TypeError("Load failed")))(
      before,
      new FormData(),
    );
    expect(r).toEqual({ status: "error", message: MESSAGE_COUPURE, fieldErrors: {} });
  });
  it("geste du planning : la coupure devient un message, le reste passe", async () => {
    expect(await gesteSansCoupure(Promise.reject(new TypeError("Failed to fetch")))).toEqual({
      ok: false,
      message: GESTE_COUPURE,
    });
    const e = new Error("panne");
    await expect(gesteSansCoupure(Promise.reject(e))).rejects.toBe(e);
    expect(await gesteSansCoupure(Promise.resolve({ ok: true, message: "Fait" }))).toEqual({
      ok: true,
      message: "Fait",
    });
  });
  it("action Achats à son propre type d'erreur : la coupure rend la valeur prévue, le reste passe", async () => {
    type R = { ok: true; count: number } | { ok: false; error: string };
    const siCoupure: R = { ok: false, error: GESTE_COUPURE };
    expect(await envoiSansCoupure<R>(Promise.reject(new TypeError("Load failed")), siCoupure)).toBe(siCoupure);
    const e = new Error("panne");
    await expect(envoiSansCoupure<R>(Promise.reject(e), siCoupure)).rejects.toBe(e);
    const ok: R = { ok: true, count: 3 };
    expect(await envoiSansCoupure<R>(Promise.resolve(ok), siCoupure)).toBe(ok);
  });
});

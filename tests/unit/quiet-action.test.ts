import { describe, expect, it, vi } from "vitest";
import { redirect } from "next/navigation";
import { quietAction } from "@/lib/actions/quiet";
import { DomainError, NotFoundError } from "@/lib/errors";
import { PeriodClosedError } from "@/lib/services/finance/period-guard";

const set = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));

describe("Actions sans retour : une ressource introuvable n'est pas une panne", () => {
  it("ressource introuvable (code « introuvable ») : aucune exception, une ligne de journal sans pile", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      quietAction("test", async () => {
        throw new NotFoundError("Charge introuvable.");
      }),
    ).resolves.toBeUndefined();
    await expect(
      quietAction("test", async () => {
        throw new DomainError("Produit introuvable.", { code: "introuvable" });
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[action:test] refusée : ressource introuvable");
    warn.mockRestore();
  });
  it("mois clôturé (code « mois_clos ») : refus attendu, sans exception", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      quietAction("test", async () => {
        throw new PeriodClosedError("Ce mois est clôturé.");
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[action:test] refusée : mois clôturé");
    warn.mockRestore();
  });
  it("tout refus métier laisse son message pour l'écran (v0.874), une vraie panne n'en laisse pas", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    set.mockClear();
    await quietAction("test", async () => {
      throw new DomainError("Cette commande est déjà confirmée.");
    });
    expect(set).toHaveBeenCalledOnce();
    expect(set.mock.calls[0]![0]).toBe("altair_refus");
    expect(set.mock.calls[0]![1]).toMatch(/^[0-9a-z]+\.Cette commande est déjà confirmée\.$/);
    set.mockClear();
    await expect(
      quietAction("test", async () => {
        throw new Error("base coupée");
      }),
    ).rejects.toThrow();
    expect(set).not.toHaveBeenCalled();
    warn.mockRestore();
  });
  it("le texte du message ne compte plus : une panne qui dit « introuvable » remonte (ARC-10)", async () => {
    await expect(
      quietAction("test", async () => {
        throw new Error("relation « x » introuvable");
      }),
    ).rejects.toThrow("introuvable");
  });
  it("les autres erreurs et les redirections passent", async () => {
    await expect(
      quietAction("test", async () => {
        throw new Error("Panne réelle");
      }),
    ).rejects.toThrow("Panne réelle");
    await expect(
      quietAction("test", async () => {
        redirect("/login");
      }),
    ).rejects.toThrow();
  });
  it("refus métier et identifiant mal formé (K-864, v0.873) : sans exception", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      quietAction("test", async () => {
        throw new DomainError("Un motif de suppression est obligatoire.");
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[action:test] refusée : Un motif de suppression est obligatoire.");
    const pg = Object.assign(new Error("invalid input syntax for type uuid"), { code: "22P02" });
    await expect(
      quietAction("test", async () => {
        throw new Error("Failed query: select …", { cause: pg });
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[action:test] refusée : ressource introuvable");
    warn.mockRestore();
  });
});

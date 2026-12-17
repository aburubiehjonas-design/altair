import { describe, expect, it, vi } from "vitest";
import { redirect } from "next/navigation";
import { quietAction } from "@/lib/actions/quiet";

describe("Actions sans retour : une ressource introuvable n'est pas une panne", () => {
  it("ressource introuvable : aucune exception, une ligne de journal sans pile", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      quietAction("test", async () => {
        throw new Error("Charge introuvable.");
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[action:test] refusée : ressource introuvable");
    warn.mockRestore();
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
});

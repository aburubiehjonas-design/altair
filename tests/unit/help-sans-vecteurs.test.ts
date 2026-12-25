import { describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const readFileSync = () => {
    throw new Error("absent");
  };
  return { ...fs, readFileSync, default: { ...fs, readFileSync } };
});

describe("aide : sans le fichier du sens des mots", () => {
  it("la recherche par les mots seuls répond quand même", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { guidesFor, searchHelp } = await import("@/lib/help");
    const guides = guidesFor({ can: () => true, open: () => true });
    expect(searchHelp("ajouter un frigo", guides).guides[0]?.slug).toBe("ajouter-un-frigo");
    expect(quiet).toHaveBeenCalledTimes(1);
    quiet.mockRestore();
  });
});

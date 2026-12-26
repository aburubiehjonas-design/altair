/** Un seul lien vers la page parente au téléphone sur une page de détail (audit 360°, C05-123). */
import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AdminShell } from "@/app/(app)/administratif/admin-shell";

vi.mock("@/lib/auth/session", () => ({ currentSession: async () => null }));

/** Le signal lu par la feuille de style pour cacher « ‹ Fiches de poste ». */
const hidesCrumb = (n: ReactNode): boolean => {
  if (Array.isArray(n)) return n.some(hidesCrumb);
  if (!isValidElement<{ children?: ReactNode; "data-subnav-active"?: boolean }>(n)) return false;
  return !!n.props["data-subnav-active"] || hidesCrumb(n.props.children);
};
const shell = async (path: string, detail?: boolean) =>
  hidesCrumb(
    await AdminShell({ path, detail, title: "T", description: "D", est: { id: "e" }, ests: [], children: null }),
  );

describe("en-tête d'Administratif au téléphone", () => {
  it("page de détail : le lien de retour en double est caché ; page principale : rien à cacher", async () => {
    expect(await shell("/administratif/postes", true)).toBe(true);
    expect(await shell("/administratif/controles/urssaf")).toBe(true);
    expect(await shell("/administratif/postes")).toBe(false);
  });
});

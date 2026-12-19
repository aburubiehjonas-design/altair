import { describe, expect, it } from "vitest";
import { suspensionMail } from "@/lib/mail/messages";
import { reglagesEntries } from "@/lib/shell/categories";

describe("audit admin lot 3 (v0.603)", () => {
  it("AA-12 : e-mail de suspension au propriétaire, motif repris, sans lien", () => {
    const m = suspensionMail({ name: "Claire", organization: "Le Bistrot", reason: "Impayé", sender: "ALTAIR" });
    expect(m.subject).toBe("Le Bistrot : accès à ALTAIR suspendu");
    expect(m.text).toContain("Motif : Impayé");
    expect(m.text).toContain("rien n'est supprimé");
    expect(m.text).not.toMatch(/https?:\/\//);
    expect(suspensionMail({ name: "C", organization: "B", reason: null, sender: "A" }).text).not.toContain("Motif");
  });

  it("AA-10 : le compte ALTAIR n'a ni Mes restaurants, ni Connexions, ni Modules", () => {
    const hrefs = (console: boolean) => reglagesEntries({ members: true, journal: true, console }).map((e) => e.href);
    expect(hrefs(false)).toEqual(
      expect.arrayContaining(["/administration", "/administration/connexions", "/administration/modules"]),
    );
    expect(hrefs(true)).toEqual(["/profil", "/administration/membres", "/administration/journal"]);
  });
});

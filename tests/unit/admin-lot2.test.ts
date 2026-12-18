import { afterEach, describe, expect, it, vi } from "vitest";

const meta = vi.hoisted(() => ({ assistance: false }));
vi.mock("@/lib/web/request-meta", () => ({
  currentRequestMeta: () => ({ inRequest: true, ip: null, userAgent: null, assistance: meta.assistance }),
  markAssistanceRequest: () => {},
}));

import { ASSISTANCE_BLOCKED, assertNotAssistance, inAssistance } from "@/lib/services/core/assistance-guard";
import { adminSessionExpiry } from "@/lib/services/core/auth";
import { auditAuthor } from "@/lib/services/compliance/audit-journal";
import { groupAccessMail } from "@/lib/mail/messages";
import { cleanDemande } from "@/lib/services/account/establishment-groups";

afterEach(() => {
  meta.assistance = false;
});

describe("audit admin lot 2 (v0.602)", () => {
  it("AA-04 : les gestes durables sont refusés pendant une assistance, avec un message clair", () => {
    expect(inAssistance()).toBe(false);
    expect(() => assertNotAssistance((m) => new Error(m))).not.toThrow();
    meta.assistance = true;
    expect(() => assertNotAssistance((m) => new Error(m))).toThrow(ASSISTANCE_BLOCKED);
    expect(ASSISTANCE_BLOCKED).toMatch(/restaurant lui-même/);
  });

  it("AA-07 : session administrateur 1 h sans activité, 8 h au plus", () => {
    const login = new Date("2026-12-18T08:00:00Z");
    expect(adminSessionExpiry(login, login).toISOString()).toBe("2026-12-18T09:00:00.000Z");
    expect(adminSessionExpiry(login, new Date("2026-12-18T12:30:00Z")).toISOString()).toBe("2026-12-18T13:30:00.000Z");
    expect(adminSessionExpiry(login, new Date("2026-12-18T15:30:00Z")).toISOString()).toBe("2026-12-18T16:00:00.000Z");
  });

  it("AA-08 : une écriture faite en assistance est attribuée à l'équipe ALTAIR", () => {
    expect(auditAuthor({ who: "Jonas", userId: "u", source: "assistance" })).toBe("Équipe ALTAIR (pour Jonas)");
    expect(auditAuthor({ who: "Jonas", userId: "u", source: "web" })).toBe("Jonas");
    expect(auditAuthor({ who: null, userId: null, source: null })).toBe("Système");
  });

  it("AA-02 : e-mail au propriétaire (qui, où, à la demande de qui), sans lien à cliquer", () => {
    const m = groupAccessMail({
      name: "Claire",
      organization: "Le Bistrot",
      manager: "Paul Gérant",
      managerEmail: "paul@exemple.test",
      establishments: ["Bistrot Paris", "Bistrot Lyon"],
      demande: "Claire, e-mail du 18/12",
      sender: "ALTAIR",
    });
    expect(m.subject).toBe("Le Bistrot : nouvel accès Administrateur dans ALTAIR");
    expect(m.text).toContain("Paul Gérant (paul@exemple.test)");
    expect(m.text).toContain("- Bistrot Lyon");
    expect(m.text).toContain("Demande enregistrée : Claire, e-mail du 18/12");
    expect(m.text).not.toMatch(/https?:\/\//);
    expect(cleanDemande("  ok ")).toBeNull();
    expect(cleanDemande("  M.  Martin,   téléphone ")).toBe("M. Martin, téléphone");
  });
});

import { describe, expect, it } from "vitest";
import { mergeConsents } from "@/lib/reservations/consent-proof";

const d = (m: number) => new Date(Date.UTC(2026, m - 1, 1));
const file = (o: Partial<Parameters<typeof mergeConsents>[0]> = {}) => ({
  consentEmail: false,
  consentSms: false,
  consentWhatsapp: false,
  consentEmailTracking: false,
  consentTrackingAt: null,
  consentAt: null,
  consentEmailAt: null,
  consentEmailSource: null,
  consentSmsAt: null,
  consentSmsSource: null,
  consentWhatsappAt: null,
  consentWhatsappSource: null,
  ...o,
});
const SAME = { sameEmail: true, samePhone: true, hasEmail: true, hasPhone: true };

describe("fusion de fiches : accords canal par canal (C04-063)", () => {
  const parti = file({ consentEmailAt: d(3), consentEmailSource: "desabonnement", consentAt: d(3) });
  const ancien = file({
    consentEmail: true,
    consentEmailAt: d(1),
    consentEmailSource: "ecrit",
    consentWhatsapp: true,
    consentWhatsappAt: d(4),
    consentWhatsappSource: "oral",
    consentAt: d(4),
  });
  it("un accord WhatsApp plus récent ne réabonne pas aux e-mails, dans les deux sens de fusion", () => {
    for (const r of [mergeConsents(parti, ancien, SAME), mergeConsents(ancien, parti, SAME)])
      expect(r).toMatchObject({
        consentEmail: false,
        consentEmailSource: "desabonnement",
        consentWhatsapp: true,
        consentWhatsappAt: d(4),
      });
  });
  it("un accord donné pour une autre adresse ne passe pas, un retrait passe", () => {
    const accord = file({ consentEmail: true, consentEmailAt: d(5), consentEmailSource: "site", consentAt: d(5) });
    expect(mergeConsents(file(), accord, { ...SAME, sameEmail: false }).consentEmail).toBe(false);
    expect(mergeConsents(file(), accord, SAME)).toMatchObject({ consentEmail: true, consentEmailSource: "site" });
    const retrait = file({ consentEmailAt: d(6), consentEmailSource: "retrait", consentAt: d(6) });
    expect(mergeConsents(accord, retrait, { ...SAME, sameEmail: false }).consentEmail).toBe(false);
  });
  it("fiches d'avant les preuves par canal : la date générale décide", () => {
    const oui = file({ consentEmail: true, consentAt: d(1) });
    const non = file({ consentAt: d(2) });
    expect(mergeConsents(oui, non, SAME).consentEmail).toBe(false);
    expect(mergeConsents(oui, file(), SAME).consentEmail).toBe(true);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { savePushSubscription, saveNativePushSubscription } from "@/lib/services/core/notification-appareils";
import { signHygieneRules } from "@/lib/services/haccp/haccp-personnel";
import { punchPhone, punchPhoneOffline } from "@/lib/services/team/clock-telephone";
import { punchQr } from "@/lib/services/team/clock-qr";
import { saveMySignature, signMyPeriod } from "@/lib/services/team/planning-signatures-salarie";
import { refuseSignature, signDocument, signWithMySignature } from "@/lib/services/team/signatures-signataire";
import { cancelAbsenceRequest, requestAbsence, requestProfileCorrection } from "@/lib/services/team/employee-demandes";
import { tellLate } from "@/lib/services/team/annonce-retard";
import { tellMissingBreakEnd, tellMissingOut } from "@/lib/services/team/tell-missing-out";
import { updateMyContact } from "@/lib/services/team/employee-space";
import { uploadMyFile, withdrawMyFile } from "@/lib/services/team/employee-fichiers";
import { saveMyAvailability } from "@/lib/services/team/employee-file";
import { cancelMyAdvance, requestAdvance } from "@/lib/services/team/payroll-deductions";
import { declareNoPass, submitMyPass, withdrawMyPass } from "@/lib/services/team/transport-salarie";
import { completeMyFile } from "@/lib/services/account/onboarding";

// Audit 360° du 23/12/2026, chantier 13 (C13-042) : pendant une assistance, l'équipe ALTAIR agit sur le compte d'une
// personne. Elle ne signe pas, ne pointe pas à sa place et ne reçoit pas ses alertes sur son propre téléphone.
vi.mock("@/lib/services/core/assistance-guard", async (original) => ({
  ...(await original<object>()),
  assertNotAssistance: (make: (m: string) => Error) => {
    throw make("assistance");
  },
}));

const gestes: Record<string, (...a: never[]) => Promise<unknown>> = {
  signDocument,
  signWithMySignature,
  refuseSignature,
  saveMySignature,
  signMyPeriod,
  signHygieneRules,
  punchQr,
  punchPhone,
  punchPhoneOffline,
  savePushSubscription,
  saveNativePushSubscription,
  // « Mon espace » : demandes et déclarations faites au nom de la personne (C13-050).
  updateMyContact,
  uploadMyFile,
  withdrawMyFile,
  requestAbsence,
  requestProfileCorrection,
  tellLate,
  tellMissingOut,
  tellMissingBreakEnd,
  cancelAbsenceRequest,
  saveMyAvailability,
  requestAdvance,
  cancelMyAdvance,
  submitMyPass,
  withdrawMyPass,
  declareNoPass,
  completeMyFile,
};

describe("assistance ALTAIR : gestes personnels", () => {
  it.each(Object.entries(gestes))("%s est refusé avant toute lecture de la saisie", async (_nom, geste) => {
    await expect(geste()).rejects.toThrow("assistance");
  });
  it("l'application du téléphone n'envoie pas son jeton pendant une assistance", () => {
    expect(readFileSync("src/app/(app)/layout.tsx", "utf8")).toContain(
      "{storeApp && !s.assistance && <AppPushBridge />}",
    );
  });
});

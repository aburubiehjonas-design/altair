import { describe, expect, it } from "vitest";
import {
  absenceDecisionMail,
  absenceRequestMail,
  planningMail,
  signatureDoneMail,
  signatureRefusedMail,
  signatureReminderMail,
  signatureRequestMail,
} from "@/lib/mail/messages";
import { describeRequest } from "@/lib/services/team/employee-commun";
import { HR_DOC_LABELS } from "@/lib/team/documents";
import { ABSENCE_KINDS } from "@/lib/team/planning";

const link = "https://altair.example/x";
const common = { sender: "Le Bistrot", link };

describe("e-mails sans motif d'absence ni sanction dans l'objet (C16-155)", () => {
  it("demande et réponse : les dates, jamais le motif ni le mot du salarié", () => {
    for (const k of ABSENCE_KINDS) {
      const what = describeRequest({ kind: k.code, startDate: "2026-12-28", endDate: "2026-12-30", part: "journee" });
      const dates = what.slice(k.label.length + 1);
      const ask = absenceRequestMail({ ...common, employee: "Léa Martin", what, comment: "Opération du genou" });
      const answer = absenceDecisionMail({ ...common, firstName: "Léa", what, accepted: true, note: "D'accord" });
      expect(ask.text).toContain(`Léa Martin demande une absence ${dates}.\nUn message accompagne la demande.`);
      expect(answer.text).toContain(`Votre demande d'absence ${dates} a été acceptée`);
      expect(answer.text).toContain("D'accord");
      expect(ask.subject + ask.text + answer.subject + answer.text).not.toContain(k.label);
      expect(ask.text).not.toContain("genou");
    }
  });
  it("congé accepté en partie : le nombre de jours qui gardent l'absence déjà posée, sans dire laquelle (tour 84)", () => {
    const what = describeRequest({
      kind: "conge_paye",
      startDate: "2026-12-28",
      endDate: "2026-12-30",
      part: "journee",
    });
    const text = (keptDays?: number) =>
      absenceDecisionMail({ ...common, firstName: "Léa", what, accepted: true, note: null, keptDays }).text;
    expect(text(2)).toContain("posée sur le planning.\n2 jours gardent l'absence déjà posée au planning.");
    expect(text(0)).toBe(text());
    expect(text()).not.toContain("garde");
  });
  it("planning d'un salarié sans accès : pas de lien vers un espace qu'il n'a pas (tour 84)", () => {
    const week = {
      firstName: "Léa",
      monday: "2026-12-28",
      sunday: "2027-01-03",
      changed: false,
      lines: [],
      total: "0h",
    };
    expect(planningMail({ ...week, ...common }).text).toContain(`votre espace : ${link}`);
    const none = planningMail({ ...week, ...common, link: null }).text;
    expect(none).toContain("demandez un accès à votre responsable");
    expect(none).not.toMatch(/votre espace|https?:|null/);
  });
  it("réponse, relance et exemplaire signé : l'espace n'est nommé qu'au salarié qui l'ouvre (tour 115)", () => {
    const what = describeRequest({
      kind: "conge_paye",
      startDate: "2026-12-28",
      endDate: "2026-12-30",
      part: "journee",
    });
    const at = new Date();
    const doc = { firstName: "Léa", title: "Contrat", sender: "x" };
    const mails = (space: boolean) => [
      absenceDecisionMail({
        ...common,
        link: space ? link : null,
        firstName: "Léa",
        what,
        accepted: false,
        note: "Non",
      }),
      signatureReminderMail({ ...doc, link, organization: "Le Bistrot", expiresAt: at, space }),
      signatureDoneMail({ ...doc, signedAt: at, forEmployer: false, employee: "Léa M.", space }),
    ];
    for (const m of mails(true)) expect(m.text).toMatch(/votre espace/i);
    for (const m of mails(false)) expect(m.text).not.toMatch(/votre espace|null|undefined|\s{3,}/i);
    expect(mails(false)[2]!.text).toContain("joint à cet e-mail : gardez-le.");
  });
  it("document délicat : absent de l'objet, nommé dans l'e-mail ; un contrat reste nommé", () => {
    const mails = (title: string) => [
      signatureRequestMail({ ...common, firstName: "Léa", title, organization: "Le Bistrot", expiresAt: new Date() }),
      signatureReminderMail({
        ...common,
        firstName: "Léa",
        title,
        organization: "Le Bistrot",
        space: true,
        expiresAt: new Date(),
      }),
      ...[true, false].map((forEmployer) =>
        signatureDoneMail({
          firstName: "Léa",
          title,
          signedAt: new Date(),
          forEmployer,
          space: true,
          employee: "Léa M.",
          sender: "x",
        }),
      ),
      signatureRefusedMail({ employee: "Léa M.", title, note: null, sender: "x" }),
    ];
    const { avertissement, fin_essai, acompte, solde_tout_compte } = HR_DOC_LABELS;
    for (const title of [avertissement, fin_essai, acompte, solde_tout_compte])
      for (const m of mails(title)) {
        expect(m.subject).not.toContain(title);
        expect(m.text).toContain(title);
      }
    for (const m of mails(HR_DOC_LABELS.contrat)) expect(m.subject).toContain(HR_DOC_LABELS.contrat);
  });
});

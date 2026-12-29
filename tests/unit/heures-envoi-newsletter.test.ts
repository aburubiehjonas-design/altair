import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { departNewsletter } from "@/lib/marketing/heures-envoi";
import { ADDRESS_REFUSED, MESSAGE_BLOCKED } from "@/lib/mail/refus";
import { explain } from "@/lib/mail/smtp";

describe("newsletter validée la nuit (C07-239)", () => {
  beforeEach(() => vi.stubEnv("ALTAIR_PUSH_NIGHT", "on"));
  afterEach(() => vi.unstubAllEnvs());
  const depart = (iso: string) => departNewsletter(new Date(iso))?.toISOString() ?? null;

  it("part à 9 h, heure de Paris", () => {
    expect(depart("2026-12-29T23:40:00Z")).toBe("2026-12-30T08:00:00.000Z"); // 0 h 40
    expect(depart("2026-12-29T21:00:00Z")).toBe("2026-12-30T08:00:00.000Z"); // 22 h
    expect(depart("2026-07-01T05:59:30Z")).toBe("2026-07-01T07:00:00.000Z"); // 7 h 59 l'été
  });

  it("tout de suite en journée et en soirée", () => {
    expect(depart("2026-12-29T07:00:00Z")).toBeNull(); // 8 h
    expect(depart("2026-12-29T20:59:00Z")).toBeNull(); // 21 h 59
  });

  it("9 h aussi les nuits de changement d'heure", () => {
    expect(depart("2027-03-27T23:00:00Z")).toBe("2027-03-28T07:00:00.000Z");
    expect(depart("2026-10-24T21:30:00Z")).toBe("2026-10-25T08:00:00.000Z");
  });
});

it("message bloqué par Gmail : l'adresse du client n'est pas dite refusée (C07-240)", () => {
  const refus = (message: string) => explain({ responseCode: 550, message });
  expect(refus("550-5.7.1 [1.2.3.4] likely unsolicited mail")).toBe(MESSAGE_BLOCKED);
  expect(refus("550-5.1.1 The email account does not exist")).toBe(ADDRESS_REFUSED);
  expect(refus("550 refusé")).toBe(ADDRESS_REFUSED);
});

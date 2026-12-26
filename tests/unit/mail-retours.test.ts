import { beforeEach, describe, expect, it, vi } from "vitest";
import { readBounce } from "@/lib/mail/retours";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";

/** Avis de non-remise (RFC 3464) : données fictives, aucun réseau. */
const ID = "3f0c2f0a-5d57-4c6e-9d5b-0a1b2c3d4e5f";
const bounce = (o: { id?: string; action?: string; status?: string } = {}) =>
  [
    "From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
    "To: envoi@altair.example",
    "Subject: Delivery Status Notification (Failure)",
    'Content-Type: multipart/report; boundary="b"; report-type=delivery-status',
    "",
    "--b",
    "Content-Type: message/delivery-status",
    "",
    "Reporting-MTA: dns; googlemail.com",
    "",
    "Final-Recipient: rfc822; lea@test.local",
    `Action: ${o.action ?? "failed"}`,
    `Status: ${o.status ?? "5.1.1"}`,
    "",
    "--b",
    "Content-Type: message/rfc822",
    "",
    "To: lea@test.local",
    `X-Altair-Envoi: ${o.id ?? ID}`,
    "Subject: Votre planning",
    "",
    "--b--",
  ].join("\r\n");

const box = vi.hoisted(() => ({ search: [] as unknown[], read: [] as string[], source: "" }));
vi.mock("imapflow", () => ({
  ImapFlow: class {
    on = () => undefined;
    connect = async () => undefined;
    logout = async () => undefined;
    getMailboxLock = async (_: string, o: unknown) => {
      expect(o).toEqual({ readOnly: true });
      return { release: () => undefined };
    };
    search = async (q: unknown) => {
      box.search.push(q);
      return [4, 9];
    };
    fetchOne = async (uid: string) => {
      box.read.push(uid);
      return { source: Buffer.from(box.source), internalDate: new Date("2026-12-25T10:00:00Z") };
    };
  },
}));

describe("avis de non-remise", () => {
  beforeEach(() => void (box.read = []));

  it("refus définitif : l'e-mail et la raison", () => {
    expect(readBounce(bounce())).toEqual({ mailId: ID, reason: ADDRESS_REFUSED });
    expect(readBounce(bounce({ status: "5.2.2" }))?.reason).toContain("pleine");
    expect(readBounce(bounce({ status: "5.7.1" }))?.reason).toContain("refusé par la messagerie");
  });

  it("simple retard, ou courrier sans numéro d'envoi : rien", () => {
    expect(readBounce(bounce({ action: "delayed", status: "4.4.1" }))).toBeNull();
    expect(readBounce(bounce({ action: "delivered", status: "2.0.0" }))).toBeNull();
    expect(readBounce(bounce({ id: "autre" }))).toBeNull();
  });

  it("seuls les avis de Gmail sont ouverts, chacun une fois", async () => {
    const { fetchBounceSources, rereadBounces } = await import("@/lib/mail/imap-inbox");
    box.source = bounce();
    const read = () => fetchBounceSources({ user: "u", pass: "p" }, new Date("2026-12-23T00:00:00Z"));
    const first = await read();
    expect(first).toHaveLength(2);
    expect(readBounce(first[0]!)?.mailId).toBe(ID);
    expect(box.search[0]).toMatchObject({ from: "mailer-daemon" });
    expect(await read()).toEqual([]);
    expect(box.read).toEqual(["4", "9"]);
    // Base coupée pendant le traitement : relus à la passe suivante au lieu d'être perdus.
    rereadBounces();
    expect(await read()).toHaveLength(2);
  });
});

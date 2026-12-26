import { beforeEach, describe, expect, it, vi } from "vitest";

/** Boîte simulée : aucun réseau. `size` est annoncé par le serveur de messagerie, la source reste courte. */
const box = vi.hoisted(() => ({
  mails: [] as { uid: number; size: number; to: string }[],
  read: [] as number[],
  de: "",
}));
vi.mock("imapflow", () => ({
  ImapFlow: class {
    on = () => undefined;
    connect = async () => undefined;
    logout = async () => undefined;
    getMailboxLock = async () => ({ release: () => undefined });
    search = async () => box.mails.map((m) => m.uid);
    async *fetch(uids: number[]) {
      for (const m of box.mails.filter((x) => uids.includes(x.uid)))
        yield { uid: m.uid, size: m.size, envelope: { messageId: `<${m.uid}>`, to: [{ address: m.to }] } };
    }
    fetchOne = async (uid: string) => {
      box.read.push(Number(uid));
      // Identifiant du corps différent de celui des en-têtes : e-mail fabriqué.
      return {
        source: Buffer.from(`${box.de}Message-ID: <autre>\r\nTo: x@test.local\r\nSubject: tarifs\r\n\r\nBonjour`),
      };
    };
  },
}));
import { fetchInboxMessages } from "@/lib/mail/imap-inbox";

const MO = 1024 * 1024;
const ALIAS = "boite+m-abcd2345@gmail.com";
const lire = (aLire: (l: { messageId: string }[]) => boolean[]) =>
  fetchInboxMessages({ user: "u", pass: "p" }, new Date(), async (l) => aLire(l));

describe("Boîte des mercuriales (chantier 13, tour 18)", () => {
  beforeEach(() => {
    box.read = [];
    box.de = "";
  });

  it("ne télécharge ni un e-mail déjà traité, ni plus de 40 Mo par passage, les plus anciens d'abord", async () => {
    box.mails = Array.from({ length: 10 }, (_, i) => ({ uid: i + 1, size: 10 * MO, to: ALIAS }));
    const out = await lire((l) => l.map((m) => m.messageId !== "<1>"));
    expect(box.read).toEqual([2, 3, 4, 5]);
    // Identifiant et adresse du tri, pas ceux du corps : le passage suivant les reconnaîtra.
    expect(out.map((m) => m.messageId)).toEqual(["<2>", "<3>", "<4>", "<5>"]);
    expect(out[0]!.recipients.join(" ")).toContain(ALIAS);
  });

  it("un flot de courrier sans rapport ne cache pas une mercuriale", async () => {
    box.mails = [
      { uid: 1, size: 1000, to: ALIAS },
      ...Array.from({ length: 500 }, (_, i) => ({ uid: i + 2, size: 1000, to: "autre@test.local" })),
    ];
    await lire((l) => l.map(() => true));
    expect(box.read).toEqual([1]);
  });

  it("e-mail trop lourd : pas téléchargé, mais signalé au lieu d'être ignoré (C03-199)", async () => {
    box.mails = [{ uid: 7, size: 14 * MO, to: ALIAS }];
    const out = await lire((l) => l.map(() => true));
    expect(box.read).toEqual([]);
    expect(out).toMatchObject([{ messageId: "<7>", attachments: [], tooHeavy: { fileName: null } }]);
  });

  it("« De » sans adresse, ou à plusieurs : personne n'est désigné (C13-146)", async () => {
    box.mails = [{ uid: 1, size: 1000, to: ALIAS }];
    const de = async (v: string) => {
      box.de = `From: ${v}\r\n`;
      return (await lire((l) => l.map(() => true)))[0]!.from;
    };
    expect(await de("Marée <a@maree.fr>")).toBe('"Marée" <a@maree.fr>');
    expect(await de('"a@maree.fr"')).toBeNull();
    expect(await de("a@maree.fr, x@pirate.io")).toBeNull();
  });
});

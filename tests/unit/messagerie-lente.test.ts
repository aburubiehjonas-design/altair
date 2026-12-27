import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { readFileSync } from "node:fs";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { afterEach, describe, expect, it } from "vitest";
import { dansLaDuree } from "@/lib/mail/duree-totale";
import { boiteOuverte } from "@/lib/mail/imap-inbox";

// C13-168 : un serveur de messagerie qui répond au compte-gouttes n'était jamais lâché. Vrais échanges avec un faux serveur local.
const servers: Server[] = [];
const sockets: Socket[] = [];
afterEach(() => {
  sockets.splice(0).forEach((s) => s.destroy());
  servers.splice(0).forEach((s) => s.close());
});
const serve = (talk: (c: Socket) => void) =>
  new Promise<number>((ok) => {
    const s = createServer((c) => {
      sockets.push(c);
      c.on("error", () => {});
      talk(c);
    });
    servers.push(s);
    s.listen(0, "127.0.0.1", () => ok((s.address() as AddressInfo).port));
  });
const drip = (c: Socket, line: string) => {
  const i = setInterval(() => c.write(line), 20);
  c.on("close", () => clearInterval(i));
};

/** Serveur IMAP réduit à l'ouverture de la boîte ; `onSearch` décide de la suite. */
const imapServer = (onSearch: (c: Socket, tag: string) => void) =>
  serve((c) => {
    c.write("* OK prêt\r\n");
    c.on("data", (d) => {
      for (const l of d.toString().split("\r\n").filter(Boolean)) {
        const [tag = "", word = ""] = l.split(" ");
        const cmd = word.toUpperCase();
        if (cmd === "CAPABILITY") c.write(`* CAPABILITY IMAP4rev1\r\n${tag} OK\r\n`);
        else if (cmd === "LIST" || cmd === "LSUB") c.write(`* LIST () "/" INBOX\r\n${tag} OK\r\n`);
        else if (cmd === "EXAMINE") c.write(`* 1 EXISTS\r\n${tag} OK\r\n`);
        else if (cmd === "UID") onSearch(c, tag);
        else if (cmd === "LOGOUT") c.write(`* BYE\r\n${tag} OK\r\n`);
        else c.write(`${tag} OK\r\n`);
      }
    });
  });
const imap = (port: number) =>
  new ImapFlow({ host: "127.0.0.1", port, secure: false, auth: { user: "a", pass: "b" }, logger: false });

describe("messagerie qui répond au compte-gouttes (C13-168)", () => {
  it("lecture de la boîte : normale, elle rend son résultat ; sans fin, elle est coupée", async () => {
    const normal = imap(await imapServer((c, tag) => c.write(`* SEARCH 7\r\n${tag} OK\r\n`)));
    expect(await boiteOuverte(normal, () => normal.search({ all: true }, { uid: true }))).toEqual([7]);

    const slow = imap(await imapServer((c) => drip(c, "* OK patience\r\n")));
    await expect(boiteOuverte(slow, () => slow.search({ all: true }, { uid: true }), 1500)).rejects.toMatchObject({
      code: "ETIMEDOUT",
    });
    expect(slow.usable).toBe(false);
  });

  it("une coupure en pleine lecture est rendue à l'appelant, jamais au serveur entier", async () => {
    const cut = imap(await imapServer((c) => c.resetAndDestroy()));
    await expect(boiteOuverte(cut, () => cut.search({ all: true }, { uid: true }))).rejects.toThrow();
    expect(cut.listenerCount("error")).toBeGreaterThan(0);
  });

  it("envoi : coupé au bout de la durée, comme une panne passagère", async () => {
    const port = await serve((c) => {
      c.write("220 prêt\r\n");
      c.once("data", () => drip(c, "250-patience\r\n"));
    });
    const t = nodemailer.createTransport({ host: "127.0.0.1", port, secure: false, socketTimeout: 5000 });
    await expect(
      dansLaDuree(500, () => t.sendMail({ from: "a@exemple.fr", to: "b@exemple.fr", text: "x" })),
    ).rejects.toMatchObject({ code: "ETIMEDOUT" });
  });

  it("aucun envoi ni connexion hors de cette durée", () => {
    const mail = ["mail/smtp", "services/core/mail", "services/core/mail-envoi"]
      .map((f) => readFileSync(`src/lib/${f}.ts`, "utf8"))
      .join("\n");
    for (const call of ["sendMail(", "t.verify("])
      expect(
        mail.split("\n").filter((l) => l.includes(call) && !l.includes("dansLaDuree(")),
        call,
      ).toEqual([]);
    expect(readFileSync("src/lib/mail/imap-inbox.ts", "utf8").match(/\.connect\(\)/g)).toHaveLength(1);
  });
});

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { strToU8, unzipSync, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openZip, UnzipError } from "@/lib/files/unzip";
import { MAX_IMPORT_COLUMNS } from "@/lib/imports/csv-records";
import { parsePartnerBookingsCsv } from "@/lib/imports/partner-bookings-csv";
import { PriceListError, readXlsx, readXlsxSheets } from "@/lib/imports/price-list";
import { parseSalesCsv } from "@/lib/imports/sales-csv";
import { canonicalHeaders, parseSalesCsvV2 } from "@/lib/imports/sales-csv-v2";
import { convertWithMapping, sniffCsv } from "@/lib/imports/sales-mapping";
import { detectOffice } from "@/lib/pdf-engine/office";
import { parseReviewsCsv } from "@/lib/reputation/rules";

/** Audit cyber du 24/12/2026 (C13-085 à 087) : archives, classeurs, CSV et e-mails anormaux. */

const HEAVY = 60_000;
/** Temps large pour la CI. */
const quick = (run: () => unknown) => {
  const t = Date.now();
  run();
  expect(Date.now() - t).toBeLessThan(8_000);
};

/** Archive écrite à la main : `names.length` fichiers qui montrent tous le même contenu compressé. */
function archive(names: string[], packed: Buffer, announced: number, method = 8): Uint8Array {
  const local = Buffer.alloc(31);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(announced, 22);
  local.writeUInt16LE(1, 26);
  const table = names.map((name) => {
    const e = Buffer.alloc(46);
    e.writeUInt32LE(0x02014b50, 0);
    e.writeUInt16LE(method, 10);
    e.writeUInt32LE(packed.length, 20);
    e.writeUInt32LE(announced, 24);
    e.writeUInt16LE(name.length, 28);
    return Buffer.concat([e, Buffer.from(name)]);
  });
  const central = Buffer.concat(table);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length + packed.length, 16);
  return new Uint8Array(Buffer.concat([local, packed, central, end]));
}

/** Table qui annonce `count` fichiers (format 64 bits). */
function announces(count: number): Uint8Array {
  const b = Buffer.alloc(98);
  b.writeUInt32LE(0x06064b50, 0);
  b.writeUInt32LE(count, 32);
  b.writeUInt32LE(98, 48);
  b.writeUInt32LE(0x07064b50, 56);
  b.writeUInt32LE(0x06054b50, 76);
  b.writeUInt16LE(1, 84);
  b.writeUInt16LE(1, 86);
  return new Uint8Array(b);
}

describe("ouverture d'une archive reçue (C13-085)", () => {
  it("rend les mêmes fichiers que fflate", () => {
    const zip = zipSync({
      "[Content_Types].xml": strToU8("<Types/>"),
      "word/document.xml": strToU8("<w:p>Été à la carte</w:p>".repeat(5000)),
      "photos/été.jpg": [new Uint8Array(3000).map((_, i) => (i * 31) % 251), { level: 0 }],
      "vide.txt": new Uint8Array(0),
      "dossier/": new Uint8Array(0),
    });
    expect(openZip(zip)).toEqual(unzipSync(zip));
    // Une vue sur une partie d'un tampon plus grand se lit pareil.
    const inside = new Uint8Array(zip.length + 40);
    inside.set(zip, 17);
    expect(openZip(inside.subarray(17, 17 + zip.length))).toEqual(unzipSync(zip));
    const seen: [string, number][] = [];
    const some = openZip(zip, { filter: (f) => (seen.push([f.name, f.originalSize]), f.name.startsWith("word/")) });
    expect(Object.keys(some)).toEqual(["word/document.xml"]);
    expect(seen).toContainEqual(["photos/été.jpg", 3000]);
  });

  it("refuse un contenu plus gros que la taille annoncée", () => {
    const packed = deflateRawSync(Buffer.alloc(1_000_000));
    expect(() => openZip(archive(["a"], packed, 10))).toThrow(UnzipError);
    expect(openZip(archive(["a"], packed, 1_000_000)).a).toHaveLength(1_000_000);
  });

  it(
    "refuse des milliers de fichiers qui montrent le même contenu",
    () => {
      const packed = deflateRawSync(Buffer.alloc(20_000_000));
      const names = Array.from({ length: 3000 }, (_, i) => `xl/worksheets/sheet${i}.xml`);
      quick(() => expect(() => openZip(archive(names, packed, 10))).toThrow(UnzipError));
      quick(() => expect(() => openZip(archive(names, packed, 20_000_000))).toThrow(UnzipError));
      quick(() => expect(() => readXlsx(archive(names, packed, 10))).toThrow(PriceListError));
    },
    HEAVY,
  );

  it("refuse une table qui annonce plus de fichiers qu'elle n'en a", () => {
    quick(() => expect(() => openZip(announces(60_000))).toThrow(UnzipError));
    quick(() => expect(() => openZip(announces(4_000_000_000))).toThrow(UnzipError));
    quick(() => expect(() => readXlsx(announces(4_000_000_000))).toThrow(PriceListError));
    const named = announces(4_000_000_000);
    named.set([0x50, 0x4b, 3, 4]);
    quick(() => expect(detectOffice("menu.docx", named)).toBeNull());
  });

  it("refuse une archive abîmée sans autre erreur que la sienne", () => {
    const zip = zipSync({ "a.txt": strToU8("bonjour ".repeat(50)), "b.txt": strToU8("x") });
    for (const bytes of [new Uint8Array(0), new Uint8Array(21), new Uint8Array(500), strToU8("PK")])
      expect(() => openZip(bytes)).toThrow(UnzipError);
    for (let i = 0; i < zip.length; i++) {
      const broken = zip.slice();
      broken[i] = broken[i]! ^ 0xff;
      try {
        openZip(broken);
      } catch (e) {
        expect(e).toBeInstanceOf(UnzipError);
      }
    }
  });

  it("aucun fichier du serveur n'ouvre une archive autrement", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    const direct = files.filter((f) => {
      const code = readFileSync(join("src", f), "utf8");
      return /\b(unzip|unzipSync|Unzip)\b[^;]*from "fflate"/.test(code) && !code.startsWith('"use client"');
    });
    expect(direct).toEqual([]);
  });
});

const book = (sheets: string, sheet: string, shared = "") =>
  zipSync({
    "xl/workbook.xml": strToU8(`<workbook><sheets>${sheets}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
    "xl/sharedStrings.xml": strToU8(`<sst>${shared}</sst>`),
  });
const one = `<sheet name="Tarif" sheetId="1" r:id="r1"/>`;

describe("classeurs fabriqués (C13-085)", () => {
  it("une feuille citée plusieurs fois n'est lue qu'une fois", () => {
    const rows = `<row r="1"><c r="A1" t="inlineStr"><is><t>Prix</t></is></c></row>`;
    expect(readXlsxSheets(book(one.repeat(5000), rows))).toEqual([{ name: "Tarif", rows: [["Prix"]] }]);
  });

  it("un même texte répété dans toutes les cases est refusé, une case s'arrête à la limite d'Excel", () => {
    const text = `<si><t>${"a".repeat(1_000_000)}</t></si>`;
    const cells = (n: number) => `<c t="s"><v>0</v></c>`.repeat(n);
    expect(readXlsx(book(one, `<row r="1">${cells(1)}</row>`, text))[0]![0]).toHaveLength(32_767);
    expect(() => readXlsx(book(one, `<row>${cells(700)}</row>`.repeat(50), text))).toThrow(/trop de texte/);
  });
});

describe("CSV à colonnes sans fin (C13-087)", () => {
  const wide = Array.from({ length: 300_000 }, (_, i) => `a${i.toString(36)}`).join(";");
  it(
    "tous les imports s'arrêtent à la première ligne",
    () => {
      quick(() => expect(sniffCsv(wide).errors[0]!.message).toMatch(/Trop de colonnes/));
      quick(() => expect(convertWithMapping(wide, { columns: {} } as never).content).toBe(""));
      quick(() => expect(parseSalesCsv(wide).errors[0]!.message).toMatch(/Trop de colonnes/));
      quick(() => expect(parseSalesCsvV2(wide).errors[0]!.message).toMatch(/Trop de colonnes/));
      quick(() => expect(parsePartnerBookingsCsv(wide).errors[0]!.message).toMatch(/Trop de colonnes/));
      quick(() => expect(parseReviewsCsv(wide, "google", "2026-12-24").errors[0]!.message).toMatch(/Trop de colonnes/));
      expect(canonicalHeaders(wide)).toHaveLength(MAX_IMPORT_COLUMNS);
    },
    HEAVY,
  );

  it("un export de caisse large passe toujours", () => {
    const cols = Array.from({ length: 200 }, (_, i) => `colonne ${i}`);
    expect(sniffCsv(`${cols.join(";")}\n${cols.map((_, i) => i).join(";")}`)).toMatchObject({
      rowCount: 1,
      errors: [],
    });
  });
});

const mailbox = vi.hoisted(() => ({ mails: [] as string[] }));
vi.mock("imapflow", () => ({
  ImapFlow: class {
    on() {}
    async connect() {}
    async getMailboxLock() {
      return { release() {} };
    }
    async search() {
      return mailbox.mails.map((_, i) => i + 1);
    }
    async *fetch(uids: number[]) {
      for (const uid of uids)
        yield {
          uid,
          size: mailbox.mails[uid - 1]!.length,
          envelope: { to: [{ address: "altair+m-aaaaaaaa@exemple.test" }], cc: [], messageId: `<m${uid}@x>` },
        };
    }
    async fetchOne(uid: string) {
      return { source: Buffer.from(mailbox.mails[Number(uid) - 1]!) };
    }
    async logout() {}
    close() {}
  },
}));

describe("mercuriales reçues par e-mail (C13-086)", () => {
  beforeEach(() => {
    mailbox.mails = [];
  });
  it("un e-mail illisible n'empêche pas de lire les suivants", async () => {
    const { fetchInboxMessages } = await import("@/lib/mail/imap-inbox");
    const head = "From: a@exemple.test\r\nSubject: Tarifs\r\nMIME-Version: 1.0\r\n";
    const parts = `${head}Content-Type: multipart/mixed; boundary=b\r\n\r\n${"--b\r\n\r\nx\r\n".repeat(3000)}`;
    const good = `${head}Content-Type: text/csv; name=t.csv\r\nContent-Disposition: attachment; filename=t.csv\r\n\r\nPrix;Nom`;
    mailbox.mails = [parts, good];
    const read = await fetchInboxMessages({ user: "u", pass: "p" } as never, new Date(0), async (h) =>
      h.map(() => true),
    );
    expect(read.map((m) => [m.messageId, m.attachments.length])).toEqual([
      ["<m1@x>", 0],
      ["<m2@x>", 1],
    ]);
  });
});

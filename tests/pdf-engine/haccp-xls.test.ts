import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseHaccpHistory } from "@/lib/imports/haccp-history";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { openHistoryFile } from "@/lib/services/haccp/haccp-import-file";
import { TEMP_HEAD, TEMP_ROWS } from "../fixtures/haccp-export";

/** Ancien format Excel (.xls binaire) : fabriqué puis relu par LibreOffice, comme en production. */
describe("import HACCP : fichier .xls d'avant 2007", () => {
  it("garde dates, heures et températures négatives", async () => {
    const dir = mkdtempSync(join(tmpdir(), "haccp-xls-"));
    try {
      writeFileSync(join(dir, "t.xlsx"), await xlsxDoc("Températures", TEMP_HEAD, TEMP_ROWS));
      execFileSync(
        "soffice",
        [
          `-env:UserInstallation=file://${dir}/profil`,
          "--headless",
          "--convert-to",
          "xls:MS Excel 97",
          "--outdir",
          dir,
          join(dir, "t.xlsx"),
        ],
        { stdio: "ignore" },
      );
      const opened = await openHistoryFile("t.xls", new Uint8Array(readFileSync(join(dir, "t.xls"))));
      expect(opened.mime).toBe("application/vnd.ms-excel");
      const r = parseHaccpHistory("t.xls", opened.tables, null, { day: "2026-12-22", time: "14:00" });
      expect(r.kinds).toEqual(["temperatures"]);
      expect(r.rows).toHaveLength(3);
      expect(r.rows[1]).toMatchObject({ day: "2026-11-07", time: "08:43", item: "Congélateur 1", conform: true });
      expect(r.rows[1]!.value).toMatch(/22/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

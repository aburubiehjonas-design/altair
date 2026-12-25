import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/pool";
import { contientMots } from "@/lib/db/contient";
import { trouveMots } from "@/lib/format/sans-accent";

describe("un pluriel tapé est un mot fini (audit 360°, chantier 08, tour 41)", () => {
  it.each([
    ["Congélateur (démo)", "congés", false],
    ["Demande de congé", "congés", true],
    ["Congés payés", "congés", true],
    ["Poireau", "poires", false],
    ["Poire Williams", "poires", true],
    ["Choucroute", "choux", false],
    ["Chou-fleur", "choux", true],
    ["Gâteau basque", "gâteaux", true],
    ["Fraises (barquette)", "fraises", true],
    ["Thomas Petit", "thomas", true],
    ["Caisse Démo", "caiss", true],
    ["Tomate cerise", "cerises tomates", true],
    ["Congélateur (démo)", "congél", true],
  ])("« %s » avec « %s » : %s", async (nom, tape, attendu) => {
    const r = await db.execute(sql`SELECT ${contientMots([sql`${nom}::text`], tape)} AS ok`);
    expect(r.rows[0]).toEqual({ ok: attendu });
    expect(trouveMots(nom, tape)).toBe(attendu);
  });
});

/** Caractères que PostgreSQL refuse dans une colonne JSON (audit 360°, chantier 13, C13-229). */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { jsonSur } from "@/lib/db/json-sur";
import { db, pool, schema } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { makeTenant, resetTestDatabase } from "./helpers";

beforeAll(resetTestDatabase);
afterAll(async () => {
  await pool.end();
});

it("un émoji coupé en deux ou un caractère nul n'arrête plus l'enregistrement", async () => {
  const A = await makeTenant("Json");
  const long = "a".repeat(9) + "😀";
  const after = { coupe: long.slice(0, 10), nul: "Lé\0a", entier: long, tape: String.raw`\ud83d et \u0000` };
  await db.transaction((tx) =>
    writeAudit(tx, {
      organizationId: A.ctx.organizationId,
      userId: A.ctx.userId,
      action: "essai.json",
      entityType: "essai",
      entityId: null,
      after,
    }),
  );
  const [ligne] = await db
    .select({ after: schema.auditLog.after })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "essai.json")));
  expect(ligne!.after).toEqual({ ...after, coupe: "aaaaaaaaa\ufffd", nul: "Léa" });
});

it("le reste du JSON ne change pas", () => {
  for (const v of [null, 1, "", "é😀", String.raw`\\ud83d\u0000`, { a: ["\n\\", String.raw`\\\ud800`] }])
    expect(jsonSur(v)).toBe(JSON.stringify(v));
  expect(jsonSur("\ud83d\ud83d\0\0")).toBe('"\ufffd\ufffd"');
});

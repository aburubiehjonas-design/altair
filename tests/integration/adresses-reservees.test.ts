import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { estAdresseReservee } from "@/lib/format/adresse-mail";
import { changeLogin } from "@/lib/services/account/account";
import { signupSchema } from "@/lib/services/account/signup";
import { writeAudit } from "@/lib/services/core/audit";
import { insertUser } from "@/lib/services/core/auth";
import { dataRoom } from "@/lib/services/platform/data-room";
import { clientUsage } from "@/lib/services/platform/platform-accounts";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 42 (C13-117) : les adresses des comptes techniques ne se choisissent pas, et n'arrêtent aucune page. */
const RESERVED = [
  "personne-a@tablettes.altair.invalid",
  "appareil-1@tablettes.altair.invalid",
  "supprime-00000000-0000-4000-8000-000000000000@altair.invalid",
  "inscription-expiree-1@invalid.altair",
];
const PW = "Essai-Adresse-2026";
let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TEST");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Bistrot");
});
afterAll(async () => {
  await pool.end();
});

describe("adresses réservées aux comptes techniques", () => {
  it("reconnues, sans gêner une adresse ordinaire", () => {
    expect(RESERVED.every(estAdresseReservee)).toBe(true);
    for (const ok of ["lea@altair.paris", "lea@monaltair.invalid", "altair.invalid@exemple.fr", "lea@exemple.invalid"])
      expect(estAdresseReservee(ok)).toBe(false);
  });

  it("refusées à l'inscription, à la création d'un accès et au changement d'identifiant", async () => {
    for (const email of RESERVED) {
      const issues = signupSchema.safeParse({ email }).error!.issues.filter((i) => i.path[0] === "email");
      expect(issues.map((i) => i.message)).toEqual([expect.stringContaining("ne peut pas être utilisée")]);
      await expect(insertUser(db, { email, displayName: "Essai" })).rejects.toThrow("ne peut pas être utilisée");
    }
    const u = await insertUser(db, { email: "lea@exemple.fr", displayName: "Léa", password: PW });
    await expect(
      changeLogin(u.id, { current: PW, email: RESERVED[0]!, username: "" }, { ip: null, userAgent: null }),
    ).rejects.toThrow("ne peut pas être utilisée");
  });

  it("une telle adresse déjà en base n'arrête pas les chiffres d'Admin ALTAIR", async () => {
    // Comme après une inscription : le compte existe et a déjà écrit au journal.
    for (const email of RESERVED) {
      const [u] = await db
        .insert(schema.users)
        .values({ email, displayName: "Essai", passwordHash: "x" })
        .returning({ id: schema.users.id });
      await withoutTenant(() =>
        writeAudit(db, {
          organizationId: R.org.id,
          userId: u!.id,
          action: "temperature.record",
          entityType: "temperature",
          source: "web",
        }),
      );
    }
    await expect(dataRoom(A.userId)).resolves.toBeTruthy();
    await expect(clientUsage(A.userId, R.org.id)).resolves.toBeTruthy();
  });
});

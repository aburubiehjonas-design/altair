import { afterAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { acquireSchedulerLock } from "@/lib/scheduler";

// TEC-010 : une seule passe du planificateur à la fois, même avec plusieurs processus (verrou PostgreSQL).
afterAll(async () => {
  await pool.end();
});

describe("planificateur : verrou partagé", () => {
  it("un second processus n'obtient pas le verrou tant que le premier le tient, puis l'obtient", async () => {
    const first = await acquireSchedulerLock();
    expect(first).not.toBeNull();
    expect(await acquireSchedulerLock()).toBeNull();
    await first!.release();
    const again = await acquireSchedulerLock();
    expect(again).not.toBeNull();
    await again!.release();
  });
});

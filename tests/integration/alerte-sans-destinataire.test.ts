/** « Prévenus » n'est dit que si quelqu'un a reçu l'alerte (audit 360°, chantier 16, C16-231). Données fictives. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createUser } from "@/lib/services/core/auth";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { DIT_LE } from "@/lib/notify/prevenu";
import { makeTenant, resetTestDatabase } from "./helpers";

let ctx: AccessContext;
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (url: string) => {
    throw new Error(`vers ${url}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx, user: { id: ctx.userId }, org: { id: ctx.organizationId } }),
  refusPrenom: async () => null,
}));

const { submitRoundAction } = await import("@/app/(app)/haccp/actions");
const { recordLabVisitAction, setLabResultAction } = await import("@/app/(app)/haccp/laboratoire/actions");
const { reportIssueAction, addQuoteAction } = await import("@/app/(app)/maintenance/actions");

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, commis: AccessContext;
const IDLE = { status: "idle" as const, message: null };
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
/** Le seul responsable coupe (ou remet) la cloche, l'e-mail et le téléphone de ces sujets. */
const canaux = async (enabled: boolean) => {
  for (const category of ["hygiene", "maintenance"])
    for (const channel of ["in_app", "email", "push"] as const)
      await setPreference(A.ctx, { category, channel, enabled }).catch(() => undefined);
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Seul");
  const co = await createCompany(A.ctx, { legalName: "Seul SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo fictif",
      kind: "chambre_positive",
      tempMin: "0",
      tempMax: "4",
    })
  ).id;
  const userId = await createUser({
    email: "commis.fictif@test.local",
    displayName: "Commis Fictif",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "staff" });
  commis = { userId, organizationId: A.org.id, role: "staff", establishmentIds: null };
});
beforeEach(async () => {
  // Sans l'alerte du test d'avant : la même, dans les dix minutes, compte comme déjà reçue.
  await db.delete(schema.notificationDeliveries);
  await db.delete(schema.notifications);
  await canaux(true);
});
afterAll(async () => {
  await pool.end();
});

const releve = () =>
  submitRoundAction({
    establishmentId: est,
    entries: [{ equipmentId: frigo, temperature: "9", correctiveAction: "Porte refermée" }],
  } as never);
const passage = () =>
  recordLabVisitAction(
    IDLE,
    form({ establishmentId: est, visitOn: "2026-12-01", samples: "Mousse", result: "non_conforme" }),
  );
const panne = (title: string) =>
  reportIssueAction(IDLE, form({ equipmentId: frigo, title, severity: "genant" })).catch((e: Error) => e.message);

describe("ce que l'écran annonce après une alerte", () => {
  it("quelqu'un l'a reçue : « prévenus »", async () => {
    ctx = commis;
    expect((await releve()).message).toMatch(/action corrective ouverte et responsables prévenus\.$/);
    expect((await passage()).message).toMatch(/un écart est ouvert, les responsables sont prévenus\.$/);
    expect(await panne("Porte fictive")).toMatch(/\?ok=1$/);
  });

  it("personne ne l'a reçue : le commis apprend qu'il doit le dire lui-même", async () => {
    await canaux(false);
    ctx = commis;
    const r = await releve();
    expect(r.message).not.toMatch(/prévenus/);
    expect(r.message).toContain(DIT_LE);
    const p = await passage();
    expect(p.message).not.toMatch(/prévenus/);
    expect(p.message).toContain(DIT_LE);
    expect(await panne("Joint fictif")).toMatch(/\?ok=personne$/);
  });

  it("responsable seul qui saisit : rien de faux, et personne à aller voir", async () => {
    ctx = A.ctx;
    for (const m of [(await releve()).message, (await passage()).message]) {
      expect(m).toMatch(/hors plage|écart est ouvert/);
      expect(m).not.toMatch(/prévenus/);
      expect(m).not.toContain(DIT_LE);
    }
    const url = await panne("Moteur fictif");
    const issueId = /pannes\/([0-9a-f-]+)/.exec(url as string)![1]!;
    const q = await addQuoteAction(IDLE, form({ issueId, repairer: "Froid Fictif", amountHt: "120" }));
    expect(q).toMatchObject({ status: "success" });
    expect(q.message).toMatch(/ajouté, à valider\.$/);
  });

  it("résultat du laboratoire rendu plus tard : l'écart ouvert est dit aussi", async () => {
    ctx = commis;
    await recordLabVisitAction(IDLE, form({ establishmentId: est, visitOn: "2026-12-02", samples: "Purée" }));
    const v = (await db.select().from(schema.labVisits)).find((x) => x.samples === "Purée")!;
    const r = await setLabResultAction(IDLE, form({ id: v.id, result: "non_conforme", resultNote: "Flore" }));
    expect(r.message).toMatch(/^Résultat enregistré\. Analyse non conforme : un écart est ouvert, les responsables/);
  });
});

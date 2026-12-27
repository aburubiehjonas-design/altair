/** Qui reçoit une alerte de réservation peut ouvrir la page où elle mène (audit 360°, chantier 16, C16-234). Données fictives. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  assertPermission,
  hasPermission,
  memberSubject,
  type AccessContext,
  type Permission,
} from "@/lib/auth/permissions";
import { findProfile, JOB_PROFILES, profilePermissions } from "@/lib/auth/job-profiles";
import { MODULE_ENTRY } from "@/lib/shell/navigation";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { applyJobProfile } from "@/lib/services/account/members";
import { createUser } from "@/lib/services/core/auth";
import { membersWith } from "@/lib/services/core/notification-commun";
import { makeTenant, resetTestDatabase } from "./helpers";

let ctx: AccessContext;
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ host: "altair.test" }),
}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async (p?: Permission) => {
    if (p) assertPermission(ctx, p);
    return { ctx, user: { id: ctx.userId }, org: { id: ctx.organizationId } };
  },
}));
const { default: Reservations } = await import("@/app/(app)/reservations-google/page");
const { default: Inventaires } = await import("@/app/(app)/stocks/inventaires/page");
const { default: Pertes } = await import("@/app/(app)/stocks/pertes/page");
const { ModuleHeader } = await import("@/components/purchasing/module-header");
const { default: Groupes } = await import("@/app/(app)/groupes/page");

/** Le contenu d'un bloc : ses enfants, ou les deux côtés de `DeuxColonnes`. */
const enfants = (p: Record<string, unknown>) => [p.children, p.gauche, p.droite];

/** Lectures différées de la page (`<Suspense>`) : une seule refusée affiche « Accès réservé » à la place de tout le reste. */
function lectures(node: unknown): (() => Promise<unknown>)[] {
  if (Array.isArray(node)) return node.flatMap(lectures);
  const props = (node as { props?: Record<string, unknown> } | null)?.props;
  if (!props) return [];
  return [
    ...(typeof props.read === "function" ? [props.read as () => Promise<unknown>] : []),
    ...lectures(enfants(props)),
  ];
}

/** Adresses des liens du bloc « Clients », rendu avec les droits de la page. */
function liensClients(node: unknown, dedans = false): string[] {
  if (Array.isArray(node)) return node.flatMap((n) => liensClients(n, dedans));
  const el = node as { type?: unknown; props?: Record<string, unknown> } | null;
  if (!el?.props) return [];
  if ("canWhatsapp" in el.props) return liensClients((el.type as (p: unknown) => unknown)(el.props), true);
  const href = dedans && typeof el.props.href === "string" ? [el.props.href] : [];
  return [...href, ...liensClients(enfants(el.props), dedans)];
}

/** Réglages de l'en-tête d'un écran Stocks (flèche retour). */
function entete(node: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map(entete).find(Boolean);
  const el = node as { type?: unknown; props?: Record<string, unknown> } | null;
  if (!el?.props) return undefined;
  return el.type === ModuleHeader ? el.props : entete(enfants(el.props));
}

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, salle: AccessContext;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Salle", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Salle SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  const userId = await createUser({
    email: "salle.fictive@test.local",
    displayName: "Salle Fictive",
    password: "MotDePasseTest-123",
  });
  const [m] = await db
    .insert(schema.memberships)
    .values({ userId, organizationId: A.org.id, role: "staff" })
    .returning();
  await applyJobProfile(A.ctx, m!.id, "maitre_hotel");
  const [after] = await db.select().from(schema.memberships).where(eq(schema.memberships.id, m!.id));
  salle = { userId, organizationId: A.org.id, ...memberSubject(after!), establishmentIds: null };
});
afterAll(async () => {
  await pool.end();
});

describe("alertes de réservation", () => {
  it("le maître d'hôtel est prévenu, et la page des réservations s'ouvre pour lui", async () => {
    expect(await membersWith(db, A.org.id, "reservations.manage", est)).toContain(salle.userId);
    ctx = salle;
    const page = await Reservations({ searchParams: Promise.resolve({ e: est }) });
    // Aucun bouton vers une page qui lui serait refusée.
    expect(liensClients(page)).toEqual(["/clients"]);
    for (const lire of lectures(page)) await expect(lire()).resolves.toBeDefined();
    await expect(Groupes({ searchParams: Promise.resolve({ e: est }) })).resolves.toBeTruthy();
    // La direction garde le bouton Google.
    ctx = A.ctx;
    expect(lectures(await Reservations({ searchParams: Promise.resolve({ e: est }) }))).toHaveLength(1);
  });

  it("chaque profil métier qui voit les réservations a leur page dans son menu", () => {
    const vus = JOB_PROFILES.filter((p) => profilePermissions(p).includes("reservations.view"));
    expect(vus.map((p) => p.code)).toEqual(expect.arrayContaining(["maitre_hotel", "serveur"]));
    for (const p of vus) {
      const sujet = { role: p.role, permissions: new Set(profilePermissions(p)) };
      expect(
        MODULE_ENTRY["reservations-google"]!.every((x) => hasPermission(sujet, x)),
        p.code,
      ).toBe(true);
    }
  });

  it("une demande de groupe va à qui gère les devis et voit les réservations", async () => {
    const ids = await membersWith(db, A.org.id, ["quotes.manage", "reservations.view"], est);
    expect(ids).toEqual([A.userId]);
    expect(await membersWith(db, A.org.id, ["quotes.manage", "reservations.view"], est, A.userId)).toEqual([]);
  });

  it("C16-236 : le barman lit les stocks sans flèche vers l'accueil Achats, qui lui est refusé", async () => {
    const barman = findProfile("barman")!;
    const sans = { ...salle, permissions: new Set(profilePermissions(barman)) } as AccessContext;
    for (const Page of [Inventaires, Pertes]) {
      ctx = sans;
      expect(entete(await Page({ searchParams: Promise.resolve({}) }))).toMatchObject({ back: null });
      ctx = A.ctx;
      expect(entete(await Page({ searchParams: Promise.resolve({}) }))!.back).toBeUndefined();
    }
  });
});

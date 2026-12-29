import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listAuditLog, readableAuditData } from "@/lib/services/compliance/audit-journal";
import { createLead } from "@/lib/services/marketing/commercial";
import { addReview } from "@/lib/services/marketing/reputation";
import { deleteReview } from "@/lib/services/marketing/reputation-reponses";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { createReservation } from "@/lib/services/reservations/reservations";
import { addToWaitlist } from "@/lib/services/reservations/waitlist";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * C13-124 : le journal est en ajout seul, un client effacé à sa demande y restait donc pour toujours s'il était passé par la liste
 * d'attente, une demande de groupe, une réservation ou un avis. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const JOUR = "2027-03-12";
const PERSONNEL = /Zorglub|zorglub|33611223344|allergique/;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Journal clients");
  const co = await createCompany(A.ctx, { legalName: "Clients SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Clients" })).id;
  await createDefaultServices(A.ctx, est);
  const client = { phone: "06 11 22 33 44", email: "zorglub@exemple.test" };
  await addToWaitlist(
    A.ctx,
    {
      establishmentId: est,
      day: JOUR,
      timeFrom: "19:00",
      timeTo: "21:00",
      covers: 2,
      name: "Paul Zorglub",
      note: "Fils allergique",
      ...client,
    },
    "2026-12-25",
  );
  await createLead(A.ctx, {
    establishmentId: est,
    title: "Repas de groupe",
    contactName: "Paul Zorglub",
    notes: "Fils allergique",
    ...client,
  });
  await createReservation(A.ctx, {
    establishmentId: est,
    day: JOUR,
    time: "20:00",
    covers: 2,
    name: "Paul Zorglub",
    request: "Fils allergique",
    ...client,
  });
  const avis = await addReview(
    A.ctx,
    {
      establishmentId: est,
      source: "google",
      reviewedOn: "2026-12-20",
      rating: 2,
      author: "Zorglub",
      text: "Trop lent",
    },
    "2026-12-25",
  );
  await deleteReview(A.ctx, avis.id);
});
afterAll(async () => {
  await pool.end();
});

describe("journal : clients", () => {
  it("ni nom, ni téléphone, ni e-mail, ni note d'un client n'entre dans le journal", async () => {
    const { rows } = await pool.query<{ action: string; t: string }>(
      `SELECT action, concat(before, after, reason) t FROM audit_log WHERE organization_id = $1`,
      [A.org.id],
    );
    const vues = rows.map((r) => r.action);
    for (const a of ["waitlist.add", "lead.create", "reservation.create", "review.delete"]) expect(vues).toContain(a);
    expect(rows.filter((r) => PERSONNEL.test(r.t)).map((r) => r.action)).toEqual([]);
    // Ce qui sert à comprendre la ligne reste lisible.
    expect(rows.find((r) => r.action === "waitlist.add")!.t).toMatch(/"covers": ?2/);
    expect(rows.find((r) => r.action === "review.delete")!.t).toMatch(/Trop lent/);
  });

  it("le journal lisible nomme encore le client, depuis sa fiche, et seulement pour qui voit les clients", async () => {
    const noms = async (ctx: AccessContext) =>
      new Map((await listAuditLog(ctx, {})).rows.map((r) => [r.action, r.entityName]));
    const patron = await noms(A.ctx);
    for (const a of ["waitlist.add", "lead.create", "reservation.create"]) expect(patron.get(a)).toBe("Paul Zorglub");
    const lecteur = await noms({ ...A.ctx, role: "module", permissions: new Set(["audit.view"]) });
    for (const a of ["waitlist.add", "lead.create", "reservation.create"])
      expect(lecteur.get(a) ?? "").not.toMatch(PERSONNEL);
    await pool.query(`UPDATE reservation_waitlist SET name = 'Client effacé' WHERE organization_id = $1`, [A.org.id]);
    expect((await noms(A.ctx)).get("waitlist.add")).toBe("Client effacé");
  });

  it("une ligne écrite en clair par une ancienne version est masquée à la lecture", () => {
    const ligne = {
      action: "waitlist.add",
      entityType: "reservation_waitlist",
      before: null,
      after: {
        name: "Paul Zorglub",
        phone: "+33611223344",
        email: "[masqué · 0a1b2c3d]",
        covers: 2,
        manageToken: "clair",
      },
      reason: null,
    };
    const lue = readableAuditData(A.ctx, ligne).after as Record<string, unknown>;
    expect(JSON.stringify(lue)).not.toMatch(/Zorglub|3361|clair/);
    // Déjà masquée : elle garde son empreinte, qui dit si la valeur a changé.
    expect(lue).toMatchObject({ email: "[masqué · 0a1b2c3d]", covers: 2 });
  });
});

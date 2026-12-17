import { beforeEach, describe, expect, it, vi } from "vitest";

// TRA-005 : les exports HACCP et l'agenda des échéances (.ics) sont inscrits au journal des fichiers générés avant remise.
const logged = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  routeSession: async () => ({ ctx: { role: "manager", organizationId: "org", userId: "u", establishmentIds: null } }),
}));
vi.mock("@/lib/services/core/file-downloads", () => ({
  logGeneratedDownload: async (...a: unknown[]) => logged(...a),
}));
vi.mock("@/lib/services/account/structure", () => ({
  listEstablishments: async () => [{ e: { id: "11111111-1111-4111-8111-111111111111", name: "Le Bistrot" } }],
}));
vi.mock("@/lib/services/core/scope", () => ({
  resolveEstablishmentScope: async () => ["11111111-1111-4111-8111-111111111111"],
}));
vi.mock("@/lib/services/haccp/haccp", () => ({
  listReadings: async () => [],
  listReceptionControls: async () => [],
  getReceptionControl: async () => null,
  decisionLabel: () => "",
}));
vi.mock("@/lib/services/finance/admin-calendar", () => ({ adminCalendar: async () => ({ deadlines: [] }) }));

describe("exports tracés (TRA-005)", () => {
  beforeEach(() => {
    logged.mockReset();
  });

  it("relevés de température en CSV", async () => {
    const { GET } = await import("@/app/(app)/haccp/temperatures/export/route");
    const res = await GET(new Request("http://localhost/haccp/temperatures/export?du=2026-11-01&au=2026-11-30"));
    expect(res.status).toBe(200);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]![1]).toMatchObject({
      permission: "haccp.view",
      source: "data_export",
      disposition: "attachment",
    });
    expect(res.headers.get("Content-Disposition")).toContain(logged.mock.calls[0]![1].fileName);
  });

  it("échéances en .ics", async () => {
    const { GET } = await import("@/app/(app)/conformite/calendrier/ics/route");
    const res = await GET(
      new Request("http://localhost/conformite/calendrier/ics", { headers: { "x-forwarded-for": "198.51.100.4" } }),
    );
    expect(res.status).toBe(200);
    expect(logged.mock.calls[0]![1]).toMatchObject({
      permission: "compliance.view",
      source: "data_export",
      fileName: "altair-echeances.ics",
      ip: "198.51.100.4",
    });
    expect(await res.text()).toBe(logged.mock.calls[0]![1].bytes);
  });
});

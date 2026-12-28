import { beforeEach, describe, expect, it, vi } from "vitest";
import { HaccpError } from "@/lib/haccp/errors";
import { PermissionDeniedError } from "@/lib/auth/permissions";

const dossier = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  routeSession: async () => ({ ctx: { role: "manager", organizationId: "org", userId: "u" } }),
}));
vi.mock("@/lib/services/haccp/haccp-dossier", () => ({ dossierPeriodError: () => null }));
vi.mock("@/lib/services/haccp/haccp-seal", () => ({ sealedHaccpDossier: (...a: unknown[]) => dossier(...a) }));
vi.mock("@/lib/web/scope", () => ({ todayParis: () => "2026-11-29" }));
const logged = vi.fn();
vi.mock("@/lib/services/core/file-downloads", () => ({
  logGeneratedDownload: async (...a: unknown[]) => logged(...a),
}));

const GET = async (r: Request) => (await import("@/app/(app)/haccp/dossier/pdf/route")).GET(r);
const req = () =>
  new Request(
    "http://localhost/haccp/dossier/pdf?e=11111111-1111-4111-8111-111111111111&from=2026-01-01&to=2026-11-29",
  );

describe("route du dossier HACCP en PDF", () => {
  beforeEach(() => {
    dossier.mockReset();
    logged.mockReset();
  });

  it("transmet le refus métier (dossier trop chargé) au lieu d'un « Accès refusé »", async () => {
    dossier.mockImplementation(async () => {
      throw new HaccpError(
        "Trop d'enregistrements sur la période pour un seul dossier (relevés de température : plus de 20 000). Découpez la période en plusieurs dossiers.",
      );
    });
    const res = await GET(req());
    expect(res.status).toBe(422);
    expect(res.headers.get("Content-Type")).toContain("text/plain");
    expect(await res.text()).toMatch(/Découpez la période .+ Par exemple, d.abord du 01\/01\/2026 au 31\/03\/2026\.$/);
  });

  it("garde 403 pour un refus d'accès", async () => {
    dossier.mockImplementation(async () => {
      throw new PermissionDeniedError("establishment");
    });
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Accès refusé");
  });

  it("renvoie le PDF quand le dossier est produit", async () => {
    dossier.mockResolvedValue({ bytes: new Uint8Array([37, 80, 68, 70]), establishmentName: "Le Bistrot" });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("dossier-haccp-le-bistrot-2026-01-01-2026-11-29");
    expect(dossier.mock.calls[0]![3]).toMatch(/^https?:\/\//);
    // TRA-005 : le téléchargement est inscrit au journal des fichiers générés.
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]![1]).toMatchObject({
      permission: "haccp.view",
      source: "generated_report",
      fileName: "dossier-haccp-le-bistrot-2026-01-01-2026-11-29-2026-11-29.pdf",
      disposition: "attachment",
    });
  });

  it("refuse un établissement mal formé sans appeler le service", async () => {
    const res = await GET(new Request("http://localhost/haccp/dossier/pdf?e=est&from=2026-01-01&to=2026-11-29"));
    expect(res.status).toBe(400);
    expect(dossier).not.toHaveBeenCalled();
  });

  it("depuis le formulaire, un refus revient sur la page Dossier avec un code fixe et les dates saisies (tour 7)", async () => {
    dossier.mockImplementation(async () => {
      throw new HaccpError("Trop d'enregistrements sur la période pour un seul dossier. Appelez le 06 00 00 00 00.");
    });
    const res = await GET(
      new Request(
        "http://localhost/haccp/dossier/pdf?e=11111111-1111-4111-8111-111111111111&from=2026-01-01&to=2026-11-29",
        { headers: { "sec-fetch-mode": "navigate", accept: "text/html" } },
      ),
    );
    expect(res.status).toBe(303);
    const loc = res.headers.get("Location")!;
    expect(loc.startsWith("/haccp/dossier?")).toBe(true);
    const q = new URLSearchParams(loc.split("?")[1]);
    expect(q.get("refus")).toBe("trop");
    expect(q.get("from")).toBe("2026-01-01");
    expect(q.get("e")).toBe("11111111-1111-4111-8111-111111111111");
    // Le texte du refus ne passe jamais par l'adresse (pas de message arbitraire affiché sur la page).
    expect(loc).not.toMatch(/Appelez/);
  });

  it("un établissement mal formé depuis le formulaire revient aussi sur la page, sans valeur bizarre dans l'adresse", async () => {
    const res = await GET(
      new Request("http://localhost/haccp/dossier/pdf?e=%3Cscript%3E&from=2026-01-01&to=2026-11-29", {
        headers: { "sec-fetch-mode": "navigate" },
      }),
    );
    expect(res.status).toBe(303);
    const q = new URLSearchParams(res.headers.get("Location")!.split("?")[1]);
    expect(q.get("refus")).toBe("etablissement");
    expect(q.get("e")).toBeNull();
    expect(dossier).not.toHaveBeenCalled();
  });
});

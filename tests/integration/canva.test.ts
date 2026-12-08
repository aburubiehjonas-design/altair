import { generateKeyPairSync, sign } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { getMenuCard, uploadMenuCard } from "@/lib/services/menu-cards";
import { createPoster } from "@/lib/services/posters";
import {
  CanvaError, beginCanvaConnect, canvaDesignFile, canvaDesignFor, canvaStatus, createCanvaDesign, disconnectCanva, finishCanvaConnect,
  getCanvaDesign, listCanvaDesigns, openCardInCanva, openPosterInCanva, pullCanvaDesign, reopenCanvaDesign, resetCanvaKeysForTests,
  resolveCanvaReturn, setCanvaNetworkForTests,
} from "@/lib/services/canva";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Canva fictif : aucun appel réel. Cartes et affiches d'exemple fabriquées ici.
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function returnJwt(payload: Record<string, unknown>) {
  const head = b64({ alg: "RS256", kid: "k1" }), body = b64({ aud: "client-test", type: "rti", sub: "U1", team_id: "T1", exp: Math.floor(Date.now() / 1000) + 3600, ...payload });
  return `${head}.${body}.${sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey).toString("base64url")}`;
}

async function pdfWith(text: string): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const p = d.addPage([595, 842]);
  const f = await d.embedFont(StandardFonts.Helvetica);
  p.drawText(text, { x: 80, y: 700, size: 24, font: f, color: rgb(0.1, 0.1, 0.1) });
  p.drawText("Burger maison", { x: 80, y: 640, size: 14, font: f });
  p.drawText("16 €", { x: 480, y: 640, size: 14, font: f });
  return d.save();
}
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

type Call = { method: string; url: string; body?: unknown; headers: Record<string, string> };
const calls: Call[] = [];
let canvaPdf: Uint8Array;
const usedRefresh = new Set<string>();
let tokenN = 0;
let shortTokens = false;

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
async function fakeCanva(url: string, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? "GET";
  const headers = (init?.headers ?? {}) as Record<string, string>;
  calls.push({ method, url, body: init?.body, headers });
  const u = new URL(url);
  const path = u.pathname.replace("/rest/v1", "");
  if (u.hostname === "export-download.canva.com") return new Response(u.pathname.endsWith(".png") ? PNG : Buffer.from(canvaPdf));
  if (path === "/oauth/token") {
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("client-test:secret-test-123").toString("base64")}`);
    const form = new URLSearchParams(String(init?.body));
    if (form.get("grant_type") === "refresh_token") {
      const rt = form.get("refresh_token")!;
      if (usedRefresh.has(rt)) return json({ error: "invalid_grant" }, 400);
      usedRefresh.add(rt);
    } else if (!form.get("code_verifier")) return json({ error: "invalid_request" }, 400);
    tokenN++;
    return json({ access_token: `at${tokenN}`, refresh_token: `rt${tokenN}`, expires_in: shortTokens ? 30 : 14400 });
  }
  if (path === "/oauth/revoke") return json({});
  if (path === "/connect/keys") return json({ keys: [jwk] });
  if (!String(headers.Authorization ?? "").startsWith("Bearer at")) return json({ code: "unauthorized" }, 401);
  if (path === "/users/me/profile") return json({ profile: { display_name: "Le Bistrot Test" } });
  if (path === "/users/me") return json({ team_user: { user_id: "U1", team_id: "T1" } });
  if (path === "/imports" && method === "POST") return json({ job: { id: "imp1", status: "in_progress" } });
  if (path === "/imports/imp1") return json({ job: { id: "imp1", status: "success", result: { designs: [{ id: `DIMP${calls.filter((c) => c.url.endsWith("/imports")).length}`, urls: { edit_url: "https://www.canva.com/design/DIMP/edit?t=1", view_url: "https://www.canva.com/design/DIMP/view" } }] } } });
  if (path === "/designs" && method === "POST") return json({ design: { id: "DNEW", urls: { edit_url: "https://www.canva.com/design/DNEW/edit" } } });
  if (path.startsWith("/designs/")) return json({ design: { id: path.split("/")[2], urls: { edit_url: `https://www.canva.com/design/${path.split("/")[2]}/edit` } } });
  if (path === "/exports" && method === "POST") {
    const b = JSON.parse(String(init?.body)) as { format: { type: string } };
    return json({ job: { id: `exp-${b.format.type}`, status: "in_progress" } });
  }
  if (path.startsWith("/exports/")) {
    const type = path.endsWith("png") ? "png" : "pdf";
    return json({ job: { id: path.split("/")[2], status: "success", urls: [`https://export-download.canva.com/f.${type}`] } });
  }
  return json({ code: "not_found" }, 404);
}

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const envKeys = ["CANVA_CLIENT_ID", "CANVA_CLIENT_SECRET", "APP_URL"] as const;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Canva");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Canva SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test", city: "Paris" })).id;
  canvaPdf = await pdfWith("CARTE REFAITE DANS CANVA");
  setCanvaNetworkForTests(fakeCanva, async () => {});
  resetCanvaKeysForTests();
});
afterAll(async () => {
  for (const k of envKeys) delete process.env[k];
  setCanvaNetworkForTests(null);
  await pool.end();
});

async function connect() {
  const { url, cookie } = await beginCanvaConnect(A.ctx, est, "/ma-carte");
  const q = new URL(url).searchParams;
  return finishCanvaConnect(A.ctx, { code: "code-1", state: q.get("state") }, cookie);
}

describe("Canva v0.279", () => {
  it("sans application Canva déclarée : « bientôt disponible », aucune connexion possible", async () => {
    for (const k of envKeys) delete process.env[k];
    expect(await canvaStatus(A.ctx, est)).toMatchObject({ state: "unavailable" });
    await expect(beginCanvaConnect(A.ctx, est, null)).rejects.toBeInstanceOf(CanvaError);
    process.env.CANVA_CLIENT_ID = "client-test";
    process.env.CANVA_CLIENT_SECRET = "secret-test-123";
    process.env.APP_URL = "https://altair.test";
    expect(await canvaStatus(A.ctx, est)).toEqual({ state: "disconnected" });
  });

  it("connexion du compte Canva de l'établissement : PKCE, état vérifié, nom du compte lu, jetons chiffrés", async () => {
    const { url, cookie } = await beginCanvaConnect(A.ctx, est, "/ma-carte");
    const q = new URL(url).searchParams;
    expect(url.startsWith("https://www.canva.com/api/oauth/authorize?")).toBe(true);
    expect(q.get("redirect_uri")).toBe("https://altair.test/connect/oauth/canva/retour");
    expect(q.get("code_challenge")).toBeTruthy();
    expect(q.get("scope")).toBe("design:meta:read design:content:read design:content:write profile:read");
    await expect(finishCanvaConnect(A.ctx, { code: "x", state: "autre" }, cookie)).rejects.toThrow(/expirée ou invalide/);
    await expect(finishCanvaConnect(B.ctx, { code: "x", state: q.get("state") }, cookie)).rejects.toThrow(/expirée ou invalide/);
    const r = await finishCanvaConnect(A.ctx, { code: "code-1", state: q.get("state") }, cookie);
    expect(r).toEqual({ account: "Le Bistrot Test", back: "/ma-carte" });
    expect(await canvaStatus(A.ctx, est)).toMatchObject({ state: "connected", account: "Le Bistrot Test", error: null });
    const [row] = await db.select().from(schema.integrationConnections).where(and(eq(schema.integrationConnections.provider, "canva"), eq(schema.integrationConnections.establishmentId, est)));
    expect(row!.secretEnc).not.toContain("at1");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "connect.canva"));
    expect(audit).toHaveLength(1);
  });

  let cardId: string;
  it("Ma carte : la carte part dans Canva (PDF importé), puis revient par le bouton « Retour » et devient la nouvelle base", async () => {
    cardId = await uploadMenuCard(A.ctx, { establishmentId: est, fileName: "carte.pdf", bytes: await pdfWith("MA CARTE ALTAIR") });
    const url = await openCardInCanva(A.ctx, cardId);
    const imp = calls.find((c) => c.url.endsWith("/rest/v1/imports"))!;
    expect(Buffer.from(imp.body as Buffer).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(JSON.parse(imp.headers["Import-Metadata"]!)).toMatchObject({ mime_type: "application/pdf" });
    const correlation = new URL(url).searchParams.get("correlation_state")!;
    expect(url.startsWith("https://www.canva.com/design/DIMP/edit")).toBe(true);
    // Deuxième ouverture : le même design est rouvert, pas réimporté.
    const again = await openCardInCanva(A.ctx, cardId);
    expect(calls.filter((c) => c.url.endsWith("/rest/v1/imports"))).toHaveLength(1);
    expect(new URL(again).searchParams.get("correlation_state")).toBe(correlation);

    const link = await resolveCanvaReturn(A.ctx, returnJwt({ correlation_state: correlation }));
    expect(link).toMatchObject({ kind: "carte", menuCardId: cardId });
    await expect(resolveCanvaReturn(B.ctx, returnJwt({ correlation_state: correlation }))).rejects.toThrow(/introuvable/);
    await expect(resolveCanvaReturn(A.ctx, returnJwt({ correlation_state: correlation, aud: "autre" }))).rejects.toThrow(/autre application/);

    const before = await getMenuCard(A.ctx, cardId);
    const r = await pullCanvaDesign(A.ctx, link.id);
    expect(r.href).toBe(`/ma-carte/${cardId}`);
    const after = await getMenuCard(A.ctx, cardId);
    expect(after.sourceId).not.toBe(before.sourceId);
    expect(after.edits).toEqual({});
    expect(after.items.map((i) => i.text)).toEqual(expect.arrayContaining(["CARTE REFAITE DANS CANVA", "16 €"]));
    expect(await canvaDesignFor(A.ctx, { menuCardId: cardId })).toMatchObject({ hasPdf: true });
  });

  it("nouvelle carte créée dans Canva : rapportée comme une nouvelle carte de Ma carte", async () => {
    const url = await createCanvaDesign(A.ctx, { establishmentId: est, kind: "carte", format: "a4_portrait", title: "Carte du soir" });
    const create = calls.find((c) => c.url.endsWith("/rest/v1/designs") && c.method === "POST")!;
    expect(JSON.parse(String(create.body))).toMatchObject({ design_type: { type: "custom", width: 2480, height: 3508 }, title: "Carte du soir" });
    await expect(createCanvaDesign(A.ctx, { establishmentId: est, kind: "carte", format: "story" })).rejects.toThrow(/Format inconnu/);
    const [d] = (await listCanvaDesigns(A.ctx, [est], "carte")).filter((x) => !x.menuCardId);
    expect(d).toMatchObject({ title: "Carte du soir", width: 2480 });
    expect(new URL(url).searchParams.get("correlation_state")).toBeTruthy();
    const r = await pullCanvaDesign(A.ctx, d!.id);
    const newCard = r.href.split("/").pop()!;
    expect((await getMenuCard(A.ctx, newCard)).title).toBe("Carte du soir");
    expect(await getCanvaDesign(A.ctx, d!.id)).toMatchObject({ menuCardId: newCard });
  });

  it("Affichage : l'affiche s'ouvre dans Canva et revient en PDF et en image ; création au format story", async () => {
    const posterId = await createPoster(A.ctx, { establishmentId: est, template: "happy_hour" }).catch(async () => createPoster(A.ctx, { establishmentId: est, template: "brunch" }));
    await openPosterInCanva(A.ctx, posterId);
    const link = (await canvaDesignFor(A.ctx, { posterId }))!;
    const r = await pullCanvaDesign(A.ctx, link.id);
    expect(r.href).toBe(`/affichage/${posterId}`);
    expect((await canvaDesignFile(A.ctx, link.id, "png"))!.bytes.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect((await canvaDesignFile(A.ctx, link.id, "pdf"))!.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    await createCanvaDesign(A.ctx, { establishmentId: est, kind: "affiche", format: "story", title: "Soirée match" });
    const free = (await listCanvaDesigns(A.ctx, [est], "affiche")).find((x) => x.title === "Soirée match")!;
    expect(free).toMatchObject({ width: 1080, height: 1920, posterId: null, hasPng: false });
    expect((await pullCanvaDesign(A.ctx, free.id)).href).toBe(`/affichage/canva/${free.id}`);
    await expect(getCanvaDesign(B.ctx, free.id)).rejects.toThrow(/introuvable/);
    expect(await canvaDesignFile(B.ctx, free.id, "png").catch(() => null)).toBeNull();
  });

  it("jeton d'accès rafraîchi une seule fois par jeton de rafraîchissement ; accès retiré = message pour relier de nouveau", async () => {
    shortTokens = true;
    await connect();
    const [d] = await listCanvaDesigns(A.ctx, [est], "affiche");
    await reopenCanvaDesign(A.ctx, d!.id);
    await reopenCanvaDesign(A.ctx, d!.id);
    const refreshes = calls.filter((c) => c.url.endsWith("/oauth/token") && new URLSearchParams(String(c.body)).get("grant_type") === "refresh_token")
      .map((c) => new URLSearchParams(String(c.body)).get("refresh_token"));
    expect(new Set(refreshes).size).toBe(refreshes.length);
    shortTokens = false;
    usedRefresh.add(`rt${tokenN}`);
    await expect(reopenCanvaDesign(A.ctx, d!.id)).rejects.toThrow(/reliez de nouveau/);
    expect(await canvaStatus(A.ctx, est)).toMatchObject({ state: "connected", error: expect.stringMatching(/reliez de nouveau/) });
  });

  it("délier : accès retiré chez Canva et effacé, les designs restent dans la liste", async () => {
    await connect();
    await disconnectCanva(A.ctx, est);
    expect(calls.some((c) => c.url.endsWith("/oauth/revoke"))).toBe(true);
    expect(await canvaStatus(A.ctx, est)).toEqual({ state: "disconnected" });
    await expect(openCardInCanva(A.ctx, cardId)).rejects.toThrow(/Reliez d'abord/);
    await expect(disconnectCanva(B.ctx, est)).rejects.toBeTruthy();
  });

  it("droits : lecture seule ne peut ni relier ni ouvrir dans Canva", async () => {
    const viewer = { ...A.ctx, role: "viewer" as const };
    await expect(beginCanvaConnect(viewer, est, null)).rejects.toBeTruthy();
    await expect(createCanvaDesign(viewer, { establishmentId: est, kind: "affiche", format: "story" })).rejects.toBeTruthy();
  });
});

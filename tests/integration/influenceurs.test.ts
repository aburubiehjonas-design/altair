/** Influenceurs v0.383 : collaborations, QR code qui compte les scans, kit presse partagé, isolation des organisations. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { saveSeoProfile } from "@/lib/services/seo";
import {
  addInfluencer, addKitPhotos, addWalkIn, archiveInfluencer, getInfluencer, getKit, listInfluencers, publicKit, publicKitPhoto,
  publicLanding, recordScan, removeKitPhoto, saveKitPitch, setInfluencerStatus, setKitShared, updateInfluencer,
} from "@/lib/services/influencers";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const PNG2 = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Influence");
  B = await makeTenant("Autre");
  est = (await createEstablishment(A.ctx, { companyId: (await createCompany(A.ctx, { legalName: "INF SAS" })).id, name: "Le Comptoir", addressLine: "5 rue Exemple", postalCode: "75011", city: "Paris" })).id;
});
afterAll(async () => { await pool.end(); });

describe("collaborations", () => {
  let id: string;
  it("ajout en une ligne : réseau, compte, code et QR créés tout seuls", async () => {
    id = await addInfluencer(A.ctx, est, { profile: "https://www.tiktok.com/@paris.gourmand" });
    const r = await getInfluencer(A.ctx, id);
    expect(r).toMatchObject({ platform: "tiktok", handle: "paris.gourmand", name: "@paris.gourmand", code: "PARISGOU", status: "a_contacter" });
    expect(r.qrToken).toMatch(/^[A-Za-z0-9_-]{20}$/);
    const id2 = await addInfluencer(A.ctx, est, { profile: "@paris.gourmande" });
    expect((await getInfluencer(A.ctx, id2)).code).toBe("PARISGO2");
  });
  it("saisie vide refusée", async () => {
    await expect(addInfluencer(A.ctx, est, { profile: "" })).rejects.toThrow(/nom ou un compte/);
  });
  it("visite, offert, contenu : le statut suit tout seul", async () => {
    await updateInfluencer(A.ctx, id, { profile: "@paris.gourmand", visitOn: "2099-01-10", offer: "Menu pour 2", offerValue: "80" });
    expect((await getInfluencer(A.ctx, id)).status).toBe("prevu");
    await updateInfluencer(A.ctx, id, { profile: "@paris.gourmand", visitOn: "2099-01-10", offer: "Menu pour 2", offerValue: "80", contentUrl: "https://www.tiktok.com/@paris.gourmand/video/1" });
    const r = await getInfluencer(A.ctx, id);
    expect(r.status).toBe("publie");
    expect(r.contentOn).not.toBeNull();
    expect(r.platform).toBe("tiktok");
  });
  it("scans : chaque scan compté, une personne une fois", async () => {
    const r = await getInfluencer(A.ctx, id);
    expect(await recordScan(r.qrToken, true)).toBe(true);
    expect(await recordScan(r.qrToken, false)).toBe(true);
    expect(await recordScan(r.qrToken, true)).toBe(true);
    expect(await recordScan("inconnu-inconnu-inconnu", true)).toBe(false);
    const after = await getInfluencer(A.ctx, id);
    expect(after.result).toMatchObject({ scans: 3, people: 2, costPerPerson: "40,00\u00a0€" });
    expect(after.days).toHaveLength(1);
  });
  it("+1 venu, −1 jamais sous zéro", async () => {
    expect(await addWalkIn(A.ctx, id, 1)).toBe(1);
    expect(await addWalkIn(A.ctx, id, -1)).toBe(0);
    expect(await addWalkIn(A.ctx, id, -1)).toBe(0);
  });
  it("annulé en fin de liste", async () => {
    const list1 = await listInfluencers(A.ctx, est);
    await setInfluencerStatus(A.ctx, list1[0]!.id, "annule");
    const list2 = await listInfluencers(A.ctx, est);
    expect(list2.at(-1)!.status).toBe("annule");
  });
  it("page du QR code : restaurant, recommandé par, code", async () => {
    const r = await getInfluencer(A.ctx, id);
    const p = await publicLanding(r.qrToken);
    expect(p).toMatchObject({ by: "@paris.gourmand", code: "PARISGOU" });
    expect(p!.info.name).toBe("Le Comptoir");
  });
  it("une autre organisation ne voit ni ne modifie rien", async () => {
    await expect(listInfluencers(B.ctx, est)).rejects.toThrow();
    await expect(getInfluencer(B.ctx, id)).rejects.toThrow();
    await expect(addWalkIn(B.ctx, id, 1)).rejects.toThrow();
    await expect(addInfluencer(B.ctx, est, { profile: "@x.y" })).rejects.toThrow();
  });
  it("supprimé : le QR code ne compte plus", async () => {
    const r = await getInfluencer(A.ctx, id);
    await archiveInfluencer(A.ctx, id);
    expect(await recordScan(r.qrToken, true)).toBe(false);
    expect(await publicLanding(r.qrToken)).toBeNull();
  });
});

describe("kit presse", () => {
  it("infos reprises des autres modules, non partagé au départ", async () => {
    await saveSeoProfile(A.ctx, { establishmentId: est, description: "Bistrot de quartier.", cuisines: "", priceRange: "", phone: "01 43 00 00 00", email: "", website: "https://lecomptoir-exemple.fr", menuUrl: "", links: { instagram: "https://www.instagram.com/lecomptoir.exemple/" }, keywords: "" });
    const k = await getKit(A.ctx, est);
    expect(k.shared).toBe(false);
    expect(k.pitch).toBe("Bistrot de quartier.");
    expect(k.info).toMatchObject({ address: "5 rue Exemple, 75011 Paris", phone: "01 43 00 00 00", instagram: "lecomptoir.exemple", menuUrl: null });
  });
  it("partager, présentation, photos ; public seulement une fois partagé", async () => {
    await saveKitPitch(A.ctx, est, "Cuisine du marché.");
    expect(await addKitPhotos(A.ctx, est, [PNG, PNG2])).toBe(2);
    const token = (await setKitShared(A.ctx, est, true))!;
    const pub = await publicKit(token);
    expect(pub!.pitch).toBe("Cuisine du marché.");
    expect(pub!.photoIds).toHaveLength(2);
    expect(await publicKitPhoto(token, pub!.photoIds[0]!)).not.toBeNull();
    expect(await publicKitPhoto(token, "00000000-0000-4000-8000-000000000000")).toBeNull();
    await removeKitPhoto(A.ctx, est, pub!.photoIds[0]!);
    expect((await getKit(A.ctx, est)).photoIds).toHaveLength(1);
    expect(await setKitShared(A.ctx, est, false)).toBeNull();
    expect(await publicKit(token)).toBeNull();
    const again = await setKitShared(A.ctx, est, true);
    expect(again).not.toBe(token);
  });
  it("une autre organisation ne touche pas au kit", async () => {
    await expect(getKit(B.ctx, est)).rejects.toThrow();
    await expect(setKitShared(B.ctx, est, false)).rejects.toThrow();
  });
});

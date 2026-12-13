/** Kit presse v0.383 : infos reprises des autres modules, partage par lien, photos, isolation des organisations. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { saveSeoProfile } from "@/lib/services/seo";
import { addKitPhotos, getKit, publicKit, publicKitPhoto, removeKitPhoto, saveKitPitch, setKitShared } from "@/lib/services/press-kit";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const PNG2 = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("KitPresse");
  B = await makeTenant("Autre");
  est = (await createEstablishment(A.ctx, { companyId: (await createCompany(A.ctx, { legalName: "KP SAS" })).id, name: "Le Comptoir", addressLine: "5 rue Exemple", postalCode: "75011", city: "Paris" })).id;
});
afterAll(async () => { await pool.end(); });

describe("kit presse", () => {
  it("infos reprises des autres modules, non partagé au départ", async () => {
    await saveSeoProfile(A.ctx, { establishmentId: est, description: "Bistrot de quartier.", cuisines: "", priceRange: "", phone: "01 43 00 00 00", email: "", website: "https://lecomptoir-exemple.fr", menuUrl: "", links: { instagram: "https://www.instagram.com/lecomptoir.exemple/" }, keywords: "" });
    const k = await getKit(A.ctx, est);
    expect(k.shared).toBe(false);
    expect(k.pitch).toBe("Bistrot de quartier.");
    expect(k.info).toMatchObject({ address: "5 rue Exemple, 75011 Paris", phone: "01 43 00 00 00", instagram: "lecomptoir.exemple", menuUrl: null, hasLogo: false });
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
    expect(await setKitShared(A.ctx, est, true)).not.toBe(token);
  });
  it("présentation trop longue refusée", async () => {
    await expect(saveKitPitch(A.ctx, est, "x".repeat(401))).rejects.toThrow(/400/);
  });
  it("une autre organisation ne touche pas au kit", async () => {
    await expect(getKit(B.ctx, est)).rejects.toThrow();
    await expect(setKitShared(B.ctx, est, false)).rejects.toThrow();
    await expect(addKitPhotos(B.ctx, est, [PNG])).rejects.toThrow();
  });
});

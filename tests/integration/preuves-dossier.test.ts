import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { collectStream, zipStream } from "@/lib/files/zip";
import { exportOrganizationData } from "@/lib/services/account/organization-export";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { clockEventPhoto, clockEventSignature, purgeExpiredPunchProofs } from "@/lib/services/team/clock-preuves";
import { punch } from "@/lib/services/team/clock";
import {
  deplacerPreuves,
  entretenirDossierPreuves,
  nettoyerDossierPreuves,
} from "@/lib/services/team/preuves-pointage";
import { createEmployee } from "@/lib/services/team/team";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

// C12-010 : photos et signatures de pointage dans un dossier du serveur. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, dossier: string;
let minute = 0;
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9,
]);
const T0 = new Date("2026-11-24T09:00:00+01:00");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Dossier");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Dossier SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Dossier" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12.50",
      },
    })
  ).id;
});
beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "altair-preuves-"));
  vi.stubEnv("ALTAIR_FILE_DIR", dossier);
  vi.stubEnv("ALTAIR_FILE_STORAGE", "dossier");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await db.delete(schema.clockEventPhotos);
  await db.delete(schema.clockEventSignatures);
  rmSync(dossier, { recursive: true, force: true });
});
afterAll(async () => {
  await pool.end();
});

const pointer = async () => {
  minute += 30;
  const deja = await db.$count(schema.clockEvents);
  await punch(
    A.ctx,
    { establishmentId: est, employeeId: emp, kind: deja % 2 ? "out" : "in" },
    new Date(T0.getTime() + minute * 60_000),
    db,
    JPEG,
    { signature: testPng() },
  );
  const [e] = await db.select().from(schema.clockEvents).orderBy(desc(schema.clockEvents.at)).limit(1);
  return e!.id;
};
const enBase = async (id: string) =>
  (await db.select().from(schema.clockEventPhotos).where(eq(schema.clockEventPhotos.eventId, id)))[0]?.data.length;
const fichier = (sorte: "photo" | "signature", id: string) => join(dossier, "pointage", sorte, A.org.id, id);
/** Un pointage ne se supprime jamais (garde de la base) : seules ses preuves partent. */
const effacer = async (id: string) => {
  await db.delete(schema.clockEventPhotos).where(eq(schema.clockEventPhotos.eventId, id));
  await db.delete(schema.clockEventSignatures).where(eq(schema.clockEventSignatures.eventId, id));
};
const vieillir = (f: string) =>
  utimesSync(f, new Date(Date.now() - 3 * 86400_000), new Date(Date.now() - 3 * 86400_000));

describe("preuves de pointage dans un dossier (C12-010)", () => {
  it("la photo et la signature vont dans le dossier, se relisent à l'identique, jamais par un autre restaurant", async () => {
    const id = await pointer();
    expect(await enBase(id)).toBe(0);
    expect(Buffer.from((await clockEventPhoto(A.ctx, id))!.data).equals(Buffer.from(JPEG))).toBe(true);
    expect(Buffer.from((await clockEventSignature(A.ctx, id))!.data).equals(Buffer.from(testPng()))).toBe(true);
    expect(await clockEventPhoto(B.ctx, id)).toBeNull();
  });

  it("éteint, tout reste dans la base et rien n'est écrit à côté", async () => {
    vi.stubEnv("ALTAIR_FILE_STORAGE", "base");
    expect(await enBase(await pointer())).toBe(JPEG.length);
    expect(readdirSync(dossier)).toEqual([]);
  });

  it("déplace l'ancien vers le dossier, puis tout revient dans la base, sans rien perdre", async () => {
    vi.stubEnv("ALTAIR_FILE_STORAGE", "base");
    const id = await pointer();
    vi.stubEnv("ALTAIR_FILE_STORAGE", "dossier");
    expect(await deplacerPreuves()).toBe(2);
    expect(await enBase(id)).toBe(0);
    expect(await deplacerPreuves()).toBe(0);
    vi.stubEnv("ALTAIR_FILE_STORAGE", "base");
    // Avant le retour, la photo reste lisible dans le dossier.
    expect((await clockEventPhoto(A.ctx, id))?.data.length).toBe(JPEG.length);
    vieillir(fichier("photo", id));
    expect(await deplacerPreuves()).toBe(2);
    expect(await enBase(id)).toBe(JPEG.length);
    // Le fichier reste le temps qu'une sauvegarde de la base soit faite, puis part.
    expect(await nettoyerDossierPreuves()).toBe(0);
    expect(await nettoyerDossierPreuves(new Date(Date.now() + 2 * 86400_000))).toBe(2);
    expect((await clockEventPhoto(A.ctx, id))?.data.length).toBe(JPEG.length);
  });

  it("l'export complet du compte contient les images du dossier et signale une image manquante", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await pointer();
    const perdu = await pointer();
    rmSync(fichier("signature", perdu));
    const out = await exportOrganizationData(A.ctx);
    const zip = unzipSync(await collectStream(zipStream(out.entries)));
    const nom = (cle: string, fin: string) => Object.keys(zip).find((n) => n.endsWith(`${cle}-data.${fin}`));
    expect(Buffer.from(zip[nom(id, "jpg")!]!).equals(Buffer.from(JPEG))).toBe(true);
    expect(Buffer.from(zip[nom(id, "png")!]!).equals(Buffer.from(testPng()))).toBe(true);
    expect(nom(perdu, "png")).toBeUndefined();
    expect(strFromU8(zip["FICHIERS-ILLISIBLES.txt"]!)).toContain(perdu);
  });

  it("un fichier abîmé est refusé, un fichier absent n'invente pas d'image", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await pointer();
    const f = fichier("photo", id);
    const brut = readFileSync(f);
    brut[brut.length - 1]! ^= 1;
    writeFileSync(f, brut);
    await expect(clockEventPhoto(A.ctx, id)).rejects.toThrow("abîmé");
    rmSync(f);
    expect(await clockEventPhoto(A.ctx, id)).toBeNull();
  });

  it("si le dossier est inaccessible, aucun pointage n'est enregistré à moitié", async () => {
    const avant = await db.$count(schema.clockEvents);
    writeFileSync(join(dossier, "pointage"), "pas un dossier");
    await expect(pointer()).rejects.toThrow();
    expect(await db.$count(schema.clockEvents)).toBe(avant);
  });

  it("le ménage efface les fichiers sans pointage et garde les autres", async () => {
    const garde = await pointer();
    const purge = await pointer();
    for (const id of [garde, purge]) for (const s of ["photo", "signature"] as const) vieillir(fichier(s, id));
    await effacer(purge);
    const recent = await pointer();
    await effacer(recent);
    expect(await nettoyerDossierPreuves()).toBe(2);
    expect(readdirSync(join(dossier, "pointage", "photo", A.org.id)).sort()).toEqual([garde, recent].sort());
    // 31 jours passés : la ligne puis le fichier.
    await purgeExpiredPunchProofs(new Date(Date.now() + 40 * 86400_000));
    expect(await nettoyerDossierPreuves(new Date(Date.now() + 40 * 86400_000))).toBe(4);
  });

  it("l'entretien passe une fois par nuit après 4 h, et jamais si le dossier n'a pas servi", async () => {
    const nuit = new Date("2026-12-18T04:10:00+01:00");
    vi.stubEnv("ALTAIR_FILE_STORAGE", "base");
    expect(await entretenirDossierPreuves(nuit, { hour: 4 })).toBeNull();
    await pointer();
    vi.stubEnv("ALTAIR_FILE_STORAGE", "dossier");
    expect(await entretenirDossierPreuves(nuit, { hour: 3 })).toBeNull();
    expect(await entretenirDossierPreuves(nuit, { hour: 4 })).toEqual({ deplaces: 2, effaces: 0 });
    expect(await entretenirDossierPreuves(nuit, { hour: 5 })).toBeNull();
    expect(await entretenirDossierPreuves(new Date(nuit.getTime() + 86400_000), { hour: 4 })).not.toBeNull();
  });
});

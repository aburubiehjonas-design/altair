import { createServer, type AddressInfo, type Server } from "node:net";
import { readdir } from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { putChunk, startUpload, takeUpload } from "@/lib/fichiers/upload-staging";
import { REFUS_VIRUS } from "@/lib/files/antivirus";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { addMarketingFile, listMarketingFiles } from "@/lib/services/marketing/marketing-files";
import { finishVideoUpload, putVideoPart, startVideoUpload } from "@/lib/services/marketing/social-video";
import { processPriceListMail } from "@/lib/services/purchasing/price-list-inbox-traitement";
import { receivedPriceLists } from "@/lib/services/purchasing/price-list-inbox-recues";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, chantier 13, tour 50 (K-703) : antivirus allumé (faux clamd), un fichier infecté n'est gardé nulle part.
const VIRUS = "VIRUS-FICTIF";
const enc = (t: string) => new TextEncoder().encode(t);
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
let faux: Server;
const dossier = mkdtempSync(path.join(tmpdir(), "altair-av-"));

beforeAll(async () => {
  faux = createServer((s) => {
    let recu = Buffer.alloc(0);
    s.on("data", (d) => {
      recu = Buffer.concat([recu, d]);
      if (recu.subarray(-4).equals(Buffer.alloc(4)))
        s.end(recu.includes(VIRUS) ? "stream: Essai.Fictif FOUND\0" : "stream: OK\0");
    });
  });
  await new Promise<void>((ok) => faux.listen(0, "127.0.0.1", ok));
  vi.stubEnv("ALTAIR_ANTIVIRUS_HOST", "127.0.0.1");
  vi.stubEnv("ALTAIR_ANTIVIRUS_PORT", String((faux.address() as AddressInfo).port));
  vi.stubEnv("ALTAIR_UPLOAD_STAGING_DIR", dossier);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await resetTestDatabase();
  A = await makeTenant("Antivirus");
  const co = await createCompany(A.ctx, { legalName: "Antivirus SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test" })).id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  faux.close();
  rmSync(dossier, { recursive: true, force: true });
  await pool.end();
});

const journal = () =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "file.infected")))
    .orderBy(schema.auditLog.createdAt, schema.auditLog.chainSeq);

describe("fichier infecté", () => {
  it("formulaire : refusé par le contrôle habituel, rien n'est enregistré, le journal nomme le virus et pas le fichier", async () => {
    await withTenant(A.org.id, async () => {
      const ajoute = async (contenu: string) =>
        addMarketingFile(A.ctx, {
          establishmentId: est,
          kind: "menu",
          fileName: "carte-de-Mme-Exemple.pdf",
          bytes: await octetsRecus(new Blob([contenu])),
        });
      await expect(ajoute(`%PDF-1.4\n${VIRUS}\n%%EOF\n`)).rejects.toThrow();
      expect(await listMarketingFiles(A.ctx, est)).toHaveLength(0);
      await ajoute("%PDF-1.4\n%%EOF\n");
      expect(await listMarketingFiles(A.ctx, est)).toHaveLength(1);
    });
    const lignes = await journal();
    expect(lignes).toHaveLength(1);
    expect(JSON.stringify(lignes)).toContain("Essai.Fictif");
    expect(JSON.stringify(lignes)).not.toContain("Exemple");
  });

  it("gros fichier en morceaux : refusé une fois entier, effacé du serveur même s'il devait être gardé", async () => {
    const qui = { organizationId: A.org.id, userId: A.ctx.userId };
    const corps = enc(`%PDF-1.4 ${VIRUS}`);
    await withTenant(A.org.id, async () => {
      const u = await startUpload(qui, { size: corps.length, fileName: "a.pdf" });
      await putChunk(qui, u.uploadId, 0, corps);
      await expect(takeUpload(qui, u.uploadId, { keep: true })).rejects.toThrow(REFUS_VIRUS);
    });
    expect(await readdir(path.join(dossier, "altair-fichiers"))).toEqual([]);
    expect((await journal()).at(-1)?.userId).toBe(A.ctx.userId);
  });

  it("vidéo : refusée, ses morceaux effacés", async () => {
    const corps = enc(`video ${VIRUS}`);
    const v = await startVideoUpload(A.ctx, est, { fileName: "v.mp4", mime: "video/mp4", size: corps.length });
    await putVideoPart(A.ctx, v.id, 0, corps);
    await expect(finishVideoUpload(A.ctx, v.id)).rejects.toThrow(REFUS_VIRUS);
    expect(await db.select().from(schema.socialVideoParts)).toEqual([]);
  });

  it("e-mail : la pièce infectée est écartée, la bonne mercuriale jointe est lue", async () => {
    await db.insert(schema.priceListInboxes).values({ establishmentId: est, token: "essaiav1" });
    const piece = (fileName: string, t: string) => ({ fileName, mime: "text/csv", size: t.length, content: enc(t) });
    await processPriceListMail({
      messageId: "<av1@exemple.fr>",
      from: "Fournisseur <a@exemple.fr>",
      senderVerified: true,
      subject: "Tarifs",
      date: new Date(),
      recipients: ["altair+m-essaiav1@gmail.com"],
      attachments: [
        piece("mercuriale-piegee.csv", `Désignation;Prix HT\n${VIRUS};1,00\nCabillaud;2,00\n`),
        piece("tarifs.csv", "Désignation;Prix HT\nSaumon;21,50\nTurbot;38,00\n"),
      ],
    });
    const recues = await receivedPriceLists(A.ctx);
    expect(recues.map((r) => r.fileName)).toEqual(["tarifs.csv"]);
    expect(JSON.stringify(recues)).not.toContain("Cabillaud");
  });
});

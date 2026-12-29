/** v0.323 : signature du salarié dans l'export du mois (dernière colonne + page de preuve, contrôle URSSAF). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { monthPlanningData, monthPlanningPdf, monthPlanningXlsx } from "@/lib/services/team/planning-export-mois";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { loadAccessContext } from "@/lib/services/core/access";
import { monthSignatures, sendForSignature } from "@/lib/services/team/planning-signatures";
import { signMyPeriod } from "@/lib/services/team/planning-signatures-salarie";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Vraie image PNG 120 × 40 (trait noir), comme une signature tracée. */
function signaturePng(): string {
  const w = 120,
    h = 40;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h, 255);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    for (let x = 10; x < 110; x++)
      if (Math.abs(y - 20 - Math.round(8 * Math.sin(x / 9))) < 2) raw[y * (w + 1) + 1 + x] = 0;
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string, tom: string, linaCtx: AccessContext, shiftId: string;
const meta = { ip: "203.0.113.7", userAgent: "Test/1.0" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Controle");
  const co = await createCompany(A.ctx, { legalName: "Controle SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Controle Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-01-05",
    position: "Serveur",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      email: "lina@exemple.test",
      contract,
    })
  ).id;
  tom = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Tom",
      birthName: "Fictif",
      contract: { ...contract, position: "Commis" },
    })
  ).id;
  const g = await grantEmployeeAccess(A.ctx, lina);
  const s = await acceptInvite(g.token!, "MotDePasse-Essai-1", meta);
  linaCtx = (await loadAccessContext(s.userId, A.org.id))!;
  shiftId = (
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: lina,
      date: "2027-02-02",
      startTime: "11:00",
      endTime: "15:00",
    })
  ).id;
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: lina,
    date: "2027-02-09",
    startTime: "11:00",
    endTime: "15:00",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("signature du salarié dans l'export du mois", () => {
  it("non signé, puis partiel semaine par semaine, puis signé ; un planning modifié doit être re-signé", async () => {
    expect((await monthSignatures(A.ctx, [lina, tom], "2027-02")).get(lina)).toMatchObject({
      status: "non_signe",
      weeksSigned: 0,
      weeksTotal: 2,
    });
    expect((await monthSignatures(A.ctx, [tom], "2027-02")).get(tom)?.status).toBe("aucun");
    // Aucune boîte d'envoi, aucun téléphone relié : l'écran nomme qui n'a reçu ni e-mail ni alerte (C16-232).
    const { sent, silent } = await sendForSignature(A.ctx, est, "semaine", "2027-02-01", [lina]);
    expect({ sent, silent: silent.length }).toEqual({ sent: 1, silent: 1 });
    await signMyPeriod(linaCtx, "semaine", "2027-02-01", signaturePng(), meta);
    // Deuxième appui sur les mêmes horaires (tour 81) : la date de la vraie signature ne bouge pas.
    const signedOn = async () =>
      (await monthSignatures(A.ctx, [lina], "2027-02")).get(lina)!.periods.map((p) => p.signedAt.getTime());
    const first = await signedOn();
    await signMyPeriod(linaCtx, "semaine", "2027-02-01", null, meta);
    expect(await signedOn()).toEqual(first);
    expect((await monthSignatures(A.ctx, [lina], "2027-02")).get(lina)).toMatchObject({
      status: "partiel",
      weeksSigned: 1,
      weeksTotal: 2,
    });
    await sendForSignature(A.ctx, est, "semaine", "2027-02-08", [lina]);
    await signMyPeriod(linaCtx, "semaine", "2027-02-08", null, meta);
    const full = (await monthSignatures(A.ctx, [lina], "2027-02")).get(lina)!;
    expect(full).toMatchObject({ status: "signe", weeksSigned: 2, weeksTotal: 2 });
    expect(full.png?.length).toBeGreaterThan(50);
    expect(full.periods).toHaveLength(2);
    // Horaire modifié après signature : la semaine n'est plus à jour.
    await updateShift(A.ctx, shiftId, {
      establishmentId: est,
      employeeId: lina,
      date: "2027-02-02",
      startTime: "12:00",
      endTime: "15:00",
    });
    expect((await monthSignatures(A.ctx, [lina], "2027-02")).get(lina)).toMatchObject({
      status: "partiel",
      weeksSigned: 1,
    });
    // Le mois entier signé couvre tout.
    await sendForSignature(A.ctx, est, "mois", "2027-02-15", [lina]);
    await signMyPeriod(linaCtx, "mois", "2027-02-01", null, meta);
    expect((await monthSignatures(A.ctx, [lina], "2027-02")).get(lina)).toMatchObject({
      status: "signe",
      periods: [{ label: expect.stringMatching(/mois/) }],
    });
  });

  it("dernière colonne de l'export (PDF avec la signature tracée et page de preuve, Excel en texte)", async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: tom,
      date: "2027-02-03",
      startTime: "18:00",
      endTime: "23:00",
    });
    const data = await monthPlanningData(A.ctx, est, "2027-02");
    const rows = data.groups.flatMap((g) => g.rows);
    expect(rows.find((r) => r.name === "Lina Exemple")?.signature).toMatchObject({
      status: "signe",
      label: expect.stringMatching(/^Signé le \d\d\/\d\d$/),
    });
    expect(rows.find((r) => r.name === "Tom Fictif")?.signature).toMatchObject({
      status: "non_signe",
      label: "Non signé",
    });
    const pdf = await monthPlanningPdf(A.ctx, est, "2027-02");
    const doc = await PDFDocument.load(pdf.bytes);
    expect(doc.getPageCount()).toBe(3); // tableau, signatures, règles de paie
    const sheet = strFromU8(
      unzipSync((await monthPlanningXlsx(A.ctx, est, "2027-02")).bytes)["xl/worksheets/sheet1.xml"]!,
    );
    for (const s of [
      "Signature salarié",
      "Non signé",
      "Signatures des salariés (horaires du mois)",
      "mois de février 2027",
    ])
      expect(sheet).toContain(s);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Envoi } from "@/app/(app)/altair-pdf/outil-envoi";

const startPdfUploadAction = vi.fn();
const putPdfChunkAction = vi.fn();
vi.mock("@/app/(app)/altair-pdf/actions", () => ({ startPdfUploadAction, putPdfChunkAction }));
const { STOPPED, persist, sendFile } = await import("@/app/(app)/altair-pdf/sending");
const { useEnvoi } = await import("@/app/(app)/altair-pdf/outil-envoi");

const cut = () => new TypeError("Failed to fetch");
const file = new File([new Uint8Array(10)], "facture.pdf");
const waits = [1, 1, 1];
const sentParts = () => putPdfChunkAction.mock.calls.map(([f]) => (f as FormData).get("index"));

describe("envoi d'un fichier en morceaux", () => {
  beforeEach(() => {
    startPdfUploadAction.mockReset().mockResolvedValue({ ok: true, uploadId: "u1", chunks: 3, chunkBytes: 4 });
    putPdfChunkAction.mockReset().mockResolvedValue({ ok: true });
  });

  it("réseau coupé au 2e morceau : seul ce morceau est renvoyé", async () => {
    putPdfChunkAction.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(cut()).mockRejectedValueOnce(cut());
    const sent: number[] = [];
    const onWait = vi.fn();
    expect(await sendFile(file, (n) => sent.push(n), { waits, onWait })).toEqual({ uploadId: "u1" });
    expect(sentParts()).toEqual(["0", "1", "1", "1", "2"]);
    expect(sent).toEqual([4, 4, 2]);
    expect(onWait).toHaveBeenCalledTimes(2);
  });

  it("réseau absent trop longtemps : l'erreur sort, sans tourner sans fin", async () => {
    putPdfChunkAction.mockRejectedValue(cut());
    await expect(sendFile(file, undefined, { waits })).rejects.toThrow("Failed to fetch");
    expect(putPdfChunkAction).toHaveBeenCalledTimes(4);
  });

  it("refus ou vraie erreur du serveur : dit tout de suite, sans nouvel essai", async () => {
    putPdfChunkAction.mockResolvedValue({ ok: false, message: "Fichier trop lourd." });
    expect(await sendFile(file, undefined, { waits })).toEqual({ error: "Fichier trop lourd." });
    expect(putPdfChunkAction).toHaveBeenCalledTimes(1);
    const send = vi.fn().mockRejectedValue(new Error("panne"));
    await expect(persist(send, { waits })).rejects.toThrow("panne");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("annulé : le morceau suivant ne part pas", async () => {
    let stop = false;
    const r = await sendFile(file, () => (stop = true), { waits, stopped: () => stop });
    expect(r).toEqual({ error: STOPPED });
    expect(sentParts()).toEqual(["0"]);
  });
});

it("plus de 200 Mo en tout : dit avant d'envoyer le premier morceau (C12-348)", async () => {
  startPdfUploadAction.mockReset().mockResolvedValue({ ok: true, uploadId: "u1", chunks: 1, chunkBytes: 4 });
  putPdfChunkAction.mockReset().mockResolvedValue({ ok: true });
  const setError = vi.fn();
  const lancer = (tailles: number[]) => {
    let envoi: Envoi | undefined;
    const files = tailles.map((size) => ({ file: { name: "a.pdf", size, slice: () => new Blob(["x"]) } }));
    renderToStaticMarkup(
      createElement(() => {
        envoi = useEnvoi({ files: files as never, setFiles: vi.fn(), setStep: vi.fn(), setError });
        return null;
      }),
    );
    return envoi!.upload();
  };
  const MO = 1024 * 1024;
  expect(await lancer([100 * MO, 100 * MO])).toEqual(["u1", "u1"]);
  expect(setError).not.toHaveBeenCalled();
  startPdfUploadAction.mockClear();
  expect(await lancer([100 * MO, 100 * MO, MO])).toBeNull();
  expect(setError).toHaveBeenCalledWith("201 Mo au total, 200 Mo au plus : retirez des fichiers.");
  expect(startPdfUploadAction).not.toHaveBeenCalled();
});

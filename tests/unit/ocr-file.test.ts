import { describe, expect, it } from "vitest";
import { OCR_MAX_WAITING, OcrError, oneAtATime } from "@/lib/ocr/tesseract";

// PERF-23 (audit performance du 19/12/2026) : une lecture à la fois, les suivantes attendent, trop d'attente = refus clair.
describe("file des lectures de documents", () => {
  it("jamais deux lectures en même temps, ordre d'arrivée gardé", async () => {
    let running = 0,
      max = 0;
    const order: number[] = [];
    const job = (i: number) => async () => {
      running++;
      max = Math.max(max, running);
      await new Promise((r) => setTimeout(r, 5));
      order.push(i);
      running--;
      return i;
    };
    const res = await Promise.all([1, 2, 3, 4].map((i) => oneAtATime(job(i))));
    expect(res).toEqual([1, 2, 3, 4]);
    expect(order).toEqual([1, 2, 3, 4]);
    expect(max).toBe(1);
  });

  it("au-delà de la file, refus avec un message, et la file repart ensuite", async () => {
    const slow = () => new Promise<string>((r) => setTimeout(() => r("ok"), 20));
    const all = Array.from({ length: OCR_MAX_WAITING + 1 }, () => oneAtATime(slow));
    await expect(oneAtATime(slow)).rejects.toBeInstanceOf(OcrError);
    await Promise.all(all);
    // Une erreur dans une lecture libère la place.
    await expect(oneAtATime(() => Promise.reject(new Error("x")))).rejects.toThrow("x");
    await expect(oneAtATime(slow)).resolves.toBe("ok");
  });
});

/** Vidéos des reels (v0.637) : lecture MP4, durée, index remis devant sans casser la position des données. */
import { describe, expect, it } from "vitest";
import { fastStart, inspectMp4 } from "@/lib/social/mp4";
import { firstChunkOffset, tinyMp4 } from "../fixtures/mp4";

describe("MP4 des reels", () => {
  it("durée lue, index devant reconnu", () => {
    expect(inspectMp4(tinyMp4(5, true))).toEqual({ ok: true, problem: null, seconds: 5, moovFirst: true });
    expect(inspectMp4(tinyMp4(5, false)).moovFirst).toBe(false);
  });
  it("trop court, trop long, pas une vidéo", () => {
    expect(inspectMp4(tinyMp4(2, true)).problem).toContain("trop courte");
    expect(inspectMp4(tinyMp4(16 * 60, true)).problem).toContain("trop longue");
    expect(inspectMp4(new TextEncoder().encode("bonjour, pas une vidéo")).ok).toBe(false);
  });
  it("index remis devant : mêmes données au bon endroit", () => {
    const payload = new Uint8Array(64).map((_, i) => i);
    const src = tinyMp4(5, false, payload);
    const off = firstChunkOffset(src);
    expect(Array.from(src.subarray(off, off + 4))).toEqual([0, 1, 2, 3]);
    const out = fastStart(src)!;
    expect(out.byteLength).toBe(src.byteLength);
    expect(inspectMp4(out).moovFirst).toBe(true);
    const off2 = firstChunkOffset(out);
    expect(Array.from(out.subarray(off2, off2 + 64))).toEqual(Array.from(payload));
    const already = tinyMp4(5, true);
    expect(fastStart(already)).toBe(already);
  });
});

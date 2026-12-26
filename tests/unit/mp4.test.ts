/** Vidéos des reels (v0.637) : lecture MP4, durée, index remis devant sans casser la position des données. */
import { describe, expect, it } from "vitest";
import { fastStart, inspectMp4, reelAdvice, videoTrack } from "@/lib/social/mp4";
import { firstChunkOffset, mp4Track, tinyMp4 } from "../fixtures/mp4";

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

describe("Ce qu'Instagram risque de refuser, dit dès l'envoi (tour 74)", () => {
  it("vidéo de téléphone en 1080p, debout ou couchée : rien à signaler", () => {
    expect(videoTrack(mp4Track({ w: 1920, h: 1080, upright: true }))).toEqual({ width: 1080, codec: "avc1", fps: 30 });
    for (const o of [{ upright: true }, { codec: "hvc1" }, { fps: 59.94, seconds: 10 }, { fps: 24 }])
      expect(reelAdvice(mp4Track({ w: 1920, h: 1080, ...o }))).toBeNull();
  });
  it("4K, ralenti, cadence trop basse, autre codec : le réglage à changer est dit", () => {
    expect(reelAdvice(mp4Track({ w: 3840, h: 2160 }))).toContain("4K");
    expect(reelAdvice(mp4Track({ w: 3840, h: 2160, upright: true }))).toContain("4K");
    expect(reelAdvice(mp4Track({ w: 1920, h: 1080, fps: 240 }))).toContain("ralenti");
    expect(reelAdvice(mp4Track({ w: 1920, h: 1080, fps: 12 }))).toContain("moins de 23");
    expect(reelAdvice(mp4Track({ w: 1920, h: 1080, codec: "apch" }))).toContain("HEVC");
  });
  it("index incomplet ou coupé n'importe où : aucun conseil, jamais d'erreur", () => {
    expect(reelAdvice(tinyMp4(5, true))).toBeNull();
    const b = mp4Track({ w: 3840, h: 2160 });
    for (let i = 0; i < b.byteLength; i += 3) {
      expect(() => reelAdvice(b.slice(0, i))).not.toThrow();
      const x = b.slice();
      x[i] = 0xff;
      expect(() => reelAdvice(x)).not.toThrow();
    }
  });
});

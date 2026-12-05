import { describe, expect, it } from "vitest";
import { dataGaps, formatDuration, furtherFromRange, parseDisruptive, parseShelly, parseTtn, percent, temperatureText, VendorPayloadError } from "@/lib/haccp/sensor-vendors";
import { budgetStatus, buildCostReport, costlyEquipment, paidUnderWarranty } from "@/lib/maintenance/rules";

describe("formats des fabricants de capteurs", () => {
  it("Disruptive Technologies : température, pile, réseau ; autres événements ignorés", () => {
    const t = parseDisruptive({ event: { eventId: "x", targetName: "projects/p1/devices/dev123", eventType: "temperature", data: { temperature: { value: 3.46, updateTime: "2026-12-04T08:15:18Z" } }, timestamp: "2026-12-04T08:15:18Z" }, metadata: { deviceId: "dev123" } });
    expect(t).toEqual({ externalId: "dev123", temperature: "3.46", measuredAt: "2026-12-04T08:15:18Z", batteryPct: null, signalPct: null });
    expect(parseDisruptive({ event: { targetName: "projects/p1/devices/dev9", eventType: "batteryStatus", data: { batteryStatus: { percentage: 15 } } } })?.batteryPct).toBe(15);
    expect(parseDisruptive({ event: { targetName: "projects/p1/devices/dev9", eventType: "networkStatus", data: { networkStatus: { signalStrength: 45 } } } })?.signalPct).toBe(45);
    expect(parseDisruptive({ event: { targetName: "projects/p1/devices/dev9", eventType: "touch", data: { touch: {} } } })).toBeNull();
    expect(() => parseDisruptive({ foo: 1 })).toThrow(VendorPayloadError);
  });
  it("The Things Stack : champ température selon le décodeur, pile en %, message non décodé refusé", () => {
    const m = parseTtn({ end_device_ids: { device_id: "em300-th-01" }, received_at: "2026-12-04T09:00:01Z", uplink_message: { received_at: "2026-12-04T09:00:00Z", decoded_payload: { battery: 92, temperature: -19.2, humidity: 40 } } });
    expect(m).toEqual({ externalId: "em300-th-01", temperature: "-19.2", measuredAt: "2026-12-04T09:00:00Z", batteryPct: 92, signalPct: null });
    expect(parseTtn({ end_device_ids: { device_id: "lht65" }, uplink_message: { decoded_payload: { TempC_SHT: "4.10", BatV: 3.05 } } })?.temperature).toBe("4.1");
    expect(() => parseTtn({ end_device_ids: { device_id: "x" }, uplink_message: { frm_payload: "AQID" } })).toThrow(/décodeur/);
  });
  it("Shelly : paramètres de l'adresse", () => {
    expect(parseShelly(new URLSearchParams("device=frigo-bar&tC=5.3"))).toMatchObject({ externalId: "frigo-bar", temperature: "5.3" });
    expect(() => parseShelly(new URLSearchParams("device=frigo-bar"))).toThrow(/tC/);
    expect(() => parseShelly(new URLSearchParams("device=<script>&tC=3"))).toThrow(/Identifiant/);
  });
  it("valeurs : jamais de conversion inventée", () => {
    expect(temperatureText(NaN)).toBeNull();
    expect(temperatureText("abc")).toBeNull();
    expect(percent(3.05)).toBeNull(); // une tension n'est pas un pourcentage
    expect(percent(101)).toBeNull();
    expect(percent("80")).toBe(80);
  });
});

describe("dépassements et trous de données", () => {
  it("pic : le plus haut au-dessus du maximum, le plus bas sous le minimum", () => {
    expect(furtherFromRange("6.0", "8.5", "4")).toBe("8.5");
    expect(furtherFromRange("8.5", "6.0", "4")).toBe("8.5");
    expect(furtherFromRange("-1.0", "-2.0", "4")).toBe("-2.0");
  });
  it("durée lisible", () => {
    expect(formatDuration(12)).toBe("12 min");
    expect(formatDuration(65)).toBe("1 h 05");
  });
  it("trous de plus de N minutes, jusqu'à maintenant compris", () => {
    const t = (h: number) => new Date(Date.UTC(2026, 11, 4, h));
    const gaps = dataGaps([t(1), t(2), t(6)], t(0), t(10), 120);
    expect(gaps.map((g) => g.minutes)).toEqual([240, 240]);
    expect(gaps[1]!.to).toBeNull();
    expect(dataGaps([t(1), t(2)], t(0), t(3), 120)).toEqual([]);
  });
});

describe("coûts de maintenance", () => {
  it("budget : consommé, reste, rythme au prorata des jours", () => {
    const b = budgetStatus("3650", "1000", 2026, "2026-03-01"); // 60 jours écoulés sur 365
    expect(b).toMatchObject({ consumedPct: "27", remainingHt: "2650.00", prorataHt: "600.00", overPace: true, over: false });
    expect(budgetStatus("500", "600", 2026, "2026-12-31")).toMatchObject({ over: true, remainingHt: "-100.00" });
  });
  it("équipements trop chers : ratio au prix d'achat ou réparations répétées", () => {
    const r = costlyEquipment([
      { id: "a", name: "Four", cost12Ht: "3000.00", repairs12: 1, verdict: { ratioPct: 60, replace: true } },
      { id: "b", name: "Lave-vaisselle", cost12Ht: "900.00", repairs12: 3, verdict: null },
      { id: "c", name: "Frigo", cost12Ht: "100.00", repairs12: 1, verdict: { ratioPct: 5, replace: false } },
    ]);
    expect(r.map((x) => x.id)).toEqual(["a", "b"]);
    expect(r[1]!.reasons[0]).toContain("3 réparations");
  });
  it("garantie et catégories", () => {
    expect(paidUnderWarranty("reparation", "2026-05-01", "2026-06-30")).toBe(true);
    expect(paidUnderWarranty("entretien", "2026-05-01", "2026-06-30")).toBe(false);
    expect(paidUnderWarranty("reparation", "2026-07-01", "2026-06-30")).toBe(false);
    const rep = buildCostReport(2026, [
      { date: "2026-02-01", equipmentId: "e1", equipmentName: "Frigo", equipmentKind: "refrigerateur", repairer: "Froid+", kind: "reparation", amountHt: "100.00", amountTtc: null, source: "facture" },
      { date: "2026-03-01", equipmentId: "e2", equipmentName: "Frigo 2", equipmentKind: "refrigerateur", repairer: "Froid+", kind: "reparation", amountHt: "50.00", amountTtc: null, source: "facture" },
      { date: "2026-03-02", equipmentId: "e3", equipmentName: "Four", equipmentKind: "four", repairer: "Cuisson", kind: "reparation", amountHt: "30.00", amountTtc: null, source: "intervention" },
    ]);
    expect(rep.byCategory).toEqual([{ code: "refrigerateur", bucket: expect.objectContaining({ totalHt: "150.00", count: 2 }) }, { code: "four", bucket: expect.objectContaining({ totalHt: "30.00" }) }]);
  });
});

import { describe, expect, it } from "vitest";
import { parseTypedHours } from "@/lib/team/planning";

describe("planning comme un tableur : horaires tapés dans la case", () => {
  it.each([
    ["9h30-14h30", "09:30", "14:30"],
    ["9-14", "09:00", "14:00"],
    ["18h - 23h", "18:00", "23:00"],
    ["09:30 14:30", "09:30", "14:30"],
    ["11 à 15", "11:00", "15:00"],
    ["18h30-23", "18:30", "23:00"],
    ["19-24", "19:00", "00:00"],
    ["22h-2h", "22:00", "02:00"],
    ["7.30-15.00", "07:30", "15:00"],
  ])("%s → %s - %s", (raw, startTime, endTime) => {
    expect(parseTypedHours(raw)).toEqual({ startTime, endTime });
  });
  it.each(["", "matin", "25-26", "9h75-12", "10-10", "9h30"])("%s : illisible", (raw) => {
    expect(parseTypedHours(raw)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { splitServices } from "@/lib/home/briefing";

describe("audit UX lot 5 : briefing du service (F1)", () => {
  it("compte les shifts du midi (avant 15 h), du soir et à pourvoir", () => {
    expect(
      splitServices([
        { startTime: "09:30", employeeId: "a" },
        { startTime: "11:00", employeeId: "b" },
        { startTime: "18:30", employeeId: "c" },
        { startTime: "15:00", employeeId: "d" },
        { startTime: "18:30", employeeId: null },
      ]),
    ).toEqual({ midi: 2, soir: 2, open: 1 });
  });
});

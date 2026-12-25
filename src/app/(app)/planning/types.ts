import type { clockedTimesForWeek, listShiftTemplates } from "@/lib/services/team/planning-rapide";
import type { weekPerformance } from "@/lib/services/team/planning-validation";

/** Types des données du planning partagés par ses sections (ARC-03, v0.621). */
export type PlanningWeek = Awaited<ReturnType<typeof weekPerformance>>["week"];
export type PlanningShift = PlanningWeek["rows"][number]["shifts"][number] | PlanningWeek["unassigned"][number];
export type PlanningClocked = Awaited<ReturnType<typeof clockedTimesForWeek>>;
export type PlanningTemplates = Awaited<ReturnType<typeof listShiftTemplates>>;

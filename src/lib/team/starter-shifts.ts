/**
 * Horaires types courants en restauration (audit « nouveau membre autonome », 21/12/2026) : proposés sur un compte neuf qui
 * n'a encore ni horaire type ni planning dont les tirer. Gardés en un clic, puis modifiables. Pauses : 30 min au-delà de
 * 6 h de travail (Code du travail, art. L3121-16 : 20 min minimum ; la convention HCR prévoit la pause repas).
 */
export type StarterShift = {
  code: string;
  name: string;
  startTime: string;
  endTime: string;
  resumeStart: string | null;
  resumeEnd: string | null;
  breakMinutes: number;
  /** Repas sur place compris (avantage en nature). */
  meals: number;
};

export const STARTER_SHIFTS: readonly StarterShift[] = [
  {
    code: "midi",
    name: "Midi",
    startTime: "10:00",
    endTime: "15:00",
    resumeStart: null,
    resumeEnd: null,
    breakMinutes: 0,
    meals: 1,
  },
  {
    code: "soir",
    name: "Soir",
    startTime: "18:00",
    endTime: "23:30",
    resumeStart: null,
    resumeEnd: null,
    breakMinutes: 0,
    meals: 1,
  },
  {
    code: "coupure",
    name: "Coupure",
    startTime: "10:30",
    endTime: "15:00",
    resumeStart: "18:30",
    resumeEnd: "23:00",
    breakMinutes: 0,
    meals: 2,
  },
  {
    code: "journee",
    name: "Journée",
    startTime: "09:30",
    endTime: "17:30",
    resumeStart: null,
    resumeEnd: null,
    breakMinutes: 30,
    meals: 1,
  },
];

export const starterShiftHours = (s: StarterShift) =>
  `${s.startTime}–${s.endTime}${s.resumeStart && s.resumeEnd ? ` et ${s.resumeStart}–${s.resumeEnd}` : ""}${s.breakMinutes ? ` · pause ${s.breakMinutes} min` : ""}`;

/** Soft novice coachmarks — client-only, localStorage dismissed flags. */

export const COACH_KEYS = {
  floor: "alphabot.coach.floor.v1",
  desk: "alphabot.coach.desk.v1",
  boardroom: "alphabot.coach.boardroom.v1",
} as const;

export type CoachKey = (typeof COACH_KEYS)[keyof typeof COACH_KEYS];

export function isCoachDismissed(key: CoachKey): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return true;
  }
}

export function dismissCoach(key: CoachKey): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    /* ignore quota / private mode */
  }
}

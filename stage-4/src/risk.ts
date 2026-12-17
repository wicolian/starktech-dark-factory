/** The loss rules of sections 9 and 11, shared by the records and the planner. */
export const EXPLOITED_FACTOR = 10;
export const OVERDUE_FACTOR = 5;

/** Days from an exposure's opening to its fix-by day. */
export function fixDays(severity: number): number {
  if (severity >= 90) return 7;
  if (severity >= 70) return 30;
  return severity >= 40 ? 90 : 180;
}

/** What an open exposure adds to the risk of a day. */
export function weightOf(criticality: number, severity: number, exploited: boolean, overdue: boolean): number {
  return criticality * severity * (exploited ? EXPLOITED_FACTOR : 1) * (overdue ? OVERDUE_FACTOR : 1);
}

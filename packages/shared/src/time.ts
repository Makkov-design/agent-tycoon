/** Game calendar: 1 real second at speed 1 = 10 game minutes. */
export const MINUTES_PER_HOUR = 60;
export const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;
export const DAYS_PER_WEEK = 7;
export const WEEKS_PER_MONTH = 4;
export const MONTHS_PER_YEAR = 12;
export const MINUTES_PER_WEEK = DAYS_PER_WEEK * MINUTES_PER_DAY;
export const GAME_MINUTES_PER_REAL_SECOND = 10;

/** The company opens at 09:00 on day one. */
export const START_MINUTE = 9 * MINUTES_PER_HOUR;

export interface GameDate {
  year: number;
  month: number;
  week: number;
  day: number;
  hour: number;
  minute: number;
}

export function toGameDate(minutes: number): GameDate {
  const totalDays = Math.floor(minutes / MINUTES_PER_DAY);
  const totalWeeks = Math.floor(totalDays / DAYS_PER_WEEK);
  const totalMonths = Math.floor(totalWeeks / WEEKS_PER_MONTH);
  return {
    year: Math.floor(totalMonths / MONTHS_PER_YEAR) + 1,
    month: (totalMonths % MONTHS_PER_YEAR) + 1,
    week: (totalWeeks % WEEKS_PER_MONTH) + 1,
    day: (totalDays % DAYS_PER_WEEK) + 1,
    hour: Math.floor((minutes % MINUTES_PER_DAY) / MINUTES_PER_HOUR),
    minute: Math.floor(minutes % MINUTES_PER_HOUR),
  };
}

/** 0 at midnight, 0.5 at noon. Used for the day/night sky. */
export function dayFraction(minutes: number): number {
  return (((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY) / MINUTES_PER_DAY;
}

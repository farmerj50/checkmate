import type { MoodValue, SubmitCheckInResult, TodayCheckIn } from './types';

/**
 * The boundary screens depend on. Import `checkInService` from `./index`,
 * never an implementation directly.
 */
export interface CheckInService {
  getToday(): Promise<TodayCheckIn>;
  /** Rejects with an error whose `status` is 409 if the user already checked in today. */
  submit(mood: MoodValue): Promise<SubmitCheckInResult>;
}

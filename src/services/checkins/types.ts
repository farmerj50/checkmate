import type { MoodCheckIn, MoodValue } from '../../types';

export type { MoodCheckIn, MoodValue };

/** GET /api/checkins/today */
export type TodayCheckIn =
  | { checkedIn: false; checkIn?: undefined }
  | { checkedIn: true; checkIn: MoodCheckIn };

/** Slim view of the Post a check-in was published as. */
export interface CheckInPost {
  id: string;
  videoUrl: string;
  caption: string | null;
  createdAt: string;
}

/** POST /api/checkins -> 201 */
export interface SubmitCheckInResult {
  checkIn: MoodCheckIn;
  post: CheckInPost;
}

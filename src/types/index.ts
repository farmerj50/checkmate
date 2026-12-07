export interface User {
  id: string;
  firebaseUid: string;
  email: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: 'MALE' | 'FEMALE' | 'NON_BINARY' | 'OTHER';
  location: string;
  bio?: string;
  occupation?: string;
  education?: string;
  height?: number;
  profilePictures: string[];
  profileVideos: string[];
  profileVideo?: string;
  interests: string[];
  lookingFor: 'RELATIONSHIP' | 'CASUAL' | 'FRIENDSHIP' | 'NETWORKING';
  ageRangeMin: number;
  ageRangeMax: number;
  maxDistance: number;
  isVerified: boolean;
  isActive: boolean;
  isPremium: boolean;
  lastActive: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserPreference {
  id: string;
  userId: string;
  dealBreakers: string[];
  mustHaves: string[];
  lifestylePreferences?: Record<string, unknown>;
  showAge: boolean;
  showDistance: boolean;
  showLastActive: boolean;
  emailNotifications: boolean;
  pushNotifications: boolean;
  matchNotifications: boolean;
  messageNotifications: boolean;
}

export type PublicUser = Pick<User, 'id' | 'firstName' | 'lastName' | 'gender' | 'bio' |
  'occupation' | 'education' | 'height' | 'profilePictures' | 'profileVideos' | 'profileVideo' |
  'interests' | 'lookingFor' | 'isVerified'> & {
  age: number | null;
  location: string | null;
  lastActive: string | null;
};

export interface Match {
  id: string;
  user1Id: string;
  user2Id: string;
  createdAt: string;
  isActive: boolean;
  user1: PublicUser;
  user2: PublicUser;
  lastMessage?: Message;
}

export interface Message {
  id: string;
  matchId: string;
  senderId: string;
  content: string;
  messageType: 'TEXT' | 'IMAGE' | 'GIF' | 'EMOJI' | 'VIDEO';
  isRead: boolean;
  createdAt: string;
  sender: Pick<User, 'id' | 'firstName' | 'profilePictures' | 'isVerified'>;
}

export interface Like {
  id: string;
  senderId: string;
  receiverId: string;
  isSuper: boolean;
  createdAt: string;
  sender: User;
  receiver: User;
}

export type SignalType = 'INTRIGUED' | 'STIMULATING' | 'HIGH_VALUE' | 'ALIGNED';

export interface UserPrompt { question: string; answer: string; }
export interface DailyPrompt { id: string; question: string; category: string; responseCount?: number; }

export interface SwipeCard {
  user: PublicUser;
  distance: number | null;
  compatibilityScore: number;
  commonInterests: string[];
  scoreBreakdown?: {
    interest: number;
    age: number;
    activity: number;
  };
  reason?: string;
  prompt?: UserPrompt | null;
}

// ── Social ────────────────────────────────────────────────────────────────────

export interface Post {
  id: string;
  authorId: string;
  author: Pick<User, 'id' | 'firstName' | 'profilePictures' | 'isVerified'>;
  mediaUrl: string;
  mediaType: 'VIDEO' | 'IMAGE';
  caption?: string;
  likeCount: number;
  commentCount: number;
  isLikedByMe: boolean;
  createdAt: string;
}

export interface SocialComment {
  id: string;
  postId: string;
  authorId: string;
  author: Pick<User, 'id' | 'firstName' | 'profilePictures'>;
  content: string;
  createdAt: string;
}

export interface SocialNotification {
  id: string;
  type: 'NEW_FOLLOWER' | 'POST_LIKED' | 'POST_COMMENTED' | 'NEW_MATCH';
  actor?: Pick<User, 'id' | 'firstName' | 'profilePictures'>;
  postId?: string;
  matchId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface FollowStatus {
  isFollowing: boolean;
  followerCount: number;
  followingCount: number;
}

export interface MatchingAlgorithmResult {
  potentialMatches: SwipeCard[];
  totalScore: number;
  factors: {
    locationScore: number;
    interestScore: number;
    ageScore: number;
    lifestyleScore: number;
    preferenceScore: number;
  };
}

// ── Date auctions ─────────────────────────────────────────────────────────────

export type AuctionStatus = 'OPEN' | 'RESOLVED' | 'EXPIRED';
export type BidStatus = 'ACTIVE' | 'REJECTED' | 'WON';
export type BidSource = 'POOL' | 'ENTRANCE';
export type EntranceRequestStatus = 'PENDING' | 'ACCEPTED' | 'DENIED';

export interface AuctionBidTeaser {
  id: string;
  teaser: string;
  source: BidSource;
}
export interface DateAuctionSummary {
  id: string;
  host: PublicUser;
  status: AuctionStatus;
  opensAt: string;
  closesAt: string;
  bidCount: number;
  teasers: AuctionBidTeaser[];
}
export interface AuctionBidFull {
  id: string;
  bidderId: string;
  text: string;
  source: BidSource;
  status: BidStatus;
  createdAt: string;
}
/** A bid as the host sees it: full text plus the bidder's public profile. */
export interface AuctionHostBid extends AuctionBidFull {
  bidder: PublicUser;
}
export interface AuctionEntranceRequestItem {
  id: string;
  requester: PublicUser;
  status: EntranceRequestStatus;
  createdAt: string;
}

// ── Date confirmation & no-show accountability ────────────────────────────────

export type DateConfirmationStatus = 'PENDING' | 'CONFIRMED_BOTH' | 'NO_SHOW_REPORTED' | 'SILENT';
export type AccountabilityTier = 'NONE' | 'REDUCED_CAPACITY' | 'HOSTING_BLOCKED' | 'ESCALATED';

export interface DateConfirmationItem {
  id: string;
  matchId: string;
  status: DateConfirmationStatus;
  windowClosesAt: string;
  respondedByMe: boolean;
}
export interface AccountabilityStatus {
  tier: AccountabilityTier;
  activeRecordCount: number;
  earliestExpiresAt: string | null;
}

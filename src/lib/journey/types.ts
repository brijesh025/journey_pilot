export type Station = {
  code: string;
  name: string;
  city: string | null;
};

export type TrainSummary = {
  number: string;
  name: string;
  type: string | null;
  runDays: string[];
  from: {
    code: string;
    name: string;
    departure: string | null;
    departurePlatform?: string | null;
    /** Zero-based day offset from journeyDate. */
    day: number | null;
  };
  to: {
    code: string;
    name: string;
    arrival: string | null;
    arrivalPlatform?: string | null;
    /** Zero-based day offset from journeyDate. */
    day: number | null;
  };
  durationMinutes: number | null;
  distanceKm: number | null;
};

export type ImportedJourney = {
  trainNumber: string;
  trainName: string;
  journeyDate: string;
  source: Station;
  destination: Station;
  boardingPoint: Station;
  reservationUpto: Station;
  bookingStatus: string | null;
  departure?: string | null;
  departurePlatform?: string | null;
  arrival?: string | null;
  arrivalPlatform?: string | null;
  departureDay?: number | null;
  arrivalDay?: number | null;
  durationMinutes?: number | null;
};

export type JourneyPlanMode = "pnr" | "manual";

export type JourneyPlanLeg = {
  id: string;
  mode: JourneyPlanMode;
  journeyDate: string;
  trainNumber: string;
  trainName: string;
  source: Station;
  destination: Station;
  departure: string | null;
  departurePlatform?: string | null;
  arrival: string | null;
  arrivalPlatform?: string | null;
  /** Zero-based day offsets from journeyDate. */
  departureDay: number | null;
  /** Zero-based day offsets from journeyDate. */
  arrivalDay: number | null;
  durationMinutes: number | null;
  distanceKm: number | null;
  runDays: string[];
  bookingStatus: string | null;
};

export type JourneyPlan = {
  id: string;
  mode: JourneyPlanMode;
  legs: JourneyPlanLeg[];
};

export type ConnectionRiskLevel = "safe" | "watch" | "at-risk" | "unknown";

/** How long changing trains is expected to take, and the platforms it is based on. */
export type TransferEstimate = {
  minutes: number;
  from: string | null;
  to: string | null;
  basis: "platforms" | "standard";
  /** Time to the farthest platform, for trains whose platform we have not looked up. */
  farthestMinutes: number;
};

export type ConnectionRisk = {
  fromLegId: string;
  toLegId: string;
  interchange: Station;
  level: ConnectionRiskLevel;
  scheduledBufferMinutes: number | null;
  delayMinutes: number;
  transferMinutes: number;
  transfer?: TransferEstimate;
  remainingBufferMinutes: number | null;
  explanation: string;
};

export type RiskThresholds = {
  minimumSafeBufferMinutes: number;
  maximumWatchBufferMinutes: number;
  defaultTransferMinutes: number;
};

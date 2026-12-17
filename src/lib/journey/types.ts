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
    day: number | null;
  };
  to: {
    code: string;
    name: string;
    arrival: string | null;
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
};

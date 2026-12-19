export type TripMonitoringPreferences = {
  enabled: boolean;
  intervalMinutes: 30 | 60;
  notifyOnDelay: boolean;
  notifyOnConnectionRisk: boolean;
};

export const defaultTripMonitoringPreferences: TripMonitoringPreferences = {
  enabled: false,
  intervalMinutes: 30,
  notifyOnDelay: true,
  notifyOnConnectionRisk: true,
};

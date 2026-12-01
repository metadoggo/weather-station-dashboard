export interface StationStatus {
  station_id: string;
  name: string;
  online: boolean;
  is_present: boolean;
  distance_cm: number;
  energy: number;
  display_power: boolean;
  matrix_width: number;
  matrix_height: number;
  ip_addr: string | null;
  last_seen_at: number;
  updated_at: number;
  /** Only present on items from GET /api/dashboard/stations. */
  has_key?: boolean;
  /** Only present on items from GET /api/dashboard/stations. */
  key_created_at?: number | null;
}

/** Response of POST /api/dashboard/stations/keys. The key is shown only once. */
export interface IssuedStationKey {
  station_id: string;
  api_key: string;
}

/** Same rule the backend enforces for station IDs. */
export const STATION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,48}$/;

export interface PresenceInterval {
  start: number;
  end: number;
}

export interface PresenceBucket {
  start: number;
  end: number;
  occupied_secs: number;
  sessions: number;
}

export interface PresenceSessionSummary {
  id: number;
  started_at: number;
  ended_at: number | null;
  duration_secs: number;
  ongoing: boolean;
  peak_energy: number;
  avg_distance_cm: number;
}

export interface PresenceHistoryResponse {
  server_time: number;
  station_id: string;
  range: '24h' | '7d' | '30d';
  window_start: number;
  window_end: number;
  kpis: {
    total_occupied_secs: number;
    session_count: number;
    avg_session_secs: number;
    longest_session_secs: number;
    occupancy_pct: number;
  };
  intervals: PresenceInterval[];
  buckets: PresenceBucket[];
  sessions: PresenceSessionSummary[];
}

export type SseConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface MqttLogEntry {
  id: string;
  topic: string;
  payload: string | null;
  imei: string | null;
  receivedAt: string;
}

export interface MqttLogResponse {
  items: MqttLogEntry[];
}

export interface MqttLogFilters {
  topic?: string;
  imei?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
}

import { apiClient } from './apiClient';
import type { MqttLogFilters, MqttLogResponse } from '../types/MqttLog';

class MqttLogService {
  async getLogs(filters?: MqttLogFilters): Promise<MqttLogResponse> {
    const params = new URLSearchParams();
    if (filters?.topic) params.set('topic', filters.topic);
    if (filters?.imei) params.set('imei', filters.imei);
    if (filters?.dateFrom) params.set('dateFrom', filters.dateFrom);
    if (filters?.dateTo) params.set('dateTo', filters.dateTo);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const q = params.toString();
    return apiClient.get<MqttLogResponse>(`/mqtt-logs${q ? `?${q}` : ''}`);
  }
}

export const mqttLogService = new MqttLogService();

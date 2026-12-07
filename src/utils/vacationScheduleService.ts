import { apiClient } from './apiClient';
import type {
  CreateVacationPeriodPayload,
  UpdateVacationPeriodPayload,
  VacationPeriod,
  VacationScheduleData
} from '../types/VacationSchedule';

class VacationScheduleService {
  async getSchedule(year: number): Promise<VacationScheduleData> {
    return apiClient.get<VacationScheduleData>(`/vacation-schedule?year=${year}`);
  }

  async createPeriod(payload: CreateVacationPeriodPayload): Promise<VacationPeriod> {
    return apiClient.post<VacationPeriod>('/vacation-schedule/periods', payload);
  }

  async updatePeriod(periodId: string, payload: UpdateVacationPeriodPayload): Promise<VacationPeriod> {
    return apiClient.put<VacationPeriod>(`/vacation-schedule/periods/${periodId}`, payload);
  }

  async deletePeriod(periodId: string): Promise<void> {
    await apiClient.delete<void>(`/vacation-schedule/periods/${periodId}`);
  }
}

export const vacationScheduleService = new VacationScheduleService();

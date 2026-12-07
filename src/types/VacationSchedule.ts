export interface VacationPeriod {
  id: string;
  positionId: string;
  startDate: string;
  endDate: string;
  year: number;
  daysCount: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface VacationSchedulePosition {
  id: string;
  departmentId: string;
  name: string;
  salary: number;
  salaryEffectiveFrom: string;
  isDefault: boolean;
  archived: boolean;
  employeeCount: number;
  vacationDays: number;
  usedDays: number;
  remainingDays: number;
  periods: VacationPeriod[];
}

export interface VacationScheduleDepartment {
  id: string;
  name: string;
  isDefault: boolean;
  createdAt?: string;
  updatedAt?: string;
  positions: VacationSchedulePosition[];
}

export interface VacationScheduleData {
  year: number;
  departments: VacationScheduleDepartment[];
}

export interface CreateVacationPeriodPayload {
  positionId: string;
  startDate: string;
  endDate: string;
  year?: number;
}

export interface UpdateVacationPeriodPayload {
  positionId: string;
  startDate: string;
  endDate: string;
  year?: number;
}

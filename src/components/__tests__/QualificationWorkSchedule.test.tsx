import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QualificationWorkSchedule } from '../QualificationWorkSchedule';
import { qualificationWorkScheduleService } from '../../utils/qualificationWorkScheduleService';
import { loggerDataService } from '../../utils/loggerDataService';

jest.mock('../../utils/apiClient', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() }
}));
jest.mock('../../utils/qualificationWorkScheduleService');
jest.mock('../../utils/loggerDataService');
jest.mock('../../utils/qualificationObjectService');
jest.mock('../../utils/equipmentService', () => ({
  equipmentService: { getAllEquipment: jest.fn().mockResolvedValue([]) }
}));
jest.mock('../../utils/auditService', () => ({
  auditService: {
    getClientInfo: jest.fn().mockReturnValue({}),
    createAuditLog: jest.fn().mockResolvedValue(undefined)
  }
}));
jest.mock('../EquipmentPlacement', () => ({ EquipmentPlacement: () => <div>Equipment Placement</div> }));
jest.mock('../DocumentationCheck', () => ({ DocumentationCheckComponent: () => <div>Documentation Check</div> }));

const mockService = qualificationWorkScheduleService as jest.Mocked<typeof qualificationWorkScheduleService>;
const mockLoggerData = loggerDataService as jest.Mocked<typeof loggerDataService>;
const stageNames = [
  'Расстановка логгеров',
  'Испытание на соответствие критериям в пустом объеме',
  'Испытание на соответствие критериям в загруженном объеме',
  'Испытание на восстановление температуры после открытия двери',
  'Испытание на сбой электропитания (отключение)',
  'Испытание на сбой электропитания (включение)',
  'Снятие логгеров'
];

function makeStages() {
  return stageNames.map((stageName, index) => ({
    id: `stage-${index + 1}`,
    qualificationObjectId: 'object-1',
    projectId: 'project-1',
    stageName,
    stageDescription: `Description ${index + 1}`,
    startDate: '2024-01-01',
    endDate: '2024-01-01',
    isCompleted: false,
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01')
  }));
}

const defaultProps = {
  qualificationObjectId: 'object-1',
  qualificationObjectName: 'Test Object',
  projectId: 'project-1',
  project: { id: 'project-1', name: 'Test Project' },
  onPageChange: jest.fn()
};

describe('QualificationWorkSchedule', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockService.isAvailable.mockReturnValue(true);
    mockService.getWorkSchedule.mockImplementation(async () => makeStages());
    mockService.createAllStages.mockImplementation(async () => makeStages());
    mockService.updateWorkStage.mockImplementation(async () => ({
      ...makeStages()[0],
      isCompleted: true
    }));
    mockLoggerData.isAvailable.mockReturnValue(true);
    mockLoggerData.getLoggerDataSummary.mockResolvedValue([]);
  });

  test('renders heading and all qualification stages', async () => {
    render(<QualificationWorkSchedule {...defaultProps} />);

    expect(screen.getByText('План график проведения квалификационных работ')).toBeInTheDocument();
    expect(screen.getByText('Test Object')).toBeInTheDocument();
    expect(await screen.findByText(/1\. Расстановка логгеров/)).toBeInTheDocument();
    expect(screen.getByText(/7\. Снятие логгеров/)).toBeInTheDocument();
    expect(mockService.createAllStages).not.toHaveBeenCalled();
  });

  test('creates missing stages when saved schedule is incomplete', async () => {
    mockService.getWorkSchedule.mockResolvedValueOnce([makeStages()[0]]);
    render(<QualificationWorkSchedule {...defaultProps} />);

    expect(await screen.findByText(/7\. Снятие логгеров/)).toBeInTheDocument();
    expect(mockService.createAllStages).toHaveBeenCalledWith('object-1', 'project-1');
  });

  test('shows loading state while schedule is loading', async () => {
    let resolveSchedule!: (value: ReturnType<typeof makeStages>) => void;
    mockService.getWorkSchedule.mockReturnValueOnce(new Promise(resolve => {
      resolveSchedule = resolve;
    }));
    render(<QualificationWorkSchedule {...defaultProps} />);

    expect(screen.getByText('Загрузка расписания...')).toBeInTheDocument();
    resolveSchedule(makeStages());
    expect(await screen.findByText(/1\. Расстановка логгеров/)).toBeInTheDocument();
  });

  test('shows service error and falls back to local stages', async () => {
    mockService.getWorkSchedule.mockRejectedValueOnce(new Error('Database unavailable'));
    render(<QualificationWorkSchedule {...defaultProps} />);

    expect(await screen.findByText(/Database unavailable/)).toBeInTheDocument();
    expect(screen.getByText(/1\. Расстановка логгеров/)).toBeInTheDocument();
  });

  test('completes a stage through the schedule service', async () => {
    const user = userEvent.setup();
    render(<QualificationWorkSchedule {...defaultProps} />);
    await screen.findByText(/1\. Расстановка логгеров/);

    const completionButtons = screen.getAllByRole('button', { name: /завершено/i });
    await user.click(completionButtons[0]);

    await waitFor(() => {
      expect(mockService.updateWorkStage).toHaveBeenCalledWith(
        'object-1',
        'stage-1',
        expect.objectContaining({ isCompleted: true }),
        'project-1'
      );
    });
  });

  test('disables data analysis until logger files are processed', async () => {
    render(<QualificationWorkSchedule {...defaultProps} />);
    await screen.findByText(/7\. Снятие логгеров/);

    const analysisButton = screen.getByRole('button', { name: /анализ данных/i });
    expect(analysisButton).toBeDisabled();
    fireEvent.click(analysisButton);
    expect(defaultProps.onPageChange).not.toHaveBeenCalled();
  });
});

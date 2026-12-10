import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { TimeSeriesAnalyzer } from '../TimeSeriesAnalyzer';
import { useTimeSeriesData } from '../../hooks/useTimeSeriesData';
import { UploadedFile } from '../../types/FileData';

jest.mock('../../hooks/useTimeSeriesData', () => ({
  useTimeSeriesData: jest.fn()
}));

jest.mock('../TimeSeriesChart', () => ({
  TimeSeriesChart: ({ data, yAxisLabel }: { data: unknown[]; yAxisLabel: string }) => (
    <div data-testid="time-series-chart">
      <div>Chart with {data.length} data points</div>
      <div>{yAxisLabel}</div>
    </div>
  )
}));

jest.mock('../../utils/qualificationObjectService', () => ({
  qualificationObjectService: {
    getQualificationObjectById: jest.fn(),
    isAvailable: jest.fn().mockReturnValue(false)
  }
}));

jest.mock('../../utils/qualificationObjectTypeService', () => ({
  qualificationObjectTypeService: {
    getAllTypes: jest.fn().mockResolvedValue([])
  }
}));

jest.mock('../../utils/equipmentService', () => ({
  equipmentService: {
    isAvailable: jest.fn().mockReturnValue(false),
    getAllEquipment: jest.fn().mockResolvedValue([])
  }
}));

jest.mock('../../utils/qualificationWorkScheduleService', () => ({
  qualificationWorkScheduleService: {
    isAvailable: jest.fn().mockReturnValue(false),
    getWorkSchedule: jest.fn().mockResolvedValue([])
  }
}));

jest.mock('../../utils/reportService', () => ({
  reportService: {
    isAvailable: jest.fn().mockReturnValue(false),
    getReportsByProjectAndObject: jest.fn().mockResolvedValue([])
  }
}));

jest.mock('../../utils/loggerDataService', () => ({
  loggerDataService: {
    isAvailable: jest.fn().mockReturnValue(false),
    getLoggerDataSummary: jest.fn().mockResolvedValue([])
  }
}));

const mockUseTimeSeriesData = useTimeSeriesData as jest.MockedFunction<typeof useTimeSeriesData>;
const files: UploadedFile[] = [{
  id: 'file-1',
  name: 'test.vi2',
  uploadDate: '01.01.2023',
  parsingStatus: 'completed',
  parsedData: {
    fileName: 'test.vi2',
    deviceMetadata: { deviceType: 0, serialNumber: 'SN-1', deviceModel: 'Logger' },
    measurements: [],
    startDate: new Date('2023-01-01T00:00:00Z'),
    endDate: new Date('2023-01-01T01:00:00Z'),
    recordCount: 2,
    parsingStatus: 'completed'
  }
}];

const points = [
  {
    timestamp: Date.UTC(2023, 0, 1, 0, 0),
    temperature: 20.5,
    humidity: 60,
    fileId: 'file-1',
    fileName: 'test.vi2',
    zoneNumber: 1,
    measurementLevel: 1,
    loggerName: 'Logger'
  },
  {
    timestamp: Date.UTC(2023, 0, 1, 1, 0),
    temperature: 21,
    humidity: 58,
    fileId: 'file-1',
    fileName: 'test.vi2',
    zoneNumber: 1,
    measurementLevel: 1,
    loggerName: 'Logger'
  }
];

function mockData(data: unknown) {
  mockUseTimeSeriesData.mockReturnValue({ data, loading: false, error: null } as ReturnType<typeof useTimeSeriesData>);
}

describe('TimeSeriesAnalyzer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockData({
      points,
      temperatureRange: [20, 22],
      humidityRange: [55, 65],
      timeRange: [points[0].timestamp, points[1].timestamp],
      hasTemperature: true,
      hasHumidity: true
    });
  });

  test('renders chart with loaded points and passes files to the data hook', () => {
    render(<TimeSeriesAnalyzer files={files} />);

    expect(screen.getByText('График температуры')).toBeInTheDocument();
    expect(screen.getByText('Chart with 2 data points')).toBeInTheDocument();
    expect(mockUseTimeSeriesData).toHaveBeenCalledWith(expect.objectContaining({ files }));
  });

  test('switches chart to humidity', () => {
    render(<TimeSeriesAnalyzer files={files} />);

    fireEvent.click(screen.getByRole('button', { name: /влажность/i }));

    expect(screen.getByText('График влажности')).toBeInTheDocument();
    expect(screen.getByText('Влажность (%)')).toBeInTheDocument();
  });

  test('renders loading state', () => {
    mockUseTimeSeriesData.mockReturnValue({ data: null, loading: true, error: null } as ReturnType<typeof useTimeSeriesData>);

    const { container } = render(<TimeSeriesAnalyzer files={files} />);
    expect(container.querySelector('.animate-spin')).toBeInTheDocument();
  });

  test('renders data error and handles back navigation', () => {
    const onBack = jest.fn();
    mockUseTimeSeriesData.mockReturnValue({ data: null, loading: false, error: 'Load failed' } as ReturnType<typeof useTimeSeriesData>);
    render(<TimeSeriesAnalyzer files={files} onBack={onBack} />);

    expect(screen.getByText('Load failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /вернуться назад/i }));
    expect(onBack).toHaveBeenCalled();
  });

  test('renders empty state', () => {
    mockData({ points: [] });
    render(<TimeSeriesAnalyzer files={[]} />);

    expect(screen.getByText('Нет данных для анализа')).toBeInTheDocument();
    expect(screen.queryByTestId('time-series-chart')).not.toBeInTheDocument();
  });
});

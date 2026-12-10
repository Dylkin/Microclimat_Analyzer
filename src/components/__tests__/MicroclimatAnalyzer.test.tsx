import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MicroclimatAnalyzer from '../MicroclimatAnalyzer';

jest.mock('../TimeSeriesAnalyzer', () => ({
  TimeSeriesAnalyzer: () => <div data-testid="time-series-analyzer" />
}));

jest.mock('../../utils/vi2Parser', () => {
  const parseFile = jest.fn();
  return {
    VI2ParsingService: jest.fn().mockImplementation(() => ({ parseFile })),
    __parseFile: parseFile
  };
});

jest.mock('../../utils/database', () => ({
  databaseService: {
    saveParsedFileData: jest.fn().mockResolvedValue(undefined),
    deleteFileData: jest.fn().mockResolvedValue(undefined)
  }
}));

jest.mock('../../utils/uploadedFileService', () => ({
  uploadedFileService: {
    isAvailable: jest.fn().mockReturnValue(false),
    deleteFile: jest.fn(),
    getProjectFiles: jest.fn().mockResolvedValue([])
  }
}));

jest.mock('../../utils/contractorService', () => ({
  contractorService: {
    getAllContractors: jest.fn().mockResolvedValue([])
  }
}));

jest.mock('../../utils/qualificationObjectService', () => ({
  qualificationObjectService: {
    getQualificationObjectsByContractor: jest.fn().mockResolvedValue([])
  }
}));

const { __parseFile: mockParseFile } = jest.requireMock('../../utils/vi2Parser') as {
  __parseFile: jest.Mock;
};

const parsedData = {
  fileName: 'test.vi2',
  deviceMetadata: {
    deviceType: 0,
    serialNumber: 'SN-1',
    deviceModel: 'Test Logger'
  },
  measurements: [],
  startDate: new Date('2023-01-01T00:00:00Z'),
  endDate: new Date('2023-01-01T01:00:00Z'),
  recordCount: 1,
  parsingStatus: 'completed' as const
};

async function renderWithFiles(names: string[]) {
  const user = userEvent.setup();
  render(<MicroclimatAnalyzer />);
  const input = screen.getByLabelText('Загрузить файлы VI2');
  const files = names.map(name => new File(['test content'], name, { type: 'application/octet-stream' }));
  await user.upload(input, files);
  for (const name of names) {
    await screen.findByText(name);
  }
  return { user, input };
}

describe('MicroclimatAnalyzer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParseFile.mockReset().mockResolvedValue(parsedData);
    window.confirm = jest.fn().mockReturnValue(true);
    window.alert = jest.fn();
  });

  test('renders analyzer heading and upload action', () => {
    render(<MicroclimatAnalyzer />);

    expect(screen.getByText('Microclimat Analyzer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /загрузить файлы в формате vi2/i })).toBeInTheDocument();
  });

  test('displays project selectors and VI2 file input', () => {
    render(<MicroclimatAnalyzer />);

    expect(screen.getByPlaceholderText('Поиск контрагента...')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Сначала выберите контрагента')).toBeDisabled();
    expect(screen.getByLabelText('Загрузить файлы VI2')).toHaveAttribute('accept', '.vi2');
  });

  test('uploads and parses a VI2 file', async () => {
    await renderWithFiles(['test.vi2']);

    await waitFor(() => {
      expect(mockParseFile).toHaveBeenCalled();
      expect(screen.getByText('Обработан')).toBeInTheDocument();
    });
    expect(screen.getByText('Test Logger (S/N: SN-1)')).toBeInTheDocument();
  });

  test('uploads multiple VI2 files', async () => {
    await renderWithFiles(['test1.vi2', 'test2.vi2']);

    expect(screen.getByText('test1.vi2')).toBeInTheDocument();
    expect(screen.getByText('test2.vi2')).toBeInTheDocument();
  });

  test('edits zone number for an uploaded file', async () => {
    const { user } = await renderWithFiles(['test.vi2']);

    fireEvent.click(screen.getAllByText('Нажмите для ввода')[0]);
    const zoneInput = screen.getByLabelText('Номер зоны измерения');
    await user.type(zoneInput, '1');

    expect(zoneInput).toHaveValue(1);
  });

  test('edits measurement level for an uploaded file', async () => {
    const { user } = await renderWithFiles(['test.vi2']);

    fireEvent.click(screen.getAllByText('Нажмите для ввода')[1]);
    const levelInput = screen.getByLabelText('Уровень измерения');
    await user.type(levelInput, '0.5');

    expect(levelInput).toHaveValue('0.5');
  });

  test('removes an uploaded file after confirmation', async () => {
    const { user } = await renderWithFiles(['test.vi2']);

    await user.click(screen.getByTitle('Удалить файл'));

    await waitFor(() => {
      expect(screen.queryByText('test.vi2')).not.toBeInTheDocument();
    });
    expect(window.confirm).toHaveBeenCalled();
  });

  test('reorders uploaded files', async () => {
    const { user } = await renderWithFiles(['test1.vi2', 'test2.vi2']);

    await user.click(screen.getAllByTitle('Переместить вверх')[1]);

    await waitFor(() => {
      const names = screen.getAllByText(/test[12]\.vi2/);
      expect(names[0]).toHaveTextContent('test2.vi2');
      expect(names[1]).toHaveTextContent('test1.vi2');
    });
  });

  test('shows visualization component when requested', () => {
    render(<MicroclimatAnalyzer showVisualization />);

    expect(screen.getByTestId('time-series-analyzer')).toBeInTheDocument();
  });

  test('does not add unsupported file types', async () => {
    const user = userEvent.setup();
    render(<MicroclimatAnalyzer />);

    await user.upload(
      screen.getByLabelText('Загрузить файлы VI2'),
      new File(['test'], 'test.txt', { type: 'text/plain' })
    );

    expect(screen.queryByText('test.txt')).not.toBeInTheDocument();
    expect(mockParseFile).not.toHaveBeenCalled();
  });

  test('accepts an empty VI2 file and lets the parser process it', async () => {
    const user = userEvent.setup();
    render(<MicroclimatAnalyzer />);

    await user.upload(
      screen.getByLabelText('Загрузить файлы VI2'),
      new File([], 'empty.vi2', { type: 'application/octet-stream' })
    );

    expect(await screen.findByText('empty.vi2')).toBeInTheDocument();
    expect(mockParseFile).toHaveBeenCalled();
  });

  test('shows parser errors without crashing', async () => {
    mockParseFile.mockRejectedValueOnce(new Error('Parse failed'));

    await renderWithFiles(['broken.vi2']);

    expect(await screen.findByText('Parse failed')).toBeInTheDocument();
    expect(screen.getByText('Ошибка обработки')).toBeInTheDocument();
  });
});

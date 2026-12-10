import { XLSParser } from '../xlsParser';

jest.mock('xlsx', () => ({
  read: jest.fn(),
  utils: {
    sheet_to_json: jest.fn()
  }
}));

const mockXLSX = jest.requireMock('xlsx') as {
  read: jest.Mock;
  utils: { sheet_to_json: jest.Mock };
};

const XLS_HEADER = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const LOGGER_HEADER = ['ID', 'Дата/время', 'Температура[°C]', 'Влажность[%]'];

function mockWorkbook(rows: unknown[][]): ArrayBuffer {
  const worksheet = {};
  mockXLSX.read.mockReturnValue({ SheetNames: ['Sheet1'], Sheets: { Sheet1: worksheet } });
  mockXLSX.utils.sheet_to_json.mockReturnValue(rows);
  return XLS_HEADER.slice().buffer;
}

describe('XLSParser', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('parses logger metadata and measurements from XLS rows', async () => {
    const buffer = mockWorkbook([
      ['Название прибора', 'DL-001'],
      ['Каналы измерения', '2'],
      LOGGER_HEADER,
      [1, '01.01.2023 00:00:00', '20,5', '60'],
      [2, '01.01.2023 01:00:00', '21', '58']
    ]);

    const result = await new XLSParser(buffer).parse('test.xls');

    expect(result.parsingStatus).toBe('completed');
    expect(result.recordCount).toBe(2);
    expect(result.deviceMetadata).toEqual({
      deviceType: 0,
      serialNumber: 'DL-001',
      deviceModel: 'Data Logger',
      firmwareVersion: 'Channels: 2'
    });
    expect(result.measurements[0]).toEqual({
      timestamp: new Date(2023, 0, 1, 0, 0, 0),
      temperature: 20.5,
      humidity: 60,
      isValid: true,
      validationErrors: undefined
    });
    expect(result.startDate).toEqual(new Date(2023, 0, 1, 0, 0, 0));
    expect(result.endDate).toEqual(new Date(2023, 0, 1, 1, 0, 0));
    expect(mockXLSX.read).toHaveBeenCalledWith(expect.any(Uint8Array), { type: 'array' });
    expect(mockXLSX.utils.sheet_to_json).toHaveBeenCalledWith(expect.anything(), {
      header: 1,
      defval: null,
      raw: false
    });
  });

  test('returns a parsing error for an empty sheet', async () => {
    const result = await new XLSParser(mockWorkbook([])).parse('empty.xls');

    expect(result.parsingStatus).toBe('error');
    expect(result.recordCount).toBe(0);
    expect(result.measurements).toEqual([]);
    expect(result.errorMessage).toBe('Файл не содержит данных для обработки. Убедитесь, что в файле есть данные в таблице.');
  });

  test('returns a parsing error when no measurement rows can be read', async () => {
    const result = await new XLSParser(mockWorkbook([
      LOGGER_HEADER,
      [1, 'invalid-date', '20.5', '60']
    ])).parse('invalid.xls');

    expect(result.parsingStatus).toBe('error');
    expect(result.recordCount).toBe(0);
    expect(result.errorMessage).toBe('Не удалось извлечь ни одной записи измерения из данных логгера');
  });

  test('marks values outside allowed ranges as invalid', async () => {
    const result = await new XLSParser(mockWorkbook([
      LOGGER_HEADER,
      [1, '01.01.2023 00:00:00', '120', '110']
    ])).parse('invalid-values.xls');

    expect(result.parsingStatus).toBe('completed');
    expect(result.measurements).toHaveLength(1);
    expect(result.measurements[0].isValid).toBe(false);
    expect(result.measurements[0].validationErrors).toEqual([
      'Температура вне допустимого диапазона: 120°C',
      'Влажность вне допустимого диапазона: 110%'
    ]);
  });

  test('skips empty rows and parses remaining measurements', async () => {
    const result = await new XLSParser(mockWorkbook([
      LOGGER_HEADER,
      [null, null, null, null],
      [2, '01.01.2023 01:00:00', '21', '58']
    ])).parse('filtered.xls');

    expect(result.parsingStatus).toBe('completed');
    expect(result.recordCount).toBe(1);
    expect(result.measurements[0].temperature).toBe(21);
  });
});

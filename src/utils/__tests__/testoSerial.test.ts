import * as fs from 'fs';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { decodeTestoArchive, parseTestoConfig } from '../testoSerial';
import { buildTestoCsv, buildTestoFileName } from '../testoService';

const DIAGNOSTICS_PATH = path.join(
  process.cwd(),
  'Testo/testo-diagnostics-2026-12-10T08-01-56-442Z.txt'
);

function readDiagnostics(): { config: Uint8Array; dump: Uint8Array } {
  const text = fs.readFileSync(DIAGNOSTICS_PATH, 'utf8');
  const lines = text.split(/\r?\n/);
  const configHeader = lines.findIndex(line => line.startsWith('Блок программы измерений'));
  const dumpMatch = text.match(/Полный дамп памяти \(\d+ байт\), hex:\r?\n([0-9a-f\s]+)$/);

  if (configHeader < 0 || !dumpMatch) {
    throw new Error('Диагностический файл Testo не содержит блок программы или дамп памяти');
  }

  const parseHex = (hex: string) => Uint8Array.from(hex.trim().split(/\s+/).map(byte => parseInt(byte, 16)));
  return {
    config: parseHex(lines[configHeader + 1]),
    dump: parseHex(dumpMatch[1])
  };
}

function crc8(data: Uint8Array): number {
  let crc = 0xa5;
  for (const byte of data) crc ^= byte;
  return crc & 0xff;
}

function recordOffset(index: number): number {
  return 6 + Math.floor(index / 8) * 38 + 5 + (index % 8) * 4;
}

function writeRecordWord(dump: Uint8Array, index: number, channelOffset: number, value: number): void {
  const offset = recordOffset(index) + channelOffset;
  dump[offset] = (value >> 8) & 0xff;
  dump[offset + 1] = value & 0xff;
}

function buildPartialDump(nativeRows: Array<{ temperature: number; humidity: number }>): Uint8Array {
  const dump = new Uint8Array(38014);
  dump.set([0xab, 0x01, 0x09, 0x00, 0x00], 0);
  dump[5] = crc8(dump.subarray(0, 5));

  for (let i = 0; i < 1000; i++) {
    const address = 0x0200 + i * 32;
    dump.set([0xab, 0x32, address >> 8, address & 0xff, 0x20], 6 + i * 38);
  }
  for (let i = 0; i < 8000; i++) {
    writeRecordWord(dump, i, 0, 0xffff);
    writeRecordWord(dump, i, 2, 0);
  }
  nativeRows.forEach((row, index) => {
    writeRecordWord(dump, index, 0, Math.round(row.temperature * 10));
    writeRecordWord(dump, index, 2, Math.round(row.humidity * 10));
  });
  writeRecordWord(dump, nativeRows.length, 0, 0x8010);

  for (let i = 0; i < 1000; i++) {
    const blockStart = 6 + i * 38;
    dump[blockStart + 37] = crc8(dump.subarray(blockStart, blockStart + 37));
  }

  const tailStart = dump.length - 8;
  dump.set([0xab, 0x32, 0x7f, 0x00, 0x02, 0x80, 0x10], tailStart);
  dump[dump.length - 1] = crc8(dump.subarray(tailStart, dump.length - 1));
  return dump;
}

function readNative238(): Array<{ temperature: number; humidity: number }> {
  const workbook = XLSX.read(fs.readFileSync(path.join(process.cwd(), 'Testo/238.xls')), { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], {
    header: 1,
    raw: false,
    defval: null
  }) as any[][];
  return rows
    .filter(row => /^\d+$/.test(String(row[0])) && row[1] && row[2] != null)
    .map(row => ({
      temperature: Number(String(row[2]).replace(',', '.')),
      humidity: Number(String(row[3]).replace(',', '.'))
    }));
}

describe('Testo 174 archive timestamps', () => {
  it('читает задержку старта и вычисляет даты всех записей из дампа логгера', () => {
    const { config: rawConfig, dump } = readDiagnostics();
    const config = parseTestoConfig(rawConfig);

    expect(config.delayStartTime).toBe(1414);
    expect(config.intervalMin).toBe(1);
    expect(config.nrOfReadings).toBe(16000);
    expect([
      config.startYear,
      config.startMonth,
      config.startDay,
      config.startHour,
      config.startMinute
    ]).toEqual([2026, 11, 3, 11, 26]);

    const measurements = decodeTestoArchive(dump, config, true);
    const firstTimestamp = Date.UTC(2026, 10, 3, 11, 26) + 1414 * 60000;

    expect(firstTimestamp).toBe(Date.UTC(2026, 10, 4, 11, 0));
    expect(measurements).toHaveLength(8000);
    expect(measurements[0]).toEqual({
      time: '2026-11-04T14:00:00',
      temperature: 16.5,
      humidity: 41.5
    });

    const wrongTimestampIndex = measurements.findIndex((measurement, index) =>
      new Date(measurement.time).getTime() !== firstTimestamp + index * 60000
    );
    expect(wrongTimestampIndex).toBe(-1);

    expect(measurements[measurements.length - 1]).toEqual({
      time: '2026-11-10T03:19:00',
      temperature: 23.4,
      humidity: 32.6
    });

    const result = {
      device: {
        model: 'Testo 174H',
        name: 'DL-239',
        serial: '116660485',
        firmware: '24',
        status: 3,
        periodSeconds: 60,
        channels: 2
      },
      measurements
    };
    const firstTime = new Date(measurements[0].time);
    expect(buildTestoFileName(result.device.model, result.device.serial, firstTime)).toBe(
      'Testo_Testo174H_116660485_261104_1400_S01.csv'
    );
    expect(buildTestoCsv(result).split('\r\n')[7]).toBe('14:00:00 04.11.2026;16.50;41.50');
  });
});


describe('Testo 174 archive end marker', () => {
  it('останавливает выгрузку перед 0x8010 и воспроизводит все 74 записи родного 238.xls', () => {
    const nativeRows = readNative238();
    expect(nativeRows).toHaveLength(74);

    const rawConfig = new Uint8Array(27);
    rawConfig[0] = 4;
    rawConfig[3] = 1;
    rawConfig[4] = 0x3e;
    rawConfig[5] = 0x80;
    rawConfig[9] = 0x07;
    rawConfig[10] = 0xea;
    rawConfig[11] = 12;
    rawConfig[12] = 10;
    rawConfig[13] = 13;
    const config = parseTestoConfig(rawConfig);
    const measurements = decodeTestoArchive(buildPartialDump(nativeRows), config, true);

    expect(measurements).toHaveLength(74);
    expect(measurements[0]).toEqual({
      time: '2026-12-10T16:00:00',
      temperature: 24.5,
      humidity: 30.8
    });
    expect(measurements[measurements.length - 1]).toEqual({
      time: '2026-12-10T17:13:00',
      temperature: 24.8,
      humidity: 31.4
    });
    expect(measurements.map(({ temperature, humidity }) => ({ temperature, humidity }))).toEqual(nativeRows);

    const result = {
      device: {
        model: 'Testo 174H',
        name: 'DL-238',
        serial: '1307973893',
        firmware: '24',
        status: 3,
        periodSeconds: 60,
        channels: 2
      },
      measurements
    };
    const csv = buildTestoCsv(result);
    const csvLines = csv.split('\r\n');
    expect(csvLines).toHaveLength(81);
    expect(csvLines[8]).toBe('16:01:00 10.12.2026;24.40;29.10');
    expect(csv).not.toContain('-3275.20');
    expect(csv).not.toContain('-0.10;0.00');
    expect(buildTestoFileName(result.device.model, result.device.serial, new Date(measurements[0].time))).toBe(
      'Testo_Testo174H_1307973893_261210_1600_S01.csv'
    );
  });
});

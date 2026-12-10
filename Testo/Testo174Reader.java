import com.sun.jna.Library;
import com.sun.jna.Memory;
import com.sun.jna.Native;
import com.sun.jna.Pointer;
import com.sun.jna.ptr.IntByReference;
import com.sun.jna.win32.StdCallLibrary;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * Чтение логгера testo 174T / 174H через FTDI D2XX (ftd2xx.dll).
 *
 * Протокол восстановлен из t174dev2009.dll (testo ComSoft Basic 5.0)
 * и проверен на реальном приборе testo 174H.
 *
 * Устройство: USB VID 0x128D, PID 0x0013, драйвер FTDI (FTDIBUS).
 * Порт: 57600 бод, 8 бит, без чётности, 2 стоп-бита.
 *
 * Кадр запроса : [0xF0] затем [0xAB, b1, b2, b3, b4, CRC]
 * CRC          : 0xA5 XOR все предыдущие байты кадра (без самого CRC)
 * Ответ        : эхо-заголовок + данные + CRC;
 *                если resp[1] == req[1] + 0x80 — прибор вернул ошибку (NAK)
 *
 * Зависимость: JNA (com.sun.jna), та же что и у hid4java.
 */
public class Testo174Reader implements AutoCloseable {

    // ---------------- JNA: ftd2xx.dll ----------------

    public interface Ftd2xx extends StdCallLibrary {
        Ftd2xx INSTANCE = Native.load("ftd2xx", Ftd2xx.class);

        int FT_ListDevices(Pointer arg1, byte[] arg2, int flags);
        int FT_OpenEx(String serial, int flags, PointerByReferenceHandle handle);
        int FT_SetBaudRate(Pointer handle, int baudRate);
        int FT_SetDataCharacteristics(Pointer handle, byte wordLen, byte stopBits, byte parity);
        int FT_SetTimeouts(Pointer handle, int readTimeout, int writeTimeout);
        int FT_SetLatencyTimer(Pointer handle, byte latency);
        int FT_Purge(Pointer handle, int mask);
        int FT_Write(Pointer handle, byte[] buffer, int size, IntByReference written);
        int FT_Read(Pointer handle, Pointer buffer, int size, IntByReference read);
        int FT_Close(Pointer handle);
    }

    // JNA не имеет PointerByReference из коробки для handle-out — маленький адаптер:
    public static class PointerByReferenceHandle extends com.sun.jna.ptr.ByReference {
        public PointerByReferenceHandle() { super(Native.POINTER_SIZE); }
        public Pointer getValue() { return getPointer().getPointer(0); }
    }

    private static final int FT_OPEN_BY_SERIAL_NUMBER = 1;
    private static final int FT_LIST_BY_INDEX = 0x40000000;
    private static final int FT_PURGE_RXTX = 3;

    // ---------------- команды протокола ----------------

    private static final int CMD_STOP = 0x01;
    private static final int CMD_TEMPERATURE = 0x07;
    private static final int CMD_HUMIDITY = 0x08;
    private static final int CMD_ALL_DATA = 0x09;
    private static final int CMD_BATT_LIFE = 0x0A;
    private static final int CMD_MODE = 0x0B;
    private static final int CMD_VER_FW = 0x0C;

    public static final String[] MODES = {"WAIT", "RECORD", "END", "THERMOMETER", "RESET", "LOW_BATTERY"};

    // карта памяти: {команда чтения, адрес, длина}
    private static final int[] MEM_INFO = {0x30, 0x0002, 11};    // дата производства, серийный номер
    private static final int[] MEM_CONFIG = {0x31, 0x0042, 27};  // программа измерений
    private static final int[] MEM_COMMENT = {0x33, 0x0100, 256}; // комментарий пользователя

    private Pointer handle;

    // ---------------- подключение ----------------

    /** Список серийных номеров FTDI всех подключённых testo 174. */
    public static List<String> listSerials() {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < 16; i++) {
            byte[] buf = new byte[64];
            int st = Ftd2xx.INSTANCE.FT_ListDevices(Pointer.createConstant(i), buf,
                    FT_LIST_BY_INDEX | FT_OPEN_BY_SERIAL_NUMBER);
            if (st != 0 || buf[0] == 0) break;
            out.add(Native.toString(buf));
        }
        return out;
    }

    public void open(String serial) {
        PointerByReferenceHandle h = new PointerByReferenceHandle();
        check(Ftd2xx.INSTANCE.FT_OpenEx(serial, FT_OPEN_BY_SERIAL_NUMBER, h), "FT_OpenEx");
        handle = h.getValue();
        check(Ftd2xx.INSTANCE.FT_SetBaudRate(handle, 57600), "SetBaudRate");
        check(Ftd2xx.INSTANCE.FT_SetDataCharacteristics(handle, (byte) 8, (byte) 2, (byte) 0),
                "SetDataCharacteristics"); // 8 бит, 2 стоп-бита, без чётности
        check(Ftd2xx.INSTANCE.FT_SetTimeouts(handle, 1000, 1000), "SetTimeouts");
        Ftd2xx.INSTANCE.FT_SetLatencyTimer(handle, (byte) 2); // необязательно
        // первая команда после подключения часто отвечает таймаутом (пробуждение) — пробуем снова
        for (int i = 0; i < 5; i++) {
            try { getFirmware(); return; }
            catch (RuntimeException e) { sleep(100); }
        }
        throw new Testo174Exception("прибор не отвечает после подключения");
    }

    public void openFirst() {
        List<String> serials = listSerials();
        if (serials.isEmpty()) throw new Testo174Exception("testo 174 не найден");
        open(serials.get(0));
    }

    @Override
    public void close() {
        if (handle != null) {
            Ftd2xx.INSTANCE.FT_Close(handle);
            handle = null;
        }
    }

    // ---------------- низкий уровень ----------------

    private static void check(int status, String what) {
        if (status != 0) throw new Testo174Exception(what + ": FT error " + status);
    }

    private static int crc(byte[] data, int len) {
        int c = 0xA5;
        for (int i = 0; i < len; i++) c ^= data[i] & 0xFF;
        return c & 0xFF;
    }

    private void write(byte[] data) {
        IntByReference n = new IntByReference();
        check(Ftd2xx.INSTANCE.FT_Write(handle, data, data.length, n), "FT_Write");
        if (n.getValue() != data.length) throw new Testo174Exception("короткая запись");
    }

    private byte[] read(int size, int timeoutMs) {
        Memory buf = new Memory(size);
        int got = 0;
        long deadline = System.currentTimeMillis() + timeoutMs;
        IntByReference n = new IntByReference();
        while (got < size && System.currentTimeMillis() < deadline) {
            check(Ftd2xx.INSTANCE.FT_Read(handle, buf.share(got), size - got, n), "FT_Read");
            got += n.getValue();
            if (n.getValue() == 0) sleep(3);
        }
        byte[] out = new byte[got];
        buf.read(0, out, 0, got);
        return out;
    }

    /** Запрос [F0] + [AB b1 b2 b3 b4 crc], ответ respLen байт с проверкой CRC и NAK. */
    private byte[] transact(int b1, int b2, int b3, int b4, int respLen, int timeoutMs) {
        byte[] frame = {(byte) 0xAB, (byte) b1, (byte) b2, (byte) b3, (byte) b4, 0};
        frame[5] = (byte) crc(frame, 5);
        check(Ftd2xx.INSTANCE.FT_Purge(handle, FT_PURGE_RXTX), "FT_Purge");
        write(new byte[]{(byte) 0xF0});
        write(frame);
        byte[] resp = read(respLen, timeoutMs);
        if (resp.length < respLen)
            throw new Testo174Exception("таймаут: " + resp.length + "/" + respLen + " байт");
        if ((resp[1] & 0xFF) == ((b1 + 0x80) & 0xFF))
            throw new Testo174Exception(String.format("прибор вернул NAK на команду %02X", b2));
        if (crc(resp, respLen - 1) != (resp[respLen - 1] & 0xFF))
            throw new Testo174Exception("ошибка CRC в ответе");
        return resp;
    }

    private byte[] command(int cmd) {
        return transact(0x01, cmd, 0, 0, 6, 1000);
    }

    /** Чтение памяти прибора кусками по 32 байта. */
    private byte[] readMem(int cmd, int addr, int length) {
        byte[] out = new byte[length];
        for (int off = 0; off < length; off += 32) {
            int chunk = Math.min(32, length - off);
            int a = addr + off;
            byte[] resp = transact(cmd, (a >> 8) & 0xFF, a & 0xFF, chunk, 6 + chunk, 1500);
            System.arraycopy(resp, 5, out, off, chunk);
        }
        return out;
    }

    // ---------------- информация о приборе ----------------

    /** Версия прошивки (байт). */
    public int getFirmware() {
        return command(CMD_VER_FW)[4] & 0xFF;
    }

    /** Режим: 0 WAIT, 1 RECORD, 2 END, 3 THERMOMETER, 4 RESET, 5 LOW_BATTERY. */
    public int getMode() {
        return command(CMD_MODE)[4] & 0xFF;
    }

    public String getModeName() {
        int m = getMode();
        return m < MODES.length ? MODES[m] : "UNKNOWN";
    }

    /** Заряд батареи, %. */
    public int getBattery() {
        byte[] r = command(CMD_BATT_LIFE);
        return ((r[3] & 0xFF) << 8) | (r[4] & 0xFF);
    }

    /** Текущая температура, °C (режим термометра). */
    public double getTemperature() {
        byte[] r = command(CMD_TEMPERATURE);
        return be16s(r, 3) * 0.1;
    }

    /** Текущая влажность, %RH (режим термометра). */
    public double getHumidity() {
        byte[] r = command(CMD_HUMIDITY);
        return be16s(r, 3) * 0.1;
    }

    /** Серийный номер прибора (напр. 85586909). */
    public long getDeviceSerial() {
        byte[] info = readMem(MEM_INFO[0], MEM_INFO[1], MEM_INFO[2]);
        // байты 4..7 в обратном порядке
        return ((long) (info[7] & 0xFF) << 24) | ((info[6] & 0xFF) << 16)
                | ((info[5] & 0xFF) << 8) | (info[4] & 0xFF);
    }

    /** Дата производства. */
    public LocalDate getProductionDate() {
        byte[] info = readMem(MEM_INFO[0], MEM_INFO[1], MEM_INFO[2]);
        return LocalDate.of(((info[0] & 0xFF) << 8) | (info[1] & 0xFF), info[2] & 0xFF, info[3] & 0xFF);
    }

    // ---- блок комментария 0x100: строки вида [2 байта-префикс][строка][00 00][заполнитель 0xCC] ----

    private static String parseField(byte[] raw, int off, int size, boolean utf16) {
        int start = off + 2; // префикс 00 00
        int end = off + size;
        if (utf16) {
            for (int i = start; i + 1 < end; i += 2) {
                if (raw[i] == 0 && raw[i + 1] == 0) { end = i; break; }
            }
            return new String(raw, start, end - start, java.nio.charset.StandardCharsets.UTF_16LE)
                    .replace("\uCCCC", "").trim();
        }
        int e = end;
        for (int i = start; i < e; i++) {
            if (raw[i] == 0) { e = i; break; }
        }
        return new String(raw, start, e - start, java.nio.charset.StandardCharsets.ISO_8859_1).trim();
    }

    /** Тип прибора, напр. "sto 174-2010" (первые 2 символа съедены префиксом поля). */
    public String getDeviceType() {
        return parseField(readMem(MEM_COMMENT[0], MEM_COMMENT[1], MEM_COMMENT[2]), 0x00, 16, false);
    }

    /** Название прибора (задаётся в ComSoft), напр. "DL-237". */
    public String getDeviceName() {
        return parseField(readMem(MEM_COMMENT[0], MEM_COMMENT[1], MEM_COMMENT[2]), 0x10, 16, true);
    }

    /** Имена каналов, напр. ["температура", "влажность"]. */
    public String[] getChannelNames() {
        byte[] raw = readMem(MEM_COMMENT[0], MEM_COMMENT[1], MEM_COMMENT[2]);
        return new String[]{parseField(raw, 0x30, 32, true), parseField(raw, 0x50, 32, true)};
    }

    // ---------------- программа измерений ----------------

    public static class Config {
        public int startCondition;      // 1=кнопка, 2=от ПК, 4=по времени, 8=по триггеру
        public int intervalMin;         // цикл записи, минуты (1..1440)
        public int nrOfReadings;        // число значений (1..16000)
        public int delayStartTime;      // задержка фактического старта, минуты
        public LocalDateTime startTime; // запрограммированное время старта, UTC
        public double tempHi, tempLo;   // верхний/нижний пределы температуры, °C
        public double humHi, humLo;     // пределы влажности, %RH
    }

    public Config getConfig() {
        byte[] c = readMem(MEM_CONFIG[0], MEM_CONFIG[1], MEM_CONFIG[2]);
        Config cfg = new Config();
        cfg.startCondition = c[0] & 0xFF;
        cfg.intervalMin = ((c[2] & 0xFF) << 8) | (c[3] & 0xFF);
        cfg.nrOfReadings = ((c[4] & 0xFF) << 8) | (c[5] & 0xFF);
        cfg.delayStartTime = ((c[6] & 0xFF) << 16) | ((c[7] & 0xFF) << 8) | (c[8] & 0xFF);
        cfg.startTime = LocalDateTime.of(((c[9] & 0xFF) << 8) | (c[10] & 0xFF),
                c[11] & 0xFF, c[12] & 0xFF, c[13] & 0xFF, c[14] & 0xFF);
        cfg.tempHi = be16s(c, 19) * 0.1;
        cfg.tempLo = be16s(c, 21) * 0.1;
        cfg.humHi = be16s(c, 23) * 0.1;
        cfg.humLo = be16s(c, 25) * 0.1;
        return cfg;
    }

    // ---------------- архив измерений ----------------

    public static class Reading {
        public final LocalDateTime timestamp;
        public final double temperature; // °C
        public final double humidity;    // %RH
        public Reading(LocalDateTime ts, double t, double h) {
            timestamp = ts; temperature = t; humidity = h;
        }
        @Override public String toString() {
            return String.format("%s  %.1f °C  %.1f %%RH", timestamp, temperature, humidity);
        }
    }

    /**
     * Считывает всю память измерений: 8000 пар (T, RH).
     * Первая дата вычисляется из программы логгера: startTime (UTC) + delayStartTime,
     * затем переводится в локальное время. Дата записи i = первая дата + i * intervalMin.
     * Возвращает до 8000 записей. Чтение прекращается перед маркером конца архива
     * 0x8000/0x8010 в слове температуры; остаток незаполненной памяти не возвращается.
     */
    public List<Reading> readAllData(Config cfg) {
        check(Ftd2xx.INSTANCE.FT_Purge(handle, FT_PURGE_RXTX), "FT_Purge");
        write(new byte[]{(byte) 0xF0});
        byte[] frame = {(byte) 0xAB, 0x01, CMD_ALL_DATA, 0, 0, 0};
        frame[5] = (byte) crc(frame, 5);
        write(frame);

        int total = 6 + 1000 * 38 + 8;
        byte[] resp = read(total, 20000);
        if (resp.length != total)
            throw new Testo174Exception("all_data: " + resp.length + "/" + total + " байт");
        if (crc(resp, 5) != (resp[5] & 0xFF))
            throw new Testo174Exception("all_data: CRC заголовка");

        List<Reading> out = new ArrayList<>(8000);
        ZonedDateTime ts = cfg.startTime.plusMinutes(cfg.delayStartTime)
                .atZone(ZoneOffset.UTC)
                .withZoneSameInstant(ZoneId.systemDefault());
        for (int i = 0; i < 1000; i++) {
            int base = 6 + i * 38;
            byte[] blk = new byte[38];
            System.arraycopy(resp, base, blk, 0, 38);
            if (crc(blk, 37) != (blk[37] & 0xFF))
                throw new Testo174Exception("all_data: CRC блока " + i);
            for (int j = 0; j < 32; j += 4) {
                int rawTemperature = ((blk[5 + j] & 0xFF) << 8) | (blk[5 + j + 1] & 0xFF);
                if (rawTemperature == 0x8000 || rawTemperature == 0x8010) {
                    return out;
                }
                double t = ((short) rawTemperature) * 0.1;
                double h = be16s(blk, 5 + j + 2) * 0.1;
                out.add(new Reading(ts.toLocalDateTime(), t, h));
                ts = ts.plusMinutes(cfg.intervalMin);
            }
        }
        // хвост: resp[total-3..total-2] — указатель записи (напр. 0x8010)
        return out;
    }

    // ---------------- утилиты ----------------

    private static int be16s(byte[] b, int off) { // big-endian signed
        return (short) (((b[off] & 0xFF) << 8) | (b[off + 1] & 0xFF));
    }

    private static void sleep(int ms) {
        try { Thread.sleep(ms); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
    }

    public static class Testo174Exception extends RuntimeException {
        public Testo174Exception(String msg) { super(msg); }
    }

    // ---------------- пример ----------------

    public static void main(String[] args) throws Exception {
        System.out.println("FTDI serials: " + listSerials());
        try (Testo174Reader dev = new Testo174Reader()) {
            dev.openFirst();
            System.out.println("Серийный номер : " + dev.getDeviceSerial());
            System.out.println("Название       : " + dev.getDeviceName());
            System.out.println("Тип прибора    : " + dev.getDeviceType());
            System.out.println("Каналы         : " + String.join(", ", dev.getChannelNames()));
            System.out.println("Дата выпуска   : " + dev.getProductionDate());
            System.out.println("Прошивка       : " + dev.getFirmware());
            System.out.println("Режим          : " + dev.getModeName());
            System.out.println("Батарея        : " + dev.getBattery() + " %");
            System.out.printf("Сейчас         : %.1f °C, %.1f %%RH%n", dev.getTemperature(), dev.getHumidity());
            Config cfg = dev.getConfig();
            System.out.printf("Старт программы: %s UTC, задержка %d мин, цикл %d мин%n",
                    cfg.startTime, cfg.delayStartTime, cfg.intervalMin);
            List<Reading> data = dev.readAllData(cfg);
            System.out.println("Записей        : " + data.size());
            System.out.println("Первая         : " + data.get(0));
            System.out.println("Последняя      : " + data.get(data.size() - 1));
        }
    }
}

import org.hid4java.HidDevice;
import org.hid4java.HidManager;
import org.hid4java.HidServices;

import java.io.Closeable;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;

/**
 * Чтение логгеров EClerk-M (НПК «Рэлсиб») по USB HID.
 *
 * Протокол восстановлен из ПО «EClerk 2.0» и проверен на EClerk-M-RHT.
 * Зависимость: org.hid4java:hid4java:0.8.0 (Maven Central).
 *
 * Пример:
 *   try (EClerkReader ec = new EClerkReader()) {
 *       EClerkReader.DeviceInfo info = ec.deviceInfo();
 *       List<EClerkReader.Measurement> data = ec.readArchive();
 *   }
 */
public class EClerkReader implements Closeable {

    // ------------------------------------------------------------------ HID
    public static final int VID = 0x04D8;          // Microchip (стек Рэлсиб)
    public static final int[] PIDS = {0x003F, 0x0204};
    private static final int REPORT_LEN = 65;      // 1 байт reportID + 64
    private static final int CHUNK = 56;           // макс. байт данных за запрос
    private static final long FLASH_SIZE = 0x100000; // 1 МБ кольцевой буфер

    // ------------------------------------------------------------- Команды
    public static final byte CHECK_CONNECTION  = 0x00;
    public static final byte TIME_GET          = 0x04;
    public static final byte TIME_SET          = 0x05;
    public static final byte LET_MEASURE_ONCE  = 0x06;
    public static final byte RESET_DEVICE      = 0x08;
    public static final byte GET_MEASURE_LAST  = 0x09;
    public static final byte SET_STATUS        = 0x0A;
    public static final byte GET_STATUS        = 0x0B;
    public static final byte GET_ADC           = 0x0C;
    public static final byte GET_VCC           = 0x0D;
    public static final byte SET_MODE          = 0x0E;
    public static final byte GET_MODE          = 0x0F;
    public static final byte GET_VLD           = 0x10;
    public static final byte GET_DEVICE_TYPE   = 0x11;
    public static final byte GET_FIRMWARE      = 0x12;
    public static final byte GET_SERIAL_NUMBER = 0x13;
    public static final byte GET_MEM_ID        = 0x14;
    public static final byte GET_CONFIG        = 0x15;
    public static final byte WRT_CONFIG        = 0x16;
    public static final byte GET_ADJUST        = 0x17;
    public static final byte WRT_ADJUST        = 0x18;
    public static final byte GET_MFT           = 0x19;
    public static final byte SET_MFT           = 0x1A;
    public static final byte GET_DATA          = 0x1B;
    public static final byte SET_DATA          = 0x1C;
    public static final byte RESET_DATA        = 0x1D;
    public static final byte GET_ADJUST_EXT    = 0x20;

    /** В Windows в запросах с параметрами после кода команды стоит байт 0x00. */
    private static final boolean PAD0 =
            System.getProperty("os.name", "").toLowerCase().startsWith("win");

    private final HidDevice dev;

    // ---------------------------------------------------------- Подключение

    /** Открыть первый найденный прибор EClerk-M. */
    public EClerkReader() {
        HidServices services = HidManager.getHidServices();
        HidDevice found = null;
        for (HidDevice d : services.getAttachedHidDevices()) {
            if (d.getVendorId() == VID && isSupportedPid(d.getProductId())) {
                found = d;
                break;
            }
        }
        if (found == null)
            throw new EClerkException("Прибор EClerk не найден (VID "
                    + hex(VID) + ", PID 0x003F/0x0204)");
        if (!found.open())
            throw new EClerkException("Не удалось открыть HID-устройство");
        this.dev = found;
    }

    private static boolean isSupportedPid(int pid) {
        for (int p : PIDS) if (p == pid) return true;
        return false;
    }

    @Override
    public void close() {
        if (dev != null && !dev.isClosed()) dev.close();
    }

    // --------------------------------------------------- Низкоуровневый обмен

    /**
     * Запрос-ответ. Возвращает нормализованный ответ [cmd, 0x40, N, данные…].
     * Ответы с чужим кодом команды пропускаются (до {@code attempts} раз).
     */
    public byte[] request(byte cmd, byte... args) {
        // Формируем полезную часть: [cmd] + ([0x00] на Windows) + args
        byte[] frame = new byte[1 + (args.length > 0 && PAD0 ? 1 : 0) + args.length];
        frame[0] = cmd;
        int p = 1;
        if (args.length > 0 && PAD0) frame[p++] = 0;
        System.arraycopy(args, 0, frame, p, args.length);

        // hid4java добавляет report ID (= коду команды) первым байтом
        int written = dev.write(frame, frame.length, cmd);
        if (written < 0)
            throw new EClerkException("hid_write failed, cmd " + hex(cmd)
                    + ": " + dev.getLastErrorMessage());

        int attempts = (cmd == RESET_DATA) ? 300 : 25;
        byte[] buf = new byte[REPORT_LEN];
        for (int i = 0; i < attempts; i++) {
            int n = dev.read(buf, 100);
            if (n <= 0) continue;
            byte[] r = java.util.Arrays.copyOf(buf, n);
            if (r.length > 0 && r[0] == cmd) return r;            // [cmd, …]
            if (r.length > 1 && r[0] == 0 && r[1] == cmd)         // [0, cmd, …]
                return java.util.Arrays.copyOfRange(r, 1, r.length);
        }
        throw new EClerkException("Нет ответа на команду " + hex(cmd));
    }

    /** Блочное чтение (GET_MFT / GET_CONFIG): кусками до CHUNK байт. */
    private byte[] readBlock(byte cmd, int offset, int total) {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        while (out.size() < total) {
            int off = offset + out.size();
            int n = Math.min(CHUNK, total - out.size());
            byte[] r = request(cmd, (byte) (off & 0xFF), (byte) n);
            int cnt = r[2] & 0xFF;
            if (cnt < 1 || cnt > n || r.length < 3 + cnt)
                throw new EClerkException("cmd " + hex(cmd) + " @" + off
                        + ": ожидалось " + n + " байт, пришло " + cnt);
            out.write(r, 3, cnt);
        }
        return out.toByteArray();
    }

    // ------------------------------------------------------------ Идентификация

    /** Тип прибора, флаги, сенсор. */
    public DeviceType deviceType() {
        byte[] r = request(GET_DEVICE_TYPE);
        return new DeviceType(r[2] & 0xFF, r[3] & 0xFF,
                (r[3] & 0x08) != 0 ? (r[4] & 0xFF) | ((r[5] & 0xFF) << 8) : 0);
    }

    /**
     * Серийный номер. Прибор возвращает его как ASCII-представление шестнадцатеричного
     * значения из байтов 2, 4, 6, 8 ответа (например "89FB" = 35323).
     */
    public String serialNumber() {
        byte[] r = request(GET_SERIAL_NUMBER);
        String raw = new String(new byte[]{r[2], r[4], r[6], r[8]},
                java.nio.charset.StandardCharsets.US_ASCII).trim();
        if (raw.matches("[0-9A-Fa-f]{4}")) {
            return String.valueOf(Integer.parseInt(raw, 16));
        }
        return raw;
    }

    /** Версия прошивки (4 байта ASCII, например «019»). */
    public String firmwareVersion() {
        byte[] r = request(GET_FIRMWARE);
        int end = 2;
        while (end < 6 && r[end] != 0) end++;
        return new String(r, 2, end - 2,
                java.nio.charset.StandardCharsets.US_ASCII);
    }

    /** Статус: 0=OFF, 1=ON (запись), 2=WAIT (ожидание), 3=ERROR. */
    public int status() {
        return request(GET_STATUS)[2] & 0xFF;
    }

    /** Блок конфигурации прибора. */
    public Config config() {
        int size = readBlock(GET_CONFIG, 0, 1)[0] & 0xFF;  // 1-й байт — длина
        byte[] b = readBlock(GET_CONFIG, 0, size);
        ByteBuffer bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN);
        Config c = new Config();
        c.size = bb.get() & 0xFF;                    // 0
        c.timeRecordStart = u32(bb);                 // 1
        c.periodSeconds = bb.getShort() & 0xFFFF;    // 5
        c.timeCycleStart = u32(bb);                  // 7
        c.timeRecStop = u32(bb);                     // 11
        c.dateManufactured = u32(bb);                // 15
        c.timeBatteryDeath = u32(bb);                // 19
        c.recordType = bb.get() & 0xFF;              // 23
        c.startType = bb.get() & 0xFF;               // 24
        byte[] name = new byte[20];                  // 25..44
        bb.get(name);
        c.name = new String(name, java.nio.charset.Charset.forName("cp1251"))
                .split("\0")[0];
        c.rtccCalib = bb.get() & 0xFF;               // 45
        c.vref = bb.getShort() & 0xFFFF;             // 46
        c.channelMask = bb.get() & 0xFF;             // 48
        return c;
    }

    /** Сводка: тип прибора, имя устройства, серийный номер. */
    public DeviceInfo deviceInfo() {
        DeviceType t = deviceType();
        Config cfg = config();
        DeviceInfo i = new DeviceInfo();
        i.type = t;
        i.name = cfg.name;
        i.serial = serialNumber();
        i.firmware = firmwareVersion();
        i.status = status();
        i.periodSeconds = cfg.periodSeconds;
        return i;
    }

    // ----------------------------------------------------------- Архив (MFT)

    /** Каталог сессий записи. */
    public List<Session> sessions(int periodSeconds, int channels) {
        byte[] head = readBlock(GET_MFT, 0, 2);
        int total = head[0] & 0xFF;                  // полный размер MFT
        byte[] raw = total > 2 ? readBlock(GET_MFT, 0, total) : head;
        int count = raw[1] & 0xFF;
        List<Session> out = new ArrayList<>();
        ByteBuffer bb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN);
        bb.position(2);
        for (int i = 0; i < count && bb.remaining() >= 12; i++) {
            long begin = bb.getInt();
            long end = bb.getInt();
            long start = bb.getInt() & 0xFFFFFFFFL;
            Session s = new Session(begin, end, start, periodSeconds, channels);
            if (s.measures > 0) out.add(s);
        }
        return out;
    }

    /** Прочитать измерения одной сессии. */
    public List<Measurement> readSession(Session s, int sensorIdx) {
        java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
        for (long[] range : s.ranges) {
            long addr = range[0], end = range[1];
            while (addr < end) {
                int n = (int) Math.min(CHUNK, end - addr);
                byte[] a = ByteBuffer.allocate(5).order(ByteOrder.LITTLE_ENDIAN)
                        .putInt((int) addr).put((byte) n).array();
                byte[] r = request(GET_DATA, a);
                int cnt = r[2] & 0xFF;
                if (cnt != n)
                    throw new EClerkException("GET_DATA @" + addr
                            + ": ожидалось " + n + ", пришло " + cnt);
                buf.write(r, 3, cnt);
                addr += n;
            }
        }
        byte[] raw = buf.toByteArray();
        ByteBuffer bb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN);
        List<Measurement> out = new ArrayList<>(s.measures);
        for (int i = 0; i < s.measures; i++) {
            int tRaw = bb.getShort() & 0xFFFF;
            int rhRaw = s.channels > 1 ? bb.getShort() & 0xFFFF : 0;
            double[] v = decodeRht(tRaw, rhRaw, sensorIdx);
            out.add(new Measurement(s.timeOf(i), v[0], v[1]));
        }
        return out;
    }

    /** Прочитать весь архив (все сессии подряд). */
    public List<Measurement> readArchive() {
        DeviceType t = deviceType();
        Config cfg = config();
        List<Measurement> out = new ArrayList<>();
        for (Session s : sessions(cfg.periodSeconds, t.channels))
            out.addAll(readSession(s, t.sensorIndex));
        return out;
    }

    // ----------------------------------------------------- Online-измерение

    /** Выполнить одно измерение и прочитать результат. */
    public Measurement measureOnce(int sensorIdx) {
        request(LET_MEASURE_ONCE);
        try {
            Thread.sleep(500);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        byte[] r = request(GET_MEASURE_LAST);
        ByteBuffer bb = ByteBuffer.wrap(r).order(ByteOrder.LITTLE_ENDIAN);
        int tRaw = bb.getShort(2) & 0xFFFF;
        int rhRaw = bb.getShort(4) & 0xFFFF;
        long devTime = bb.getInt(6) & 0xFFFFFFFFL;
        double[] v = decodeRht(tRaw, rhRaw, sensorIdx);
        return new Measurement(wallTime(devTime), v[0], v[1]);
    }

    // --------------------------------------------------------- Декодирование

    /**
     * raw u16 → (T °C, RH %).
     * sensorIdx: 6 = SHT21/Si7021/HTU21; остальные — SHT10/SHT11/SHT15.
     */
    public static double[] decodeRht(int tRaw, int rhRaw, int sensorIdx) {
        double t, rh;
        if (sensorIdx == 6) {                       // SHT21 / Si7021 / HTU21
            t = 175.72 * tRaw / 65536.0 - 46.85;
            rh = 125.0 * rhRaw / 65536.0 - 6.0;
        } else {                                    // SHT10 / SHT11 / SHT15
            t = -40.1 + 0.01 * tRaw;
            rh = -2.0468 + 0.0367 * rhRaw - 1.5955e-6 * rhRaw * rhRaw
                    + (t - 25.0) * (0.01 + 0.00008 * rhRaw);
        }
        return new double[]{t, Math.min(99.9, Math.max(0.1, rh))};
    }

    /**
     * Время прибора — локальное «настенное», записанное как epoch-секунды.
     * Трактуем его как UTC, чтобы получить те же часы/минуты, что на приборе.
     */
    public static LocalDateTime wallTime(long deviceEpochSeconds) {
        return LocalDateTime.ofEpochSecond(deviceEpochSeconds, 0, ZoneOffset.UTC);
    }

    // -------------------------------------------------------------- Модели

    public static class DeviceType {
        public final int typeCode;      // 1=T, 2=RHT, 3=2Pt, 4=K, 5=MA, 6=P, 7=2MV, 8=WS, 9=RHTP
        public final int subtype;       // байт флагов; бит 3 (0x08) = есть EXID
        public final int exid;
        public final int sensorIndex;   // subtype >> 4: 2=SHT1x, 6=SHT21
        public final int channels;

        DeviceType(int typeCode, int subtype, int exid) {
            this.typeCode = typeCode;
            this.subtype = subtype;
            this.exid = exid;
            this.sensorIndex = subtype >> 4;
            this.channels = channelsOf(typeCode);
        }

        public String model() {
            switch (typeCode) {
                case 1: return "EClerk-M-T";
                case 2: return "EClerk-M-RHT";
                case 3: return "EClerk-M-2Pt";
                case 4: return "EClerk-M-K";
                case 5: return "EClerk-M-MA";
                case 6: return "EClerk-M-P(T)";
                case 7: return "EClerk-M-2MV";
                case 8: return "EClerk-M-WS";
                case 9: return "EClerk-M-RHTP";
                default: return "unknown(" + typeCode + ")";
            }
        }

        private static int channelsOf(int typeCode) {
            switch (typeCode) {
                case 1: case 4: case 5: return 1;
                case 2: case 3: case 6: case 7: case 8: return 2;
                case 9: return 4;
                default: return 2;
            }
        }

        @Override public String toString() {
            return model() + " (type=" + typeCode
                    + String.format(", subtype=0x%02X)", subtype);
        }
    }

    public static class Config {
        public int size;
        public long timeRecordStart;    // epoch-секунды (локальное время прибора)
        public int periodSeconds;
        public long timeCycleStart;
        public long timeRecStop;
        public long dateManufactured;
        public long timeBatteryDeath;
        public int recordType;
        public int startType;
        public String name;             // имя устройства (cp1251)
        public int rtccCalib;
        public int vref;
        public int channelMask;
    }

    public static class DeviceInfo {
        public DeviceType type;
        public String name;             // имя устройства
        public String serial;           // серийный номер
        public String firmware;         // версия прошивки
        public int status;              // 0=OFF, 1=ON, 2=WAIT, 3=ERROR
        public int periodSeconds;

        @Override public String toString() {
            return type + ", имя \"" + name + "\", SN " + serial
                    + ", прошивка " + firmware + ", статус " + status
                    + ", период " + periodSeconds + " с";
        }
    }

    /** Сессия записи: диапазоны адресов в кольцевом буфере flash (1 МБ). */
    public static class Session {
        public final long start;            // epoch-секунды начала записи
        public final int periodSeconds;
        public final int channels;
        public final List<long[]> ranges;   // [first, last) в адресах flash
        public final int bytesTotal;
        public final int measures;

        Session(long begin, long end, long start, int periodSeconds, int channels) {
            this.start = start;
            this.periodSeconds = periodSeconds;
            this.channels = channels;
            long b = Math.floorMod(begin, FLASH_SIZE);
            long e = Math.floorMod(end + 1, FLASH_SIZE);   // end включительно
            this.ranges = new ArrayList<>();
            if (b < e) {
                ranges.add(new long[]{b, e});
            } else {                                        // переход через 0
                ranges.add(new long[]{b, FLASH_SIZE});
                ranges.add(new long[]{0, e});
            }
            int total = 0;
            for (long[] r : ranges) total += (int) (r[1] - r[0]);
            this.bytesTotal = total;
            this.measures = total / (2 * channels);
        }

        public LocalDateTime timeOf(int index) {
            return wallTime(start + (long) index * periodSeconds);
        }
    }

    public static class Measurement {
        public final LocalDateTime time;    // локальное время прибора
        public final double temperature;    // °C
        public final double humidity;       // %

        Measurement(LocalDateTime time, double temperature, double humidity) {
            this.time = time;
            this.temperature = temperature;
            this.humidity = humidity;
        }

        @Override public String toString() {
            return String.format("%s  %.2f °C  %.2f %%", time, temperature, humidity);
        }
    }

    public static class EClerkException extends RuntimeException {
        public EClerkException(String message) { super(message); }
    }

    // -------------------------------------------------------------- Утилиты

    private static long u32(ByteBuffer bb) {
        return bb.getInt() & 0xFFFFFFFFL;
    }

    private static String hex(int v) {
        return String.format("0x%02X", v);
    }
}

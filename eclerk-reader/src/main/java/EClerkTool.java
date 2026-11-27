import com.google.gson.Gson;
import com.google.gson.GsonBuilder;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * CLI-обёртка над EClerkReader: читает архив с подключённого по USB
 * логгера EClerk-M и печатает результат в stdout как JSON.
 *
 * Режимы:
 *   java -jar eclerk-reader.jar        — полный архив измерений;
 *   java -jar eclerk-reader.jar info   — только данные прибора
 *                                        (модель, имя, серийный номер, прошивка),
 *                                        измерения не читаются.
 *
 * Формат успешного ответа:
 *   {"device": {"model": "...", "name": "...", "serial": "...",
 *               "firmware": "...", "status": 1, "periodSeconds": 300, "channels": 2},
 *    "measurements": [{"time": "2026-11-20T13:20:00", "temperature": 24.9, "humidity": 45.2}, ...]}
 *
 * При ошибке (прибор не найден, обрыв связи и т.п.) печатает
 *   {"error": "..."}
 * и завершается с ненулевым кодом.
 */
public class EClerkTool {

    public static void main(String[] args) {
        boolean infoOnly = args.length > 0 && "info".equalsIgnoreCase(args[0]);
        Gson gson = new GsonBuilder().setPrettyPrinting().create();
        try {
            Map<String, Object> result = new LinkedHashMap<>();
            try (EClerkReader ec = new EClerkReader()) {
                EClerkReader.DeviceInfo info = ec.deviceInfo();

                Map<String, Object> device = new LinkedHashMap<>();
                device.put("model", info.type.model());
                device.put("name", info.name);
                device.put("serial", info.serial);
                device.put("firmware", info.firmware);
                device.put("status", info.status);
                device.put("periodSeconds", info.periodSeconds);
                device.put("channels", info.type.channels);
                device.put("sensorIndex", info.type.sensorIndex);
                result.put("device", device);

                List<Map<String, Object>> measurements = new ArrayList<>();
                if (!infoOnly) {
                    List<EClerkReader.Measurement> archive = ec.readArchive();
                    measurements = new ArrayList<>(archive.size());
                    for (EClerkReader.Measurement m : archive) {
                        Map<String, Object> row = new LinkedHashMap<>();
                        row.put("time", m.time.toString());
                        row.put("temperature", Math.round(m.temperature * 100.0) / 100.0);
                        row.put("humidity", Math.round(m.humidity * 100.0) / 100.0);
                        measurements.add(row);
                    }
                }
                result.put("measurements", measurements);
            }
            System.out.println(gson.toJson(result));
        } catch (Throwable t) {
            Map<String, Object> error = new LinkedHashMap<>();
            error.put("error", t.getMessage() != null ? t.getMessage() : t.toString());
            System.out.println(gson.toJson(error));
            System.exit(1);
        }
    }
}

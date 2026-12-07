import React, { useEffect, useRef, useState } from 'react';
import { Activity, RefreshCw, Filter, X, Loader } from 'lucide-react';
import { mqttLogService } from '../utils/mqttLogService';
import type { MqttLogEntry } from '../types/MqttLog';

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });

const MqttLogPage: React.FC = () => {
  const [items, setItems] = useState<MqttLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [filters, setFilters] = useState({
    topic: '',
    imei: '',
    dateFrom: '',
    dateTo: '',
    limit: 100
  });
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadLogs = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await mqttLogService.getLogs({
        topic: filters.topic.trim() || undefined,
        imei: filters.imei.trim() || undefined,
        dateFrom: filters.dateFrom || undefined,
        dateTo: filters.dateTo || undefined,
        limit: filters.limit
      });
      setItems(data.items);
    } catch (err: any) {
      setError(err.message || 'Ошибка загрузки MQTT лога');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    if (autoRefresh) {
      intervalRef.current = setInterval(() => {
        void loadLogs();
      }, 10000);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh, filters]);

  const handleApply = () => {
    void loadLogs();
  };

  const handleClear = () => {
    setFilters({ topic: '', imei: '', dateFrom: '', dateTo: '', limit: 100 });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <Activity className="w-8 h-8 text-indigo-600" />
          <h1 className="text-2xl font-bold text-gray-900">MQTT лог</h1>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
            />
            Автообновление
          </label>
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="bg-gray-100 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-200 transition-colors flex items-center gap-2 text-sm"
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${loading ? 'animate-spin' : ''}`} />
            Обновить
          </button>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Топик</label>
            <input
              type="text"
              value={filters.topic}
              onChange={(e) => setFilters((prev) => ({ ...prev, topic: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              placeholder="devices/+/gps"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">IMEI</label>
            <input
              type="text"
              value={filters.imei}
              onChange={(e) => setFilters((prev) => ({ ...prev, imei: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              placeholder="863235083558963"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">С даты</label>
            <input
              type="date"
              value={filters.dateFrom}
              onChange={(e) => setFilters((prev) => ({ ...prev, dateFrom: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">По дату</label>
            <input
              type="date"
              value={filters.dateTo}
              onChange={(e) => setFilters((prev) => ({ ...prev, dateTo: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
          </div>
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={handleApply}
              className="flex-1 bg-indigo-600 text-white px-4 py-2 rounded-lg hover:bg-indigo-700 transition-colors text-sm flex items-center justify-center gap-2"
            >
              <Filter className="w-4 h-4" />
              Применить
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors text-sm"
              title="Сбросить фильтры"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {loading && items.length === 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <div className="flex items-center space-x-2">
            <Loader className="animate-spin w-4 h-4 text-blue-600" />
            <span className="text-blue-700">Загрузка MQTT лога...</span>
          </div>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">{error}</div>
      )}

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Время</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Топик</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">IMEI</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Сообщение</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {items.map((row) => (
                <tr key={row.id} className="hover:bg-gray-50">
                  <td className="px-4 py-2 whitespace-nowrap text-sm text-gray-800">{formatDateTime(row.receivedAt)}</td>
                  <td className="px-4 py-2 text-sm text-gray-800 font-mono break-all">{row.topic}</td>
                  <td className="px-4 py-2 whitespace-nowrap text-sm text-gray-600 font-mono">{row.imei || '—'}</td>
                  <td className="px-4 py-2 text-sm text-gray-600 font-mono break-all whitespace-pre-wrap">{row.payload || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {items.length === 0 && !loading && (
          <div className="text-center py-8 text-gray-500">
            <Activity className="w-12 h-12 mx-auto mb-4 text-gray-300" />
            <p>Записей в логе нет</p>
            <p className="text-sm">Сообщения появятся после получения данных от устройств</p>
          </div>
        )}
      </div>

      <p className="text-xs text-gray-500">
        Показано {items.length} последних записей (лимит {filters.limit}).
      </p>
    </div>
  );
};

export default MqttLogPage;

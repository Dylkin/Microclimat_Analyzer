import React, { useState, useEffect } from 'react';
import { Server, Plus, Edit2, Trash2, Save, X, Search, Eye, EyeOff, MapPin, AlertTriangle, Loader, RefreshCw, ExternalLink } from 'lucide-react';
import { DataCollectionDevice, CreateDataCollectionDeviceData } from '../types/DataCollectionDevice';
import { dataCollectionDeviceService } from '../utils/dataCollectionDeviceService';

type ViewMode = 'list' | 'add' | 'edit' | 'view';

const DataCollectionDevicesPage: React.FC = () => {
  const [devices, setDevices] = useState<DataCollectionDevice[]>([]);
  const [filteredDevices, setFilteredDevices] = useState<DataCollectionDevice[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [operationLoading, setOperationLoading] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [selectedDevice, setSelectedDevice] = useState<DataCollectionDevice | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const [formData, setFormData] = useState<CreateDataCollectionDeviceData>({
    name: '',
    imeiModem: '',
    password: ''
  });

  const loadDevices = async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await dataCollectionDeviceService.getAllDevices();
      setDevices(data);
    } catch (err: any) {
      setError(err.message || 'Ошибка загрузки устройств сбора информации');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadDevices();
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      if (viewMode === 'list') {
        void loadDevices(true);
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [viewMode]);

  useEffect(() => {
    const term = searchTerm.toLowerCase();
    if (!term) {
      setFilteredDevices(devices);
      return;
    }
    setFilteredDevices(
      devices.filter(
        (d) =>
          d.name.toLowerCase().includes(term) ||
          d.imeiModem.toLowerCase().includes(term)
      )
    );
  }, [searchTerm, devices]);

  const resetForm = () => {
    setFormData({ name: '', imeiModem: '', password: '' });
    setSelectedDevice(null);
    setShowPassword(false);
  };

  const handleOpenAdd = () => {
    resetForm();
    setViewMode('add');
  };

  const handleOpenEdit = (device: DataCollectionDevice) => {
    setSelectedDevice(device);
    setFormData({
      name: device.name,
      imeiModem: device.imeiModem,
      password: device.password
    });
    setShowPassword(false);
    setViewMode('edit');
  };

  const handleOpenView = (device: DataCollectionDevice) => {
    setSelectedDevice(device);
    setFormData({
      name: device.name,
      imeiModem: device.imeiModem,
      password: device.password
    });
    setShowPassword(false);
    setViewMode('view');
  };

  const handleClose = () => {
    resetForm();
    setViewMode('list');
  };

  const validateForm = (): boolean => {
    if (!formData.name.trim()) {
      alert('Введите наименование');
      return false;
    }
    if (!formData.imeiModem.trim()) {
      alert('Введите IMEI модема');
      return false;
    }
    if (!formData.password.trim()) {
      alert('Введите пароль');
      return false;
    }
    return true;
  };

  const handleSave = async () => {
    if (!validateForm()) return;

    setOperationLoading(true);
    try {
      if (viewMode === 'edit' && selectedDevice) {
        await dataCollectionDeviceService.updateDevice(selectedDevice.id, formData);
      } else {
        await dataCollectionDeviceService.createDevice(formData);
      }
      await loadDevices();
      handleClose();
    } catch (err: any) {
      alert(err.message || 'Ошибка сохранения');
    } finally {
      setOperationLoading(false);
    }
  };

  const handleDelete = async (device: DataCollectionDevice) => {
    if (!confirm(`Вы уверены, что хотите удалить устройство "${device.name}"?`)) return;

    setOperationLoading(true);
    try {
      await dataCollectionDeviceService.deleteDevice(device.id);
      await loadDevices();
    } catch (err: any) {
      alert(err.message || 'Ошибка удаления');
    } finally {
      setOperationLoading(false);
    }
  };

  const handleRefreshGps = async (device: DataCollectionDevice) => {
    setOperationLoading(true);
    try {
      const fresh = await dataCollectionDeviceService.getDeviceById(device.id);
      setDevices((prev) => prev.map((d) => (d.id === fresh.id ? fresh : d)));
      if (selectedDevice?.id === fresh.id) {
        setSelectedDevice(fresh);
      }
    } catch (err: any) {
      alert(err.message || 'Ошибка обновления координат');
    } finally {
      setOperationLoading(false);
    }
  };

  const isFormReadOnly = viewMode === 'view';

  const formatCoordinate = (value?: number) => {
    if (value === undefined || value === null) return '—';
    return value.toFixed(6);
  };

  const formatDateTime = (value?: string | Date) => {
    if (!value) return '—';
    return new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
  };

  const getMapUrl = (lat?: number, lon?: number) => {
    if (lat === undefined || lon === undefined) return '#';
    return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
  };

  return (
    <div className="space-y-6">
      {loading && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <div className="flex items-center space-x-2">
            <Loader className="animate-spin w-4 h-4 text-blue-600" />
            <span className="text-blue-700">Загрузка устройств сбора информации...</span>
          </div>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <div className="flex items-start space-x-2">
            <AlertTriangle className="w-5 h-5 text-red-600 mt-0.5" />
            <div>
              <h3 className="text-sm font-medium text-red-800">Ошибка загрузки данных</h3>
              <p className="text-sm text-red-700 mt-1">{error}</p>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <Server className="w-8 h-8 text-indigo-600" />
          <h1 className="text-2xl font-bold text-gray-900">Устройства сбора информации</h1>
        </div>
        <button
          onClick={handleOpenAdd}
          className="bg-indigo-600 text-white px-4 py-2 rounded-lg hover:bg-indigo-700 transition-colors flex items-center space-x-2"
        >
          <Plus className="w-4 h-4" />
          <span>Добавить устройство</span>
        </button>
      </div>

      <div className="bg-white rounded-lg shadow p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
            placeholder="Поиск по наименованию или IMEI модема..."
          />
        </div>
      </div>

      {(viewMode === 'add' || viewMode === 'edit' || viewMode === 'view') && (
        <div className="bg-white rounded-lg shadow p-6 max-w-2xl mx-auto">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-gray-900">
              {viewMode === 'add' && 'Добавить устройство'}
              {viewMode === 'edit' && 'Редактировать устройство'}
              {viewMode === 'view' && 'Просмотр устройства'}
            </h2>
            <button
              onClick={handleClose}
              className="text-gray-400 hover:text-gray-600"
              title="Закрыть"
              aria-label="Закрыть"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Наименование</label>
              <input
                type="text"
                value={formData.name}
                readOnly={isFormReadOnly}
                onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-gray-100"
                placeholder="Введите наименование"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">IMEI модема</label>
              <input
                type="text"
                value={formData.imeiModem}
                readOnly={isFormReadOnly}
                onChange={(e) => setFormData((prev) => ({ ...prev, imeiModem: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-gray-100 font-mono"
                placeholder="Введите IMEI модема"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Пароль</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={formData.password}
                  readOnly={isFormReadOnly}
                  onChange={(e) => setFormData((prev) => ({ ...prev, password: e.target.value }))}
                  className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-gray-100"
                  placeholder="Введите пароль"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  title={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                  aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            {viewMode === 'view' && selectedDevice && (
              <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-medium text-gray-700 flex items-center space-x-2">
                    <MapPin className="w-4 h-4 text-indigo-600" />
                    <span>Местоположение (GPS)</span>
                  </h3>
                  <button
                    onClick={() => handleRefreshGps(selectedDevice)}
                    disabled={operationLoading}
                    className="text-indigo-600 hover:text-indigo-800 text-sm flex items-center space-x-1 disabled:text-gray-400"
                    title="Обновить координаты"
                  >
                    <RefreshCw className={`w-4 h-4 ${operationLoading ? 'animate-spin' : ''}`} />
                    <span>Обновить</span>
                  </button>
                </div>
                {selectedDevice.gpsLatitude !== undefined && selectedDevice.gpsLongitude !== undefined ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <span className="text-gray-500">Широта:</span>{' '}
                        <span className="font-mono font-medium">{formatCoordinate(selectedDevice.gpsLatitude)}</span>
                      </div>
                      <div>
                        <span className="text-gray-500">Долгота:</span>{' '}
                        <span className="font-mono font-medium">{formatCoordinate(selectedDevice.gpsLongitude)}</span>
                      </div>
                    </div>
                    {(selectedDevice.networkType || selectedDevice.signalLevel !== undefined) && (
                      <div className="grid grid-cols-2 gap-4 text-sm">
                        {selectedDevice.networkType && (
                          <div>
                            <span className="text-gray-500">Тип сети:</span>{' '}
                            <span className="font-medium">{selectedDevice.networkType}</span>
                          </div>
                        )}
                        {selectedDevice.signalLevel !== undefined && (
                          <div>
                            <span className="text-gray-500">Уровень сигнала:</span>{' '}
                            <span className="font-medium">{selectedDevice.signalLevel} dBm</span>
                          </div>
                        )}
                      </div>
                    )}
                    {selectedDevice.gpsUpdatedAt && (
                      <p className="text-xs text-gray-500">
                        Обновлено: {new Date(selectedDevice.gpsUpdatedAt).toLocaleString('ru-RU')}
                      </p>
                    )}
                    <a
                      href={getMapUrl(selectedDevice.gpsLatitude, selectedDevice.gpsLongitude)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center space-x-1 text-sm text-indigo-600 hover:text-indigo-800"
                    >
                      <span>Показать на карте</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                ) : (
                  <p className="text-sm text-gray-500">GPS координаты ещё не получены</p>
                )}
              </div>
            )}
          </div>

          {!isFormReadOnly && (
            <div className="flex justify-end space-x-3 mt-6">
              <button
                onClick={handleClose}
                className="px-4 py-2 text-gray-700 bg-gray-200 rounded-lg hover:bg-gray-300 transition-colors"
              >
                Отмена
              </button>
              <button
                onClick={handleSave}
                disabled={operationLoading}
                className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors disabled:bg-gray-400 disabled:cursor-not-allowed flex items-center space-x-2"
              >
                {operationLoading ? (
                  <Loader className="animate-spin w-4 h-4" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{operationLoading ? 'Сохранение...' : 'Сохранить'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Наименование
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  IMEI модема
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  GPS
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Действия
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {filteredDevices.map((device) => (
                <tr key={device.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                    {device.name}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-600 font-mono">
                    {device.imeiModem}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-600">
                    {device.gpsLatitude !== undefined && device.gpsLongitude !== undefined ? (
                      <div className="space-y-0.5">
                        <div className="flex items-center space-x-1 text-green-600">
                          <MapPin className="w-4 h-4" />
                          <span className="font-mono text-xs">{formatCoordinate(device.gpsLatitude)}, {formatCoordinate(device.gpsLongitude)}</span>
                        </div>
                        {(device.networkType || device.signalLevel !== undefined) && (
                          <div className="text-xs text-gray-600">
                            {device.networkType && <span>{device.networkType}</span>}
                            {device.networkType && device.signalLevel !== undefined && <span>, </span>}
                            {device.signalLevel !== undefined && <span>{device.signalLevel} dBm</span>}
                          </div>
                        )}
                        {device.gpsUpdatedAt && (
                          <div className="text-xs text-gray-500">
                            {formatDateTime(device.gpsUpdatedAt)}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    <div className="flex justify-end space-x-2">
                      <button
                        onClick={() => handleOpenView(device)}
                        disabled={operationLoading}
                        className="text-blue-600 hover:text-blue-900"
                        title="Просмотр"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleOpenEdit(device)}
                        disabled={operationLoading}
                        className="text-indigo-600 hover:text-indigo-900"
                        title="Редактировать"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleRefreshGps(device)}
                        disabled={operationLoading}
                        className="text-green-600 hover:text-green-900"
                        title="Обновить GPS"
                      >
                        <RefreshCw className={`w-4 h-4 ${operationLoading ? 'animate-spin' : ''}`} />
                      </button>
                      <button
                        onClick={() => handleDelete(device)}
                        disabled={operationLoading}
                        className="text-red-600 hover:text-red-900"
                        title="Удалить"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {filteredDevices.length === 0 && !loading && (
          <div className="text-center py-8 text-gray-500">
            <Server className="w-12 h-12 mx-auto mb-4 text-gray-300" />
            {searchTerm ? (
              <>
                <p>По запросу "{searchTerm}" ничего не найдено</p>
                <p className="text-sm">Попробуйте изменить поисковый запрос</p>
              </>
            ) : (
              <>
                <p>Устройства сбора информации не найдены</p>
                <p className="text-sm">Нажмите кнопку "Добавить устройство" для создания первой записи</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default DataCollectionDevicesPage;

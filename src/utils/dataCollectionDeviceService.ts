import { apiClient } from './apiClient';
import { DataCollectionDevice, CreateDataCollectionDeviceData, UpdateDataCollectionDeviceData } from '../types/DataCollectionDevice';

class DataCollectionDeviceService {
  async getAllDevices(): Promise<DataCollectionDevice[]> {
    try {
      const data = await apiClient.get<any[]>('/data-collection-devices');
      return (data || []).map(this.mapFromApi);
    } catch (error: any) {
      console.error('Ошибка получения устройств сбора информации:', error);
      throw new Error(`Ошибка получения устройств сбора информации: ${error.message || 'Неизвестная ошибка'}`);
    }
  }

  async getDeviceById(id: string): Promise<DataCollectionDevice> {
    try {
      const data = await apiClient.get<any>(`/data-collection-devices/${id}`);
      return this.mapFromApi(data);
    } catch (error: any) {
      console.error('Ошибка получения устройства сбора информации:', error);
      throw new Error(`Ошибка получения устройства сбора информации: ${error.message || 'Неизвестная ошибка'}`);
    }
  }

  async createDevice(deviceData: CreateDataCollectionDeviceData): Promise<DataCollectionDevice> {
    try {
      const data = await apiClient.post<any>('/data-collection-devices', deviceData);
      return this.mapFromApi(data);
    } catch (error: any) {
      console.error('Ошибка создания устройства сбора информации:', error);
      throw error;
    }
  }

  async updateDevice(id: string, updates: UpdateDataCollectionDeviceData): Promise<DataCollectionDevice> {
    try {
      const data = await apiClient.put<any>(`/data-collection-devices/${id}`, updates);
      return this.mapFromApi(data);
    } catch (error: any) {
      console.error('Ошибка обновления устройства сбора информации:', error);
      throw error;
    }
  }

  async deleteDevice(id: string): Promise<void> {
    try {
      await apiClient.delete(`/data-collection-devices/${id}`);
    } catch (error: any) {
      console.error('Ошибка удаления устройства сбора информации:', error);
      throw error;
    }
  }

  private mapFromApi(data: any): DataCollectionDevice {
    return {
      id: data.id,
      name: data.name,
      imeiModem: data.imeiModem || data.imei_modem,
      password: data.password,
      gpsLatitude: data.gpsLatitude !== undefined ? data.gpsLatitude : (data.gps_latitude !== undefined ? data.gps_latitude : undefined),
      gpsLongitude: data.gpsLongitude !== undefined ? data.gpsLongitude : (data.gps_longitude !== undefined ? data.gps_longitude : undefined),
      gpsUpdatedAt: data.gpsUpdatedAt ? new Date(data.gpsUpdatedAt) : (data.gps_updated_at ? new Date(data.gps_updated_at) : undefined),
      createdAt: data.createdAt ? new Date(data.createdAt) : (data.created_at ? new Date(data.created_at) : new Date()),
      updatedAt: data.updatedAt ? new Date(data.updatedAt) : (data.updated_at ? new Date(data.updated_at) : new Date())
    };
  }
}

export const dataCollectionDeviceService = new DataCollectionDeviceService();

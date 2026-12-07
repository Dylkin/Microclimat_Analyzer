export interface DataCollectionDevice {
  id: string;
  name: string;
  imeiModem: string;
  password: string;
  gpsLatitude?: number;
  gpsLongitude?: number;
  gpsUpdatedAt?: Date;
  networkType?: string;
  signalLevel?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateDataCollectionDeviceData {
  name: string;
  imeiModem: string;
  password: string;
}

export interface UpdateDataCollectionDeviceData {
  name?: string;
  imeiModem?: string;
  password?: string;
}

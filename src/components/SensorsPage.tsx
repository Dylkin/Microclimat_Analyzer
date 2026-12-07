import React from 'react';
import { Cpu } from 'lucide-react';

const SensorsPage: React.FC = () => {
  return (
    <div className="space-y-6">
      <div className="flex items-center space-x-3">
        <Cpu className="w-8 h-8 text-indigo-600" />
        <h1 className="text-2xl font-bold text-gray-900">Датчики</h1>
      </div>
      <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">
        <Cpu className="w-16 h-16 mx-auto mb-4 text-gray-300" />
        <p className="text-lg font-medium">Раздел находится в разработке</p>
        <p className="text-sm mt-2">Здесь будет размещён функционал управления датчиками.</p>
      </div>
    </div>
  );
};

export default SensorsPage;

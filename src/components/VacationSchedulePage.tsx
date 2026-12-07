import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Edit2, Plus, Save, Trash2, X, RefreshCw } from 'lucide-react';
import { vacationScheduleService } from '../utils/vacationScheduleService';
import type { VacationPeriod, VacationScheduleData, VacationSchedulePosition } from '../types/VacationSchedule';

const formatDateRu = (yyyyMmDd: string) => {
  if (!yyyyMmDd || !/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return '—';
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('ru-RU');
};

const daysBetweenInclusive = (startDate: string, endDate: string): number => {
  const start = new Date(startDate + 'T00:00:00');
  const end = new Date(endDate + 'T00:00:00');
  return Math.floor((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
};

const getYearFromDate = (dateStr: string): number => Number(dateStr.slice(0, 4));

interface PeriodDraft {
  startDate: string;
  endDate: string;
}

const createEmptyDraft = (): PeriodDraft => ({ startDate: '', endDate: '' });

const VacationSchedulePage: React.FC = () => {
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [schedule, setSchedule] = useState<VacationScheduleData | null>(null);
  const [loading, setLoading] = useState(true);
  const [operationLoading, setOperationLoading] = useState(false);
  const [addingPositionId, setAddingPositionId] = useState<string | null>(null);
  const [addDraft, setAddDraft] = useState<PeriodDraft>(createEmptyDraft());
  const [editingPeriodId, setEditingPeriodId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<PeriodDraft>(createEmptyDraft());

  const loadSchedule = async (year: number) => {
    setLoading(true);
    try {
      const data = await vacationScheduleService.getSchedule(year);
      setSchedule(data);
    } catch (error) {
      alert(`Ошибка загрузки плана-графика отпусков: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSchedule(selectedYear);
  }, [selectedYear]);

  const validateDraft = (draft: PeriodDraft, position: VacationSchedulePosition, excludeDays: number = 0): string | null => {
    const { startDate, endDate } = draft;
    if (!startDate || !endDate) return 'Укажите даты начала и окончания';
    if (endDate < startDate) return 'Дата окончания не может быть раньше даты начала';
    const days = daysBetweenInclusive(startDate, endDate);
    if (position.remainingDays + excludeDays - days < 0) {
      return `Превышен лимит отпуска. Осталось ${position.remainingDays + excludeDays} дней, выбрано ${days}`;
    }
    return null;
  };

  const handleStartAdd = (positionId: string) => {
    setAddingPositionId(positionId);
    setAddDraft(createEmptyDraft());
    setEditingPeriodId(null);
  };

  const handleCancelAdd = () => {
    setAddingPositionId(null);
    setAddDraft(createEmptyDraft());
  };

  const handleSaveAdd = async (position: VacationSchedulePosition) => {
    const error = validateDraft(addDraft, position);
    if (error) {
      alert(error);
      return;
    }
    setOperationLoading(true);
    try {
      await vacationScheduleService.createPeriod({
        positionId: position.id,
        startDate: addDraft.startDate,
        endDate: addDraft.endDate,
        year: selectedYear
      });
      setAddingPositionId(null);
      setAddDraft(createEmptyDraft());
      await loadSchedule(selectedYear);
    } catch (error) {
      alert(`Ошибка добавления периода: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`);
    } finally {
      setOperationLoading(false);
    }
  };

  const handleStartEdit = (period: VacationPeriod) => {
    setEditingPeriodId(period.id);
    setEditDraft({ startDate: period.startDate, endDate: period.endDate });
    setAddingPositionId(null);
  };

  const handleCancelEdit = () => {
    setEditingPeriodId(null);
    setEditDraft(createEmptyDraft());
  };

  const handleSaveEdit = async (position: VacationSchedulePosition, period: VacationPeriod) => {
    const error = validateDraft(editDraft, position, period.daysCount);
    if (error) {
      alert(error);
      return;
    }
    setOperationLoading(true);
    try {
      await vacationScheduleService.updatePeriod(period.id, {
        positionId: position.id,
        startDate: editDraft.startDate,
        endDate: editDraft.endDate,
        year: selectedYear
      });
      setEditingPeriodId(null);
      setEditDraft(createEmptyDraft());
      await loadSchedule(selectedYear);
    } catch (error) {
      alert(`Ошибка обновления периода: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`);
    } finally {
      setOperationLoading(false);
    }
  };

  const handleDelete = async (periodId: string) => {
    if (!confirm('Удалить период отпуска?')) return;
    setOperationLoading(true);
    try {
      await vacationScheduleService.deletePeriod(periodId);
      await loadSchedule(selectedYear);
    } catch (error) {
      alert(`Ошибка удаления периода: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`);
    } finally {
      setOperationLoading(false);
    }
  };

  const years = useMemo(() => [currentYear, currentYear + 1], [currentYear]);

  if (loading && !schedule) {
    return <div className="text-gray-600">Загрузка плана-графика отпусков...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center space-x-3">
          <Calendar className="w-8 h-8 text-indigo-600" />
          <h1 className="text-2xl font-bold text-gray-900">План-график отпусков</h1>
        </div>
        <div className="flex items-center gap-2">
          {years.map((year) => (
            <button
              key={year}
              type="button"
              onClick={() => setSelectedYear(year)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                selectedYear === year
                  ? 'bg-indigo-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {year}
            </button>
          ))}
          <button
            type="button"
            onClick={() => loadSchedule(selectedYear)}
            disabled={operationLoading}
            className="bg-gray-100 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-200 transition-colors flex items-center gap-2 text-sm"
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${operationLoading ? 'animate-spin' : ''}`} />
            Обновить
          </button>
        </div>
      </div>

      {!schedule || schedule.departments.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-6 text-gray-600">
          Нет данных для отображения. Добавьте отделы и должности в разделе «Структура предприятия».
        </div>
      ) : (
        schedule.departments.map((department) => (
          <div key={department.id} className="bg-white rounded-lg shadow p-6 space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">{department.name}</h2>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Должность</th>
                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase">Отпуск, дн</th>
                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase">Использовано</th>
                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase">Осталось</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Периоды</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {department.positions.map((position) => (
                    <tr key={position.id} className={position.archived ? 'opacity-60 bg-gray-50' : ''}>
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-gray-900">{position.name}</span>
                          {position.archived && (
                            <span className="text-xs bg-gray-200 text-gray-600 px-2 py-0.5 rounded-full">Архив</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2 text-center text-gray-800">{position.vacationDays}</td>
                      <td className="px-4 py-2 text-center text-gray-800">{position.usedDays}</td>
                      <td className="px-4 py-2 text-center">
                        <span
                          className={`font-medium ${
                            position.remainingDays < 0 ? 'text-red-600' : 'text-green-600'
                          }`}
                        >
                          {position.remainingDays}
                        </span>
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap gap-2">
                          {position.periods.map((period) =>
                            editingPeriodId === period.id ? (
                              <div key={period.id} className="flex items-center gap-2 bg-indigo-50 px-2 py-1 rounded-lg">
                                <input
                                  type="date"
                                  value={editDraft.startDate}
                                  onChange={(e) => setEditDraft((prev) => ({ ...prev, startDate: e.target.value }))}
                                  className="px-1 py-0.5 border border-gray-300 rounded text-sm"
                                />
                                <span className="text-gray-500">—</span>
                                <input
                                  type="date"
                                  value={editDraft.endDate}
                                  onChange={(e) => setEditDraft((prev) => ({ ...prev, endDate: e.target.value }))}
                                  className="px-1 py-0.5 border border-gray-300 rounded text-sm"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveEdit(position, period)}
                                  disabled={operationLoading}
                                  title="Сохранить"
                                >
                                  <Save className="w-4 h-4 text-green-600" />
                                </button>
                                <button type="button" onClick={handleCancelEdit} title="Отмена">
                                  <X className="w-4 h-4 text-gray-600" />
                                </button>
                              </div>
                            ) : (
                              <div
                                key={period.id}
                                className="flex items-center gap-2 bg-indigo-50 text-indigo-800 px-2 py-1 rounded-lg text-sm"
                              >
                                <span>
                                  {formatDateRu(period.startDate)} — {formatDateRu(period.endDate)} ({period.daysCount} дн.)
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(period)}
                                  className="text-indigo-600 hover:text-indigo-900"
                                  title="Редактировать"
                                >
                                  <span className="sr-only">Редактировать</span>
                                  <Edit2 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(period.id)}
                                  className="text-red-600 hover:text-red-800"
                                  title="Удалить"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            )
                          )}
                          {addingPositionId === position.id ? (
                            <div className="flex items-center gap-2 bg-gray-50 px-2 py-1 rounded-lg">
                              <input
                                type="date"
                                value={addDraft.startDate}
                                onChange={(e) => setAddDraft((prev) => ({ ...prev, startDate: e.target.value }))}
                                className="px-1 py-0.5 border border-gray-300 rounded text-sm"
                              />
                              <span className="text-gray-500">—</span>
                              <input
                                type="date"
                                value={addDraft.endDate}
                                onChange={(e) => setAddDraft((prev) => ({ ...prev, endDate: e.target.value }))}
                                className="px-1 py-0.5 border border-gray-300 rounded text-sm"
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveAdd(position)}
                                disabled={operationLoading}
                                title="Сохранить"
                              >
                                <Save className="w-4 h-4 text-green-600" />
                              </button>
                              <button type="button" onClick={handleCancelAdd} title="Отмена">
                                <X className="w-4 h-4 text-gray-600" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStartAdd(position.id)}
                              className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 px-2 py-1 rounded-lg transition-colors"
                            >
                              <Plus className="w-3 h-3" />
                              Добавить
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">
                        {position.periods.length > 0
                          ? `${position.periods.length} ${position.periods.length === 1 ? 'период' : position.periods.length < 5 ? 'периода' : 'периодов'}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
};

export default VacationSchedulePage;

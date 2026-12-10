import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QualificationObjectsCRUD } from '../QualificationObjectsCRUD';
import { qualificationObjectService } from '../../../utils/qualificationObjectService';
import { QualificationObject } from '../../../types/QualificationObject';

jest.mock('../../../utils/qualificationObjectService', () => ({
  qualificationObjectService: {
    getQualificationObjectsByContractor: jest.fn(),
    getQualificationObjectById: jest.fn()
  }
}));

jest.mock('../../../utils/projectService', () => ({
  projectService: {
    updateProject: jest.fn().mockResolvedValue(undefined)
  }
}));

jest.mock('../../QualificationObjectForm', () => ({
  QualificationObjectForm: ({ initialData }: { initialData?: { name?: string } }) => (
    <div data-testid="qualification-object-form">{initialData?.name}</div>
  )
}));

const mockService = qualificationObjectService as jest.Mocked<typeof qualificationObjectService>;
const objects: QualificationObject[] = [
  {
    id: 'obj-1',
    contractorId: 'contractor-1',
    type: 'помещение',
    name: 'Test Room',
    area: 100,
    address: 'Test Address',
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01')
  },
  {
    id: 'obj-2',
    contractorId: 'contractor-1',
    type: 'автомобиль',
    name: 'Test Car',
    vin: 'TEST123456789',
    model: 'Test Model',
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01')
  }
];

const projectObjects = objects.map((object, index) => ({
  id: `project-object-${index + 1}`,
  projectId: 'project-1',
  qualificationObjectId: object.id,
  qualificationObjectName: object.name,
  qualificationObjectType: object.type,
  createdAt: new Date('2024-01-01')
}));

function renderCrud(props: { isCheckboxesBlocked?: boolean } = {}) {
  return render(
    <QualificationObjectsCRUD
      contractorId="contractor-1"
      contractorName="Test Contractor"
      projectId="project-1"
      projectQualificationObjects={projectObjects}
      {...props}
    />
  );
}

describe('QualificationObjectsCRUD', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockService.getQualificationObjectsByContractor.mockResolvedValue(objects);
    mockService.getQualificationObjectById.mockImplementation(async id => {
      const object = objects.find(item => item.id === id);
      if (!object) throw new Error('Object not found');
      return object;
    });
  });

  test('loads and displays qualification objects', async () => {
    renderCrud();

    expect(await screen.findByText('Test Room')).toBeInTheDocument();
    expect(screen.getByText('Test Car')).toBeInTheDocument();
    expect(screen.getByText('Объекты квалификации')).toBeInTheDocument();
    expect(screen.getByText('Выбрано объектов: 2')).toBeInTheDocument();
    expect(mockService.getQualificationObjectsByContractor).toHaveBeenCalledWith('contractor-1', undefined);
  });

  test('displays object details and types', async () => {
    renderCrud();

    expect(await screen.findByText('Площадь: 100 м²')).toBeInTheDocument();
    expect(screen.getByText('Адрес: Test Address')).toBeInTheDocument();
    expect(screen.getByText('VIN: TEST123456789')).toBeInTheDocument();
  });

  test('allows changing selected objects', async () => {
    const user = userEvent.setup();
    renderCrud();
    const selectionButtons = await screen.findAllByTitle('Выбрать объект');

    expect(selectionButtons).toHaveLength(2);
    await user.click(selectionButtons[0]);

    await waitFor(() => expect(screen.getByText('Выбрано объектов: 1')).toBeInTheDocument());
  });

  test('disables selection when blocked', async () => {
    renderCrud({ isCheckboxesBlocked: true });

    expect(await screen.findAllByText('Выбран')).toHaveLength(2);
    expect(screen.queryByTitle('Выбрать объект')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /выбрать все/i })).toBeDisabled();
  });

  test('opens selected object in edit form', async () => {
    const user = userEvent.setup();
    renderCrud();
    await screen.findByText('Test Room');

    await user.click(screen.getAllByTitle('Редактировать объект квалификации')[0]);

    expect(await screen.findByTestId('qualification-object-form')).toHaveTextContent('Test Room');
    expect(mockService.getQualificationObjectById).toHaveBeenCalledWith('obj-1', 'project-1');
  });

  test('shows empty state when contractor has no objects', async () => {
    mockService.getQualificationObjectsByContractor.mockResolvedValueOnce([]);
    render(
      <QualificationObjectsCRUD
        contractorId="contractor-1"
        contractorName="Test Contractor"
        projectQualificationObjects={[]}
      />
    );

    expect(await screen.findByText('Объекты квалификации не найдены')).toBeInTheDocument();
  });
});

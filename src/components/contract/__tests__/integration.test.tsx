import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ContractNegotiation from '../../ContractNegotiation';
import { QualificationObjectsCRUD } from '../QualificationObjectsCRUD';
import { DocumentApproval } from '../DocumentApproval';
import { Project } from '../../../types/Project';

jest.mock('../QualificationObjectsCRUD', () => ({
  QualificationObjectsCRUD: jest.fn(() => (
    <div data-testid="qualification-objects">
      <span>Test Room</span>
      <span>помещение</span>
    </div>
  ))
}));

jest.mock('../DocumentApproval', () => ({
  DocumentApproval: jest.fn(() => (
    <div data-testid="document-approval">
      <span>Коммерческое предложение</span>
      <span>Договор</span>
      <span>Протоколы квалификации</span>
      <span>Комментарии к согласованию</span>
      <span>Прогресс согласования</span>
    </div>
  ))
}));

const mockCrud = QualificationObjectsCRUD as jest.MockedFunction<typeof QualificationObjectsCRUD>;
const mockApproval = DocumentApproval as jest.MockedFunction<typeof DocumentApproval>;
const project: Project = {
  id: 'project-1',
  name: 'Test Project',
  description: 'Test project description',
  status: 'contract_negotiation',
  contractorId: 'contractor-1',
  contractorName: 'Test Contractor',
  createdAt: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-01'),
  qualificationObjects: [{
    qualificationObjectId: 'object-1',
    qualificationObjectType: 'помещение',
    qualificationObjectName: 'Test Room',
    area: 100,
    address: 'Test Address'
  }]
};

describe('Contract Negotiation Integration Tests', () => {
  const onBack = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders project, qualification objects and document sections together', () => {
    render(<ContractNegotiation project={project} onBack={onBack} />);

    expect(screen.getByText('Согласование договора')).toBeInTheDocument();
    expect(screen.getByText('Test Project')).toBeInTheDocument();
    expect(screen.getByText('Test Contractor')).toBeInTheDocument();
    expect(screen.getByTestId('qualification-objects')).toBeInTheDocument();
    expect(screen.getByTestId('document-approval')).toBeInTheDocument();
    expect(screen.getByText('Test Room')).toBeInTheDocument();
    expect(screen.getByText('Коммерческое предложение')).toBeInTheDocument();
    expect(screen.getByText('Комментарии к согласованию')).toBeInTheDocument();
    expect(screen.getByText('Прогресс согласования')).toBeInTheDocument();
  });

  test('passes project objects and selection context to qualification objects block', () => {
    render(<ContractNegotiation project={project} onBack={onBack} />);

    expect(mockCrud).toHaveBeenCalled();
    const props = mockCrud.mock.calls[0][0];
    expect(props).toEqual(expect.objectContaining({
      contractorId: 'contractor-1',
      projectId: 'project-1',
      contextPage: 'contract_negotiation'
    }));
    expect(props.projectQualificationObjects).toEqual([
      expect.objectContaining({ qualificationObjectId: 'object-1' })
    ]);
  });

  test('passes documents and qualification objects to approval block', () => {
    render(<ContractNegotiation project={project} onBack={onBack} />);

    expect(mockApproval).toHaveBeenCalled();
    const props = mockApproval.mock.calls[0][0];
    expect(props.project).toEqual(expect.objectContaining({ id: 'project-1' }));
    expect(props.selectedQualificationObjects).toEqual([
      expect.objectContaining({ id: 'object-1', name: 'Test Room' })
    ]);
    expect(props.onUpload).toEqual(expect.any(Function));
    expect(props.onApprove).toEqual(expect.any(Function));
    expect(props.onDelete).toEqual(expect.any(Function));
  });

  test('navigates back to project list', async () => {
    const user = userEvent.setup();
    render(<ContractNegotiation project={project} onBack={onBack} />);

    await user.click(screen.getByTitle('Назад к списку проектов'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

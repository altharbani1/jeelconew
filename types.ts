
export interface QuoteItem {
  id: string;
  description: string;
  details: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  discount?: number;
  total: number;
}

export interface PaymentTerm {
  name: string;
  percentage: number;
  status?: 'upcoming' | 'due' | 'claimed' | 'paid';
}

export type ContractStatus = 'draft' | 'approved' | 'active' | 'ended' | 'cancelled';

export interface ContractAmendment {
  id: string;
  number: string;
  date: string;
  reason: string;
  status: 'draft' | 'approved' | 'cancelled';
  previousTotalValue?: number;
  newTotalValue?: number;
  changes?: string[];
  approvedAt?: string;
  snapshot?: Record<string, any>;
  specsSnapshot?: Record<string, any>;
}

export interface QuoteDetails {
  number: string;
  date: string;
  customerName: string;
  customerId?: string;
  status?: 'draft' | 'sent' | 'accepted' | 'rejected';
  customerVatNumber?: string;
  customerPhone?: string;
  validityDays?: number;
  expiryDate?: string;
  version?: number;
  parentQuoteId?: string;
  history?: { action: string; at: string }[];
  sentAt?: string;
  acceptedAt?: string;
  rejectedAt?: string;
  convertedInvoiceNumber?: string;
  convertedContractNumber?: string;
  customerAddress: string;
  projectName: string;
  validity: string;
  taxRate: number;
  warrantyInstallation: string;
  warrantyMotor: string;
  paymentTerms: PaymentTerm[];
  termsAndConditions?: string;
  features?: string[]; // القائمة القابلة للتعديل للمزايا
  handoverAndWarranty?: string; // صفحة التسليم والضمان القابلة للتعديل
  // New Fields
  firstPartyObligations?: string;
  secondPartyObligations?: string;
  worksDuration?: string;
  // Gallery Fields
  showGallery?: boolean;
  galleryImages?: {
    cabin?: string;
    buttons?: string;
    doors?: string;
  };
}

export interface TechnicalSpecs {
  elevatorType: string;
  capacity: string;
  speed: string;
  stops: string;
  driveType: string;
  controlSystem: string;
  powerSupply: string;
  cabin: string;
  doors: string; // Internal Doors
  externalDoors: string; // New field for External Doors
  machineRoom: string;
  rails: string;
  ropes: string;
  safety: string;
  emergency: string;
}

export interface BankAccount {
  id: string;
  bankName: string;
  accountNumber: string;
  iban: string;
}

export interface CompanyConfig {
  logo: string | null;
  stamp: string | null;
  // Durable storage reference kept when the display URL cannot be
  // resolved yet; saving preserves it instead of erasing the image.
  logoRef?: string | null;
  stampRef?: string | null;
  headerTitle: string;
  headerSubtitle: string;
  taxNumber: string; // الرقم الضريبي للشركة
  commercialRegistration?: string;
  website?: string;
  footerText: string;
  contactPhone: string;
  contactEmail: string;
  bankAccounts: BankAccount[];
}

export interface ReceiptData {
  number: string;
  date: string;
  receivedFrom: string;
  amount: number;
  amountInWords: string;
  paymentMethod: 'cash' | 'check' | 'transfer';
  bankName?: string;
  checkNumber?: string;
  forReason: string;
  attachments?: Attachment[]; // Added attachments field
  invoiceId?: string;
  customerId?: string;
  projectId?: string;
  bankAccountId?: string;
  // A-14: one receipt allocated across several invoices; the
  // unallocated remainder is a customer advance / credit balance.
  allocations?: Array<{ invoiceNumber: string; amount: number }>;
  creditOffsetAmount?: number;
  // A-15: cheque lifecycle; liquidity only when collected.
  chequeStatus?: 'received' | 'collected' | 'returned';
  chequeDueDate?: string;
  chequeClearedDate?: string;
  createdBy?: string;
}

export interface InvoiceData {
  number: string;
  date: string;
  dueDate: string;
  customerName: string;
  customerVatNumber: string;
  items: QuoteItem[];
  status: 'paid' | 'partial' | 'pending' | 'overdue' | 'cancelled';
  voidedAt?: string;
  voidReason?: string;
  customerId?: string;
  paidAmount?: number;
  openingPaidAmount?: number;
  subtotal?: number;
  taxAmount?: number;
  grandTotal?: number;
  discountAmount?: number;
  isTaxInclusive?: boolean; // خيار شامل الضريبة
  type?: 'standard' | 'simplified';
  supplyDate?: string;
  poRef?: string;
  quoteRef?: string;
  quoteId?: string;
  projectId?: string;
  projectName?: string;
  notes?: string;
  customerAddress?: string;
  customerPhone?: string;
  issuedAt?: string;
  qrText?: string;
}

export interface TaxNoteData {
  id: string;
  number?: string;
  kind: 'credit' | 'debit';
  status: 'draft' | 'issued';
  date: string;
  originalInvoiceNumber: string;
  customerId?: string;
  customerName: string;
  customerVatNumber?: string;
  customerAddress?: string;
  customerPhone?: string;
  invoiceType?: 'standard' | 'simplified';
  reason: string;
  reasonDetails?: string;
  items: QuoteItem[];
  discountAmount?: number;
  isTaxInclusive?: boolean;
  subtotal?: number;
  taxAmount?: number;
  grandTotal?: number;
  issuedAt?: string;
  qrText?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ContractData {
  id?: string;
  number: string;
  date: string;
  status?: ContractStatus;
  contractType?: string;
  quoteNumber?: string;
  quoteId?: string;
  firstPartyName: string;
  secondPartyName: string;
  secondPartyId: string;
  customerId?: string;
  secondPartyRepresentative?: string;
  secondPartyNationalId?: string;
  location: string;
  valueBeforeTax?: number;
  taxAmount?: number;
  totalValue: number;
  expectedDeliveryDate?: string;
  approvedAt?: string;
  cancelledReason?: string;
  internalNotes?: string;
  amendments?: ContractAmendment[];
  elevatorType: string;
  stops: number;
  elevatorCount: number; // Added field for elevator quantity
  internalDoorsCount?: number; // عدد الأبواب الداخلية
  externalDoorsCount?: number; // عدد الأبواب الخارجية
  accessControl?: string; // نظام التحكم بالوصول (اختياري)
  durationMonths: number;
  paymentTerms: PaymentTerm[];
  firstPartyObligations?: string;
  secondPartyObligations?: string;
  handoverAndWarranty?: string;
  worksDuration?: string;
}

// --- FINANCIAL CLAIM TYPES ---
export interface FinancialClaim {
  id: string;
  number: string;
  date: string;
  customerId: string;
  customerName: string;
  projectName: string;
  claimAmount: number;
  contractId?: string;
  contractNumber?: string;
  projectId?: string;
  description: string; // وصف الدفعة (مثال: الدفعة الثانية - توريد المواد)
  notes?: string;
  // A-01 state machine: pending -> approved/rejected -> paid/cancelled.
  status: 'pending' | 'approved' | 'rejected' | 'paid' | 'cancelled';
  invoiceId?: string;
  invoiceNumber?: string;
  paidAmount?: number;
  receiptId?: string;
  approvedAt?: string;
  approvedBy?: string;
  createdBy?: string;
}

// --- WARRANTY SYSTEM TYPES ---
export interface WarrantyData {
    contractId?: string;
    contractNumber?: string;
    elevatorCount?: number;
    maintenanceYears?: number;
    machineYears?: number;
    installationYears?: number;
  id: string;
  certificateNumber: string;
  date: string;
  customerName: string;
  projectName: string;
  location: string;
  elevatorType: string;
  machineNumber: string; // Serial Number or Machine Type
  capacity: string;
  stops: string;
  warrantyStartDate: string;
  warrantyEndDate: string;
  periodYears: number;
  notes: string;
  status: 'active' | 'expired';
}

// --- PURCHASE SYSTEM TYPES ---

export interface Attachment {
  storagePath?: string;
  id: string;
  name: string;
  url: string;
  type: 'image' | 'pdf';
  date: string;
}

export interface Supplier {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email?: string;
  address?: string;
  vatNumber?: string;
  notes?: string;
}

export interface SupplierProduct {
  id: string;
  supplierId: string; // Optional: can be generic or linked to a supplier
  name: string;
  partNumber?: string;
  purchasePrice: number;
  unit: string; // e.g., pcs, set, meter
  currentQuantity?: number; // Added for Inventory Management
  reorderLevel?: number;
  reorderQuantity?: number;
  // A-16: weighted-average cost governs valuation; purchasePrice is
  // the last purchase price / legacy fallback.
  averageCost?: number;
  serialNumbers?: string[];
  stockSyncKeys?: string[];
}

export type InventoryTransactionType = 'in' | 'out';

export interface InventoryTransaction {
  id: string;
  productId: string;
  productName: string;
  date: string;
  type: InventoryTransactionType;
  quantity: number;
  unitCost?: number;
  referenceSource: 'purchase' | 'project' | 'manual';
  referenceId?: string; // e.g., Invoice Number or Project ID
  referenceName?: string; // e.g., Supplier Name or Project Name
  notes?: string;
  serialNumbers?: string[];
  purchaseInvoiceId?: string;
  adjustmentReason?: string;
  approvedBy?: string;
}

export type PurchasePaymentType = 'credit' | 'cash' | 'transfer';

export interface PurchaseInvoice {
  id: string;
  number: string; // Invoice number from supplier
  supplierId: string;
  date: string;
  dueDate?: string; // تاريخ الاستحقاق (افتراضيًا تاريخ الفاتورة عند الحفظ)
  items: QuoteItem[]; // Reuse QuoteItem structure
  totalAmount: number;
  taxAmount: number;
  grandTotal: number;
  paidAmount?: number; // مجموع المبالغ المدفوعة على هذه الفاتورة
  status: 'draft' | 'approved' | 'paid' | 'pending' | 'partial';
  stockApplied?: boolean; // true once quantities were added to inventory (drafts stay false)
  paymentType?: PurchasePaymentType;
  notes?: string;
  attachment?: string;
  attachments?: Attachment[];
  projectId?: string;
  projectName?: string;
  // A-07 VAT treatment; legacy invoices default to 'exclusive'.
  taxTreatment?: 'exclusive' | 'inclusive' | 'zero' | 'exempt' | 'reverse_charge';
  recoverableTaxAmount?: number;
  stockAppliedItems?: Array<{ productId: string; quantity: number }>;
  supplierInvoiceNumber?: string;
  createdBy?: string;
  approvedAt?: string;
  approvedBy?: string;
}

export interface SupplierPayment {
  id: string;
  supplierId: string;
  supplierName?: string;
  invoiceId?: string; // ربط بفاتورة شراء محددة (اختياري)
  date: string;
  amount: number;
  method: 'cash' | 'transfer' | 'check';
  bankAccountId?: string; // حساب البنك/الصندوق الذي خرجت منه الدفعة (دفتر السيولة)
  referenceNumber?: string;
  notes?: string;
  chequeStatus?: 'issued' | 'cleared' | 'returned';
  chequeDueDate?: string;
  chequeClearedDate?: string;
}

// --- EXPENSE SYSTEM TYPES ---
export interface ExpenseCategory {
  id: string;
  name: string;
}

export interface Expense {
  id: string;
  number: string; // PV-2024-001 (Payment Voucher)
  date: string;
  categoryId: string; // Rent, Salaries, Fuel, etc.
  categoryName: string;
  paidTo: string; // Person or Entity receiving money
  description: string;
  amount: number;
  paymentMethod: 'cash' | 'transfer' | 'check';
  bankName?: string; // New Field: Bank Name
  referenceNumber?: string; // Check No or Transfer ID
  attachments: Attachment[];
  projectId?: string; // Link to Project
  projectName?: string; // Cache Project Name
  bankAccountId?: string;
  // A-18: optional VAT split + accrued (unpaid) state.
  baseAmount?: number;
  taxAmount?: number;
  recoverableTaxAmount?: number;
  hasTaxInvoice?: boolean;
  status?: 'paid' | 'accrued' | 'cancelled';
  dueDate?: string;
  chequeStatus?: 'issued' | 'cleared' | 'returned';
  chequeDueDate?: string;
  chequeClearedDate?: string;
  createdBy?: string;
}

// --- SPECS DATABASE TYPES ---
export interface SpecCategory {
  id: keyof TechnicalSpecs;
  label: string;
  options: string[];
}

export interface SpecsDatabase {
  [key: string]: string[];
}


// --- PROJECT MANAGEMENT SYSTEM TYPES ---

export type ProjectStatus = 'not_started' | 'in_progress' | 'completed' | 'stopped';
export type PhaseStatus = 'not_started' | 'in_progress' | 'completed' | 'stopped' | 'late';
export type ProjectType = 'residential' | 'commercial' | 'maintenance' | 'modernization';
export type ProjectExecutionStatus = ProjectStatus;
export type ProjectApprovalStatus = 'not_required' | 'pending' | 'approved' | 'rejected';

export interface ProjectExecutionApproval {
  id: string;
  title: string;
  status: ProjectApprovalStatus;
  kind?: 'delivery';
  decidedAt?: string;
  decidedBy?: string;
  notes?: string;
}

export interface ProjectExecutionChecklistItem {
  id: string;
  title: string;
  completed: boolean;
  completedAt?: string;
  completedBy?: string;
  notes?: string;
}

export interface ProjectFile {
  id: string;
  name: string;
  url: string;
  type: 'contract' | 'invoice' | 'image' | 'other';
  date: string;
}

export interface ProjectCostBudget {
  purchases?: number;
  materials?: number;
  subcontracts?: number;
  labor?: number;
  expenses?: number;
}

export interface ProjectLaborAllocation {
  id: string;
  employeeId: string;
  employeeName: string;
  payrollId?: string;
  month: string; // YYYY-MM
  days?: number;
  hours?: number;
  amount: number;
  paid?: boolean;
  paidAmount?: number;
  notes?: string;
  createdAt?: string;
  createdBy?: string;
}

export interface ProjectActivityEntry {
  id: string;
  at: string;
  by?: string;
  action: string;
  details?: string;
}

export interface Project {
  id: string;
  number?: string;
  customerId?: string;
  customerPhone?: string;
  contractValueBeforeTax?: number;
  contractTaxAmount?: number;
  contractTotalValue?: number;
  costBudget?: ProjectCostBudget;
  targetMargin?: number;
  teamMemberIds?: string[];
  laborAllocations?: ProjectLaborAllocation[];
  activityLog?: ProjectActivityEntry[];
  name: string;
  type: ProjectType;
  startDate: string;
  endDate: string;
  totalExpectedCost: number;
  totalActualCost: number;
  status: ProjectStatus;
  notes: string;
  progress: number;
  clientName: string;
  contractId?: string;
  contractNumber?: string;
  managerId?: string;
  managerName?: string;
  siteName?: string;
  elevatorCount?: number;
  handoverDocumentId?: string | null;
  approvals?: ProjectExecutionApproval[];
  checklist?: ProjectExecutionChecklistItem[];
  attachments?: Attachment[];
  files?: ProjectFile[];
}

export interface ProjectPhase {
  notes?: string;
  id: string;
  projectId: string;
  name: string;
  phaseIndex: number;
  status: PhaseStatus;
  startDate: string;
  endDate: string;
  actualStartDate?: string;
  actualEndDate?: string;
  blocker?: { description: string; owner: string; dueDate: string } | null;
  expectedCost: number;
  actualCost: number;
  progressPercentage: number;
  assignedTo?: string; // Employee ID
  assignedToName?: string; // Employee Name
  approvals?: ProjectExecutionApproval[];
  checklist?: ProjectExecutionChecklistItem[];
}

// --- SUBCONTRACTING SYSTEM TYPES ---
export interface Subcontractor {
  updatedAt?: string;
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email?: string;
  specialty: string; // e.g., 'تركيب', 'صيانة', 'أعمال مدنية'
  nationalId?: string; // أو رقم السجل التجاري
  vatNumber?: string;
  address?: string;
  bankName?: string;
  bankAccountNumber?: string;
  notes?: string;
  rating?: 1 | 2 | 3 | 4 | 5;
  createdAt: string;
  status: 'active' | 'inactive';
}

export type SubcontractStatus = 'draft' | 'active' | 'completed' | 'cancelled';
export type SubcontractPaymentStatus = 'pending' | 'approved' | 'paid';

export interface SubcontractPayment {
  archived?: boolean;
  engineerApprovedAt?: string;
  financeApprovedAt?: string;
  updatedAt?: string;
  id: string;
  subcontractId: string;
  amount: number;
  grossWorkValue?: number;
  vatAmount?: number;
  retentionAmount?: number;
  advanceRecoveryAmount?: number;
  deductionsAmount?: number;
  description: string; // e.g., 'الدفعة الأولى', 'إنجاز 50%'
  dueDate: string;
  status: SubcontractPaymentStatus;
  paymentMethod?: 'cash' | 'transfer' | 'check';
  paymentDate?: string;
  referenceNumber?: string;
  bankAccountId?: string; // A-03: liquidity ledger link
  chequeStatus?: 'issued' | 'cleared' | 'returned';
  chequeDueDate?: string;
  chequeClearedDate?: string;
  progressPercentage?: number; // لربط الدفعة بنسبة الإنجاز
  notes?: string;
}

export interface Subcontract {
  archived?: boolean;
  advancePaymentAmount?: number;
  updatedAt?: string;
  id: string;
  number: string; // e.g., SUB-2024-001
  subcontractorId: string;
  subcontractorName: string; // Cached
  projectId: string; // ربط بالمشروع الأساسي
  projectName?: string; // Cached
  date: string;
  totalAmount: number;
  scopeOfWork: string;
  startDate: string;
  endDate: string;
  status: SubcontractStatus;
  payments: SubcontractPayment[];
  attachments?: Attachment[];
  notes?: string;
  progressPercentage: number; // نسبة الإنجاز الكلية للمقاول
}

export type SubcontractWorkOrderStatus = 'draft' | 'issued' | 'in_progress' | 'completed' | 'cancelled';
export interface SubcontractWorkOrder {
  id: string;
  companyId: string;
  subcontractId: string;
  subcontractorId: string;
  number: string;
  title: string;
  scopeOfWork: string;
  status: SubcontractWorkOrderStatus;
  issueDate: string;
  dueDate?: string;
  assignedTo?: string;
  estimatedAmount: number;
  actualAmount?: number;
  notes?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type SubcontractReceiptStatus = 'draft' | 'submitted' | 'accepted' | 'rejected';
export type SubcontractReceiptType = 'material' | 'work' | 'partial' | 'final';
export interface SubcontractReceipt {
  id: string;
  companyId: string;
  subcontractId: string;
  workOrderId?: string;
  number: string;
  type: SubcontractReceiptType;
  status: SubcontractReceiptStatus;
  receiptDate: string;
  description: string;
  quantity?: number;
  amount?: number;
  receivedBy?: string;
  acceptedBy?: string;
  acceptedAt?: string;
  rejectionReason?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type SubcontractVoucherType = 'payment' | 'advance' | 'retention_release' | 'deduction';
export type SubcontractVoucherStatus = 'draft' | 'approved' | 'paid' | 'cancelled';
export interface SubcontractVoucher {
  archived?: boolean;
  id: string;
  companyId: string;
  subcontractId: string;
  certificateId?: string;
  number: string;
  type: SubcontractVoucherType;
  status: SubcontractVoucherStatus;
  amount: number;
  voucherDate: string;
  paymentDate?: string;
  paymentMethod?: 'cash' | 'transfer' | 'check';
  referenceNumber?: string;
  description: string;
  approvedBy?: string;
  bankAccountId?: string; // A-03: liquidity ledger link
  chequeStatus?: 'issued' | 'cleared' | 'returned';
  chequeDueDate?: string;
  chequeClearedDate?: string;
  paidAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SubcontractAccountEntry {
  bucket?: 'payable' | 'advance' | 'retention';
  date: string;
  number: string;
  contractNumber?: string;
  projectName?: string;
  type: 'contract' | 'certificate' | 'payment' | 'voucher' | 'deduction';
  description: string;
  debit: number;
  credit: number;
  balance: number;
  referenceId: string;
  certificateBreakdown?: {
    grossWorkValue: number;
    vatAmount: number;
    retentionAmount: number;
    advanceRecoveryAmount: number;
    deductionsAmount: number;
  };
}

// --- CUSTOMER MANAGEMENT TYPES ---
export type CustomerStatus = 'new' | 'contacted' | 'meeting_scheduled' | 'proposal_sent' | 'negotiation' | 'contracted' | 'lost';

export interface CustomerNote {
  id: string;
  date: string;
  content: string;
  type: 'note' | 'call' | 'meeting' | 'email';
  addedBy?: string;
}

export interface CustomerContact {
  id: string;
  name: string;
  role?: string;
  phone?: string;
  email?: string;
  isPrimary?: boolean;
}

export interface Customer {
  followUpOwner?: string;
  followUpDate?: string;
  primaryContactName?: string;
  contacts?: CustomerContact[];
  nationalAddressShort?: string;
  id: string;
  fullName: string;
  phone: string;
  email: string;
  address: string;
  type: 'individual' | 'company' | 'contractor';
  status: CustomerStatus;
  companyName?: string;
  vatNumber?: string;
  nationalId?: string;
  notes: CustomerNote[];
  createdAt: string;
  lastContactDate: string;
}

// --- HR & COMMISSION TYPES ---
export type EmployeeRole = 'sales' | 'technician' | 'admin' | 'manager';
export type EmployeeStatus = 'active' | 'vacation' | 'terminated';

export interface EmployeeDocument {
  title: string;
  expiryDate?: string; // safety certificates / documents, alerted 90/60/30
  referenceNumber?: string;
}

export interface Employee {
  id: string;
  name: string;
  role: EmployeeRole;
  department?: string; // Optional for compatibility with legacy HR records
  managerId?: string; // direct manager (employee id)
  linkedUserId?: string; // optional login user (app_users id)
  phone: string;
  email?: string;
  nationalId?: string; // New: IQAMA or ID
  nationalIdType?: 'saudi' | 'non_saudi'; // Important for GOSI
  nationality?: string;
  birthDate?: string;
  iqamaExpiry?: string;
  passportExpiry?: string;
  contractEndDate?: string;
  probationEndDate?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  bankName?: string;
  iban?: string; // data only (SA + 22 digits); no WPS file
  documents?: EmployeeDocument[];
  status: EmployeeStatus; // New: Status
  basicSalary: number;
  zeroSalaryReason?: string;
  housingAllowance?: number; // enters GOSI wage with basic
  transportAllowance?: number; // does not enter GOSI wage
  otherAllowances?: number; // does not enter GOSI wage
  otherAllowancesNote?: string;
  annualLeaveBalance?: number; // Days per year
  joinDate: string;
  custodyItems: string[];
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: string;
}

export interface Commission {
    payrollId?: string;
  id: string;
  employeeId: string;
  employeeName: string;
  contractId: string;
  contractNumber: string;
  contractValue: number;
  commissionPercentage: number;
  commissionAmount: number;
  status: 'pending' | 'approved' | 'paid' | 'rejected'; // Updated status flow
  accrualTrigger?: 'contract' | 'collection' | 'delivery';
  contractValueBeforeVat?: number; // governing basis, before VAT
  createdBy?: string;
  approvedBy?: string;
  approvedByName?: string;
  collectionEvidenceRef?: string;
  collectionConfirmedBy?: string;
  deliveryEvidenceRef?: string;
  deliveryConfirmedBy?: string;
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: string;
  date: string;
  approvalDate?: string;
  paymentDate?: string;
  notes?: string;
}

export interface HRPayrollRules {
  gosiRate: number; // Saudi employee share (default 9.75%)
  gosiEmployerRate?: number; // Saudi employer incl. hazards (11.75%)
  gosiResidentEmployerRate?: number; // resident hazards, employer only (2%)
  gosiWageCap?: number; // contributory wage cap on basic+housing
  daysPerMonth: number;
  hoursPerDay: number;
  commissionCapPercent?: number; // default 10
  overtimeMonthlyCapHours?: number; // default 120
  overtimeMultiplier?: number; // default 1.5
  overtimeRestDayMultiplier?: number; // default 1.5
  effectiveMonth?: string;
}

export interface PayrollRecord {
    overtimeAmount?: number;
  id: string;
  employeeId: string;
  employeeName: string;
  month: string; // Format: YYYY-MM
  basicSalary: number;
  housingAllowance: number;
  transportAllowance: number;
  otherAllowances: number;
  commissions: number; // approved commissions for this month
  bonuses: number;     // manual bonuses
  gosiDeduction: number;
  loanDeduction: number;
  absenceDeduction: number;
  otherDeductions: number; // manual deductions
  netSalary: number;
  paidAmount?: number;
  status: 'pending' | 'approved' | 'partial' | 'paid' | 'rejected';
  approvedAt?: string;
  approvedBy?: string;
  approvedByName?: string;
  generatedBy?: string;
  generatedByName?: string;
  employerGosiAmount?: number; // company cost, not a deduction
  gosiWage?: number;
  applyGosiDeduction?: boolean;
  gosiOverrideReason?: string;
  commissionIds?: string[];
  overtimeHours?: number;
  overtimeRestDayHours?: number;
  notes?: string;
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: string;
}

export interface EmployeeLoan {
  id: string;
  employeeId: string;
  amount: number;
  installmentsCount: number;
  monthlyInstallment: number;
  remainingAmount: number;
  startDate: string; // YYYY-MM
  status: 'active' | 'paid';
  notes?: string;
}

export interface AttendanceRecord {
    overtimeHours?: number;
    overtimeRestDayHours?: number; // rest-day / holiday hours, shown apart
    overtimeRate?: number; // derived (basic/30/8)x1.5 unless override reason
    overtimeRestDayRate?: number;
    overtimeDerivedRate?: number;
    overtimeRateOverrideReason?: string;
    overtimeStatus?: 'none' | 'pending' | 'approved' | 'rejected';
    overtimeEnteredBy?: string;
    overtimeApprovedBy?: string;
    overtimeApprovedByName?: string;
    deletedAt?: string;
    deletedBy?: string;
    deleteReason?: string;
  id: string;
  employeeId: string;
  month: string; // YYYY-MM
  absenceDays: number;
  delayHours: number;
  notes?: string;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  startDate: string;
  endDate: string;
  type: 'annual' | 'sick' | 'unpaid';
  status: 'pending' | 'approved' | 'rejected';
  notes?: string;
}

export interface EmployeePayment {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string;
  amount: number;
  paymentMethod: 'cash' | 'transfer' | 'check';
  referenceNumber?: string;
  description: string; // e.g., 'راتب شهر مارس 2024' or 'سلفة'
  payrollId?: string; // Link to specific payroll record if applicable
  bankAccountId?: string; // حساب البنك/الصندوق الذي خرجت منه الدفعة (دفتر السيولة)
  status: 'completed'; // Used for the HR side
}

// --- DOCUMENTS SYSTEM TYPES ---
export type DocumentCategory = 'gov' | 'contract' | 'employee' | 'project' | 'other';

export interface CompanyDocument {
  id: string;
  title: string;
  category: DocumentCategory;
  issueDate?: string;
  expiryDate?: string; // Important for alerts
  referenceNumber?: string;
  fileUrl: string;
  fileName: string;
  fileType: 'pdf' | 'image';
  notes?: string;
  createdAt: string;
}

// --- SMART ELEVATOR TYPES ---
export interface SmartElevator {
  id: string;
  qrCodeId: string; // Unique ID used in the QR
  projectName: string;
  location: string;
  type: string;
  machineNumber: string;
  installationDate: string;
  warrantyEndDate: string;
  lastMaintenance: string;
  nextMaintenance: string;
  status: 'active' | 'under_maintenance' | 'stopped' | 'out_of_service';
}

// --- ACTIVITY LOG TYPES ---
export interface UserLog {
  id: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  action: string;      // e.g., 'تسجيل دخول', 'إنشاء عرض سعر'
  details: string;     // e.g., 'عرض رقم Q-2024-001'
  module: string;      // e.g., 'المستخدمين', 'المبيعات'
  timestamp: string;   // ISO Date
}

// --- AUTH & USER TYPES ---
export type UserRole = 'admin' | 'sales' | 'accountant' | 'technician' | 'manager';

export type Permission =
  // Views
  | 'view_dashboard'
  | 'view_manager_dashboard'
  | 'view_bank_accounts' // Bank/cash ledger accounts (separate from manager dashboard)
  | 'view_approvals' // Approval register + limits (separate from manager dashboard)
  | 'view_users'
  | 'view_company_profile'
  | 'view_specs_manager'
  | 'view_forms'
  | 'view_customers'
  | 'view_hr'
  | 'view_smart_elevator'
  | 'view_calculator'
  | 'view_quotes'
  | 'view_invoices'
  | 'view_claims'
  | 'view_receipts'
  | 'view_expenses'
  | 'view_contracts'
  | 'view_warranties'
  | 'view_projects'
  | 'view_purchases'
  | 'view_documents'
  | 'view_reports'
  | 'view_activity_log' // New permission
  | 'view_inventory'
  | 'view_maintenance' // New view for maintenance module
  | 'view_maintenance_reports'
  | 'view_subcontracts' // New view for subcontracting
  // Actions
  | 'manage_users' // Create/Delete Users
  | 'delete_records' // General delete permission
  | 'approve_payments' // For managers/accountants
  | 'edit_company_settings'
  // Fine-grained document actions (invoices / contracts). A custom list
  // can grant create without edit/delete; the rest goes through manager
  // change requests. Enforced server-side (migration 20270102150000).
  | 'create_invoices' | 'edit_invoices' | 'delete_invoices'
  | 'approve_invoices' | 'print_invoices' | 'export_invoices'
  | 'create_contracts' | 'edit_contracts' | 'delete_contracts'
  | 'approve_contracts' | 'print_contracts' | 'export_contracts'
  | 'manage_maintenance_tickets'
  | 'manage_maintenance_schedule'
  | 'manage_maintenance_parts'
  | 'close_maintenance_tickets';

export interface User {
  id: string;
  username: string;
  password?: string; // Only used for verification, not displayed
  name: string;
  role: UserRole;
  status: 'active' | 'inactive';
  lastLogin?: string;
  customPermissions?: Permission[]; // New field for granular control
  phone?: string; // WhatsApp OTP login phone (admin-managed)
}

export enum AIRequestType {
  GENERATE_SPEC = 'GENERATE_SPEC',
  IMPROVE_TEXT = 'IMPROVE_TEXT'
}

export type SystemView = 'dashboard' | 'quotes' | 'invoices' | 'receipts' | 'contracts' | 'projects' | 'company_profile' | 'specs_manager' | 'customers' | 'purchases' | 'warranties' | 'calculator' | 'claims' | 'expenses' | 'hr' | 'smart_elevator' | 'users' | 'forms' | 'documents' | 'activity_log' | 'inventory' | 'financial_report' | 'maintenance' | 'subcontracts' | 'manager_dashboard';

// --- PERMISSIONS CONFIGURATION ---
export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  admin: [], // Admin gets everything by default in logic
  manager: [
    'view_dashboard', 'view_manager_dashboard', 'view_bank_accounts', 'view_approvals', 'view_quotes', 'view_contracts', 'view_customers',
    'view_invoices', 'view_receipts', 'view_expenses', 'view_purchases',
    'view_claims', 'view_projects', 'view_hr', 'view_smart_elevator',
    'view_reports', 'view_warranties', 'view_calculator', 'view_specs_manager',
    'view_documents', 'view_forms', 'view_company_profile', 'view_activity_log',
    'approve_payments', 'delete_records', 'edit_company_settings', 'view_inventory',
    'create_invoices', 'edit_invoices', 'delete_invoices', 'approve_invoices', 'print_invoices', 'export_invoices',
    'create_contracts', 'edit_contracts', 'delete_contracts', 'approve_contracts', 'print_contracts', 'export_contracts',
    'view_maintenance', 'view_maintenance_reports', 'manage_maintenance_tickets', 'manage_maintenance_schedule', 'manage_maintenance_parts', 'close_maintenance_tickets', 'view_subcontracts'
  ],
  // Sales may create/print contracts by default; editing or deleting a
  // contract requires a manager change request unless a custom list
  // explicitly grants edit_contracts/delete_contracts. Stored custom
  // permissions of existing users are untouched by this template change.
  sales: [
    'view_dashboard', 'view_customers', 'view_quotes', 'view_contracts',
    'create_contracts', 'print_contracts',
    'view_calculator', 'view_forms', 'view_warranties', 'view_smart_elevator'
  ],
  accountant: [
    'view_dashboard', 'view_bank_accounts', 'view_approvals', 'approve_payments',
    'view_invoices', 'view_receipts', 'view_expenses',
    'view_purchases', 'view_claims', 'view_hr', 'view_contracts', 'view_documents', 'view_inventory', 'view_projects',
    'create_invoices', 'edit_invoices', 'delete_invoices', 'print_invoices', 'export_invoices',
    'create_contracts', 'edit_contracts', 'delete_contracts', 'print_contracts', 'export_contracts',
    'view_subcontracts', 'view_maintenance', 'view_maintenance_reports', 'manage_maintenance_parts'
  ],
  technician: [
    'view_dashboard', 'view_projects', 'view_smart_elevator', 'view_specs_manager',
    'view_warranties', 'view_forms', 'view_documents', 'view_maintenance', 'manage_maintenance_tickets', 'manage_maintenance_schedule'
  ]
};

// Export ALL Permissions for UI Generation
export const ALL_PERMISSIONS: { id: Permission, label: string, type: 'view' | 'action' }[] = [
  { id: 'view_dashboard', label: 'الرئيسية', type: 'view' },
  { id: 'view_manager_dashboard', label: 'لوحة المدير', type: 'view' },
  { id: 'view_bank_accounts', label: 'الحسابات البنكية', type: 'view' },
  { id: 'view_approvals', label: 'سجل الاعتمادات وحدودها', type: 'view' },
  { id: 'view_customers', label: 'العملاء', type: 'view' },
  { id: 'view_quotes', label: 'عروض الأسعار', type: 'view' },
  { id: 'view_contracts', label: 'العقود', type: 'view' },
  { id: 'view_projects', label: 'المشاريع', type: 'view' },
  { id: 'view_invoices', label: 'الفواتير', type: 'view' },
  { id: 'view_purchases', label: 'المشتريات', type: 'view' },
  { id: 'view_inventory', label: 'المخزون', type: 'view' },
  { id: 'view_receipts', label: 'سندات القبض', type: 'view' },
  { id: 'view_expenses', label: 'المصروفات', type: 'view' },
  { id: 'view_claims', label: 'المطالبات', type: 'view' },
  { id: 'view_hr', label: 'الموارد البشرية', type: 'view' },
  { id: 'view_documents', label: 'الوثائق', type: 'view' },
  { id: 'view_forms', label: 'النماذج', type: 'view' },
  { id: 'view_warranties', label: 'الضمانات', type: 'view' },
  { id: 'view_smart_elevator', label: 'المصعد الذكي', type: 'view' },
  { id: 'view_calculator', label: 'الحاسبة', type: 'view' },
  { id: 'view_company_profile', label: 'ملف الشركة', type: 'view' },
  { id: 'view_specs_manager', label: 'قاعدة البيانات', type: 'view' },
  { id: 'view_users', label: 'إدارة المستخدمين', type: 'view' },
  { id: 'view_activity_log', label: 'سجل النشاطات', type: 'view' },
  { id: 'view_maintenance', label: 'الصيانة والتذاكر', type: 'view' },
  { id: 'view_maintenance_reports', label: 'تقارير الصيانة والتكلفة', type: 'view' },
  { id: 'view_subcontracts', label: 'عقود مقاولي الباطن', type: 'view' },
  { id: 'view_reports', label: 'التقارير المالية', type: 'view' },

  { id: 'create_invoices', label: 'إنشاء فواتير', type: 'action' },
  { id: 'edit_invoices', label: 'تعديل فواتير', type: 'action' },
  { id: 'delete_invoices', label: 'حذف فواتير', type: 'action' },
  { id: 'approve_invoices', label: 'اعتماد طلبات الفواتير', type: 'action' },
  { id: 'print_invoices', label: 'طباعة فواتير', type: 'action' },
  { id: 'export_invoices', label: 'تصدير فواتير', type: 'action' },
  { id: 'create_contracts', label: 'إنشاء عقود', type: 'action' },
  { id: 'edit_contracts', label: 'تعديل عقود', type: 'action' },
  { id: 'delete_contracts', label: 'حذف عقود', type: 'action' },
  { id: 'approve_contracts', label: 'اعتماد طلبات العقود', type: 'action' },
  { id: 'print_contracts', label: 'طباعة عقود', type: 'action' },
  { id: 'export_contracts', label: 'تصدير عقود', type: 'action' },
  { id: 'manage_users', label: 'إضافة/حذف مستخدمين', type: 'action' },
  { id: 'delete_records', label: 'حذف السجلات (فواتير/عقود)', type: 'action' },
  { id: 'approve_payments', label: 'اعتماد العمولات والصرف', type: 'action' },
  { id: 'edit_company_settings', label: 'تعديل إعدادات الشركة', type: 'action' },
  { id: 'manage_maintenance_tickets', label: 'إدارة تذاكر الصيانة', type: 'action' },
  { id: 'manage_maintenance_schedule', label: 'إدارة مواعيد الصيانة', type: 'action' },
  { id: 'manage_maintenance_parts', label: 'إدارة قطع غيار الصيانة والتكلفة', type: 'action' },
  { id: 'close_maintenance_tickets', label: 'إغلاق واعتماد تذاكر الصيانة', type: 'action' },
];

// --- Maintenance & Ticketing Types ---
export interface MaintenanceAsset {
  _revision?: string;
  id: string;
  customerId: string;
  contractId?: string;
  name: string;
  location: string;
  serialNumber?: string;
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt: string;
}

export interface MaintenanceContract {
  _revision?: string;
  warrantyId?: string;
  projectName?: string;
  location?: string;
  elevatorType?: string;
  elevatorCount?: number;
  machineNumber?: string;
  capacity?: string;
  stops?: string;
  id: string;
  number: string;          // e.g. MC-2023-001
  customerId: string;      // Related Customer ID
  startDate: string;
  endDate: string;
  visitsPerYear: number;   // Number of routine visits
  amount: number;          // Contract Value
  status: 'active' | 'expired' | 'cancelled';
  notes?: string;
}

export type TicketPriority = 'low' | 'medium' | 'high' | 'critical';
/** Ticket workflow statuses. Legacy values remain valid for old records. */
export type TicketStatus = 'open' | 'in_progress' | 'on_hold' | 'awaiting_parts' | 'awaiting_customer' | 'resolved' | 'closed' | 'cancelled';
export type TicketType = 'routine' | 'emergency' | 'installation';

export type TicketEventType = 'created' | 'updated' | 'status_changed' | 'assigned' | 'commented' | 'resolved' | 'closed' | 'deleted';

export interface MaintenanceTicketEvent {
  id: string;
  ticketId: string;
  type: TicketEventType;
  description: string;
  actorId?: string;
  actorName?: string;
  fromStatus?: TicketStatus;
  toStatus?: TicketStatus;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface MaintenanceTicket {
  technicianContactAllowed?: boolean;
  engineerInstructions?: string;
  _revision?: string;
  id: string;
  number: string;          // e.g. TKT-2023-001
  customerId: string;
  contractId?: string;     // Optional if not under contract
  type: TicketType;
  priority: TicketPriority;
  description: string;
  technicianId?: string;   // Assigned from HR context
  visitId?: string;        // Linked field visit / work order
  reportedDate: string;
    /** Target date for resolving the ticket, calculated from its priority. */
    slaDueDate?: string;
  slaResponseDueDate?: string;
  slaResolutionDueDate?: string;
  firstResponseAt?: string;
  resolvedAt?: string;
  closedAt?: string;
  slaBreached?: boolean;
  resolvedDate?: string;
  status: TicketStatus;
  elevatorLocation: string; // Information on where the elevator is located inside the property
  /** Optional stable asset/elevator reference; old tickets may only have elevatorLocation. */
  assetId?: string;
  elevatorId?: string;
  elevatorNumber?: string;
  assetType?: 'elevator' | 'escalator' | 'other';
  resolution?: string;
  rootCause?: string;
  closedDate?: string;
  lastUpdatedAt?: string;
  notes?: string;
  /** قطع الغيار والعمل الميداني المسجلان أثناء معالجة التذكرة. */
  partsUsed?: MaintenancePartUsage[];
  laborCost?: number;
  actualDurationMinutes?: number;
  attachments?: Attachment[];
  customerSignature?: string;
}

/** Lifecycle of a planned field visit. `pending` is retained for legacy rows. */
export type VisitStatus = 'pending' | 'completed' | 'missed' | 'rescheduled' | 'cancelled';
export type MaintenanceVisitType = 'preventive' | 'corrective' | 'inspection' | 'emergency';
export type WorkOrderStatus = 'not_started' | 'in_progress' | 'on_hold' | 'completed' | 'cancelled';

export interface MaintenanceVisit {
  technicianContactAllowed?: boolean;
  engineerInstructions?: string;
  _revision?: string;
  id: string;
  contractId: string;
  scheduledDate: string; // YYYY-MM-DD
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  completedDate?: string; // YYYY-MM-DD
  technicianId?: string; // ID from HR
  ticketId?: string; // Linked fault ticket / work order
  /** Preventive/corrective classification used by ERP reporting. */
  visitType?: MaintenanceVisitType;
  /** Stable occurrence number within a contract schedule. */
  sequenceNumber?: number;
  /** Stable key used to reconcile recurring contract visits without duplicates. */
  recurrenceKey?: string;
  /** Expected effort; used when a visit has no explicit end time. */
  plannedDurationMinutes?: number;
  /** Actual field execution timestamps, kept separate from the scheduled slot. */
  actualStartAt?: string;
  actualEndAt?: string;
  /** Optional asset/elevator and site information for technician dispatch. */
  assetId?: string;
  location?: string;
  priority?: TicketPriority;
  rescheduleReason?: string;
  workOrderStatus?: WorkOrderStatus;
  workOrderNotes?: string;
  workOrderResult?: string;
  status: VisitStatus;
  notes?: string;
  partsUsed?: MaintenancePartUsage[];
  laborCost?: number;
  actualDurationMinutes?: number;
  attachments?: Attachment[];
  customerSignature?: string;
}

export interface MaintenancePartUsage {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  recordedAt: string;
  technicianId?: string;
  notes?: string;
}

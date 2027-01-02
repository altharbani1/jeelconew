import React, { useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext.tsx';
import { DataProvider, useData } from './contexts/DataContext.tsx';
import { useSales } from './contexts/SalesContext.tsx';
import { useHR } from './contexts/HRContext.tsx';
import { useProject } from './contexts/ProjectContext.tsx';
import { useInventory } from './contexts/InventoryContext.tsx';
import { usePurchase } from './contexts/PurchaseContext.tsx';
import { useMaintenance } from './contexts/MaintenanceContext.tsx';
import { useSubcontract } from './contexts/SubcontractContext.tsx';
import { useManager } from './contexts/ManagerContext.tsx';
import { SystemNav } from './components/SystemNav.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
const Dashboard = React.lazy(() => import('./components/Dashboard.tsx').then(module => ({ default: module.Dashboard })));
const ManagerDashboard = React.lazy(() => import('./components/ManagerDashboard.tsx').then(module => ({ default: module.ManagerDashboard })));
const FirstRunSetup = React.lazy(() => import('./components/FirstRunSetup.tsx').then(module => ({ default: module.FirstRunSetup })));
import { useSupabaseAuth } from './contexts/SupabaseAuthContext.tsx';

import { SystemView } from './types.ts';

const QuoteModule = React.lazy(() => import('./components/QuoteModule.tsx').then(module => ({ default: module.QuoteModule })));
const ReceiptModule = React.lazy(() => import('./components/ReceiptModule.tsx').then(module => ({ default: module.ReceiptModule })));
const InvoiceModule = React.lazy(() => import('./components/InvoiceModule.tsx').then(module => ({ default: module.InvoiceModule })));
const ContractModule = React.lazy(() => import('./components/ContractModule.tsx').then(module => ({ default: module.ContractModule })));
const ProjectModule = React.lazy(() => import('./components/ProjectModule.tsx').then(module => ({ default: module.ProjectModule })));
const CompanyProfileModule = React.lazy(() => import('./components/CompanyProfileModule.tsx').then(module => ({ default: module.CompanyProfileModule })));
const SpecsManagerModule = React.lazy(() => import('./components/SpecsManagerModule.tsx').then(module => ({ default: module.SpecsManagerModule })));
const CustomerModule = React.lazy(() => import('./components/CustomerModule.tsx').then(module => ({ default: module.CustomerModule })));
const PurchaseModule = React.lazy(() => import('./components/PurchaseModule.tsx').then(module => ({ default: module.PurchaseModule })));
const WarrantyModule = React.lazy(() => import('./components/WarrantyModule.tsx').then(module => ({ default: module.WarrantyModule })));
const CostCalculatorModule = React.lazy(() => import('./components/CostCalculatorModule.tsx').then(module => ({ default: module.CostCalculatorModule })));
const FinancialClaimModule = React.lazy(() => import('./components/FinancialClaimModule.tsx').then(module => ({ default: module.FinancialClaimModule })));
const ExpenseModule = React.lazy(() => import('./components/ExpenseModule.tsx').then(module => ({ default: module.ExpenseModule })));
const HRModule = React.lazy(() => import('./components/HRModule.tsx').then(module => ({ default: module.HRModule })));
const SmartElevatorModule = React.lazy(() => import('./components/SmartElevatorModule.tsx').then(module => ({ default: module.SmartElevatorModule })));
const UserManagementModule = React.lazy(() => import('./components/UserManagementModule.tsx').then(module => ({ default: module.UserManagementModule })));
const FormsModule = React.lazy(() => import('./components/FormsModule.tsx').then(module => ({ default: module.FormsModule })));
const DocumentsModule = React.lazy(() => import('./components/DocumentsModule.tsx').then(module => ({ default: module.DocumentsModule })));
const ActivityLogModule = React.lazy(() => import('./components/ActivityLogModule.tsx').then(module => ({ default: module.ActivityLogModule })));
const InventoryModule = React.lazy(() => import('./components/InventoryModule.tsx').then(module => ({ default: module.InventoryModule })));
const FinancialReportModule = React.lazy(() => import('./components/FinancialReportModule.tsx').then(module => ({ default: module.FinancialReportModule })));
const MaintenanceModule = React.lazy(() => import('./components/MaintenanceModule.tsx').then(module => ({ default: module.MaintenanceModule })));
const SubcontractModule = React.lazy(() => import('./components/SubcontractModule.tsx').then(module => ({ default: module.SubcontractModule })));

const MainApp: React.FC = () => {
  const { currentUser, authError, hasPermission } = useAuth();
  const { syncStatus: dataSync } = useData();
  const { syncStatus: salesSync } = useSales();
  const { syncStatus: hrSync } = useHR();
  const { syncStatus: projSync } = useProject();
  const { syncStatus: invSync } = useInventory();
  const { syncStatus: purchSync } = usePurchase();
  const { syncStatus: maintSync } = useMaintenance();
  const { syncStatus: subcSync } = useSubcontract();
  const { syncStatus: managerSync } = useManager();

  const [currentView, setCurrentView] = useState<SystemView>(() =>
    new URLSearchParams(window.location.search).has('maintenanceAsset') ? 'maintenance' : 'dashboard');

  const activeSyncStatus = (() => {
    if (currentView === 'specs_manager' || currentView === 'company_profile') return dataSync;
    if (['quotes', 'customers', 'invoices', 'receipts'].includes(currentView)) return salesSync;
    if (currentView === 'hr') return hrSync;
    if (currentView === 'projects') return projSync;
    if (currentView === 'inventory') return invSync;
    if (currentView === 'purchases') return purchSync;
    if (currentView === 'maintenance') return maintSync;
    if (currentView === 'subcontracts') return subcSync;
    if (currentView === 'manager_dashboard') return managerSync;

    const statuses = [dataSync, salesSync, hrSync, projSync, invSync, purchSync, maintSync, subcSync];
    return statuses.includes('syncing') ? 'syncing' : statuses.every(status => status === 'error') ? 'error' : 'synced';
  })();

  const viewPermissions = {"dashboard":"view_dashboard","manager_dashboard":"view_manager_dashboard","customers":"view_customers","quotes":"view_quotes","contracts":"view_contracts","projects":"view_projects","invoices":"view_invoices","receipts":"view_receipts","expenses":"view_expenses","purchases":"view_purchases","inventory":"view_inventory","claims":"view_claims","hr":"view_hr","documents":"view_documents","forms":"view_forms","users":"view_users","warranties":"view_warranties","smart_elevator":"view_smart_elevator","calculator":"view_calculator","financial_report":"view_reports","maintenance":"view_maintenance","company_profile":"view_company_profile","specs_manager":"view_specs_manager","activity_log":"view_activity_log","subcontracts":"view_subcontracts"} as const;
  const canOpenView = hasPermission(viewPermissions[currentView as keyof typeof viewPermissions]);
  if (!currentUser) {
    // SupabaseAuthProvider already authenticated the user. The legacy local
    // login screen is intentionally not rendered: cloud login is the only
    // user-facing authentication flow.
    return <div className="min-h-screen flex items-center justify-center bg-gray-900 text-white p-6 text-center">{authError || 'جاري تجهيز حسابك...'}</div>;
  }

  return (
    <div className="flex flex-col md:flex-row w-full app-viewport overflow-hidden bg-gray-100 print:h-auto print:min-h-screen print:block print:overflow-visible">
      <SystemNav currentView={currentView} setView={setCurrentView} syncStatus={activeSyncStatus} />
      <main className="flex-1 min-h-0 min-w-0 relative flex flex-col overflow-hidden print:h-auto print:min-h-screen print:block print:overflow-visible">
        {canOpenView ? <ErrorBoundary resetKey={currentView}><React.Suspense fallback={<p role="status" className="p-4">جارٍ تحميل القسم…</p>}>
        {currentView === 'dashboard' && <Dashboard setView={setCurrentView} />}
        {currentView === 'manager_dashboard' && <ManagerDashboard setView={setCurrentView} />}
        {currentView === 'users' && <UserManagementModule />}
        {currentView === 'activity_log' && <ActivityLogModule />}
        {currentView === 'company_profile' && <CompanyProfileModule />}
        {currentView === 'specs_manager' && <SpecsManagerModule />}
        {currentView === 'customers' && <CustomerModule />}
        {currentView === 'calculator' && <CostCalculatorModule />}
        {currentView === 'quotes' && <QuoteModule />}
        {currentView === 'invoices' && <InvoiceModule />}
        {currentView === 'claims' && <FinancialClaimModule />}
        {currentView === 'receipts' && <ReceiptModule onSwitchVoucher={kind => setCurrentView(kind === 'receipt' ? 'receipts' : 'expenses')} />}
        {currentView === 'expenses' && <ExpenseModule onSwitchVoucher={kind => setCurrentView(kind === 'receipt' ? 'receipts' : 'expenses')} />}
        {currentView === 'contracts' && <ContractModule />}
        {currentView === 'projects' && <ProjectModule />}
        {currentView === 'purchases' && <PurchaseModule />}
        {currentView === 'inventory' && <InventoryModule />}
        {currentView === 'warranties' && <WarrantyModule />}
        {currentView === 'hr' && <HRModule />}
        {currentView === 'smart_elevator' && <SmartElevatorModule />}
        {currentView === 'forms' && <FormsModule />}
        {currentView === 'documents' && <DocumentsModule />}
        {currentView === 'financial_report' && <FinancialReportModule />}
        {currentView === 'maintenance' && <MaintenanceModule />}
        {currentView === 'subcontracts' && <SubcontractModule />}
        </React.Suspense></ErrorBoundary> : <p role="alert" className="p-6">لا تملك صلاحية فتح هذا القسم.</p>}
      </main>
    </div>
  );
};

import { InventoryProvider } from './contexts/InventoryContext.tsx';
import { SalesProvider } from './contexts/SalesContext.tsx';
import { ProjectProvider } from './contexts/ProjectContext.tsx';
import { HRProvider } from './contexts/HRContext.tsx';
import { PurchaseProvider } from './contexts/PurchaseContext.tsx';
import { ElevatorProvider } from './contexts/ElevatorContext.tsx';
import { MaintenanceProvider } from './contexts/MaintenanceContext.tsx';
import { SubcontractProvider } from './contexts/SubcontractContext.tsx';
import { ManagerProvider } from './contexts/ManagerContext.tsx';

const Technician = React.lazy(() => import('./components/Technician'));

const App: React.FC = () => {
  const { user: cloudUser, loading: cloudLoading } = useSupabaseAuth();

  React.useEffect(() => {
    if (!cloudUser) return;
    if (cloudUser.role === 'technician') history.replaceState(null, '', '/technician');
    else if (location.pathname === '/technician') history.replaceState(null, '', '/');
  }, [cloudUser?.role]);

  if (cloudLoading) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-900 text-white">جاري تجهيز المزامنة السحابية...</div>;
  }

  if (!cloudUser) {
    return <React.Suspense fallback="…"><FirstRunSetup /></React.Suspense>;
  }

  if (cloudUser.role === 'technician') {
    return <ErrorBoundary label="بوابة الفني"><React.Suspense fallback="…"><Technician key={cloudUser.id} /></React.Suspense></ErrorBoundary>;
  }
  if (!['admin','manager','sales','accountant'].includes(cloudUser.role || '')) return <React.Suspense fallback="…"><FirstRunSetup /></React.Suspense>;

  return (
    <AuthProvider cloudUser={cloudUser}>
      <DataProvider>
        <ProjectProvider>
          <SalesProvider>
            <InventoryProvider>
              <HRProvider>
                <PurchaseProvider>
                  <ElevatorProvider>
                    <MaintenanceProvider>
                      <SubcontractProvider>
                        <ManagerProvider>
                          <MainApp />
                        </ManagerProvider>
                      </SubcontractProvider>
                    </MaintenanceProvider>
                  </ElevatorProvider>
                </PurchaseProvider>
              </HRProvider>
            </InventoryProvider>
          </SalesProvider>
        </ProjectProvider>
      </DataProvider>
    </AuthProvider>
  );
};

export default App;

import React from 'react';
import { ArrowLeft, CheckCircle2, Printer } from 'lucide-react';
import { useInventory } from '../../contexts/InventoryContext';
import { useProject } from '../../contexts/ProjectContext';
import { getMaterialIssueCost } from '../../lib/projectMaterialCosts';
import { deriveProjectExecution } from '../../lib/projectExecution';

export const ProjectReports: React.FC<{ projectId: string; report: 'statement' | 'client_report'; onBack: () => void }> = ({projectId: selectedProjectId, report, onBack}) => {
    const {projects, phases, expenses: allExpenses} = useProject();
    const {supplierProducts, inventoryTransactions} = useInventory();
    const getProjectFinancials = (id: string) => {
        const expenses = allExpenses.filter(item => item.projectId === id);
        const materials = inventoryTransactions.filter(item => item.type === 'out' && item.referenceSource === 'project' && item.referenceId === id);
        const totalExpenses = expenses.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
        const totalMaterialsCost = materials.reduce((sum, item) => sum + (getMaterialIssueCost(item) ?? 0), 0);
        return {expenses, materials, totalCost: totalExpenses + totalMaterialsCost, totalExpenses, totalMaterialsCost};
    };

    // --- Statement View ---
    const renderProjectStatement = () => {
        if (!selectedProjectId) return null;
        const project = projects.find(p => p.id === selectedProjectId);
        if (!project) return null;

        const { expenses, materials, totalCost, totalExpenses, totalMaterialsCost } = getProjectFinancials(selectedProjectId);

        // Merge and sort transactions
        const transactions = [
            ...expenses.map(e => ({ date: e.date, type: 'expense', desc: e.description || e.paidTo, amount: e.amount, ref: e.number, cat: 'مصروفات' })),
            ...materials.map(m => {
                const prod = supplierProducts.find(p => p.id === m.productId);
                return { date: m.date, type: 'material', desc: `صرف من المستودع: ${m.productName} (${m.quantity} ${prod?.unit || 'حبة'})`, amount: getMaterialIssueCost(m), ref: m.id.slice(-6), cat: 'مواد مستودع' }
            })
        ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        return (
            <div className="project-report-view min-w-0 flex-1 bg-gray-200 p-3 md:p-8 overflow-auto flex justify-center items-start print:p-0 print:bg-white print:w-full print:block print:overflow-visible">
                <div className="project-report-page bg-white shadow-2xl w-[210mm] min-h-[297mm] p-0 relative flex flex-col print:shadow-none print:w-full print:min-h-0 print:h-auto">
                    {/* Header */}
                    <div className="px-10 py-6 border-b-2 border-jilco-900 flex justify-between items-center">
                        <div className="w-1/3 text-right">
                            <h1 className="text-xl font-black text-jilco-900">جيلكو للمصاعد</h1>
                            <p className="text-xs font-bold text-gray-500">JILCO ELEVATORS</p>
                        </div>
                        <div className="w-1/3 text-center">
                            <h2 className="text-2xl font-black text-black border-2 border-black px-4 py-1 inline-block rounded-lg uppercase">كشف حساب مشروع</h2>
                        </div>
                        <div className="w-1/3 text-left">
                            <p className="text-xs font-bold text-gray-500">تاريخ التقرير</p>
                            <p className="font-mono text-sm">{new Date().toLocaleDateString('en-GB')}</p>
                        </div>
                    </div>

                    {/* Project Info */}
                    <div className="px-10 py-6 bg-gray-50 border-b border-gray-200">
                        <div className="grid grid-cols-2 gap-6">
                            <div>
                                <p className="text-xs font-bold text-gray-500 mb-1">اسم المشروع</p>
                                <h3 className="text-lg font-black text-jilco-900">{project.name}</h3>
                            </div>
                            <div>
                                <p className="text-xs font-bold text-gray-500 mb-1">العميل</p>
                                <h3 className="text-lg font-black text-gray-800">{project.clientName}</h3>
                            </div>
                            <div>
                                <p className="text-xs font-bold text-gray-500 mb-1">تاريخ البداية</p>
                                <p className="font-mono font-bold text-black">{project.startDate}</p>
                            </div>
                            <div>
                                <p className="text-xs font-bold text-gray-500 mb-1">الميزانية التقديرية</p>
                                <p className="font-mono font-bold text-black">{project.totalExpectedCost.toLocaleString()} SAR</p>
                            </div>
                        </div>
                    </div>

                    {/* Summary Cards */}
                    <div className="px-10 py-6 grid grid-cols-3 gap-4">
                        <div className="bg-red-50 p-4 rounded-xl border border-red-100 text-center">
                            <p className="text-xs font-bold text-red-800 mb-1">مصروفات إدارية ونثرية</p>
                            <p className="text-xl font-black text-red-600 font-mono">{totalExpenses.toLocaleString()}</p>
                        </div>
                        <div className="bg-purple-50 p-4 rounded-xl border border-purple-100 text-center">
                            <p className="text-xs font-bold text-purple-800 mb-1">مسحوبات من المخزون</p>
                            <p className="text-xl font-black text-purple-600 font-mono">{totalMaterialsCost.toLocaleString()}</p>
                        </div>
                        <div className="bg-jilco-900 p-4 rounded-xl text-white text-center shadow-lg">
                            <p className="text-xs font-bold text-gray-300 mb-1">إجمالي المصروفات والمواد</p>
                            <p className="text-2xl font-black text-gold-400 font-mono">{totalCost.toLocaleString()}</p>
                        </div>
                    </div>

                    {/* Transaction Table */}
                    <div className="px-10 py-4 flex-1">
                        <h4 className="font-bold text-sm text-gray-800 mb-4 border-b pb-2">سجل العمليات المالية (تفصيلي)</h4>
                        {materials.some(item => getMaterialIssueCost(item) === null) && <p className="mb-3 text-xs text-gray-700">إجمالي التكلفة جزئي — توجد مسحوبات قديمة دون تكلفة تاريخية مسجلة، ولا تدخل ضمن الإجمالي.</p>}
                        <div className="overflow-x-auto print:overflow-visible"><table className="w-full min-w-[38rem] print:min-w-0 text-xs text-right border-collapse">
                            <thead>
                                <tr className="bg-gray-100 text-gray-700">
                                    <th className="p-2 border border-gray-300 w-10 text-center">#</th>
                                    <th className="p-2 border border-gray-300 w-24">التاريخ</th>
                                    <th className="p-2 border border-gray-300 w-24">النوع</th>
                                    <th className="p-2 border border-gray-300 w-24">رقم المرجع</th>
                                    <th className="p-2 border border-gray-300">البيان / الوصف</th>
                                    <th className="p-2 border border-gray-300 w-24 text-center">المبلغ</th>
                                </tr>
                            </thead>
                            <tbody>
                                {transactions.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-gray-400 font-bold">لا توجد عمليات مالية مسجلة</td></tr>}
                                {transactions.map((tx, idx) => (
                                    <tr key={idx} className="border border-gray-300">
                                        <td className="p-2 border border-gray-300 text-center">{idx + 1}</td>
                                        <td className="p-2 border border-gray-300 font-mono">{tx.date}</td>
                                        <td className="p-2 border border-gray-300">
                                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${tx.type === 'expense' ? 'bg-red-100 text-red-700' : tx.type === 'material' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                                                {tx.cat}
                                            </span>
                                        </td>
                                        <td className="p-2 border border-gray-300 font-mono font-bold">{tx.ref}</td>
                                        <td className="p-2 border border-gray-300 font-medium truncate max-w-[200px]">{tx.desc}</td>
                                        <td className="p-2 border border-gray-300 text-center font-mono font-bold">{tx.amount === null ? 'تكلفة تاريخية غير مسجلة' : tx.amount.toLocaleString()}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table></div>
                    </div>

                    {/* Actions (Hidden Print) */}
                    <div className="project-report-actions fixed bottom-8 left-1/2 -translate-x-1/2 flex gap-4 print:hidden">
                        <button onClick={() => window.print()} className="bg-jilco-900 text-white px-6 py-3 rounded-full font-bold shadow-lg hover:bg-black flex items-center gap-2" title="طباعة">
                            <Printer size={18} /> طباعة الكشف
                        </button>
                        <button onClick={onBack} className="bg-white text-gray-700 px-6 py-3 rounded-full font-bold shadow-lg hover:bg-gray-50 flex items-center gap-2 border border-gray-200" title="رجوع">
                            <ArrowLeft size={18} /> رجوع
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    // --- Client Progress Report ---
    const renderClientReport = () => {
        if (!selectedProjectId) return null;
        const project = projects.find(p => p.id === selectedProjectId);
        const projPhases = phases.filter(p => p.projectId === selectedProjectId);
        if (!project) return null;
        const progress = projPhases.length ? deriveProjectExecution(projPhases).progress : project.progress || 0;

        return (
            <div className="project-report-view min-w-0 flex-1 bg-gray-200 p-3 md:p-8 overflow-auto flex justify-center items-start print:p-0 print:bg-white print:w-full print:block print:overflow-visible">
                <div className="project-report-page bg-white shadow-2xl w-[210mm] min-h-[297mm] p-0 relative flex flex-col print:shadow-none print:w-full print:min-h-0 print:h-auto">
                    {/* Header */}
                    <div className="px-10 py-8 border-b-2 border-jilco-900 flex justify-between items-center">
                        <div className="w-1/3 text-right">
                            <h1 className="text-xl font-black text-jilco-900">جيلكو للمصاعد</h1>
                            <p className="text-xs font-bold text-gray-500">JILCO ELEVATORS</p>
                        </div>
                        <div className="w-1/3 text-center">
                            <h2 className="text-2xl font-black text-jilco-900 tracking-wider">تقرير إنجاز مشروع</h2>
                        </div>
                        <div className="w-1/3 text-left">
                            <p className="text-xs font-bold text-gray-500">تاريخ التقرير</p>
                            <p className="font-mono text-sm">{new Date().toLocaleDateString('en-GB')}</p>
                        </div>
                    </div>

                    {/* Project Info */}
                    <div className="px-10 py-8 bg-gray-50 border-b border-gray-200">
                        <div className="grid grid-cols-2 gap-8">
                            <div>
                                <p className="text-sm font-bold text-gray-500 mb-2">اسم المشروع</p>
                                <h3 className="text-2xl font-black text-jilco-900">{project.name}</h3>
                            </div>
                            <div>
                                <p className="text-sm font-bold text-gray-500 mb-2">اسم العميل</p>
                                <h3 className="text-2xl font-black text-gray-800">{project.clientName}</h3>
                            </div>
                            <div>
                                <p className="text-sm font-bold text-gray-500 mb-2">تاريخ بداية المشروع</p>
                                <p className="font-mono font-bold text-lg text-black">{project.startDate || 'غير محدد'}</p>
                            </div>
                            <div>
                                <p className="text-sm font-bold text-gray-500 mb-2">نسبة الإنجاز الكلية</p>
                                <div className="flex items-center gap-4">
                                    <div className="w-full bg-gray-200 rounded-full h-2.5 mt-2 overflow-hidden flex">
                                        <div className="bg-jilco-600 h-2.5 rounded-full shrink-0" style={{ width: progress + '%' }}></div>
                                    </div>
                                    <span className="font-black text-xl text-jilco-900">{progress}%</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Phases Timeline */}
                    <div className="px-10 py-8 flex-1">
                        <h4 className="font-black text-lg text-gray-800 mb-8 pb-4 border-b-2 border-gray-200 text-center relative">
                            <span className="bg-white px-4 relative z-10">الجدول الزمني ومراحل الإنجاز</span>
                            <div className="absolute top-full left-1/2 w-32 h-1 bg-gold-400 -translate-x-1/2 -mt-1"></div>
                        </h4>

                        <div className="space-y-6 relative before:absolute before:inset-0 before:mr-6 before:-translate-x-px md:before:mx-auto md:before:translate-x-0 before:h-full before:w-1 before:bg-gradient-to-b before:from-transparent before:via-gray-300 before:to-transparent">
                            {projPhases.map((phase, idx) => {
                                const isCompleted = phase.status === 'completed';
                                const phaseProgress = deriveProjectExecution([phase]).progress;
                                const isInProgress = phase.status === 'in_progress';

                                return (
                                    <div key={phase.id} className="relative flex items-center justify-between md:justify-normal md:odd:flex-row-reverse group is-active text-right">
                                        {/* Status Dot */}
                                        <div className={`flex items-center justify-center w-10 h-10 rounded-full border-4 border-white shrink-0 md:order-1 md:group-odd:-translate-x-1/2 md:group-even:translate-x-1/2 shadow-md relative z-10 ${isCompleted ? 'bg-green-500' : isInProgress ? 'bg-blue-500' : 'bg-gray-300'}`}>
                                            {isCompleted ? <CheckCircle2 className="text-white" size={20} /> : <div className="w-3 h-3 bg-white rounded-full"></div>}
                                        </div>

                                        {/* Card */}
                                        <div className="w-[calc(100%-4rem)] md:w-[calc(50%-3rem)] p-4 rounded-xl border border-gray-200 bg-white shadow-sm transition-shadow">
                                            <div className="flex items-center justify-between space-x-2 space-x-reverse mb-2">
                                                <div className="font-black text-jilco-900">{phase.name}</div>
                                            </div>
                                            <div className="text-sm text-gray-600 mb-3 grid grid-cols-2 gap-2">
                                                <div>
                                                    <span className="font-bold text-gray-400 text-xs">البداية:</span>
                                                    <br />{phase.startDate || 'غير محدد'}
                                                </div>
                                                <div>
                                                    <span className="font-bold text-gray-400 text-xs">النهاية (المتوقعة):</span>
                                                    <br />{phase.endDate || 'غير محدد'}
                                                </div>
                                            </div>
                                            <div className="w-full bg-gray-100 rounded-full h-2">
                                                <div className={`h-2 rounded-full ${isCompleted ? 'bg-green-500' : 'bg-blue-500'}`} style={{ width: phaseProgress + '%' }}></div>
                                            </div>
                                            <div className="mt-1 text-left text-xs font-bold text-gray-500">{phaseProgress}%</div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Footer */}
                    <div className="mt-auto px-10 py-6 border-t-4 border-jilco-900 text-center">
                        <p className="font-bold text-lg text-jilco-900">نلتزم بتقديم أعلى معايير الجودة والأمان.</p>
                        <p className="text-sm text-gray-500 mt-2">شكراً لاختياركم جيلكو للمصاعد.</p>
                    </div>

                    {/* Actions (Hidden Print) */}
                    <div className="project-report-actions fixed bottom-8 left-1/2 -translate-x-1/2 flex gap-4 print:hidden">
                        <button onClick={() => window.print()} className="bg-jilco-900 text-white px-6 py-3 rounded-full font-bold shadow-lg hover:bg-black flex items-center gap-2" title="طباعة">
                            <Printer size={18} /> طباعة التقرير للعميل
                        </button>
                        <button onClick={onBack} className="bg-white text-gray-700 px-6 py-3 rounded-full font-bold shadow-lg hover:bg-gray-50 flex items-center gap-2 border border-gray-200" title="رجوع">
                            <ArrowLeft size={18} /> رجوع
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    // --- List View ---

    return report === 'statement' ? renderProjectStatement() : renderClientReport();
};

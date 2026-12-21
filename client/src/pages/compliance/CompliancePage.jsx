import React, { useState, useEffect } from 'react';
import {
  FileText,
  CheckCircle2,
  AlertTriangle,
  Upload,
  RefreshCw,
  Calculator,
  ShieldAlert,
  ArrowUpRight,
  TrendingUp,
  Receipt,
  Download,
  Building,
} from 'lucide-react';
import api from '../../services/api';
import { toast } from 'sonner';

export const CompliancePage = () => {
  const [activeTab, setActiveTab] = useState('gst'); // 'gst', 'tds', 'depreciation'
  const [loading, setLoading] = useState(false);

  // GST State
  const [gstRecords, setGstRecords] = useState([]);
  const [gstSummary, setGstSummary] = useState(null);
  const [gstFilter, setGstFilter] = useState('All');
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [gstr2bJsonInput, setGstr2bJsonInput] = useState('');

  // TDS State
  const [tdsData, setTdsData] = useState(null);

  // Depreciation State
  const [depreciationData, setDepreciationData] = useState(null);

  useEffect(() => {
    fetchComplianceData();
  }, [activeTab, gstFilter]);

  const fetchComplianceData = async () => {
    setLoading(true);
    try {
      if (activeTab === 'gst') {
        const [recordsRes, summaryRes] = await Promise.all([
          api.get(`/compliance/gst/records${gstFilter !== 'All' ? `?status=${encodeURIComponent(gstFilter)}` : ''}`),
          api.get('/compliance/gst/summary'),
        ]);
        setGstRecords(recordsRes.data.records || []);
        setGstSummary(summaryRes.data.summary || null);
      } else if (activeTab === 'tds') {
        const res = await api.get('/compliance/tds/summary');
        setTdsData(res.data);
      } else if (activeTab === 'depreciation') {
        const res = await api.get('/compliance/depreciation');
        setDepreciationData(res.data);
      }
    } catch (err) {
      console.error('Error fetching compliance data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleRunGstReconciliation = async () => {
    setLoading(true);
    try {
      const res = await api.post('/compliance/gst/reconcile');
      toast.success(res.data.message || 'GSTR-2B reconciliation completed');
      await fetchComplianceData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to run GST reconciliation. Upload GSTR-2B data first.');
    } finally {
      setLoading(false);
    }
  };

  const handleUploadGstr2b = async (e) => {
    e.preventDefault();
    try {
      let parsed = [];
      try {
        parsed = JSON.parse(gstr2bJsonInput);
      } catch (e) {
        toast.error('Please enter a valid JSON array of GSTR-2B records');
        return;
      }

      const res = await api.post('/compliance/gst/upload', { records: parsed });
      toast.success(res.data.message || 'GSTR-2B records uploaded');
      setShowUploadModal(false);
      setGstr2bJsonInput('');
      fetchComplianceData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to upload GSTR-2B records');
    }
  };

  const handleLoadSampleGstr2b = async () => {
    setLoading(true);
    try {
      await api.post('/compliance/gst/upload', { records: sampleGstr2bData });
      await api.post('/compliance/gst/reconcile');
      toast.success('Loaded sample GSTR-2B records and ran ITC reconciliation');
      await fetchComplianceData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load sample GSTR-2B');
    } finally {
      setLoading(false);
    }
  };

  const sampleGstr2bData = [
    {
      supplierGstin: '27AABCU9603R1ZN',
      supplierLegalName: 'Amazon Web Services India Pvt Ltd',
      invoiceNumber: 'AWS-2026-8812',
      invoiceDate: '2026-01-10',
      invoiceValue: 14160,
      taxableValue: 12000,
      cgst: 1080,
      sgst: 1080,
      igst: 0,
      itcEligibility: 'Eligible',
    },
    {
      supplierGstin: '07AABCS1429B1ZU',
      supplierLegalName: 'Swiggy Bundl Technologies',
      invoiceNumber: 'SWG-99410',
      invoiceDate: '2026-01-15',
      invoiceValue: 1180,
      taxableValue: 1000,
      cgst: 90,
      sgst: 90,
      igst: 0,
      itcEligibility: 'Eligible',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Tax & Statutory Compliance Engine
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            GSTR-2B Input Tax Credit (ITC) reconciliation, Form 26AS TDS deductions & dual depreciation schedules
          </p>
        </div>

        {/* Navigation Tabs */}
        <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-sm font-medium">
          <button
            onClick={() => setActiveTab('gst')}
            className={`px-4 py-2 rounded-lg transition-all ${
              activeTab === 'gst'
                ? 'bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-sm font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            GSTR-2B vs Books (ITC)
          </button>
          <button
            onClick={() => setActiveTab('tds')}
            className={`px-4 py-2 rounded-lg transition-all ${
              activeTab === 'tds'
                ? 'bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-sm font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            TDS & 26AS Tracker
          </button>
          <button
            onClick={() => setActiveTab('depreciation')}
            className={`px-4 py-2 rounded-lg transition-all ${
              activeTab === 'depreciation'
                ? 'bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-sm font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            Fixed Asset Depreciation
          </button>
        </div>
      </div>

      {/* TAB 1: GSTR-2B ITC RECONCILIATION */}
      {activeTab === 'gst' && (
        <div className="space-y-6">
          {/* Summary KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Eligible ITC</span>
                <span className="p-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600">
                  <Calculator className="h-4 w-4" />
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
                ₹{(gstSummary?.totalItcAvailable || 0).toLocaleString()}
              </div>
              <div className="text-xs text-slate-500 mt-1">Across {gstSummary?.totalRecords || 0} GSTR-2B invoices</div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-emerald-600">Matched ITC (Claim Safe)</span>
                <span className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
              </div>
              <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-2">
                ₹{(gstSummary?.matchedItc || 0).toLocaleString()}
              </div>
              <div className="text-xs text-emerald-600/80 mt-1">
                {gstSummary?.matchRatePercentage || 0}% matching compliance
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-amber-600">Value Mismatches</span>
                <span className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-600">
                  <AlertTriangle className="h-4 w-4" />
                </span>
              </div>
              <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-2">
                ₹{(gstSummary?.mismatchItc || 0).toLocaleString()}
              </div>
              <div className="text-xs text-amber-600/80 mt-1">Tax delta requires CA audit</div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-rose-600">Unclaimed in Books</span>
                <span className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600">
                  <ShieldAlert className="h-4 w-4" />
                </span>
              </div>
              <div className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-2">
                ₹{(gstSummary?.missingInBooksItc || 0).toLocaleString()}
              </div>
              <div className="text-xs text-rose-600/80 mt-1">Available credit not yet booked</div>
            </div>
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500">Status Filter:</span>
              {['All', 'Matched', 'Mismatch', 'Missing in Books'].map((filterOption) => (
                <button
                  key={filterOption}
                  onClick={() => setGstFilter(filterOption)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                    gstFilter === filterOption
                      ? 'bg-brand-600 text-white font-semibold'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {filterOption}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  setGstr2bJsonInput(JSON.stringify(sampleGstr2bData, null, 2));
                  setShowUploadModal(true);
                }}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50"
              >
                <Upload className="h-4 w-4" /> Upload GSTR-2B
              </button>
              <button
                onClick={handleRunGstReconciliation}
                disabled={loading}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700 transition shadow-sm"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Run Auto-Reconciliation
              </button>
            </div>
          </div>

          {/* Records Table */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-xs font-semibold text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-6 py-4">Supplier GSTIN & Name</th>
                    <th className="px-6 py-4">Invoice # & Date</th>
                    <th className="px-6 py-4">Taxable Value</th>
                    <th className="px-6 py-4">Total Tax (ITC)</th>
                    <th className="px-6 py-4">Reconciliation Status</th>
                    <th className="px-6 py-4 text-right">Audit Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {gstRecords.length === 0 ? (
                    <tr>
                      <td colSpan="6" className="px-6 py-12 text-center text-slate-400">
                        <p className="mb-3">No GSTR-2B records found. Upload GSTR-2B JSON or load sample filings to begin Input Tax Credit matching.</p>
                        <button
                          onClick={handleLoadSampleGstr2b}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-xs font-semibold hover:bg-indigo-100"
                        >
                          <Upload className="h-3.5 w-3.5" /> Load Sample GSTR-2B & Reconcile
                        </button>
                      </td>
                    </tr>
                  ) : (
                    gstRecords.map((r) => (
                      <tr key={r._id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="px-6 py-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{r.supplierLegalName}</div>
                          <div className="text-xs font-mono text-slate-400">{r.supplierGstin}</div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="font-medium">{r.invoiceNumber}</div>
                          <div className="text-xs text-slate-400">
                            {new Date(r.invoiceDate).toLocaleDateString()}
                          </div>
                        </td>
                        <td className="px-6 py-4 font-mono">₹{r.taxableValue?.toLocaleString()}</td>
                        <td className="px-6 py-4 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                          ₹{r.totalTax?.toLocaleString()}
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                              r.reconciliationStatus === 'Matched'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : r.reconciliationStatus === 'Mismatch'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                            }`}
                          >
                            {r.reconciliationStatus}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right text-xs text-slate-500">
                          {r.reconciliationStatus === 'Matched'
                            ? 'Claim ITC safely in GSTR-3B'
                            : r.reconciliationStatus === 'Mismatch'
                            ? `Variance: ₹${r.discrepancyDetails?.variance || 0}`
                            : 'Invoice missing from company expenses'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TDS & 26AS TRACKER */}
      {activeTab === 'tds' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Gross Billed</span>
              <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
                ₹{(tdsData?.summary?.totalGrossBilled || 0).toLocaleString()}
              </div>
              <div className="text-xs text-slate-400 mt-1">Across customer billings</div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Net Deposited in Bank</span>
              <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
                ₹{(tdsData?.summary?.totalNetReceived || 0).toLocaleString()}
              </div>
              <div className="text-xs text-emerald-600 mt-1">Received in account</div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-indigo-600">TDS Withheld by Clients</span>
              <div className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mt-2">
                ₹{(tdsData?.summary?.totalTdsWithheld || 0).toLocaleString()}
              </div>
              <div className="text-xs text-indigo-600/80 mt-1">Tax credit available in 26AS</div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-emerald-600">Claimable Income Tax Credit</span>
              <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-2">
                ₹{(tdsData?.summary?.claimableCreditBalance || 0).toLocaleString()}
              </div>
              <div className="text-xs text-emerald-600/80 mt-1">Directly offsets corporate tax</div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 font-semibold text-slate-900 dark:text-white">
              Identified Client TDS Withholding Records
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-xs font-semibold text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-6 py-4">Client / Payer</th>
                    <th className="px-6 py-4">Invoice / Reference</th>
                    <th className="px-6 py-4">Gross Invoiced</th>
                    <th className="px-6 py-4">Net Deposited</th>
                    <th className="px-6 py-4">TDS Withheld</th>
                    <th className="px-6 py-4">IT Act Section</th>
                    <th className="px-6 py-4 text-right">Credit Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {tdsData?.detections?.length === 0 ? (
                    <tr>
                      <td colSpan="7" className="px-6 py-12 text-center text-slate-400">
                        No client withholding deductions detected.
                      </td>
                    </tr>
                  ) : (
                    tdsData?.detections?.map((d) => (
                      <tr key={d.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="px-6 py-4 font-semibold text-slate-900 dark:text-white">{d.clientName}</td>
                        <td className="px-6 py-4 font-mono text-xs">{d.invoiceNumber}</td>
                        <td className="px-6 py-4 font-mono">₹{d.grossAmount?.toLocaleString()}</td>
                        <td className="px-6 py-4 font-mono text-emerald-600">₹{d.netDeposited?.toLocaleString()}</td>
                        <td className="px-6 py-4 font-mono font-semibold text-indigo-600">₹{d.tdsDeducted?.toLocaleString()}</td>
                        <td className="px-6 py-4 text-xs font-medium">{d.section}</td>
                        <td className="px-6 py-4 text-right">
                          <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            {d.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: DEPRECIATION SCHEDULES */}
      {activeTab === 'depreciation' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Gross Fixed Asset Block</span>
              <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
                ₹{(depreciationData?.summary?.totalAssetCost || 0).toLocaleString()}
              </div>
              <div className="text-xs text-slate-400 mt-1">{depreciationData?.summary?.assetCount || 0} capitalized asset(s)</div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Companies Act 2013 (SLM)</span>
              <div className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mt-2">
                ₹{(depreciationData?.summary?.totalCompaniesActSlm || 0).toLocaleString()}
              </div>
              <div className="text-xs text-slate-400 mt-1">Book depreciation for P&L</div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Income Tax Act 1961 (WDV)</span>
              <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-2">
                ₹{(depreciationData?.summary?.totalIncomeTaxActWdv || 0).toLocaleString()}
              </div>
              <div className="text-xs text-emerald-600/80 mt-1">
                Timing Tax Shield Delta: ₹{(depreciationData?.summary?.timingDifference || 0).toLocaleString()}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 font-semibold text-slate-900 dark:text-white">
              Dual-Track Fixed Asset Depreciation Schedules
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-xs font-semibold text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-6 py-4">Asset Name & Class</th>
                    <th className="px-6 py-4">Original Cost</th>
                    <th className="px-6 py-4">Companies Act SLM (Book)</th>
                    <th className="px-6 py-4">Income Tax WDV (Tax)</th>
                    <th className="px-6 py-4 text-right">Closing Net Block (WDV)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {depreciationData?.schedules?.map((s) => (
                    <tr key={s.assetId} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="px-6 py-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{s.name}</div>
                        <div className="text-xs text-slate-400">{s.assetType}</div>
                      </td>
                      <td className="px-6 py-4 font-mono font-medium">₹{s.originalCost?.toLocaleString()}</td>
                      <td className="px-6 py-4">
                        <div className="font-mono text-indigo-600 font-semibold">
                          ₹{s.companiesAct?.depreciationAmount?.toLocaleString()}/yr
                        </div>
                        <div className="text-xs text-slate-400">{s.companiesAct?.usefulLifeYears} yrs useful life</div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-mono text-emerald-600 font-semibold">
                          ₹{s.incomeTaxAct?.depreciationAmount?.toLocaleString()}/yr
                        </div>
                        <div className="text-xs text-slate-400">{s.incomeTaxAct?.blockRatePercentage}% block rate</div>
                      </td>
                      <td className="px-6 py-4 text-right font-mono font-bold text-slate-900 dark:text-white">
                        ₹{s.incomeTaxAct?.closingNetBlock?.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Upload GSTR-2B Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-xl p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Upload GSTR-2B Invoices</h3>
            <p className="text-xs text-slate-500">
              Paste GSTR-2B JSON data downloaded from the GST portal to cross-verify supplier Input Tax Credit filings.
            </p>
            <textarea
              rows="10"
              value={gstr2bJsonInput}
              onChange={(e) => setGstr2bJsonInput(e.target.value)}
              className="w-full font-mono text-xs p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              placeholder="Paste JSON array..."
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleUploadGstr2b}
                className="px-5 py-2 text-sm font-semibold bg-brand-600 text-white rounded-lg hover:bg-brand-700"
              >
                Save & Parse GSTR-2B
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default CompliancePage;

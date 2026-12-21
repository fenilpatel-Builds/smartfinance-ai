import Transaction from '../models/Transaction.js';
import BankAccount from '../models/BankAccount.js';
import AIInsight from '../models/AIInsight.js';
import Invoice from '../models/Invoice.js';
import Loan from '../models/Loan.js';
import Anomaly from '../models/Anomaly.js';
import RecurringTransaction from '../models/RecurringTransaction.js';
import { generateAIInsights, generateVirtualCfoResponse } from '../services/aiService.js';
import { recalculateBankAccountBalance } from '../services/financialEngine.js';

export const analyzeSpending = async (req, res, next) => {
  try {
    const workspaceId = req.workspace._id;

    // Fetch accounts & balances
    const accounts = await BankAccount.find({ workspaceId, isActive: true });
    let totalBalance = 0;
    for (const acc of accounts) {
      totalBalance += await recalculateBankAccountBalance(acc._id, workspaceId);
    }

    // Totals
    const totals = await Transaction.aggregate([
      { $match: { workspaceId, isInternalTransfer: false } },
      {
        $group: {
          _id: null,
          income: { $sum: '$credit' },
          expenses: { $sum: '$debit' },
          count: { $sum: 1 },
        },
      },
    ]);

    const totalIncome = totals.length > 0 ? totals[0].income : 0;
    const totalExpenses = totals.length > 0 ? totals[0].expenses : 0;
    const netCashFlow = Math.round((totalIncome - totalExpenses) * 100) / 100;

    // Top categories
    const catAgg = await Transaction.aggregate([
      { $match: { workspaceId, transactionType: 'debit', isInternalTransfer: false } },
      { $group: { _id: '$categoryName', amount: { $sum: '$debit' } } },
      { $sort: { amount: -1 } },
      { $limit: 5 },
    ]);

    const topCategories = catAgg.map((c) => ({
      name: c._id || 'Uncategorized',
      amount: Math.round(c.amount * 100) / 100,
      percentage: totalExpenses > 0 ? Math.round((c.amount / totalExpenses) * 100) : 0,
    }));

    // Recent transactions sample
    const sampleTx = await Transaction.find({ workspaceId })
      .sort({ transactionDate: -1 })
      .limit(15);

    const formattedSample = sampleTx.map((t) => ({
      date: t.transactionDate.toISOString().split('T')[0],
      type: t.transactionType,
      amount: t.amount,
      category: t.categoryName,
      merchant: t.merchant,
      description: t.description,
    }));

    const result = await generateAIInsights({
      summaryData: {
        totalBalance: Math.round(totalBalance * 100) / 100,
        totalIncome: Math.round(totalIncome * 100) / 100,
        totalExpenses: Math.round(totalExpenses * 100) / 100,
        netCashFlow,
        transactionCount: totals.length > 0 ? totals[0].count : 0,
      },
      topCategories,
      recentTransactions: formattedSample,
      query: req.body.query,
    });

    // Save insight to database
    await AIInsight.create({
      workspaceId,
      insightType: 'spending_pattern',
      title: 'Spending Pattern & Cash Flow Analysis',
      description: result.text.slice(0, 300) + '...',
      severity: netCashFlow < 0 ? 'warning' : 'info',
      recommendations: [
        'Review high expenditure categories',
        'Verify recurring vendor charges',
      ],
    });

    res.json({
      success: true,
      analysis: result.text,
      provider: result.provider,
      isAiGenerated: result.isAiGenerated,
    });
  } catch (err) {
    next(err);
  }
};

export const chatAssistant = async (req, res, next) => {
  try {
    const { question } = req.body;
    if (!question) {
      return res.status(400).json({ success: false, message: 'Please provide a question' });
    }

    const workspaceId = req.workspace._id;
    const accounts = await BankAccount.find({ workspaceId, isActive: true });
    let totalBalance = 0;
    for (const acc of accounts) {
      totalBalance += await recalculateBankAccountBalance(acc._id, workspaceId);
    }

    const totals = await Transaction.aggregate([
      { $match: { workspaceId, isInternalTransfer: false } },
      {
        $group: {
          _id: null,
          income: { $sum: '$credit' },
          expenses: { $sum: '$debit' },
          count: { $sum: 1 },
        },
      },
    ]);

    const totalIncome = totals.length > 0 ? totals[0].income : 0;
    const totalExpenses = totals.length > 0 ? totals[0].expenses : 0;

    const catAgg = await Transaction.aggregate([
      { $match: { workspaceId, transactionType: 'debit', isInternalTransfer: false } },
      { $group: { _id: '$categoryName', amount: { $sum: '$debit' } } },
      { $sort: { amount: -1 } },
      { $limit: 6 },
    ]);

    const topCategories = catAgg.map((c) => ({
      name: c._id || 'Uncategorized',
      amount: Math.round(c.amount * 100) / 100,
      percentage: totalExpenses > 0 ? Math.round((c.amount / totalExpenses) * 100) : 0,
    }));

    const sampleTx = await Transaction.find({ workspaceId })
      .sort({ transactionDate: -1 })
      .limit(15);

    const formattedSample = sampleTx.map((t) => ({
      date: t.transactionDate.toISOString().split('T')[0],
      type: t.transactionType,
      amount: t.amount,
      category: t.categoryName,
      merchant: t.merchant,
      description: t.description,
    }));

    const result = await generateAIInsights({
      summaryData: {
        totalBalance: Math.round(totalBalance * 100) / 100,
        totalIncome: Math.round(totalIncome * 100) / 100,
        totalExpenses: Math.round(totalExpenses * 100) / 100,
        netCashFlow: Math.round((totalIncome - totalExpenses) * 100) / 100,
        transactionCount: totals.length > 0 ? totals[0].count : 0,
      },
      topCategories,
      recentTransactions: formattedSample,
      query: question,
    });

    res.json({
      success: true,
      answer: result.text,
      provider: result.provider,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Interactive Conversational Virtual CFO Copilot
 */
export const chatVirtualCfo = async (req, res, next) => {
  try {
    const { message, history = [] } = req.body;
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ success: false, message: 'Please provide a prompt message for the CFO Copilot' });
    }

    const workspaceId = req.workspace._id;

    // 1. Live Bank Balance
    const accounts = await BankAccount.find({ workspaceId, isActive: true });
    let totalCash = 0;
    for (const acc of accounts) {
      totalCash += await recalculateBankAccountBalance(acc._id, workspaceId);
    }
    totalCash = Math.round(totalCash * 100) / 100;

    // 2. Trailing Income & Expense Aggregation
    const totals = await Transaction.aggregate([
      { $match: { workspaceId, isInternalTransfer: false } },
      {
        $group: {
          _id: null,
          income: { $sum: '$credit' },
          expenses: { $sum: '$debit' },
          count: { $sum: 1 },
        },
      },
    ]);

    const income = totals.length > 0 ? totals[0].income : 0;
    const expenses = totals.length > 0 ? totals[0].expenses : 0;
    const netCashFlow = Math.round((income - expenses) * 100) / 100;

    // 3. Top Expense Categories
    const topCats = await Transaction.aggregate([
      { $match: { workspaceId, transactionType: 'debit', isInternalTransfer: false } },
      { $group: { _id: '$categoryName', total: { $sum: '$debit' } } },
      { $sort: { total: -1 } },
      { $limit: 4 },
    ]);

    // 4. Overdue Invoices
    const overdueInvoices = await Invoice.find({
      workspaceId,
      status: { $in: ['Sent', 'Overdue'] },
    });
    const totalReceivablesDue = Math.round(
      overdueInvoices.reduce((acc, inv) => acc + (inv.totalAmount - (inv.paidAmount || 0)), 0) * 100
    ) / 100;

    // 5. Active Debt / Loan EMI commitments
    const activeLoans = await Loan.find({ workspaceId, status: 'Active' });
    const totalMonthlyEmi = Math.round(activeLoans.reduce((acc, l) => acc + l.emiAmount, 0) * 100) / 100;
    const totalDebt = Math.round(activeLoans.reduce((acc, l) => acc + (l.remainingPrincipal || 0), 0) * 100) / 100;

    // 6. Active Recurring Commitments
    const activeRecurring = await RecurringTransaction.find({ workspaceId, status: 'Active' });
    const recurringMonthly = Math.round(
      activeRecurring.reduce((acc, r) => acc + (r.expectedAmount || 0), 0) * 100
    ) / 100;

    // 7. Detected Anomalies
    const pendingAnomalies = await Anomaly.countDocuments({ workspaceId, status: 'Detected' });

    const financialContext = {
      totalBalance: totalCash,
      totalIncome: income,
      totalExpenses: expenses,
      netCashFlow,
      totalReceivables: totalReceivablesDue,
      pendingInvoiceCount: overdueInvoices.length,
      totalDebt,
      monthlyEmi: totalMonthlyEmi,
      recurringMonthly,
      anomalyCount: pendingAnomalies,
      topCategories: topCats.map((c) => ({
        name: c._id || 'Uncategorized',
        amount: Math.round(c.total * 100) / 100,
        percentage: expenses > 0 ? Math.round((c.total / expenses) * 100) : 0,
      })),
    };

    const aiResponse = await generateVirtualCfoResponse({
      message,
      history: Array.isArray(req.body.history) ? req.body.history : [],
      financialContext,
    });

    const suggestedPrompts = [
      'Can we afford a ₹1,50,000 expenditure next month?',
      'Draft a professional overdue invoice collection email',
      'How can we optimize our top software and operating expenses?',
      'What is our liquid cash buffer after loan EMIs and bills?',
    ];

    res.json({
      success: true,
      reply: aiResponse.reply,
      metrics: {
        liquidCash: totalCash,
        netCashFlow,
        overdueReceivables: totalReceivablesDue,
        monthlyEmi: totalMonthlyEmi,
        recurringMonthly,
        pendingAnomalies,
      },
      suggestedPrompts,
      provider: aiResponse.provider,
      isAiGenerated: aiResponse.isAiGenerated,
    });
  } catch (err) {
    next(err);
  }
};



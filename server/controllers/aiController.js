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

    // 6. Detected Anomalies
    const pendingAnomalies = await Anomaly.countDocuments({ workspaceId, status: 'Detected' });

    // Build context summary for AI
    const liveContext = {
      totalCash,
      income,
      expenses,
      netCashFlow,
      topExpenseCategories: topCats.map((c) => `${c._id}: ₹${c.total.toLocaleString()}`).join(', '),
      overdueReceivables: `₹${totalReceivablesDue.toLocaleString()} across ${overdueInvoices.length} invoice(s)`,
      monthlyDebtEmi: `₹${totalMonthlyEmi.toLocaleString()} across ${activeLoans.length} active loan(s)`,
      unresolvedAnomalies: pendingAnomalies,
    };

    const cfoPrompt = `You are the Virtual Chief Financial Officer (CFO) of '${req.workspace.name}'.
Answer the user's prompt directly, with strategic executive precision, citing these real-time live company metrics:
- Liquid Bank Reserves: ₹${liveContext.totalCash.toLocaleString()}
- Total Revenue: ₹${liveContext.income.toLocaleString()}
- Total Operating Expenses: ₹${liveContext.expenses.toLocaleString()}
- Net Cash Flow: ₹${liveContext.netCashFlow.toLocaleString()}
- Top Expense Categories: ${liveContext.topExpenseCategories}
- Uncollected Invoices (Accounts Receivable): ${liveContext.overdueReceivables}
- Monthly Debt Servicing (EMIs): ${liveContext.monthlyDebtEmi}
- Active Unresolved Anomalies: ${liveContext.unresolvedAnomalies}

User Question: "${message}"

Provide a crisp, actionable answer. Format with concise bullet points where relevant. Suggest clear next steps.`;

    const aiResponse = await generateAIInsights({
      summaryData: {
        totalBalance: totalCash,
        totalIncome: income,
        totalExpenses: expenses,
        netCashFlow,
      },
      topCategories: topCats.map((c) => ({ name: c._id, amount: c.total })),
      query: cfoPrompt,
    });

    const suggestedPrompts = [
      'Can we afford a ₹1,00,000 capital expenditure next month?',
      'Which clients have overdue invoice balances?',
      'How can we reduce our top software and operating expenses?',
      'What is our projected cash runway at current burn rate?',
    ];

    res.json({
      success: true,
      reply: aiResponse.text,
      metrics: {
        liquidCash: totalCash,
        netCashFlow,
        overdueReceivables: totalReceivablesDue,
        monthlyEmi: totalMonthlyEmi,
        pendingAnomalies,
      },
      suggestedPrompts,
      provider: aiResponse.provider,
    });
  } catch (err) {
    next(err);
  }
};



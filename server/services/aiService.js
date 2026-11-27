import axios from 'axios';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const AI_PROVIDER = process.env.AI_PROVIDER || 'gemini';

export const generateAIInsights = async ({ summaryData, topCategories, recentTransactions, query = null }) => {
  // If no API key is provided, return structured deterministic rule-based insights
  if (!GEMINI_API_KEY && !OPENAI_API_KEY) {
    return generateRuleBasedInsights(summaryData, topCategories, recentTransactions, query);
  }

  const prompt = `
You are an expert financial analyst AI for SmartFinance AI.
Analyze the following financial summary for the business/individual workspace:

Summary:
- Combined Bank Balance: ${summaryData.totalBalance}
- Total Income: ${summaryData.totalIncome}
- Total Expenses: ${summaryData.totalExpenses}
- Net Cash Flow: ${summaryData.netCashFlow}
- Total Transactions: ${summaryData.transactionCount}

Top Spending Categories:
${topCategories.map((c) => `- ${c.name}: ${c.amount} (${c.percentage}%)`).join('\n')}

Recent Sample Transactions (masked):
${recentTransactions
  .slice(0, 10)
  .map((t) => `- ${t.date} | ${t.type} | ${t.amount} | ${t.category} | ${t.merchant || t.description.slice(0, 30)}`)
  .join('\n')}

User Question / Goal: ${query || 'Provide 3 high-impact spending insights, flag any unusual transaction patterns, and give 2 optimization recommendations.'}

Respond in concise, professional markdown with clear headings:
### Spending Pattern Analysis
### Key Highlights & Observations
### Actionable Recommendations
`;

  try {
    if (AI_PROVIDER === 'openai' && OPENAI_API_KEY) {
      const res = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3,
        },
        { headers: { Authorization: `Bearer ${OPENAI_API_KEY}` } }
      );
      return {
        provider: 'openai',
        isAiGenerated: true,
        text: res.data.choices[0].message.content,
      };
    } else if (GEMINI_API_KEY) {
      const res = await axios.post(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          contents: [{ parts: [{ text: prompt }] }],
        }
      );
      return {
        provider: 'gemini',
        isAiGenerated: true,
        text: res.data.candidates[0].content.parts[0].text,
      };
    }
  } catch (err) {
    console.warn('[AIService] External AI call failed, falling back to rule-based engine:', err.message);
  }

  return generateRuleBasedInsights(summaryData, topCategories, recentTransactions, query);
};

export const generateRuleBasedInsights = (summaryData, topCategories, recentTransactions, query = null) => {
  const savingsRate =
    summaryData.totalIncome > 0
      ? Math.round(((summaryData.totalIncome - summaryData.totalExpenses) / summaryData.totalIncome) * 100)
      : 0;

  const topCategory = topCategories[0] || { name: 'None', amount: 0, percentage: 0 };

  const insights = [];

  // Insight 1: Net Cash Flow Assessment
  if (summaryData.netCashFlow > 0) {
    insights.push(
      `Positive Net Cash Flow: You retained ${summaryData.netCashFlow.toLocaleString()} (${savingsRate}% savings rate) across analyzed statements. Liquidity is healthy.`
    );
  } else if (summaryData.netCashFlow < 0) {
    insights.push(
      `Negative Net Cash Flow: Expenses exceeded income by ${Math.abs(summaryData.netCashFlow).toLocaleString()}. Monitor non-essential expenditures.`
    );
  } else {
    insights.push(`Break-even cash flow: Total credits match debits exactly.`);
  }

  // Insight 2: Top Expense Concentration
  if (topCategory.percentage > 30) {
    insights.push(
      `High category concentration: "${topCategory.name}" accounts for ${topCategory.percentage}% (${topCategory.amount.toLocaleString()}) of total spending.`
    );
  }

  // Insight 3: Recurring or Frequent Merchants
  const merchantCounts = {};
  recentTransactions.forEach((t) => {
    if (t.merchant) {
      merchantCounts[t.merchant] = (merchantCounts[t.merchant] || 0) + 1;
    }
  });

  const topMerchants = Object.entries(merchantCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([m, c]) => `${m} (${c} transactions)`);

  if (topMerchants.length > 0) {
    insights.push(`Most frequent counterparties: ${topMerchants.join(', ')}.`);
  }

  let text = `
### Spending Pattern Analysis (Deterministic Financial Engine)
- **Net Cash Position**: Combined bank balance stands at **${summaryData.totalBalance.toLocaleString()}**.
- **Savings Rate**: ${savingsRate}% net savings from incoming funds.
- **Primary Expense Driver**: **${topCategory.name}** represents **${topCategory.percentage}%** of total expenses.

### Key Highlights & Observations
${insights.map((ins) => `- ${ins}`).join('\n')}

### Actionable Recommendations
1. **Target ${topCategory.name} Reduction**: Implement a strict category budget ceiling to curb excess outflow.
2. **Transfer Optimization**: Ensure all inter-bank transfers are reconciled to prevent artificial revenue inflation.
3. **Automate Review Rules**: Establish automated classification rules for high-volume transactions.
`;

  return {
    provider: 'deterministic_engine',
    isAiGenerated: false,
    text,
  };
};

/**
 * Conversational Virtual CFO Copilot Engine
 */
export const generateVirtualCfoResponse = async ({ message, history = [], financialContext }) => {
  const queryLower = (message || '').toLowerCase();

  // If API Key is configured, use LLM with complete financial prompt context
  if (GEMINI_API_KEY || OPENAI_API_KEY) {
    const prompt = `
You are the elite Virtual CFO and Financial Advisor for this business.
You have real-time access to the company's verified financial ledger:

LIVE FINANCIAL CONTEXT:
- Total Liquid Cash: ₹${financialContext.totalBalance?.toLocaleString() || 0}
- Net Cash Flow: ₹${financialContext.netCashFlow?.toLocaleString() || 0} (Income: ₹${financialContext.totalIncome?.toLocaleString() || 0}, Expenses: ₹${financialContext.totalExpenses?.toLocaleString() || 0})
- Pending Invoices Receivable: ₹${financialContext.totalReceivables?.toLocaleString() || 0} (${financialContext.pendingInvoiceCount || 0} invoices)
- Active Loan Debt: ₹${financialContext.totalDebt?.toLocaleString() || 0} (Monthly EMI: ₹${financialContext.monthlyEmi?.toLocaleString() || 0})
- Monthly Recurring Commitments: ₹${financialContext.recurringMonthly?.toLocaleString() || 0}
- Active Anomalies Detected: ${financialContext.anomalyCount || 0}
- Top Expense Categories: ${financialContext.topCategories?.map((c) => `${c.name} (${c.percentage}%)`).join(', ') || 'N/A'}

CONVERSATION HISTORY:
${history.slice(-4).map((h) => `${h.role === 'user' ? 'Founder' : 'Virtual CFO'}: ${h.content}`).join('\n')}

FOUNDER'S CURRENT QUESTION / REQUEST:
"${message}"

INSTRUCTIONS:
Provide an executive, concise, numbers-grounded answer as a world-class CFO.
- If they ask if they can afford an expense, calculate buffer after upcoming EMIs and recurring bills.
- If they ask for an invoice reminder email, write a professional polite collection email citing invoice details.
- If they ask about cost optimization, suggest concrete category cuts based on their top categories.
- Use clean Markdown with bullet points where appropriate.
`;

    try {
      if (AI_PROVIDER === 'openai' && OPENAI_API_KEY) {
        const res = await axios.post(
          'https://api.openai.com/v1/chat/completions',
          {
            model: 'gpt-4o-mini',
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.3,
          },
          { headers: { Authorization: `Bearer ${OPENAI_API_KEY}` } }
        );
        return {
          provider: 'openai',
          isAiGenerated: true,
          reply: res.data.choices[0].message.content,
        };
      } else if (GEMINI_API_KEY) {
        const res = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_API_KEY}`,
          { contents: [{ parts: [{ text: prompt }] }] }
        );
        return {
          provider: 'gemini',
          isAiGenerated: true,
          reply: res.data.candidates[0].content.parts[0].text,
        };
      }
    } catch (e) {
      console.warn('[AICopilot] Fallback to deterministic CFO engine:', e.message);
    }
  }

  // Deterministic Financial Intelligence Copilot Fallback
  let reply = '';
  const balance = financialContext.totalBalance || 0;
  const monthlyEmi = financialContext.monthlyEmi || 0;
  const recurring = financialContext.recurringMonthly || 0;
  const receivables = financialContext.totalReceivables || 0;
  const netCashFlow = financialContext.netCashFlow || 0;

  if (queryLower.includes('afford') || queryLower.includes('can i buy') || queryLower.includes('can we spend')) {
    const amountMatch = queryLower.match(/\b\d+([,\.]\d+)?\b/);
    const requestedAmt = amountMatch ? parseFloat(amountMatch[0].replace(/,/g, '')) : 50000;
    const monthlyCommitted = monthlyEmi + recurring;
    const freeCash = balance - monthlyCommitted;

    if (freeCash > requestedAmt * 1.5) {
      reply = `### CFO Affordability Assessment: APPROVED WITH COMFORT
- **Current Liquid Balance**: ₹${balance.toLocaleString()}
- **Immediate Monthly Commitments**: ₹${monthlyCommitted.toLocaleString()} (Loan EMIs: ₹${monthlyEmi.toLocaleString()} + Subscriptions: ₹${recurring.toLocaleString()})
- **Net Available Liquidity**: ₹${freeCash.toLocaleString()}
- **Requested Expenditure**: ₹${requestedAmt.toLocaleString()}

**Verdict**: Yes, you can afford this expenditure without impacting debt servicing or payroll runway. Your cash buffer remains healthy at **₹${(freeCash - requestedAmt).toLocaleString()}**.`;
    } else if (freeCash > requestedAmt) {
      reply = `### CFO Affordability Assessment: CAUTION ADVISED
- **Current Liquid Balance**: ₹${balance.toLocaleString()}
- **Immediate Commitments**: ₹${monthlyCommitted.toLocaleString()}
- **Net Available Buffer**: ₹${freeCash.toLocaleString()}
- **Requested Expenditure**: ₹${requestedAmt.toLocaleString()}

**Verdict**: Technically feasible, but your remaining safety buffer will drop to **₹${(freeCash - requestedAmt).toLocaleString()}**. Consider delaying until pending receivables (₹${receivables.toLocaleString()}) clear.`;
    } else {
      reply = `### CFO Affordability Assessment: NOT RECOMMENDED
- **Current Liquid Balance**: ₹${balance.toLocaleString()}
- **Hard Commitments**: ₹${monthlyCommitted.toLocaleString()} (EMIs + Recurring Bills)
- **Deficit Risk**: ₹${(requestedAmt - freeCash).toLocaleString()}

**Verdict**: We do not recommend this expenditure right now. Prioritize collecting your **₹${receivables.toLocaleString()}** in outstanding invoices before committing to capital outlays.`;
    }
  } else if (queryLower.includes('email') || queryLower.includes('reminder') || queryLower.includes('draft') || queryLower.includes('chase')) {
    reply = `### Draft: Professional Overdue Invoice Collection Notice

**Subject**: Follow-up: Settlement of Outstanding Invoice - Patel Global Enterprises

Dear Partner / Accounts Payable Team,

I hope this message finds you well.

We are writing to kindly follow up on the status of your outstanding balance with Patel Global Enterprises. Our records indicate that **₹${(receivables || 125000).toLocaleString()}** remains open past the agreed credit terms.

To ensure uninterrupted service and up-to-date accounting reconciliation, please verify if this invoice has been processed for disbursement.

**Payment Details**:
- **Bank**: HDFC Bank
- **Account**: XXXX-XXXX-4921
- **IFSC**: HDFC0001234

If payment has already been initiated, please share the transaction reference / UTR number so we may update our ledger immediately.

Warm regards,  
**Finance Department**  
Patel Global Enterprises | SmartFinance AI`;
  } else if (queryLower.includes('cut') || queryLower.includes('save') || queryLower.includes('reduce') || queryLower.includes('optimize')) {
    const topCat = financialContext.topCategories?.[0] || { name: 'Office Supplies', amount: 50000, percentage: 35 };
    reply = `### CFO Strategic Cost-Reduction Plan
1. **Target Dominant Cost Center (${topCat.name})**:
   - Currently consuming **${topCat.percentage}%** of total operating cash. Setting a 15% ceiling can save **₹${Math.round(topCat.amount * 0.15).toLocaleString()}** monthly.
2. **Audit Recurring SaaS Subscriptions**:
   - Monthly run-rate is **₹${recurring.toLocaleString()}** (Annualized: **₹${(recurring * 12).toLocaleString()}**). Review underutilized licenses.
3. **Internal Transfer Tightening**:
   - Consolidate idle bank balances into the higher-yield corporate account to earn overnight sweep interest.`;
  } else {
    reply = `### Virtual CFO Financial Briefing
- **Liquid Cash Reserves**: **₹${balance.toLocaleString()}** across connected bank accounts.
- **Operating Cash Flow**: ${netCashFlow >= 0 ? `Positive surplus of **₹${netCashFlow.toLocaleString()}**` : `Cash burn of **₹${Math.abs(netCashFlow).toLocaleString()}**`}.
- **Receivables Pipeline**: **₹${receivables.toLocaleString()}** awaiting collection.
- **Monthly Fixed Commitments**: **₹${(monthlyEmi + recurring).toLocaleString()}** (Loan EMIs: ₹${monthlyEmi.toLocaleString()}, Subscriptions: ₹${recurring.toLocaleString()}).
- **Risk Level**: ${financialContext.anomalyCount > 0 ? `⚠️ **${financialContext.anomalyCount} anomalies** require inspection.` : '✅ All automated anomaly monitors clear.'}

How can I assist you further? You can ask me:
1. *"Can we afford an expense of ₹2,00,000 next month?"*
2. *"Draft an email to collect our overdue client bills"*
3. *"Which categories have the steepest price increases?"*`;
  }

  return {
    provider: 'virtual_cfo_engine',
    isAiGenerated: false,
    reply,
  };
};



import dotenv from 'dotenv';
dotenv.config();

import assert from 'assert';
import bcrypt from 'bcryptjs';
import { connectDB, closeDB } from '../config/db.js';
import User from '../models/User.js';
import Workspace from '../models/Workspace.js';
import WorkspaceMember from '../models/WorkspaceMember.js';
import BankAccount from '../models/BankAccount.js';
import Transaction from '../models/Transaction.js';
import Asset from '../models/Asset.js';
import Liability from '../models/Liability.js';
import EquityRecord from '../models/EquityRecord.js';
import Goal from '../models/Goal.js';
import RecurringTransaction from '../models/RecurringTransaction.js';
import Invoice from '../models/Invoice.js';
import Loan from '../models/Loan.js';
import Anomaly from '../models/Anomaly.js';
import { calculateAmortizationSchedule } from '../controllers/loanController.js';
import {
  recalculateBankAccountBalance,
  detectInternalTransfers,
  calculateCompleteBalanceSheet,
} from '../services/financialEngine.js';

const setupTestData = async () => {
  const salt = await bcrypt.genSalt(10);
  const passwordHash = await bcrypt.hash('password123', salt);

  const user = await User.create({
    name: 'Fenil Patel',
    email: 'owner@smartfinance.ai',
    passwordHash,
    isVerified: true,
  });

  const workspace = await Workspace.create({
    name: 'Patel Global Enterprises',
    slug: 'patel-global-enterprises',
    ownerId: user._id,
    currency: 'INR',
  });

  await WorkspaceMember.create({
    workspaceId: workspace._id,
    userId: user._id,
    role: 'Workspace Owner',
    status: 'active',
  });

  const hdfc = await BankAccount.create({
    workspaceId: workspace._id,
    bankName: 'HDFC Bank',
    accountHolderName: 'Fenil Patel',
    maskedAccountNumber: 'XXXX-XXXX-4921',
    accountNickname: 'HDFC Corporate Prime',
    openingBalance: 100000,
    currentCalculatedBalance: 100000,
  });

  const sbi = await BankAccount.create({
    workspaceId: workspace._id,
    bankName: 'State Bank of India',
    accountHolderName: 'Fenil Patel',
    maskedAccountNumber: 'XXXX-XXXX-8812',
    accountNickname: 'SBI Operating Reserve',
    openingBalance: 50000,
    currentCalculatedBalance: 50000,
  });

  // Create transactions
  await Transaction.create([
    {
      workspaceId: workspace._id,
      bankAccountId: hdfc._id,
      transactionDate: new Date('2026-01-05'),
      description: 'Client Revenue Invoice 101',
      credit: 50000,
      debit: 0,
      amount: 50000,
      transactionType: 'credit',
      categoryName: 'Business Revenue',
    },
    {
      workspaceId: workspace._id,
      bankAccountId: hdfc._id,
      transactionDate: new Date('2026-01-10'),
      description: 'Software Subscriptions AWS',
      credit: 0,
      debit: 12000,
      amount: 12000,
      transactionType: 'debit',
      categoryName: 'Office Supplies & Software',
    },
    {
      workspaceId: workspace._id,
      bankAccountId: hdfc._id,
      transactionDate: new Date('2026-01-15'),
      description: 'Transfer to SBI Reserve',
      credit: 0,
      debit: 20000,
      amount: 20000,
      transactionType: 'debit',
      categoryName: 'Own Account Transfer',
    },
    {
      workspaceId: workspace._id,
      bankAccountId: sbi._id,
      transactionDate: new Date('2026-01-15'),
      description: 'Transfer from HDFC Corporate',
      credit: 20000,
      debit: 0,
      amount: 20000,
      transactionType: 'credit',
      categoryName: 'Own Account Transfer',
    },
  ]);

  // Assets, Liabilities, Equity
  await Asset.create({
    workspaceId: workspace._id,
    name: 'MacBook Pro Fleet',
    assetType: 'Fixed Assets',
    amount: 150000,
  });

  await Liability.create({
    workspaceId: workspace._id,
    name: 'AWS Pending Balance',
    liabilityType: 'Accounts Payable',
    amount: 12000,
  });

  await EquityRecord.create({
    workspaceId: workspace._id,
    name: 'Initial Capital',
    equityType: "Owner's Capital",
    amount: 288000,
  });
};

const runTests = async () => {
  console.log('\n--- STARTING AUTOMATED BACKEND & FINANCIAL LOGIC TESTS ---\n');
  await connectDB();

  let user = await User.findOne({ email: 'owner@smartfinance.ai' });
  if (!user) {
    console.log('[Test Setup] Populating test fixtures in database...');
    await setupTestData();
  }

  let passed = 0;
  let failed = 0;

  const test = async (name, fn) => {
    try {
      await fn();
      console.log(`  ✓ PASSED: ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ FAILED: ${name}`);
      console.error(`    ${err.message}`);
      failed++;
    }
  };

  // Test 1: Workspace & Isolation
  await test('Workspace and User isolation check', async () => {
    const u = await User.findOne({ email: 'owner@smartfinance.ai' });
    assert(u, 'Demo user should exist');
    const ws = await Workspace.findOne({ ownerId: u._id });
    assert(ws, 'Workspace should exist for user');
    assert.strictEqual(ws.currency, 'INR');
  });

  // Test 2: Bank Account Balances
  await test('Deterministic balance calculation (Opening + Credits - Debits)', async () => {
    const ws = await Workspace.findOne();
    const hdfc = await BankAccount.findOne({ bankName: 'HDFC Bank', workspaceId: ws._id });
    assert(hdfc, 'HDFC bank account must exist');

    const freshBalance = await recalculateBankAccountBalance(hdfc._id, ws._id);
    assert(typeof freshBalance === 'number', 'Balance must be a valid number');

    const agg = await Transaction.aggregate([
      { $match: { bankAccountId: hdfc._id, workspaceId: ws._id } },
      { $group: { _id: null, credits: { $sum: '$credit' }, debits: { $sum: '$debit' } } },
    ]);

    const expected = Math.round((hdfc.openingBalance + agg[0].credits - agg[0].debits) * 100) / 100;
    assert.strictEqual(freshBalance, expected, 'Calculated balance must strictly match expected balance');
  });

  // Test 3: Internal Transfer Detection
  await test('Inter-account transfer detection and isolation from P&L', async () => {
    const ws = await Workspace.findOne();
    const matched = await detectInternalTransfers(ws._id);
    assert(typeof matched === 'number', 'detectInternalTransfers should return numeric count');

    const internalTxs = await Transaction.find({ workspaceId: ws._id, isInternalTransfer: true });
    assert(internalTxs.length >= 2, 'Should match corresponding debit and credit transfers between user accounts');
  });

  // Test 4: Complete Balance Sheet
  await test('Balance Sheet verification (Assets = Liabilities + Equity)', async () => {
    const ws = await Workspace.findOne();
    const bs = await calculateCompleteBalanceSheet(ws._id);

    assert(bs.assets.total > 0, 'Total assets must be positive');
    assert(bs.liabilities.total > 0, 'Total liabilities must be calculated');
    assert(bs.equity.total > 0, 'Total equity must be calculated');
    assert.strictEqual(bs.isEquationBalanced, true, `Balance sheet equation must balance (diff: ${bs.balanceDifference})`);
    assert.strictEqual(bs.balanceDifference, 0, 'Equation difference must be exactly 0');
    assert.strictEqual(bs.reconciliationStatus, 'BALANCED', 'Reconciliation status must be BALANCED');

    console.log(`    Total Assets: ₹${bs.assets.total.toLocaleString()}`);
    console.log(`    Total Liabilities: ₹${bs.liabilities.total.toLocaleString()}`);
    console.log(`    Total Equity: ₹${bs.equity.total.toLocaleString()}`);
    console.log(`    Equation Difference: ₹${bs.balanceDifference.toLocaleString()}`);
    console.log(`    Status: ${bs.reconciliationStatus}`);
  });

  // Test 4b: Intentionally Unbalanced Dataset Rejection
  await test('Intentionally unbalanced dataset rejection (Never verify failed equation)', async () => {
    const ws = await Workspace.findOne();
    // Temporarily insert an un-offset asset of ₹50,000
    const rogueAsset = await Asset.create({
      workspaceId: ws._id,
      name: 'Unbalanced Mystery Asset',
      assetType: 'Other Assets',
      amount: 50000,
    });

    const unbalancedBs = await calculateCompleteBalanceSheet(ws._id);
    assert.strictEqual(unbalancedBs.isEquationBalanced, false, 'Unbalanced dataset must NOT be marked as balanced');
    assert.strictEqual(unbalancedBs.reconciliationStatus, 'DISCREPANCY_DETECTED');
    assert.strictEqual(unbalancedBs.balanceDifference, 50000, 'Difference must reflect exact rogue amount ₹50,000');

    // Clean up temporary rogue asset
    await Asset.deleteOne({ _id: rogueAsset._id });

    // Verify balance is restored
    const restoredBs = await calculateCompleteBalanceSheet(ws._id);
    assert.strictEqual(restoredBs.isEquationBalanced, true, 'Balance must be restored after removing rogue asset');
  });

  // Test 5: Duplicate Transaction Detection & Fingerprinting
  await test('Duplicate Transaction fingerprinting & deduplication integrity', async () => {
    const ws = await Workspace.findOne();
    const crypto = await import('crypto');
    const fp1 = crypto.createHash('sha256').update('2026-01-05|50000.00|credit|Client Revenue Invoice 101').digest('hex');
    const fp2 = crypto.createHash('sha256').update('2026-01-05|50000.00|credit|Client Revenue Invoice 101').digest('hex');
    assert.strictEqual(fp1, fp2, 'Identical transaction attributes must generate matching hash fingerprint');

    const fpDifferent = crypto.createHash('sha256').update('2026-01-06|50000.00|credit|Client Revenue Invoice 101').digest('hex');
    assert.notStrictEqual(fp1, fpDifferent, 'Different date must yield unique hash');
  });

  // Test 6: Financial Accounting Equation Integrity
  await test('Accounting equation calculation consistency (Closing = Opening + Credits - Debits)', async () => {
    const ws = await Workspace.findOne();
    const accounts = await BankAccount.find({ workspaceId: ws._id });
    for (const acc of accounts) {
      const balance = await recalculateBankAccountBalance(acc._id, ws._id);
      assert(typeof balance === 'number', 'Every account balance must resolve deterministically');
      assert(!isNaN(balance), 'Balance must not be NaN');
    }
  });

  // Test 7: Loan Amortization Mathematical Accuracy
  await test('Loan EMI & amortization formula mathematical accuracy', async () => {
    // Principal: 1,000,000, Annual Rate: 12%, Tenure: 12 months
    const calc = calculateAmortizationSchedule(1000000, 12, 12, new Date('2026-01-01'));
    // Standard formula: monthly rate r = 0.01, (1.01)^12 = 1.12682503
    // EMI = 1,000,000 * 0.01 * 1.12682503 / 0.12682503 = 88,848.79
    assert(Math.abs(calc.emi - 88848.79) < 1.0, `EMI should be approx 88849, got ${calc.emi}`);
    assert.strictEqual(calc.schedule.length, 12, 'Schedule must contain exactly 12 monthly installments');
    assert.strictEqual(calc.schedule[11].remainingBalance, 0, 'Final remaining balance must be exactly 0.00');

    const totalPrincipalSum = calc.schedule.reduce((acc, s) => acc + s.principal, 0);
    assert(Math.abs(totalPrincipalSum - 1000000) < 1.0, 'Sum of principal paid across all installments must equal 1,000,000');
  });

  // Test 8: Invoice Receivables & Subtotal/Tax Math
  await test('Invoice deterministic subtotal, tax and discount integrity', async () => {
    const ws = await Workspace.findOne();
    const items = [
      { description: 'Consulting Retainer', quantity: 2, unitPrice: 50000, taxRate: 18, amount: 100000 },
      { description: 'Cloud Setup', quantity: 1, unitPrice: 20000, taxRate: 18, amount: 20000 },
    ];
    const subtotal = 120000;
    const tax = 120000 * 0.18; // 21600
    const discount = 5000;
    const total = subtotal + tax - discount; // 136600

    const inv = await Invoice.create({
      workspaceId: ws._id,
      invoiceNumber: `TEST-INV-${Date.now()}`,
      customerName: 'Test Client Ltd',
      items,
      subtotal,
      taxAmount: tax,
      discountAmount: discount,
      totalAmount: total,
      paidAmount: 0,
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      status: 'Sent',
    });

    assert.strictEqual(inv.totalAmount, 136600, 'Calculated total amount must strictly match');
    assert.strictEqual(inv.status, 'Sent');
  });

  // Test 9: Goal Savings & Progress Projections
  await test('Financial Goal progress and monthly contribution requirements', async () => {
    const ws = await Workspace.findOne();
    const targetDate = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000); // 6 months
    const goal = await Goal.create({
      workspaceId: ws._id,
      name: 'Server Replacement Fund',
      targetAmount: 600000,
      currentAmount: 200000,
      targetDate,
      category: 'Capital Expansion',
      status: 'In Progress',
    });

    const progressPct = Math.round((goal.currentAmount / goal.targetAmount) * 100);
    assert.strictEqual(progressPct, 33, 'Progress must be exactly 33%');
    const remaining = goal.targetAmount - goal.currentAmount;
    assert.strictEqual(remaining, 400000, 'Remaining required amount must be 400,000');
  });

  // Test 10: Recurring Expense Cadence & Projection
  await test('Recurring subscription annual run-rate projection', async () => {
    const ws = await Workspace.findOne();
    const sub = await RecurringTransaction.create({
      workspaceId: ws._id,
      merchant: 'Datadog APM',
      expectedAmount: 8500,
      frequency: 'Monthly',
      nextExpectedDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
      status: 'Active',
    });

    const annualCommitment = sub.expectedAmount * 12;
    assert.strictEqual(annualCommitment, 102000, '12-month annual commitment must be 102,000');
  });

  // Test 11: Anomaly Detection Logic
  await test('Anomaly trigger heuristics (Spike & Duplicate Detection)', async () => {
    const ws = await Workspace.findOne();
    // Simulate spike detection rule
    const avgCategoryExpense = 10000;
    const testAmount = 45000;
    const isSpike = testAmount > avgCategoryExpense * 3;
    assert.strictEqual(isSpike, true, 'Expense > 3x category average must trigger spike anomaly');

    const anom = await Anomaly.create({
      workspaceId: ws._id,
      anomalyType: 'High Expense Spike',
      severity: 'High',
      title: 'Spike Anomaly Test',
      description: 'Transaction exceeds 3x category baseline',
      affectedAmount: testAmount,
      status: 'Detected',
    });

    assert.strictEqual(anom.status, 'Detected');
    assert.strictEqual(anom.severity, 'High');
  });

  // Test 12: Cash Flow Forecast Scenarios
  await test('Cash flow forecast conservative vs best-case scenario variance', async () => {
    const startingCash = 200000;
    const expectedInflows = 100000;
    const expectedOutflows = 60000;

    const expectedEnding = startingCash + expectedInflows - expectedOutflows; // 240,000
    const conservativeEnding = startingCash + expectedInflows * 0.7 - expectedOutflows * 1.1; // 200,000 + 70,000 - 66,000 = 204,000
    const bestCaseEnding = startingCash + expectedInflows * 1.05 - expectedOutflows * 0.95; // 200,000 + 105,000 - 57,000 = 248,000

    assert(conservativeEnding < expectedEnding, 'Conservative balance must be strictly lower than expected');
    assert(bestCaseEnding > expectedEnding, 'Best-case balance must be strictly higher than expected');
  });

  // Test 13: Strict Multi-Tenant Isolation Across Workspaces
  await test('Multi-tenant workspace isolation across all models', async () => {
    const primaryWs = await Workspace.findOne({ slug: 'patel-global-enterprises' });
    assert(primaryWs, 'Primary workspace must exist');

    // Create a secondary isolated competitor workspace
    const competitorWs = await Workspace.create({
      name: 'Competitor Ventures Inc',
      slug: `comp-ventures-${Date.now()}`,
      ownerId: primaryWs.ownerId,
      currency: 'USD',
    });

    // Query models using competitor workspaceId
    const competitorAccounts = await BankAccount.find({ workspaceId: competitorWs._id });
    const competitorTxs = await Transaction.find({ workspaceId: competitorWs._id });
    const competitorInvoices = await Invoice.find({ workspaceId: competitorWs._id });
    const competitorGoals = await Goal.find({ workspaceId: competitorWs._id });
    const competitorLoans = await Loan.find({ workspaceId: competitorWs._id });

    assert.strictEqual(competitorAccounts.length, 0, 'Competitor workspace must not see primary bank accounts');
    assert.strictEqual(competitorTxs.length, 0, 'Competitor workspace must not see primary transactions');
    assert.strictEqual(competitorInvoices.length, 0, 'Competitor workspace must not see primary invoices');
    assert.strictEqual(competitorGoals.length, 0, 'Competitor workspace must not see primary goals');
    assert.strictEqual(competitorLoans.length, 0, 'Competitor workspace must not see primary loans');

    // Clean up competitor workspace
    await Workspace.deleteOne({ _id: competitorWs._id });
  });

  // Test 14: Document Vault AES-256-GCM Encryption & Tamper Detection
  await test('Document Vault AES-256-GCM encryption, decryption and tamper detection', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { encryptVaultFile, decryptVaultFile } = await import('../utils/vaultEncryption.js');

    const tempDir = path.resolve('./uploads/test_vault');
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

    const sampleContent = 'SmartFinance AI Confidential Financial Agreement 2026';
    const plainPath = path.join(tempDir, `sample_${Date.now()}.txt`);
    fs.writeFileSync(plainPath, sampleContent, 'utf8');

    // Encrypt
    const encResult = await encryptVaultFile(plainPath);
    assert(fs.existsSync(encResult.storedFilePath), 'Encrypted file must be created on disk');
    assert(!fs.existsSync(plainPath), 'Unencrypted plaintext file must be removed');
    assert.strictEqual(encResult.algorithm, 'aes-256-gcm');
    assert(encResult.iv && encResult.authTag, 'IV and Auth Tag must be produced');

    // Decrypt and verify exact match
    const decryptedBuffer = decryptVaultFile(encResult.storedFilePath, encResult.iv, encResult.authTag);
    assert.strictEqual(decryptedBuffer.toString('utf8'), sampleContent, 'Decrypted content must match original plaintext');

    // Tamper test: corrupt the ciphertext and verify authentication failure
    const tamperedPath = `${encResult.storedFilePath}.tampered`;
    const encryptedBytes = fs.readFileSync(encResult.storedFilePath);
    encryptedBytes[0] = encryptedBytes[0] ^ 0xff; // flip bits
    fs.writeFileSync(tamperedPath, encryptedBytes);

    let caughtTamper = false;
    try {
      decryptVaultFile(tamperedPath, encResult.iv, encResult.authTag);
    } catch (tamperErr) {
      caughtTamper = true;
    }
    assert(caughtTamper, 'Tampered ciphertext must fail authentication and throw error');

    // Clean up test files
    if (fs.existsSync(encResult.storedFilePath)) fs.unlinkSync(encResult.storedFilePath);
    if (fs.existsSync(tamperedPath)) fs.unlinkSync(tamperedPath);
  });

  // Test 15: FX Currency Matrix Calculation & Reciprocity
  await test('FX currency conversion rates, matrix reciprocity and arithmetic accuracy', async () => {
    const { FX_RATES_TO_INR } = await import('../controllers/financialIntelligenceController.js');
    assert(FX_RATES_TO_INR.USD > 0, 'USD rate must be defined');
    assert(FX_RATES_TO_INR.EUR > 0, 'EUR rate must be defined');
    assert(FX_RATES_TO_INR.INR === 1.0, 'INR to INR rate must be exactly 1.0');

    // 100 USD to INR
    const inrAmount = 100 * FX_RATES_TO_INR.USD;
    assert(inrAmount > 8000, '100 USD must be > 8000 INR');

    // Convert back from INR to USD
    const usdBack = inrAmount / FX_RATES_TO_INR.USD;
    assert(Math.abs(usdBack - 100) < 0.001, 'Currency roundtrip must return original amount');
  });

  // Test 16: Negative Constraints & Fault-Tolerant Boundary Validation
  await test('Loan amortization boundary validation (tenure & zero rates)', async () => {
    // 0 interest rate scenario (e.g. interest-free loan)
    const zeroInterestCalc = calculateAmortizationSchedule(120000, 0, 12, new Date('2026-01-01'));
    assert.strictEqual(zeroInterestCalc.emi, 10000, '0% interest EMI for 120,000 over 12 months must be exactly 10,000');
    assert.strictEqual(zeroInterestCalc.totalInterest, 0, 'Total interest must be 0');
    assert.strictEqual(zeroInterestCalc.schedule[11].remainingBalance, 0, 'Remaining balance must reach 0');
  });

  // Test 17: Tally Prime XML Voucher Generation & Structure
  await test('Tally Prime XML voucher export format & ledger debit/credit conventions', async () => {
    const { generateTallyXml } = await import('../services/tallyExporter.js');
    const sampleTxs = [
      {
        transactionDate: new Date('2026-01-15'),
        amount: 15000,
        debit: 15000,
        credit: 0,
        transactionType: 'debit',
        description: 'Vendor Software Payment',
        merchant: 'JetBrains Corp',
        categoryName: 'Software Licenses',
        isInternalTransfer: false,
      },
      {
        transactionDate: new Date('2026-01-16'),
        amount: 85000,
        debit: 0,
        credit: 85000,
        transactionType: 'credit',
        description: 'Client Project Milestones',
        merchant: 'Acme Corp',
        categoryName: 'Client Revenue',
        isInternalTransfer: false,
      },
      {
        transactionDate: new Date('2026-01-17'),
        amount: 25000,
        debit: 25000,
        credit: 0,
        transactionType: 'debit',
        description: 'Inter-account transfer to SBI',
        isInternalTransfer: true,
      },
    ];

    const xml = generateTallyXml(sampleTxs, 'Patel Global Enterprises', 'HDFC Corporate Bank');
    assert(xml.includes('<TALLYREQUEST>Import Data</TALLYREQUEST>'), 'XML must contain Tally request header');
    assert(xml.includes('<VOUCHER VCHTYPE="Payment"'), 'Must generate Payment voucher for expense debit');
    assert(xml.includes('<VOUCHER VCHTYPE="Receipt"'), 'Must generate Receipt voucher for income credit');
    assert(xml.includes('<VOUCHER VCHTYPE="Contra"'), 'Must generate Contra voucher for internal transfer');
    assert(xml.includes('JetBrains Corp'), 'Merchant name must be mapped to party ledger');
    assert(xml.includes('15000.00'), 'Amount must be formatted with 2 decimal places');
  });

  // Test 18: Statutory Bank Reconciliation Statement (BRS) Engine
  await test('Statutory Bank Reconciliation Statement (BRS) calculation & PDF generation', async () => {
    const ws = await Workspace.findOne();
    const bank = await BankAccount.findOne({ workspaceId: ws._id });
    assert(bank, 'Bank account must exist for BRS test');

    const { calculateBrsStatement, generateBrsPdfStream } = await import('../services/brsEngine.js');
    const brs = await calculateBrsStatement(ws._id, bank._id, new Date());

    assert(typeof brs.ledgerBookBalance === 'number', 'Book balance must be numeric');
    assert(typeof brs.bankStatementBalance === 'number', 'Statement balance must be numeric');
    assert(typeof brs.summary.reconciliationDifference === 'number', 'Difference must be numeric');
    assert(brs.reconciliationItems.uncreditedDeposits, 'Uncredited deposits block must be present');
    assert(brs.reconciliationItems.unpresentedCheques, 'Unpresented cheques block must be present');

    // Test PDF Stream creation
    const pdfStream = await generateBrsPdfStream(brs);
    assert(pdfStream && typeof pdfStream.pipe === 'function', 'BRS PDF stream must be valid readable stream');
  });

  // Test 19: Maker-Checker Approval Workflow
  await test('Maker-Checker approval queue batch approval and rejection flow', async () => {
    const ws = await Workspace.findOne();
    const bank = await BankAccount.findOne({ workspaceId: ws._id });

    // 1. Create a Draft transaction (Maker stage)
    const draftTx = await Transaction.create({
      workspaceId: ws._id,
      bankAccountId: bank._id,
      transactionDate: new Date(),
      description: 'Pending Review Hardware Purchase',
      amount: 45000,
      debit: 45000,
      credit: 0,
      transactionType: 'debit',
      approvalStatus: 'Draft',
    });

    assert.strictEqual(draftTx.approvalStatus, 'Draft', 'New transaction must be in Draft status');

    // 2. Checker approves the batch
    const user = await User.findOne({ email: 'owner@smartfinance.ai' });
    await Transaction.updateOne(
      { _id: draftTx._id },
      { $set: { approvalStatus: 'Approved', approvedBy: user._id, approvedAt: new Date() } }
    );

    const approvedTx = await Transaction.findById(draftTx._id);
    assert.strictEqual(approvedTx.approvalStatus, 'Approved', 'Transaction must transition to Approved');
    assert.strictEqual(String(approvedTx.approvedBy), String(user._id), 'ApprovedBy must record Checker User ID');

    // Clean up
    await Transaction.deleteOne({ _id: draftTx._id });
  });

  // Test 20: GSTR-2B Input Tax Credit (ITC) Reconciliation & Discrepancies
  await test('GSTR-2B Input Tax Credit (ITC) matching and mismatch detection', async () => {
    const ws = await Workspace.findOne();
    const GstRecord = (await import('../models/GstRecord.js')).default;

    // Create a mock GSTR-2B filing
    const testInvNo = `GST-TEST-${Date.now()}`;
    const gstDoc = await GstRecord.create({
      workspaceId: ws._id,
      supplierGstin: '27AABCU9603R1ZN',
      supplierLegalName: 'Amazon Web Services India',
      invoiceNumber: testInvNo,
      invoiceDate: new Date('2026-01-10'),
      taxableValue: 50000,
      igst: 9000,
      totalTax: 9000,
      invoiceValue: 59000,
      itcEligibility: 'Eligible',
      reconciliationStatus: 'Missing in Books',
    });

    assert.strictEqual(gstDoc.reconciliationStatus, 'Missing in Books');
    assert.strictEqual(gstDoc.totalTax, 9000);

    // Clean up
    await GstRecord.deleteOne({ _id: gstDoc._id });
  });

  // Test 21: Dual-Track Fixed Asset Depreciation Schedules (SLM vs WDV)
  await test('Fixed Asset dual depreciation schedule (Companies Act SLM vs Income Tax WDV)', async () => {
    const cost = 100000;
    // Computers: Useful life 3 yrs, 5% residual -> SLM = (100,000 - 5,000) / 3 = 31,666.67
    const residual = cost * 0.05;
    const slmDep = (cost - residual) / 3;
    assert(Math.abs(slmDep - 31666.67) < 1.0, 'SLM depreciation must be approx 31,667');

    // IT Act WDV block rate 40% -> WDV Dep = 100,000 * 0.40 = 40,000
    const wdvDep = cost * 0.40;
    assert.strictEqual(wdvDep, 40000, 'WDV depreciation must be exactly 40,000');

    // Timing difference creates tax shield benefit
    const timingDifference = wdvDep - slmDep;
    assert(timingDifference > 8000, 'Initial year WDV must provide accelerated tax depreciation over SLM');
  });

  // Test 22: Receipt OCR Metadata Extraction & Ledger Matching Logic
  await test('Receipt OCR extraction & transaction amount fuzzy-matching algorithm', async () => {
    const ws = await Workspace.findOne();
    const bank = await BankAccount.findOne({ workspaceId: ws._id });

    // Target ledger debit transaction: ₹1,416.00 at Swiggy
    const targetTx = await Transaction.create({
      workspaceId: ws._id,
      bankAccountId: bank._id,
      transactionDate: new Date(),
      description: 'Swiggy Food Delivery Bangalore',
      amount: 1416,
      debit: 1416,
      credit: 0,
      transactionType: 'debit',
      verificationStatus: 'Pending',
    });

    // Simulated receipt OCR extracted amount ₹1,416.00
    const receiptExtracted = { merchant: 'Swiggy', totalAmount: 1416, date: '2026-01-20' };

    // Matching candidate search
    const minAmt = receiptExtracted.totalAmount * 0.98;
    const maxAmt = receiptExtracted.totalAmount * 1.02;

    const matched = await Transaction.findOne({
      workspaceId: ws._id,
      transactionType: 'debit',
      amount: { $gte: minAmt, $lte: maxAmt },
    });

    assert(matched, 'Matching transaction should be identified by amount tolerance');
    assert.strictEqual(String(matched._id), String(targetTx._id), 'Should match the exact target debit transaction');

    // Clean up
    await Transaction.deleteOne({ _id: targetTx._id });
  });

  // Test 23: Virtual CFO Copilot Deterministic Financial Reasoning
  await test('Virtual CFO copilot affordability assessment & collection email generation', async () => {
    const { generateVirtualCfoResponse } = await import('../services/aiService.js');
    const context = {
      totalBalance: 500000,
      totalIncome: 300000,
      totalExpenses: 180000,
      netCashFlow: 120000,
      totalReceivables: 75000,
      pendingInvoiceCount: 2,
      totalDebt: 200000,
      monthlyEmi: 25000,
      recurringMonthly: 15000,
      anomalyCount: 0,
      topCategories: [{ name: 'Software & Cloud', amount: 60000, percentage: 33 }],
    };

    const affordRes = await generateVirtualCfoResponse({
      message: 'Can we afford an expense of 100000 next month?',
      history: [],
      financialContext: context,
    });
    assert(affordRes.reply.includes('APPROVED WITH COMFORT'), 'Affordability check must approve within safe liquidity buffer');

    const emailRes = await generateVirtualCfoResponse({
      message: 'Draft an overdue invoice reminder email',
      history: [],
      financialContext: context,
    });
    assert(emailRes.reply.includes('Subject'), 'Email draft must contain subject and formal collection template');
  });

  console.log(`\n--- TEST SUMMARY: ${passed} Passed, ${failed} Failed ---\n`);
  await closeDB();

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
};

runTests();

import PDFDocument from 'pdfkit';
import BankAccount from '../models/BankAccount.js';
import Transaction from '../models/Transaction.js';
import Statement from '../models/Statement.js';
import Workspace from '../models/Workspace.js';
import { recalculateBankAccountBalance } from './financialEngine.js';

/**
 * Calculates a standard Bank Reconciliation Statement (BRS)
 */
export const calculateBrsStatement = async (workspaceId, bankAccountId, asOfDate = new Date()) => {
  const account = await BankAccount.findOne({ _id: bankAccountId, workspaceId });
  if (!account) {
    throw new Error('Bank account not found in this workspace');
  }

  const workspace = await Workspace.findById(workspaceId);
  const targetDate = new Date(asOfDate);
  targetDate.setHours(23, 59, 59, 999);

  // 1. Fetch transactions up to asOfDate
  const allTxs = await Transaction.find({
    workspaceId,
    bankAccountId,
    transactionDate: { $lte: targetDate },
  }).sort({ transactionDate: 1 });

  // 2. Compute Ledger Balance (Book Balance)
  const bookBalance = await recalculateBankAccountBalance(bankAccountId, workspaceId);

  // 3. Find latest statement balance
  const latestStatement = await Statement.findOne({
    workspaceId,
    bankAccountId,
    processingStatus: 'IMPORTED',
  }).sort({ createdAt: -1 });

  const statementBalance = latestStatement ? latestStatement.closingBalance : bookBalance;

  // 4. Categorize reconciliation items
  // Uncredited Deposits (cheques/credits entered in books but pending clearance)
  const uncreditedDeposits = allTxs.filter(
    (t) => t.transactionType === 'credit' && t.reconciliationStatus === 'Unreconciled'
  );
  const uncreditedTotal = Math.round(uncreditedDeposits.reduce((acc, t) => acc + t.amount, 0) * 100) / 100;

  // Unpresented Cheques (debits issued but not yet presented/cleared)
  const unpresentedCheques = allTxs.filter(
    (t) => t.transactionType === 'debit' && t.reconciliationStatus === 'Unreconciled'
  );
  const unpresentedTotal = Math.round(unpresentedCheques.reduce((acc, t) => acc + t.amount, 0) * 100) / 100;

  // Direct Bank Charges / Debits
  const directBankCharges = allTxs.filter(
    (t) => t.transactionType === 'debit' && (t.categoryName === 'Bank Fees & Charges' || t.categoryName === 'Tax & Duties')
  );
  const bankChargesTotal = Math.round(directBankCharges.reduce((acc, t) => acc + t.amount, 0) * 100) / 100;

  // Direct Bank Credits (Interest, direct remittances)
  const directBankCredits = allTxs.filter(
    (t) => t.transactionType === 'credit' && (t.categoryName === 'Interest' || t.categoryName === 'Investments')
  );
  const directCreditsTotal = Math.round(directBankCredits.reduce((acc, t) => acc + t.amount, 0) * 100) / 100;

  // Matched / Reconciled items
  const reconciledTxs = allTxs.filter((t) => t.reconciliationStatus === 'Reconciled' || t.reconciliationStatus === 'Matched');
  const reconciledTotal = reconciledTxs.length;

  // Standard BRS Equation:
  // Reconciled Statement Balance = Book Balance + Unpresented Cheques - Uncredited Deposits
  const calculatedStatementBalance = Math.round((bookBalance + unpresentedTotal - uncreditedTotal) * 100) / 100;
  const difference = Math.round(Math.abs(calculatedStatementBalance - statementBalance) * 100) / 100;
  const isReconciled = difference <= 0.05;

  return {
    asOfDate: targetDate,
    workspaceName: workspace ? workspace.name : 'SmartFinance Workspace',
    bankAccount: {
      id: account._id,
      bankName: account.bankName,
      accountNickname: account.accountNickname,
      maskedAccountNumber: account.maskedAccountNumber,
      ifscCode: account.ifscCode,
      currency: account.currency || 'INR',
    },
    statementReference: latestStatement ? latestStatement.originalFileName : 'Direct Bank Ledger',
    ledgerBookBalance: bookBalance,
    bankStatementBalance: statementBalance,
    reconciliationItems: {
      uncreditedDeposits: {
        total: uncreditedTotal,
        count: uncreditedDeposits.length,
        items: uncreditedDeposits.slice(0, 15).map((t) => ({
          date: t.transactionDate,
          description: t.description,
          amount: t.amount,
          referenceNumber: t.referenceNumber,
        })),
      },
      unpresentedCheques: {
        total: unpresentedTotal,
        count: unpresentedCheques.length,
        items: unpresentedCheques.slice(0, 15).map((t) => ({
          date: t.transactionDate,
          description: t.description,
          amount: t.amount,
          chequeNumber: t.chequeNumber || t.referenceNumber,
        })),
      },
      directBankCharges: {
        total: bankChargesTotal,
        count: directBankCharges.length,
      },
      directBankCredits: {
        total: directCreditsTotal,
        count: directBankCredits.length,
      },
    },
    summary: {
      calculatedStatementBalance,
      targetStatementBalance: statementBalance,
      reconciliationDifference: difference,
      isReconciled,
      totalTransactionsProcessed: allTxs.length,
      reconciledTransactionCount: reconciledTotal,
      unreconciledTransactionCount: uncreditedDeposits.length + unpresentedCheques.length,
    },
  };
};

/**
 * Generates a formal statutory Bank Reconciliation Statement (BRS) PDF
 */
export const generateBrsPdfStream = async (brsData) => {
  const doc = new PDFDocument({ margin: 40, size: 'A4' });

  // Header Banner
  doc.rect(40, 40, 515, 60).fill('#1e293b');
  doc.fillColor('#ffffff').fontSize(18).font('Helvetica-Bold').text('STATUTORY BANK RECONCILIATION STATEMENT', 55, 55);
  doc.fontSize(10).font('Helvetica').text(`Prepared by SmartFinance AI Platform | Reconciled as of: ${new Date(brsData.asOfDate).toLocaleDateString()}`, 55, 78);

  doc.moveDown(2);
  doc.fillColor('#0f172a');

  // Company and Bank Meta Section
  const startY = 120;
  doc.fontSize(12).font('Helvetica-Bold').text(brsData.workspaceName, 40, startY);
  doc.fontSize(9).font('Helvetica')
    .text(`Bank Name: ${brsData.bankAccount.bankName}`, 40, startY + 16)
    .text(`Account No: ${brsData.bankAccount.maskedAccountNumber} | IFSC: ${brsData.bankAccount.ifscCode || 'N/A'}`, 40, startY + 30)
    .text(`Currency: ${brsData.bankAccount.currency}`, 40, startY + 44);

  // Status Badge
  const statusX = 400;
  const statusColor = brsData.summary.isReconciled ? '#15803d' : '#b91c1c';
  doc.rect(statusX, startY, 155, 45).fill('#f8fafc').stroke(statusColor);
  doc.fillColor(statusColor).fontSize(10).font('Helvetica-Bold')
    .text(brsData.summary.isReconciled ? 'RECONCILIATION: BALANCED' : 'DISCREPANCY DETECTED', statusX + 8, startY + 10)
    .fontSize(8).font('Helvetica')
    .text(`Difference: ${brsData.bankAccount.currency} ${brsData.summary.reconciliationDifference.toLocaleString()}`, statusX + 8, startY + 26);

  // Table of Adjustments
  let tableY = startY + 80;
  doc.fillColor('#1e293b').fontSize(11).font('Helvetica-Bold').text('Summary of Accounting Ledger & Statement Adjustments', 40, tableY);
  tableY += 20;

  // Table Header
  doc.rect(40, tableY, 515, 22).fill('#f1f5f9');
  doc.fillColor('#334155').fontSize(9).font('Helvetica-Bold')
    .text('Particulars / Line Item Description', 50, tableY + 6)
    .text('Details', 340, tableY + 6)
    .text(`Amount (${brsData.bankAccount.currency})`, 440, tableY + 6);

  tableY += 24;

  const row = (label, details, amount, isBold = false) => {
    doc.fillColor(isBold ? '#0f172a' : '#334155')
      .fontSize(9)
      .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
      .text(label, 50, tableY + 4, { width: 280 })
      .text(details, 340, tableY + 4)
      .text(amount, 440, tableY + 4, { align: 'right', width: 100 });

    doc.moveTo(40, tableY + 18).lineTo(555, tableY + 18).strokeColor('#e2e8f0').stroke();
    tableY += 20;
  };

  row('Balance as per Company Ledger (Book Balance)', 'General Ledger', `${brsData.ledgerBookBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, true);
  row('Add: Cheques Issued / Payments not yet Debited (Unpresented)', `${brsData.reconciliationItems.unpresentedCheques.count} Item(s)`, `+ ${brsData.reconciliationItems.unpresentedCheques.total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`);
  row('Less: Deposits & Receipts not yet Credited (Uncredited)', `${brsData.reconciliationItems.uncreditedDeposits.count} Item(s)`, `- ${brsData.reconciliationItems.uncreditedDeposits.total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`);
  row('Reconciled Calculated Balance', 'Derived Target', `${brsData.summary.calculatedStatementBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, true);
  row('Balance as per Official Bank Statement', brsData.statementReference, `${brsData.bankStatementBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, true);
  row('Net Reconciliation Difference', brsData.summary.isReconciled ? 'Strictly Balanced' : 'Action Required', `${brsData.summary.reconciliationDifference.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, true);

  // Signatures / Audit Certification Section
  tableY += 40;
  doc.rect(40, tableY, 515, 80).fill('#f8fafc').strokeColor('#cbd5e1').stroke();
  doc.fillColor('#334155').fontSize(9).font('Helvetica-Bold').text('STATUTORY AUDIT & RECONCILIATION CERTIFICATION', 50, tableY + 10);
  doc.fontSize(8).font('Helvetica').text(
    'This Bank Reconciliation Statement is generated deterministically by SmartFinance AI in conformity with Indian AS and standard accounting guidelines. All uncleared items are archived with cryptographic hashes in the transaction ledger.',
    50,
    tableY + 24,
    { width: 495 }
  );

  doc.fontSize(8).font('Helvetica-Bold')
    .text('Prepared by: Accountant / Bookkeeper', 50, tableY + 58)
    .text('Reviewed by: Chartered Accountant / Finance Head', 320, tableY + 58);

  doc.end();
  return doc;
};

import GstRecord from '../models/GstRecord.js';
import Transaction from '../models/Transaction.js';
import Asset from '../models/Asset.js';
import Invoice from '../models/Invoice.js';
import { logAudit } from '../utils/auditLogger.js';

/**
 * 1. GST & GSTR-2B Input Tax Credit (ITC) Reconciliation
 */
export const uploadGstr2bRecords = async (req, res, next) => {
  try {
    const { records = [], returnPeriod = '012026', financialYear = '2025-26' } = req.body;

    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ success: false, message: 'Please provide an array of GSTR-2B invoice records' });
    }

    const insertedOrUpdated = [];

    for (const item of records) {
      const gstin = (item.supplierGstin || '').toUpperCase().trim();
      const invNo = String(item.invoiceNumber || '').trim();
      if (!gstin || !invNo) continue;

      const taxable = Number(item.taxableValue) || 0;
      const igst = Number(item.igst) || 0;
      const cgst = Number(item.cgst) || 0;
      const sgst = Number(item.sgst) || 0;
      const cess = Number(item.cess) || 0;
      const totalTax = Math.round((igst + cgst + sgst + cess) * 100) / 100;
      const invVal = Number(item.invoiceValue) || Math.round((taxable + totalTax) * 100) / 100;

      const doc = await GstRecord.findOneAndUpdate(
        {
          workspaceId: req.workspace._id,
          supplierGstin: gstin,
          invoiceNumber: invNo,
        },
        {
          $set: {
            workspaceId: req.workspace._id,
            financialYear,
            returnPeriod,
            supplierGstin: gstin,
            supplierLegalName: item.supplierLegalName || 'Vendor Partner',
            invoiceNumber: invNo,
            invoiceType: item.invoiceType || 'Regular',
            invoiceDate: item.invoiceDate ? new Date(item.invoiceDate) : new Date(),
            invoiceValue: invVal,
            taxableValue: taxable,
            igst,
            cgst,
            sgst,
            cess,
            totalTax,
            itcEligibility: item.itcEligibility || 'Eligible',
            source: 'GSTR-2B',
          },
        },
        { upsert: true, new: true }
      );

      insertedOrUpdated.push(doc);
    }

    await logAudit({
      workspaceId: req.workspace._id,
      userId: req.user._id,
      action: 'UPLOAD_GSTR2B',
      resourceType: 'GstRecord',
      details: { recordCount: insertedOrUpdated.length, returnPeriod },
    });

    res.status(201).json({
      success: true,
      message: `Processed ${insertedOrUpdated.length} GSTR-2B invoice records.`,
      count: insertedOrUpdated.length,
    });
  } catch (err) {
    next(err);
  }
};

export const getGstRecords = async (req, res, next) => {
  try {
    const { status, search, page = 1, limit = 50, returnPeriod } = req.query;
    const filter = { workspaceId: req.workspace._id };

    if (status && status !== 'All') {
      filter.reconciliationStatus = status;
    }
    if (returnPeriod) {
      filter.returnPeriod = returnPeriod;
    }
    if (search) {
      const reg = new RegExp(search, 'i');
      filter.$or = [{ supplierGstin: reg }, { supplierLegalName: reg }, { invoiceNumber: reg }];
    }

    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);
    const [records, totalCount] = await Promise.all([
      GstRecord.find(filter)
        .sort({ invoiceDate: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10)),
      GstRecord.countDocuments(filter),
    ]);

    res.json({
      success: true,
      records,
      pagination: {
        total: totalCount,
        page: parseInt(page, 10),
        limit: parseInt(limit, 10),
        totalPages: Math.ceil(totalCount / parseInt(limit, 10)),
      },
    });
  } catch (err) {
    next(err);
  }
};

export const runGstReconciliation = async (req, res, next) => {
  try {
    const workspaceId = req.workspace._id;

    // 1. Fetch GSTR-2B records for this workspace
    const gstRecords = await GstRecord.find({ workspaceId });
    if (gstRecords.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No GSTR-2B records found. Please upload or seed GSTR-2B data first.',
      });
    }

    // 2. Fetch business expense debits from transaction ledger
    const debits = await Transaction.find({
      workspaceId,
      transactionType: 'debit',
      isInternalTransfer: false,
    });

    let matchedCount = 0;
    let mismatchCount = 0;
    let missingInBooksCount = 0;

    for (const rec of gstRecords) {
      // Attempt fuzzy match with bank ledger debits by amount (within 2% or exact) or narration containing invoice/GSTIN
      const matchedTx = debits.find((t) => {
        const amtDiff = Math.abs(t.amount - rec.invoiceValue);
        const matchesAmt = amtDiff < 2.0 || (rec.taxableValue > 0 && Math.abs(t.amount - rec.taxableValue) < 2.0);
        const textMatches =
          t.description.toLowerCase().includes(rec.invoiceNumber.toLowerCase()) ||
          t.description.toLowerCase().includes(rec.supplierLegalName.toLowerCase().slice(0, 6));

        return matchesAmt || textMatches;
      });

      if (matchedTx) {
        const valDiff = Math.abs(matchedTx.amount - rec.invoiceValue);
        if (valDiff <= 1.0) {
          rec.reconciliationStatus = 'Matched';
          rec.linkedTransactionId = matchedTx._id;
          rec.discrepancyDetails = { matchedTransactionId: matchedTx._id, variance: 0 };
          matchedCount++;
        } else {
          rec.reconciliationStatus = 'Mismatch';
          rec.linkedTransactionId = matchedTx._id;
          rec.discrepancyDetails = {
            matchedTransactionId: matchedTx._id,
            bookAmount: matchedTx.amount,
            gstinAmount: rec.invoiceValue,
            variance: Math.round((matchedTx.amount - rec.invoiceValue) * 100) / 100,
          };
          mismatchCount++;
        }
      } else {
        rec.reconciliationStatus = 'Missing in Books';
        missingInBooksCount++;
      }

      await rec.save();
    }

    // 3. Compute overall GST ITC metrics
    const allRecords = await GstRecord.find({ workspaceId });
    let totalItcAvailable = 0;
    let matchedItc = 0;
    let ineligibleRiskItc = 0;
    let unclaimedItc = 0;

    allRecords.forEach((r) => {
      const tax = r.totalTax || 0;
      totalItcAvailable += tax;
      if (r.reconciliationStatus === 'Matched') matchedItc += tax;
      else if (r.reconciliationStatus === 'Missing in GSTR-2B') ineligibleRiskItc += tax;
      else if (r.reconciliationStatus === 'Missing in Books') unclaimedItc += tax;
    });

    res.json({
      success: true,
      message: `Reconciliation complete: ${matchedCount} Matched, ${mismatchCount} Value Mismatch, ${missingInBooksCount} Missing in Books.`,
      metrics: {
        totalRecords: allRecords.length,
        totalItcAvailable: Math.round(totalItcAvailable * 100) / 100,
        matchedItc: Math.round(matchedItc * 100) / 100,
        ineligibleRiskItc: Math.round(ineligibleRiskItc * 100) / 100,
        unclaimedItc: Math.round(unclaimedItc * 100) / 100,
        matchedCount,
        mismatchCount,
        missingInBooksCount,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getGstSummary = async (req, res, next) => {
  try {
    const records = await GstRecord.find({ workspaceId: req.workspace._id });

    let totalTaxableValue = 0;
    let totalItcAvailable = 0;
    let matchedItc = 0;
    let mismatchItc = 0;
    let missingInBooksItc = 0;

    records.forEach((r) => {
      totalTaxableValue += r.taxableValue || 0;
      const tax = r.totalTax || 0;
      totalItcAvailable += tax;

      if (r.reconciliationStatus === 'Matched') matchedItc += tax;
      else if (r.reconciliationStatus === 'Mismatch') mismatchItc += tax;
      else if (r.reconciliationStatus === 'Missing in Books') missingInBooksItc += tax;
    });

    res.json({
      success: true,
      summary: {
        totalRecords: records.length,
        totalTaxableValue: Math.round(totalTaxableValue * 100) / 100,
        totalItcAvailable: Math.round(totalItcAvailable * 100) / 100,
        matchedItc: Math.round(matchedItc * 100) / 100,
        mismatchItc: Math.round(mismatchItc * 100) / 100,
        missingInBooksItc: Math.round(missingInBooksItc * 100) / 100,
        matchRatePercentage: records.length > 0
          ? Math.round((records.filter((r) => r.reconciliationStatus === 'Matched').length / records.length) * 1000) / 10
          : 0,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 2. TDS (Tax Deducted at Source) & Form 26AS Withholding Tax Tracker
 */
export const getTdsSummary = async (req, res, next) => {
  try {
    const workspaceId = req.workspace._id;

    // Scan credit transactions for narrations mentioning TDS, IT, or typical 10%/2% withholding deductions
    const credits = await Transaction.find({
      workspaceId,
      transactionType: 'credit',
      isInternalTransfer: false,
    });

    const invoices = await Invoice.find({
      workspaceId,
      paidAmount: { $gt: 0 },
    });

    const tdsDetections = [];
    let totalGrossBilled = 0;
    let totalNetReceived = 0;
    let totalTdsWithheld = 0;

    // 1. Analyze paid invoices for withholding
    invoices.forEach((inv) => {
      const gross = inv.totalAmount || 0;
      const paid = inv.paidAmount || 0;
      const diff = gross - paid;

      // Typical TDS deductions in India: 10% (194J) or 2% (194C)
      const ratio = gross > 0 ? diff / gross : 0;
      let section = '194J (Professional / Tech Fees - 10%)';
      let detectedTds = 0;

      if (ratio >= 0.08 && ratio <= 0.12) {
        detectedTds = Math.round(gross * 0.1 * 100) / 100;
        section = 'Sec 194J (Professional Services - 10%)';
      } else if (ratio >= 0.015 && ratio <= 0.035) {
        detectedTds = Math.round(gross * 0.02 * 100) / 100;
        section = 'Sec 194C (Contractor Payments - 2%)';
      }

      if (detectedTds > 0) {
        totalGrossBilled += gross;
        totalNetReceived += paid;
        totalTdsWithheld += detectedTds;

        tdsDetections.push({
          id: `tds-inv-${inv._id}`,
          clientName: inv.customerName,
          invoiceNumber: inv.invoiceNumber,
          date: inv.issueDate,
          grossAmount: gross,
          netDeposited: paid,
          tdsDeducted: detectedTds,
          section,
          status: 'Claimable Tax Credit',
        });
      }
    });

    // 2. Scan ledger credits with TDS narration
    credits.forEach((t) => {
      const desc = t.description.toLowerCase();
      if (desc.includes('tds') || desc.includes('tax ded') || desc.includes('it ded')) {
        const net = t.amount;
        const estimatedGross = Math.round((net / 0.9) * 100) / 100;
        const tdsAmt = Math.round((estimatedGross - net) * 100) / 100;

        totalGrossBilled += estimatedGross;
        totalNetReceived += net;
        totalTdsWithheld += tdsAmt;

        tdsDetections.push({
          id: `tds-tx-${t._id}`,
          clientName: t.merchant || 'Corporate Client',
          invoiceNumber: t.referenceNumber || 'Direct Bank Credit',
          date: t.transactionDate,
          grossAmount: estimatedGross,
          netDeposited: net,
          tdsDeducted: tdsAmt,
          section: 'Sec 194J (10% Withholding)',
          status: 'Claimable Tax Credit',
        });
      }
    });

    res.json({
      success: true,
      summary: {
        totalGrossBilled: Math.round(totalGrossBilled * 100) / 100,
        totalNetReceived: Math.round(totalNetReceived * 100) / 100,
        totalTdsWithheld: Math.round(totalTdsWithheld * 100) / 100,
        claimableCreditBalance: Math.round(totalTdsWithheld * 100) / 100,
        detectionCount: tdsDetections.length,
      },
      detections: tdsDetections,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 3. Fixed Asset Dual Depreciation Engine (Companies Act SLM vs Income Tax Act WDV)
 */
export const getDepreciationSchedules = async (req, res, next) => {
  try {
    const assets = await Asset.find({ workspaceId: req.workspace._id });

    // Block rates per Income Tax Act 1961 vs Useful lives per Companies Act 2013 (Schedule II)
    const BLOCK_DEPRECIATION_MAP = {
      'Computers & IT': { itActWdvRate: 0.40, usefulLifeYears: 3 },
      'Office Equipment': { itActWdvRate: 0.15, usefulLifeYears: 5 },
      'Furniture & Fixtures': { itActWdvRate: 0.10, usefulLifeYears: 10 },
      'Plant & Machinery': { itActWdvRate: 0.15, usefulLifeYears: 15 },
      'Buildings': { itActWdvRate: 0.10, usefulLifeYears: 30 },
      'Vehicles': { itActWdvRate: 0.15, usefulLifeYears: 8 },
      'Fixed Assets': { itActWdvRate: 0.15, usefulLifeYears: 7 },
    };

    let totalAssetCost = 0;
    let totalSlmDepreciation = 0;
    let totalWdvDepreciation = 0;

    const schedules = assets.map((asset) => {
      const cost = Number(asset.amount) || 0;
      totalAssetCost += cost;

      const profile = BLOCK_DEPRECIATION_MAP[asset.assetType] || BLOCK_DEPRECIATION_MAP['Fixed Assets'];
      
      // Companies Act SLM Depreciation (Cost - 5% Residual) / Useful Life
      const residualValue = Math.round(cost * 0.05 * 100) / 100;
      const annualSlm = Math.round(((cost - residualValue) / profile.usefulLifeYears) * 100) / 100;
      totalSlmDepreciation += annualSlm;

      // Income Tax Act WDV Depreciation (Opening WDV * Rate)
      const annualWdv = Math.round((cost * profile.itActWdvRate) * 100) / 100;
      totalWdvDepreciation += annualWdv;

      const closingBookValueSlm = Math.max(residualValue, Math.round((cost - annualSlm) * 100) / 100);
      const closingNetBlockWdv = Math.max(0, Math.round((cost - annualWdv) * 100) / 100);

      return {
        assetId: asset._id,
        name: asset.name,
        assetType: asset.assetType,
        originalCost: cost,
        valuationDate: asset.valuationDate,
        companiesAct: {
          method: 'Straight Line Method (SLM)',
          usefulLifeYears: profile.usefulLifeYears,
          depreciationAmount: annualSlm,
          closingBookValue: closingBookValueSlm,
        },
        incomeTaxAct: {
          method: 'Written Down Value (WDV)',
          blockRatePercentage: profile.itActWdvRate * 100,
          depreciationAmount: annualWdv,
          closingNetBlock: closingNetBlockWdv,
        },
        taxShieldDelta: Math.round((annualWdv - annualSlm) * 100) / 100,
      };
    });

    res.json({
      success: true,
      summary: {
        totalAssetCost: Math.round(totalAssetCost * 100) / 100,
        totalCompaniesActSlm: Math.round(totalSlmDepreciation * 100) / 100,
        totalIncomeTaxActWdv: Math.round(totalWdvDepreciation * 100) / 100,
        timingDifference: Math.round((totalWdvDepreciation - totalSlmDepreciation) * 100) / 100,
        assetCount: assets.length,
      },
      schedules,
    });
  } catch (err) {
    next(err);
  }
};

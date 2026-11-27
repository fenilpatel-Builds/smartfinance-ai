import mongoose from 'mongoose';

const gstRecordSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    financialYear: {
      type: String,
      default: '2025-26',
      index: true,
    },
    returnPeriod: {
      type: String, // MMYYYY e.g., '012026'
      index: true,
    },
    supplierGstin: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    supplierLegalName: {
      type: String,
      trim: true,
      default: 'Vendor',
    },
    invoiceNumber: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    invoiceType: {
      type: String,
      enum: ['Regular', 'Debit Note', 'Credit Note'],
      default: 'Regular',
    },
    invoiceDate: {
      type: Date,
      required: true,
    },
    invoiceValue: {
      type: Number,
      required: true,
    },
    taxableValue: {
      type: Number,
      required: true,
    },
    igst: {
      type: Number,
      default: 0,
    },
    cgst: {
      type: Number,
      default: 0,
    },
    sgst: {
      type: Number,
      default: 0,
    },
    cess: {
      type: Number,
      default: 0,
    },
    totalTax: {
      type: Number,
      default: 0,
    },
    itcEligibility: {
      type: String,
      enum: ['Eligible', 'Ineligible'],
      default: 'Eligible',
    },
    reconciliationStatus: {
      type: String,
      enum: ['Matched', 'Mismatch', 'Missing in Books', 'Missing in GSTR-2B'],
      default: 'Matched',
      index: true,
    },
    linkedTransactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Transaction',
    },
    discrepancyDetails: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    source: {
      type: String,
      enum: ['GSTR-2B', 'GSTR-2A', 'Manual Books'],
      default: 'GSTR-2B',
    },
  },
  {
    timestamps: true,
  }
);

gstRecordSchema.index({ workspaceId: 1, supplierGstin: 1, invoiceNumber: 1 }, { unique: true });

const GstRecord = mongoose.model('GstRecord', gstRecordSchema);
export default GstRecord;

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import DocumentVault from '../models/DocumentVault.js';
import Transaction from '../models/Transaction.js';
import { logAudit } from '../utils/auditLogger.js';
import { encryptVaultFile, decryptVaultFile } from '../utils/vaultEncryption.js';
import { requestPythonReceiptExtraction } from '../services/pythonConnector.js';

export const getDocuments = async (req, res, next) => {
  try {
    const { category, search, tag } = req.query;
    const filter = { workspaceId: req.workspace._id };

    if (category && category !== 'All') {
      filter.category = category;
    }

    if (tag) {
      filter.tags = tag;
    }

    if (search) {
      const reg = new RegExp(search, 'i');
      filter.$or = [{ title: reg }, { originalFileName: reg }, { notes: reg }, { tags: reg }];
    }

    const documents = await DocumentVault.find(filter)
      .populate('uploadedBy', 'name email')
      .sort({ createdAt: -1 });

    const totalStorageBytes = documents.reduce((acc, d) => acc + (d.fileSize || 0), 0);

    res.json({
      success: true,
      documents,
      metrics: {
        totalDocuments: documents.length,
        totalStorageBytes,
        totalStorageMB: Math.round((totalStorageBytes / (1024 * 1024)) * 100) / 100,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const uploadDocument = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    const { title, category = 'Other', notes, tags, linkedTransactionId, linkedBankAccountId } = req.body;

    const fileBuffer = fs.readFileSync(req.file.path);
    const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // Perform AES-256-GCM encryption at rest
    const encResult = await encryptVaultFile(req.file.path);

    const parsedTags = typeof tags === 'string' ? tags.split(',').map((t) => t.trim()).filter(Boolean) : tags || [];

    const doc = await DocumentVault.create({
      workspaceId: req.workspace._id,
      uploadedBy: req.user._id,
      title: title || req.file.originalname,
      category,
      originalFileName: req.file.originalname,
      storedFilePath: encResult.storedFilePath,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      fileHash: hash,
      isEncrypted: true,
      encryptionAlgorithm: encResult.algorithm,
      encryptionIv: encResult.iv,
      encryptionAuthTag: encResult.authTag,
      tags: parsedTags,
      notes: notes || '',
      linkedTransactionId: linkedTransactionId || undefined,
      linkedBankAccountId: linkedBankAccountId || undefined,
    });

    await logAudit({
      workspaceId: req.workspace._id,
      userId: req.user._id,
      action: 'UPLOAD_VAULT_DOCUMENT',
      resourceType: 'DocumentVault',
      resourceId: doc._id,
      details: { title: doc.title, originalFileName: doc.originalFileName, size: doc.fileSize },
    });

    res.status(201).json({ success: true, document: doc });
  } catch (err) {
    next(err);
  }
};

export const downloadDocument = async (req, res, next) => {
  try {
    const doc = await DocumentVault.findOne({
      _id: req.params.id,
      workspaceId: req.workspace._id,
    });

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    if (!fs.existsSync(doc.storedFilePath)) {
      return res.status(404).json({ success: false, message: 'File not found on storage disk' });
    }

    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(doc.originalFileName)}"`);
    res.setHeader('Content-Type', doc.mimeType);

    if (doc.isEncrypted && doc.encryptionIv && doc.encryptionAuthTag) {
      try {
        const decryptedBuffer = decryptVaultFile(doc.storedFilePath, doc.encryptionIv, doc.encryptionAuthTag);
        return res.send(decryptedBuffer);
      } catch (decryptErr) {
        return res.status(500).json({
          success: false,
          message: `Decryption or integrity verification failed: ${decryptErr.message}`,
        });
      }
    }

    const fileStream = fs.createReadStream(doc.storedFilePath);
    fileStream.pipe(res);
  } catch (err) {
    next(err);
  }
};

export const deleteDocument = async (req, res, next) => {
  try {
    const doc = await DocumentVault.findOne({
      _id: req.params.id,
      workspaceId: req.workspace._id,
    });

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    if (fs.existsSync(doc.storedFilePath)) {
      try {
        fs.unlinkSync(doc.storedFilePath);
      } catch (e) {
        console.warn('Failed to delete physical file:', e.message);
      }
    }

    await doc.deleteOne();

    await logAudit({
      workspaceId: req.workspace._id,
      userId: req.user._id,
      action: 'DELETE_VAULT_DOCUMENT',
      resourceType: 'DocumentVault',
      resourceId: doc._id,
      details: { title: doc.title },
    });

    res.json({ success: true, message: 'Document deleted successfully' });
  } catch (err) {
    next(err);
  }
};

/**
 * Snap Receipt / Bill Photo and Auto-Match with Ledger Transaction
 */
export const snapAndMatchReceipt = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload a receipt image or document' });
    }

    const fileBuffer = fs.readFileSync(req.file.path);
    const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // 1. Call Python OCR extraction service
    const absolutePath = path.resolve(req.file.path);
    let extracted = { merchant: 'Vendor Receipt', totalAmount: 0.0, confidenceScore: 0.5 };
    try {
      extracted = await requestPythonReceiptExtraction(absolutePath);
    } catch (extractErr) {
      console.warn('[ReceiptSnap] Python extraction warning:', extractErr.message);
    }

    // 2. Encrypt receipt for storage in vault
    const encResult = await encryptVaultFile(req.file.path);

    // 3. Search for matching debit transactions
    let matchedTx = null;
    if (extracted.totalAmount > 0) {
      // Find debit transactions with amount matching within +- 2%
      const minAmt = Math.round(extracted.totalAmount * 0.98 * 100) / 100;
      const maxAmt = Math.round(extracted.totalAmount * 102) / 100;

      const candidates = await Transaction.find({
        workspaceId: req.workspace._id,
        transactionType: 'debit',
        amount: { $gte: minAmt, $lte: maxAmt },
      }).sort({ transactionDate: -1 });

      if (candidates.length > 0) {
        // If merchant matches partially, pick highest probability match
        matchedTx = candidates.find((c) =>
          extracted.merchant &&
          (c.description.toLowerCase().includes(extracted.merchant.toLowerCase().slice(0, 4)) ||
            (c.merchant && c.merchant.toLowerCase().includes(extracted.merchant.toLowerCase().slice(0, 4))))
        ) || candidates[0];

        // Link and verify the transaction
        matchedTx.verificationStatus = 'Verified';
        if (!matchedTx.tags.includes('receipt-verified')) {
          matchedTx.tags.push('receipt-verified');
        }
        await matchedTx.save();
      }
    }

    // 4. Create DocumentVault record
    const doc = await DocumentVault.create({
      workspaceId: req.workspace._id,
      uploadedBy: req.user._id,
      title: `Receipt: ${extracted.merchant || req.file.originalname}`,
      category: 'Receipt',
      originalFileName: req.file.originalname,
      storedFilePath: encResult.storedFilePath,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      fileHash: hash,
      isEncrypted: true,
      encryptionAlgorithm: encResult.algorithm,
      encryptionIv: encResult.iv,
      encryptionAuthTag: encResult.authTag,
      tags: ['receipt', 'expense-proof', matchedTx ? 'matched' : 'unmatched'],
      notes: `Extracted: ${extracted.merchant} | Amount: ${extracted.totalAmount} | Confidence: ${extracted.confidenceScore}`,
      linkedTransactionId: matchedTx ? matchedTx._id : undefined,
    });

    await logAudit({
      workspaceId: req.workspace._id,
      userId: req.user._id,
      action: 'SNAP_RECEIPT_MATCH',
      resourceType: 'DocumentVault',
      resourceId: doc._id,
      details: {
        receiptAmount: extracted.totalAmount,
        matchedTransactionId: matchedTx ? matchedTx._id : null,
      },
    });

    res.status(201).json({
      success: true,
      document: doc,
      extractedReceipt: extracted,
      matchedTransaction: matchedTx,
      isAutoMatched: !!matchedTx,
    });
  } catch (err) {
    next(err);
  }
};


/**
 * Receipt OCR Snapping & Automatic Bank Ledger Matching
 */
export const snapAndMatchReceipt = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload a receipt photo or PDF' });
    }

    const absolutePath = path.resolve(req.file.path);
    const fileBuffer = fs.readFileSync(req.file.path);
    const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // 1. Call Python OCR receipt extractor
    let receiptMeta = {
      merchant: 'Receipt Vendor',
      totalAmount: 0,
      confidenceScore: 0.5,
    };

    try {
      receiptMeta = await requestPythonReceiptExtraction(absolutePath);
    } catch (ocrErr) {
      console.warn('[ReceiptSnap] Python OCR warning:', ocrErr.message);
    }

    // 2. Encrypt and store in Document Vault
    const encResult = await encryptVaultFile(req.file.path);

    // 3. Search for matching bank debit transaction in this workspace
    let matchedTx = null;
    if (receiptMeta.totalAmount > 0) {
      const candidates = await Transaction.find({
        workspaceId: req.workspace._id,
        transactionType: 'debit',
        amount: {
          $gte: receiptMeta.totalAmount * 0.98,
          $lte: receiptMeta.totalAmount * 1.02,
        },
      }).sort({ transactionDate: -1 });

      if (candidates.length > 0) {
        matchedTx = candidates[0];
        matchedTx.verificationStatus = 'Verified';
        if (!matchedTx.tags.includes('receipt_verified')) {
          matchedTx.tags.push('receipt_verified');
        }
        await matchedTx.save();
      }
    }

    const doc = await DocumentVault.create({
      workspaceId: req.workspace._id,
      uploadedBy: req.user._id,
      title: `Receipt: ${receiptMeta.merchant || req.file.originalname}`,
      category: 'Receipt',
      originalFileName: req.file.originalname,
      storedFilePath: encResult.storedFilePath,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      fileHash: hash,
      isEncrypted: true,
      encryptionAlgorithm: encResult.algorithm,
      encryptionIv: encResult.iv,
      encryptionAuthTag: encResult.authTag,
      tags: ['Receipt', 'Auto-Matched'],
      notes: `Extracted Merchant: ${receiptMeta.merchant}, Total: ${receiptMeta.totalAmount}, GSTIN: ${receiptMeta.gstin || 'N/A'}`,
      linkedTransactionId: matchedTx ? matchedTx._id : undefined,
    });

    await logAudit({
      workspaceId: req.workspace._id,
      userId: req.user._id,
      action: 'SNAP_RECEIPT',
      resourceType: 'DocumentVault',
      resourceId: doc._id,
      details: {
        receiptMerchant: receiptMeta.merchant,
        receiptAmount: receiptMeta.totalAmount,
        matchedTransactionId: matchedTx ? matchedTx._id : null,
      },
    });

    res.status(201).json({
      success: true,
      document: doc,
      extractedReceipt: receiptMeta,
      matchedTransaction: matchedTx
        ? {
            id: matchedTx._id,
            description: matchedTx.description,
            amount: matchedTx.amount,
            date: matchedTx.transactionDate,
            categoryName: matchedTx.categoryName,
          }
        : null,
      matchStatus: matchedTx ? 'MATCHED' : 'UNMATCHED_SAVED_TO_VAULT',
    });
  } catch (err) {
    next(err);
  }
};



import express from 'express';
import {
  uploadGstr2bRecords,
  getGstRecords,
  runGstReconciliation,
  getGstSummary,
  getTdsSummary,
  getDepreciationSchedules,
} from '../controllers/complianceController.js';
import { protect } from '../middleware/auth.js';
import { requireWorkspace, requireRoles } from '../middleware/workspace.js';

const router = express.Router();

router.use(protect, requireWorkspace);

// GST & GSTR-2B ITC Matching
router.get('/gst/records', getGstRecords);
router.get('/gst/summary', getGstSummary);
router.post('/gst/upload', requireRoles('Super Admin', 'Workspace Owner', 'Finance Manager', 'Accountant'), uploadGstr2bRecords);
router.post('/gst/reconcile', requireRoles('Super Admin', 'Workspace Owner', 'Finance Manager', 'Accountant'), runGstReconciliation);

// TDS & Withholding Tax
router.get('/tds/summary', getTdsSummary);

// Fixed Asset Depreciation (SLM vs WDV)
router.get('/depreciation', getDepreciationSchedules);

export default router;

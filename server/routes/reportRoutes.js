import express from 'express';
import {
  getDashboardSummary,
  getBankSummary,
  getBalanceSheetReport,
  getIncomeExpenseReport,
  getCashFlowReport,
  getBrsReport,
  downloadBrsPdf,
} from '../controllers/reportController.js';
import { protect } from '../middleware/auth.js';
import { requireWorkspace } from '../middleware/workspace.js';

const router = express.Router();

router.use(protect, requireWorkspace);

router.get('/dashboard', getDashboardSummary);
router.get('/bank-summary', getBankSummary);
router.get('/balance-sheet', getBalanceSheetReport);
router.get('/income-expense', getIncomeExpenseReport);
router.get('/cash-flow', getCashFlowReport);
router.get('/brs', getBrsReport);
router.get('/brs/pdf', downloadBrsPdf);

export default router;


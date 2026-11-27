import express from 'express';
import { analyzeSpending, chatAssistant, chatVirtualCfo } from '../controllers/aiController.js';
import { protect } from '../middleware/auth.js';
import { requireWorkspace } from '../middleware/workspace.js';

const router = express.Router();

router.use(protect, requireWorkspace);

router.post('/analyze-spending', analyzeSpending);
router.post('/assistant', chatAssistant);
router.post('/chat', chatAssistant);
router.post('/copilot', chatVirtualCfo);
router.post('/financial-summary', analyzeSpending);

export default router;


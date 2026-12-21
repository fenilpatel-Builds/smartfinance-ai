import Budget from '../models/Budget.js';
import Category from '../models/Category.js';
import Transaction from '../models/Transaction.js';

export const getBudgets = async (req, res, next) => {
  try {
    const budgets = await Budget.find({ workspaceId: req.workspace._id })
      .populate('categoryId', 'name color icon type')
      .sort({ createdAt: -1 });

    // Calculate actual spending for all budgets in a single grouped aggregation
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const endOfMonth = new Date(startOfMonth.getFullYear(), startOfMonth.getMonth() + 1, 0, 23, 59, 59);

    const categoryIds = budgets.map((b) => b.categoryId?._id).filter(Boolean);
    const spendAgg = categoryIds.length > 0
      ? await Transaction.aggregate([
          {
            $match: {
              workspaceId: req.workspace._id,
              categoryId: { $in: categoryIds },
              transactionType: 'debit',
              isInternalTransfer: false,
              transactionDate: { $gte: startOfMonth, $lte: endOfMonth },
            },
          },
          { $group: { _id: '$categoryId', totalSpent: { $sum: '$debit' } } },
        ])
      : [];

    const spendMap = new Map(spendAgg.map((row) => [String(row._id), row.totalSpent]));

    const budgetsWithSpend = budgets.map((b) => {
      const cat = b.categoryId;
      if (!cat) return { ...b.toObject(), spent: 0, percentage: 0 };

      const rawSpent = spendMap.get(String(cat._id)) || 0;
      const spent = Math.round(rawSpent * 100) / 100;
      const percentage = b.budgetAmount > 0 ? Math.round((spent / b.budgetAmount) * 100) : 0;

      return {
        ...b.toObject(),
        spent,
        remaining: Math.round((b.budgetAmount - spent) * 100) / 100,
        percentage,
        isExceeded: spent > b.budgetAmount,
      };
    });

    res.json({ success: true, budgets: budgetsWithSpend });
  } catch (err) {
    next(err);
  }
};

export const createBudget = async (req, res, next) => {
  try {
    const { categoryId, budgetAmount, period, startDate, endDate } = req.body;

    if (!categoryId || !budgetAmount) {
      return res.status(400).json({ success: false, message: 'Category and budget amount are required' });
    }

    const cat = await Category.findOne({ _id: categoryId, workspaceId: req.workspace._id });
    if (!cat) {
      return res.status(404).json({ success: false, message: 'Category not found in this workspace' });
    }

    const budget = await Budget.create({
      workspaceId: req.workspace._id,
      categoryId,
      budgetAmount: parseFloat(budgetAmount),
      period: period || 'monthly',
      startDate: startDate ? new Date(startDate) : new Date(),
      endDate: endDate ? new Date(endDate) : undefined,
    });

    res.status(201).json({ success: true, budget });
  } catch (err) {
    next(err);
  }
};

export const updateBudget = async (req, res, next) => {
  try {
    const { budgetAmount, period, startDate, endDate } = req.body;
    const budget = await Budget.findOne({ _id: req.params.id, workspaceId: req.workspace._id });

    if (!budget) {
      return res.status(404).json({ success: false, message: 'Budget not found' });
    }

    if (budgetAmount !== undefined) budget.budgetAmount = parseFloat(budgetAmount);
    if (period) budget.period = period;
    if (startDate) budget.startDate = new Date(startDate);
    if (endDate) budget.endDate = new Date(endDate);

    await budget.save();
    res.json({ success: true, budget });
  } catch (err) {
    next(err);
  }
};

export const deleteBudget = async (req, res, next) => {
  try {
    const budget = await Budget.findOne({ _id: req.params.id, workspaceId: req.workspace._id });
    if (!budget) {
      return res.status(404).json({ success: false, message: 'Budget not found' });
    }
    await budget.deleteOne();
    res.json({ success: true, message: 'Budget removed' });
  } catch (err) {
    next(err);
  }
};


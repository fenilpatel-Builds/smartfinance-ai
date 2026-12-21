import dotenv from 'dotenv';
dotenv.config();

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'http_integration_test_jwt_secret_2026';

import assert from 'assert';
import http from 'http';
import app from '../app.js';
import { connectDB, closeDB } from '../config/db.js';

const startTestServer = () =>
  new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}/api/v1` });
    });
  });

const apiReq = async (baseUrl, path, { method = 'GET', token, workspaceId, body } = {}) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (workspaceId) headers['x-workspace-id'] = workspaceId;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    data = await res.json();
  } else {
    data = Buffer.from(await res.arrayBuffer());
  }

  return { status: res.status, headers: res.headers, data };
};

const runHttpTests = async () => {
  console.log('\n--- STARTING HTTP-LEVEL EXPRESS INTEGRATION TESTS ---\n');
  await connectDB();
  const { server, baseUrl } = await startTestServer();

  let passed = 0;
  let failed = 0;

  const test = async (name, fn) => {
    try {
      await fn();
      console.log(`  ✓ PASSED: ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ FAILED: ${name}`);
      console.error(`    ${err.stack || err.message}`);
      failed++;
    }
  };

  let tokenA = '';
  let workspaceA = '';
  let tokenB = '';
  let workspaceB = '';
  let bankIdA = '';
  let draftTxId = '';

  await test('1. Auth Register & Workspace Bootstrap (User A & User B)', async () => {
    const suffix = Date.now();
    const regA = await apiReq(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Alpha Owner',
        email: `alpha-${suffix}@smartfinance.ai`,
        password: 'Password@123',
        workspaceName: 'Alpha Holdings',
      },
    });
    assert.strictEqual(regA.status, 201, `Expected 201, got ${regA.status}: ${JSON.stringify(regA.data)}`);
    assert(regA.data.token, 'JWT token must be returned');
    tokenA = regA.data.token;
    workspaceA = regA.data.currentWorkspace?.id || regA.data.workspace?._id;

    const regB = await apiReq(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Beta Owner',
        email: `beta-${suffix}@smartfinance.ai`,
        password: 'Password@123',
        workspaceName: 'Beta Holdings',
      },
    });
    assert.strictEqual(regB.status, 201);
    tokenB = regB.data.token;
    workspaceB = regB.data.currentWorkspace?.id || regB.data.workspace?._id;
  });

  await test('2. Bank Account Creation & Cross-Tenant Isolation Check (403/404)', async () => {
    const bankRes = await apiReq(baseUrl, '/bank-accounts', {
      method: 'POST',
      token: tokenA,
      workspaceId: workspaceA,
      body: {
        bankName: 'HDFC Bank',
        accountHolderName: 'Alpha Holdings Pvt Ltd',
        accountNumber: '50200012349988',
        accountType: 'Current',
        openingBalance: 250000,
      },
    });
    assert.strictEqual(bankRes.status, 201);
    bankIdA = bankRes.data.bankAccount._id;

    // User B tries to access Workspace A directly via x-workspace-id header
    const crossHeaderRes = await apiReq(baseUrl, '/bank-accounts', {
      token: tokenB,
      workspaceId: workspaceA,
    });
    assert(
      crossHeaderRes.status === 403 || crossHeaderRes.status === 401,
      `Expected 403/401 on cross-workspace header, got ${crossHeaderRes.status}`
    );

    // User B queries own workspace and tries to read User A's bank account by ID
    const crossIdRes = await apiReq(baseUrl, `/bank-accounts/${bankIdA}`, {
      token: tokenB,
      workspaceId: workspaceB,
    });
    assert.strictEqual(crossIdRes.status, 404, 'User B must get 404 for User A bank account ID');
  });

  await test('3. Maker-Checker Draft Submission, Approval Queue & Batch Approval', async () => {
    const createDraft = await apiReq(baseUrl, '/transactions', {
      method: 'POST',
      token: tokenA,
      workspaceId: workspaceA,
      body: {
        bankAccountId: bankIdA,
        transactionDate: '2026-01-10',
        description: 'Amazon Web Services India Invoice AWS-2026-8812',
        amount: 14160,
        transactionType: 'debit',
        merchant: 'Amazon Web Services',
        approvalStatus: 'Draft',
      },
    });
    assert.strictEqual(createDraft.status, 201);
    assert.strictEqual(createDraft.data.transaction.approvalStatus, 'Draft');
    draftTxId = createDraft.data.transaction._id;

    const queueRes = await apiReq(baseUrl, '/transactions/approval-queue?status=Draft', {
      token: tokenA,
      workspaceId: workspaceA,
    });
    assert.strictEqual(queueRes.status, 200);
    assert(queueRes.data.transactions.some((t) => t._id === draftTxId), 'Draft tx must appear in approval queue');

    const approveRes = await apiReq(baseUrl, '/transactions/approve-batch', {
      method: 'POST',
      token: tokenA,
      workspaceId: workspaceA,
      body: { transactionIds: [draftTxId] },
    });
    assert.strictEqual(approveRes.status, 200);
    assert.strictEqual(approveRes.data.approvedCount, 1);
  });

  await test('4. Tally Prime XML Export & Statutory BRS PDF Endpoints', async () => {
    const tallyRes = await apiReq(baseUrl, `/transactions/export-tally?bankAccountId=${bankIdA}`, {
      token: tokenA,
      workspaceId: workspaceA,
    });
    assert.strictEqual(tallyRes.status, 200);
    const xml = tallyRes.data.toString('utf8');
    assert(xml.includes('<VOUCHER VCHTYPE="Payment"'), 'Tally XML must include Payment voucher');

    const brsJson = await apiReq(baseUrl, `/reports/brs?bankAccountId=${bankIdA}`, {
      token: tokenA,
      workspaceId: workspaceA,
    });
    assert.strictEqual(brsJson.status, 200);
    assert.strictEqual(brsJson.data.brs.ledgerBookBalance, 235840);

    const brsPdf = await apiReq(baseUrl, `/reports/brs/pdf?bankAccountId=${bankIdA}`, {
      token: tokenA,
      workspaceId: workspaceA,
    });
    assert.strictEqual(brsPdf.status, 200);
    assert(brsPdf.data.subarray(0, 4).toString('utf8') === '%PDF', 'BRS PDF endpoint must stream valid %PDF bytes');
  });

  await test('5. Compliance GSTR-2B Upload, Auto-Reconcile, TDS & Depreciation APIs', async () => {
    const uploadRes = await apiReq(baseUrl, '/compliance/gst/upload', {
      method: 'POST',
      token: tokenA,
      workspaceId: workspaceA,
      body: {
        records: [
          {
            supplierGstin: '27AABCU9603R1ZN',
            supplierLegalName: 'Amazon Web Services India',
            invoiceNumber: 'AWS-2026-8812',
            invoiceDate: '2026-01-10',
            invoiceValue: 14160,
            taxableValue: 12000,
            cgst: 1080,
            sgst: 1080,
          },
        ],
      },
    });
    assert.strictEqual(uploadRes.status, 201);

    const recRes = await apiReq(baseUrl, '/compliance/gst/reconcile', {
      method: 'POST',
      token: tokenA,
      workspaceId: workspaceA,
    });
    assert.strictEqual(recRes.status, 200);
    assert.strictEqual(recRes.data.metrics.matchedCount, 1, 'GSTR-2B invoice must match AWS debit transaction');

    const tdsRes = await apiReq(baseUrl, '/compliance/tds/summary', {
      token: tokenA,
      workspaceId: workspaceA,
    });
    assert.strictEqual(tdsRes.status, 200);

    const depRes = await apiReq(baseUrl, '/compliance/depreciation', {
      token: tokenA,
      workspaceId: workspaceA,
    });
    assert.strictEqual(depRes.status, 200);
  });

  await test('6. Virtual CFO Copilot HTTP Endpoint', async () => {
    const cfoRes = await apiReq(baseUrl, '/ai/copilot', {
      method: 'POST',
      token: tokenA,
      workspaceId: workspaceA,
      body: {
        message: 'Can we afford an expense of 50000 next month?',
        history: [],
      },
    });
    assert.strictEqual(cfoRes.status, 200);
    assert(cfoRes.data.reply.includes('APPROVED WITH COMFORT'));
    assert.strictEqual(cfoRes.data.metrics.liquidCash, 235840);
  });

  console.log(`\n--- HTTP INTEGRATION SUMMARY: ${passed} Passed, ${failed} Failed ---\n`);
  await new Promise((resolve) => server.close(resolve));
  await closeDB();
  process.exit(failed > 0 ? 1 : 0);
};

runHttpTests();

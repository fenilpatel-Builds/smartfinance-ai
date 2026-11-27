/**
 * Tally Prime & ERP 9 XML Voucher Export Engine
 * Converts categorized SmartFinance transactions into standard Tally XML format
 * Supports Payment, Receipt, and Contra (Internal Transfers) vouchers
 */

function escapeXml(unsafe) {
  if (!unsafe) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatDateToTally(date) {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '20260101';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

export const generateTallyXml = (transactions, companyName = 'SmartFinance Enterprise', bankAccountName = 'Bank Account') => {
  const vouchers = [];

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    const tallyDate = formatDateToTally(tx.transactionDate);
    const amount = Math.abs(Number(tx.amount || tx.debit || tx.credit) || 0).toFixed(2);
    const narration = escapeXml(tx.notes || tx.normalizedDescription || tx.description || 'Bank Transaction');
    const voucherNumber = escapeXml(tx.referenceNumber || `VCH-${tallyDate}-${String(i + 1).padStart(4, '0')}`);
    const partyName = escapeXml(tx.merchant || tx.categoryName || (tx.transactionType === 'debit' ? 'General Expense' : 'General Revenue'));
    const bankLedger = escapeXml(bankAccountName);

    let voucherType = 'Payment';
    let entriesXml = '';

    if (tx.isInternalTransfer) {
      voucherType = 'Contra';
      if (tx.transactionType === 'debit') {
        // Outgoing transfer from this bank account to destination
        entriesXml = `
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${bankLedger}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${partyName}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>-${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`;
      } else {
        // Incoming transfer into this bank account
        entriesXml = `
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${bankLedger}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>-${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${partyName}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`;
      }
    } else if (tx.transactionType === 'debit') {
      // Payment voucher: Bank is credited (No), Expense is debited (Yes, negative amount in Tally)
      voucherType = 'Payment';
      entriesXml = `
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${partyName}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>-${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${bankLedger}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`;
    } else {
      // Receipt voucher: Bank is debited (Yes, negative amount), Income is credited (No, positive amount)
      voucherType = 'Receipt';
      entriesXml = `
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${bankLedger}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>-${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${partyName}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`;
    }

    vouchers.push(`
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${voucherType}" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>${tallyDate}</DATE>
            <VOUCHERTYPENAME>${voucherType}</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${voucherNumber}</VOUCHERNUMBER>
            <NARRATION>${narration}</NARRATION>
            <EFFECTIVEDATE>${tallyDate}</EFFECTIVEDATE>
            ${entriesXml}
          </VOUCHER>
        </TALLYMESSAGE>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        ${vouchers.join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
};

// A small made-up workbook for the tests that run the data layer on both sources: the Sheet
// (through fakeGoogle.mjs) and the database (copied from it by hfc-db's own copy). Raw values,
// as the Sheets API returns them: dates as serials, ticks as booleans. No real data.
//
// Serials: 46300 = 2026-10-05, 46301 = 2026-10-06, 46302 = 2026-10-07, 46320 = 2026-10-25.

const Q = ['quote_id', 'project_code', 'kind', 'vo_number', 'property_type', 'show_unit', 'discount_mode', 'discount_value', 'subtotal', 'contract_sum', 'status', 'current_version', 'next_line_no', 'xero_invoice_id', 'xero_invoice_number', 'billed_amount', 'billed_at', 'billed_by', 'created_at', 'created_by', 'updated_at', 'updated_by', 'issue_version', 'vo_reason', 'vo_title', 'settled_on_stage_id', 'client_status', 'client_sent_at', 'client_accepted_at', 'title', 'trade', 'parent_quote_id'];
const T1 = '2026-10-06T18:10:26+08:00';
const T2 = '2026-10-19T00:45:40+08:00';

const TABS = [
  ['PROJECTS', 'Projects'], ['PROJECT_COSTS', 'Project costs'], ['EXPENSES', 'Receipted expenses'],
  ['RECEIPTED_INVOICING', 'Receipted expense invoicing'], ['CONTACTS', 'Contacts'], ['CATEGORIES', 'Categories'],
  ['QUOTES', 'Quotes'], ['QUOTE_LINES', 'Quote lines'], ['PAYMENT_STAGES', 'Payment stages'],
  ['PROGRESS_CLAIMS', 'Progress claims'], ['PRICE_HISTORY', 'Price history'], ['XERO_LINKS', 'Xero links'],
];

export const LINK_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

export function workbook() {
  return {
    'System config': [
      ['Config key', 'Value'],
      ...TABS.map(([key, tab]) => [`TAB_${key}`, tab]),
      ['QUOTE_PROPERTY_TYPES', 'HDB,Condo,Commercial'],
      ['XERO_SALES_ACCOUNT_CODE', '200'],
      ['INVOICE_DUE_DAYS', 14],
      ['TARGET_MARGIN_PCT', 30],
      ['COMPANY_NAME', 'Test Co'],
      ['PWA_USER_1', 'Ann|1234|admin'],
      ['PWA_USER_2', 'Bob|5678|office'],
      ['XERO_PROJECTS_ACCESS_TOKEN', 'acc-1'],
      ['XERO_PROJECTS_REFRESH_TOKEN', 'ref-1'],
      ['XERO_PROJECTS_TOKEN_EXPIRY', '1766196000000'],
      ['ℹ  a note row', ''],
    ],
    Contacts: [
      ['contact_id', 'company_name', 'contact_person', 'email', 'whatsapp_number', 'contact_types', 'notes', 'xero_contact_id'],
      ['ℹ  note', '', '', '', '', '', '', ''],
      ['CON-001', 'Acme Design', 'Ann Lee', '', '', 'client', '', 'xc-1'],
      ['CON-002', 'Bolt Supply', '', '', '', 'supplier', '', ''],
    ],
    Categories: [
      ['category_code', 'category_name', 'active_codes', 'is_active', 'xero_tracking_option'],
      ['ELEC', 'Electrical', true, '', 'Electrical'],
      ['OLD', 'Old trade', false, '', ''],
      ['PLMB', 'Plumbing', true, '', 'Plumbing'],
    ],
    'Public holidays': [['ph_date', 'ph_name']],
    Projects: [
      ['project_code', 'display_address', 'client_id', 'client_name', 'project_name (unused)', 'start_date', 'end_date', 'status', 'closed_date', 'drive_folder_url', 'notes', 'lock_code', 'property_type'],
      ['ℹ  note'],
      ['GEN-000', 'General / No project', '', '', '', '', '', 'active'],
      ['PRJ-001', '1 Test Road #01-01', 'CON-001', 'Acme Design', '', 46300, '', 'active', '', '', '', 'Lock: 1', 'HDB'],
      ['PRJ-002', '2 Test Road', '', '', '', 46301, '', 'closed', 46320, '', '', '', 'Condo'],
    ],
    'Plumbing Price List': [['Category', 'Activity Name', 'Activity Code', 'Unit Price']],
    Workers: [['worker_id', 'full_name', 'phone_number', 'monthly_basic_salary', 'daily_rate', 'ot_hourly_rate', 'levy_amount', 'pay_structure_type', 'join_date', 'status', 'trade', 'wa_chat_handle']],
    'Project costs': [
      ['cost_id', 'created_at', 'project_code', 'display_address', 'cost_date', 'cost_type', 'category_code', 'description', 'amount', 'invoiced', 'invoiced_date', 'invoice_ref', 'created_by', 'updated_at', 'quote_id'],
      ['ℹ  note'],
      ['PC-0001', '2026-10-05T09:00:00+08:00', 'PRJ-001', '1 Test Road #01-01', 46300, 'material', 'PLMB', 'pipes', 55.05, false, '', '', 'Ann', '2026-10-05T09:00:00+08:00', ''],
      ['PC-0002', '2026-10-06T09:00:00+08:00', 'PRJ-001', '1 Test Rd 01-01', 46301, 'transport', 'ELEC', 'lorry', 1200.5, true, 46302, 'INV-261007-01', 'Bob', '2026-10-07T09:00:00+08:00', 'Q-0001'],
      ['PC-0003', '2026-10-06T10:00:00+08:00', 'PRJ-002', '2 Test Road', 46301, 'labour (external)', 'PLMB', 'helper', 300, false, '', '', 'Ann', '2026-10-06T10:00:00+08:00', ''],
    ],
    'Receipted expenses': [
      ['expense_id', 'date', 'project_code', 'display_address', 'category', 'description', 'amount', 'payee_id', 'payee_name', 'payee_type', 'receipt_urls', 'submitted_by', 'admin_status', 'approved_by', 'approved_date', 'xero_bill_id', 'xero_sync_status', 'xero_sync_error', 'receipt_status', 'cost_type'],
      ['EXP-201', 46300, 'PRJ-001', '1 Test Road #01-01', 'PLMB', 'taps', 450, 'CON-002', 'Bolt Supply', 'contact', '', 'Ann', 'approved', 'Ann', 46301, 'bill-1', 'synced', '', 'attached', 'material'],
      ['EXP-202', 46301, 'UNLINKED', '', 'ELEC', 'cable', 12.5, '', 'Shop', 'other', '', 'Bob', 'pending', '', '', 'bill-2', 'synced', '', '', ''],
      ['EXP-203', 46302, 'PRJ-001', '1 Test Road #01-01', 'PLMB', 'wrong', 99, '', 'Shop', 'other', '', 'Bob', 'rejected', '', '', '', '', '', '', ''],
      ['EXP-204', 46302, 'PRJ-001', '1 Test Road #01-01', 'ELEC', 'switch', 80, '', 'Shop', 'other', '', 'Bob', 'approved', '', '', '', '', '', '', 'material'],
    ],
    'Receipted expense invoicing': [
      ['expense_id', 'invoiced', 'invoiced_date', 'invoice_ref', 'updated_at'],
      ['ℹ  note'],
      ['EXP-201', true, 46302, 'INV-261007-02', '2026-10-08T00:12:49+08:00'],
    ],
    Quotes: [
      Q,
      ['Q-0001', 'PRJ-001', 'quote', '', 'HDB', true, '', '', 600, 600, 'draft', 2, 3, '', '', '', '', '', T1, 'Ann', T1, 'Ann', 1, '', '', '', 'accepted', 46300, 46301, 'Main works', 'PLMB', ''],
      ['Q-0002', 'PRJ-001', 'vo', 1, 'HDB', true, '', '', 100, 100, 'draft', 1, 2, '', '', '', '', '', T1, 'Ann', T1, 'Ann', 1, 'extra work', '', '', '', '', '', '', '', 'Q-0001'],
    ],
    'Quote lines': [
      ['line_id', 'quote_id', 'version', 'position', 'kind', 'description', 'service', 'qty', 'unit', 'unit_price', 'amount'],
      ['Q-0001-L1', 'Q-0001', 1, 1, 'item', 'wall', 'PLMB', 1, 'lot', 500, 500],
      ['Q-0001-L1', 'Q-0001', 2, 1, 'item', 'wall', 'PLMB', 1, 'lot', 600, 600],
      ['Q-0001-L2', 'Q-0001', 2, 2, 'title', 'Kitchen', '', '', '', '', ''],
      ['Q-0002-L1', 'Q-0002', 1, 1, 'item', 'extra socket', 'ELEC', 2, 'pcs', 50, 100],
    ],
    'Payment stages': [
      ['stage_id', 'quote_id', 'position', 'name', 'share_pct', 'is_final', 'billed_amount', 'billed_at', 'billed_by', 'xero_invoice_id', 'xero_invoice_number', 'xero_sync_status', 'quote_version', 'updated_at', 'pdf_attached_at'],
      ['ST-0001', 'Q-0001', 1, 'Deposit', 50, false, 300, T2, 'Ann', 'inv-1', 'INV-261019-01', 'billed', 2, T2, ''],
      ['ST-0002', 'Q-0001', 2, 'Final payment (balance)', '', true, '', '', '', '', '', '', '', T2, ''],
    ],
    'Progress claims': [['claim_id', 'quote_id', 'claim_no', 'pct_done', 'contract_sum', 'gross_to_date', 'billed_before', 'main_amount', 'vo_ids', 'vo_amount', 'total', 'xero_invoice_id', 'xero_invoice_number', 'xero_sync_status', 'billed_at', 'billed_by', 'created_at', 'created_by', 'updated_at']],
    'Price history': [
      ['history_id', 'description', 'service', 'unit', 'unit_price', 'qty', 'property_type', 'client', 'quoted_at', 'source', 'quote_id', 'line_id', 'xero_invoice_id', 'xero_line_id'],
      ['PH-000001', 'paint', 'ELEC', '', 840, 1, '', 'Acme Design', 46000, 'xero_import', '', '', 'inv-0', 'line-0'],
      ['PH-000002', 'wall', 'PLMB', 'lot', 600, 1, 'HDB', 'Acme Design', 46301, 'quote', 'Q-0001', 'Q-0001-L1', '', ''],
      ['PH-000003', 'extra socket', 'ELEC', 'pcs', 50, 2, 'HDB', 'Acme Design', 46301, 'vo', 'Q-0002', 'Q-0002-L1', '', ''],
    ],
    'Xero links': [['xero_id', 'xero_number', 'project_code', 'linked_by', 'linked_at'], ['ℹ  note'], [LINK_ID, 'INV-1', 'PRJ-001', 'Ann', '2026-10-26T23:59:02+08:00']],
    'Labour aliases': [['alias_raw', 'unit', 'project_code', 'confirmed_by', 'confirmed_at']],
    'Labour log untranscribed': [['inbox_id', 'batch_id', 'worker_id', 'wa_sender', 'message_at', 'work_date', 'status', 'raw_text', 'parser_output', 'parse_attempts', 'parse_error', 'labour_ids', 'created_by', 'created_at', 'updated_at', 'reviewed_output']],
    'Labour log': [['labour_id', 'worker_id', 'work_date', 'project_code', 'location_detail', 'description', 'activity_type', 'site_minutes', 'man_days', 'raw_text', 'parser_output', 'entered_by', 'created_at', 'supersedes_id', 'stop_id', 'match_status', 'start_time', 'end_time']],
  };
}

/** HFC Bot Records, as little as the copy needs. */
export function botRecords() {
  return {
    'Worker rates': [['name', 'fixed_monthly_salary', 'monthly_levy', 'monthly_dorm', '', 'setting', 'value', 'note', 'rate_change_name', 'effective_from', 'fixed_monthly_salary', 'monthly_levy', 'monthly_dorm', 'note', '', 'sunday_name', 'sunday_basis', 'sunday_amount', 'note', '', 'ot_name', 'normal_start', 'normal_end', 'ot_rate', 'ph_rule', 'effective_from', 'note']],
    'Your actions': [['action_id', 'created_at', 'source', 'kind', 'subject', 'question', 'why', 'options', 'answer', 'answered_by', 'answered_at', 'status', 'result_note', 'link', 'topic']],
  };
}

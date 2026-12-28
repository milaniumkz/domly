const test = require('node:test');
const assert = require('node:assert/strict');
const { createKaspiService } = require('./kaspi_pos');
const { createKaspiAutomation } = require('./kaspi_pos/automation');
const admin = { user: { id: 'operator', role: 'admin' } };
const env = { MTAXI_KASPI_POS_ENABLED: 'true' };
// In-memory example for sequential tests only. Replace with persistent transactions.
const db = { payments: [{ id:'1', paymentId:'topup', userId:'p', provider:'kaspi_manual',
  status:'pending', invoiceStatus:'requested', amount:500, kaspiPhone:'+77019990001' }], auditLogs:[] };
const store = { readStoreAsync: async () => structuredClone(db), withStoreAsync: async fn => fn(db) };
const { createIdentity } = require('./kaspi_pos/crypto');
const { KaspiError } = require('./kaspi_pos/protocol');
function fixture({ authenticated = true, iin = '000000000000', bankFailure = false } = {}) {
  let state = { identity: createIdentity() };
  if (authenticated) state.session = { tokenSN: 'SECRET_BANK_TOKEN', secretB64: Buffer.alloc(32, 4).toString('base64'),
    profileId: '12', organizationId: '25', organizationIin: iin, orgName: 'Test merchant', organizations: [{ id: '25', name: 'Test merchant', iin }] };
  let calls = 0, details = { Id: 123, Amount: 500, ClientMobile: '77019990001', Status: 'RemotePaymentCreated' };
  const bank = {
    init: async phone => ({ processId: 'PRIVATE_BANK_PROCESS', userToken: 'PRIVATE_COOKIE', phone }), sendPhone: async () => {},
    verify: async () => ({ tokenSN: 'SECRET_BANK_TOKEN', secretB64: 'SECRET_BANK_KEY', profileId: '12', organizationId: '25', organizationIin: iin, orgName: 'Test merchant' }),
    check: async () => true,
    createInvoice: async (_, payment) => { assert.equal(payment.amount, 500); assert.equal(payment.kaspiPhone, '+77019990001'); assert.equal(payment.paymentId, 'topup'); calls++; if (bankFailure) throw new KaspiError('KASPI_NETWORK_UNCERTAIN', true); return { operationId: '123' }; },
    invoiceDetails: async () => details,
  };
  const vault = { load: () => structuredClone(state), save: value => { state = structuredClone(value); } };
  return { service: createKaspiService({ env, store, vault, protocolFactory: () => bank }), vault, bank,
    calls: () => calls, setDetails: value => { details = value; } };
}
test('only admin, one invoice, matching bank confirmation', async () => {
  const f = fixture();
  const data = { paymentId:'topup', confirm:true };
  assert.equal((await f.service.sendInvoice(data, null)).code,'ADMIN_REQUIRED');
  assert.equal((await f.service.sendInvoice(data, admin)).success,true);
  assert.equal((await f.service.sendInvoice(data, admin)).alreadySent,true);
  assert.equal(f.calls(),1);
  assert.equal((await f.service.checkInvoice(data,admin)).bankState,'pending');
  f.setDetails({ Id:123, Amount:500, ClientMobile:'77019990001', Status:'Processed' });
  assert.equal((await f.service.checkInvoice(data,admin)).bankState,'paid');
});
test('automatic payments disabled by default', () => {
  assert.equal(createKaspiAutomation({env, store, payments:{}}).enabled(),false);
});

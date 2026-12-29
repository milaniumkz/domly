import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Database} from '../infrastructure/db/Database';
import {PaymentService,BonusService} from '../modules/domainServices';

test('late cancellation preserves settled money and bonuses but closes unpaid invoices once',
  {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL},async()=>{
  const db=new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
  const user=randomUUID(),order=randomUUID(),paid=randomUUID(),pending=randomUUID();
  try{
    await db.query("INSERT INTO app_users(id,phone,role,bonus_balance) VALUES($1,$2,'customer',100)",[user,'late-'+user]);
    await db.query("INSERT INTO service_orders(id,customer_id,status,bonus_spent,visit_forfeited_at) VALUES($1,$2,'cancelled',40,now())",[order,user]);
    await db.query("INSERT INTO payments(id,customer_id,order_id,provider,status,amount,bonus_amount) VALUES($1,$2,$3,'manual','paid',500,40),($4,$2,$3,'manual','invoice_requested',200,0)",[paid,user,order,pending]);
    const bonus=new BonusService(db);await bonus.spend(user,40,'Paid service',order,paid);
    const service=new PaymentService(db,bonus);
    const first=await service.refundOrderPayments(order,'Late cancellation',undefined,{preservePaid:true});
    assert.deepEqual(first.map(p=>p.id),[pending]);
    assert.deepEqual(await service.refundOrderPayments(order,'Retry',undefined,{preservePaid:true}),[]);
    assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[paid])).rows[0].status,'paid');
    assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[pending])).rows[0].status,'cancelled');
    assert.equal(Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[user])).rows[0].bonus_balance),60);
    assert.equal((await db.query("SELECT id FROM bonus_transactions WHERE order_id=$1 AND type='refund'",[order])).rows.length,0);
  }finally{
    await db.query('DELETE FROM bonus_transactions WHERE user_id=$1',[user]);
    await db.query('DELETE FROM payments WHERE customer_id=$1',[user]);
    await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
    await db.query('DELETE FROM app_users WHERE id=$1',[user]);await db.close();
  }
});

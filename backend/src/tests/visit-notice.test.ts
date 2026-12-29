import {test} from 'node:test';
import assert from 'node:assert/strict';
import {policyNotice,visitPolicy} from '../modules/visitCutoff';

const visit={id:'visit',customer_id:'customer',day:'2027-01-03',at_time:'15:30',deadline:'02.01.2027',late:false};
test('paid extras alone do not make an unpaid package subject to forfeiture',async()=>{
  const row={...visit,reserved:false,paid:true,one_off:false,cutoff:'2027-01-02T12:00:00Z',moment:'2027-01-02T12:01:00Z'};
  const db={query:async()=>({rows:[row]})} as any;
  assert.equal((await visitPolicy(db,'visit')).late,false);
  row.one_off=true;assert.equal((await visitPolicy(db,'visit')).late,true);
  row.one_off=false;row.reserved=true;assert.equal((await visitPolicy(db,'visit')).late,true);
});
test('visit notice separates the appointment, cutoff and consequences',()=>{
  const notice=policyNotice({...visit,one_off:false},false);
  assert.equal(notice.titleRu,'Условия отмены и переноса уборки');
  assert.equal(notice.bodyRu,'Ваша уборка назначена на 03.01.2027 в 15:30.\n\nБесплатно отменить или перенести её можно до 17:00 02.01.2027 (по времени Астаны).\n\nПосле 17:00 02.01.2027:\n\n• При отмене уборка сгорает.\n• При переносе списывается ещё одна уборка.');
});
test('one-off notice requires payment again and never promises a package credit',()=>{
  const notice=policyNotice({...visit,one_off:true},false);
  assert.match(notice.bodyRu,/Оплаченная сумма не возвращается/);
  assert.match(notice.bodyRu,/Перенос требует повторной оплаты/);
  assert.doesNotMatch(notice.bodyRu,/пакет/);
  assert.match(notice.bodyKk,/қайта төлеу қажет/);
});
test('expired cutoff is described as expired with the actual appointment dates',()=>{
  const notice=policyNotice({...visit,day:'2028-01-01',deadline:'31.12.2027',late:true},false);
  assert.match(notice.bodyRu,/01\.01\.2028 в 15:30/);
  assert.match(notice.bodyRu,/Срок бесплатной отмены и переноса истёк — 17:00 31\.12\.2027/);
  assert.doesNotMatch(notice.bodyRu,/можно до/);
});
test('eve reminder uses the requested friendly text for both booking types',()=>{
  for(const one_off of [true,false])assert.equal(policyNotice({...visit,one_off},true).bodyRu,
    'Напоминание: завтра у вас уборка. Будем рады всё провести по плану!\n\nПеренести её без потерь можно до 17:00 сегодня. При переносе после 17:00 запись аннулируется.');
});

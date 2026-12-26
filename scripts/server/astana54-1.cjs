const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
 await db.query('BEGIN');
 await db.query("SET LOCAL lock_timeout='3s'");
 await db.query('LOCK TABLE connected_houses IN SHARE ROW EXCLUSIVE MODE');
 const city='Астана',street='улица Райымбек Батыр',house='54/1';
 const zones=(await db.query("select id from service_zones where active and covers_entire_city and domly_city_key(city)=domly_city_key($1)",[city])).rows;
 const allowed=(await db.query('select domly_location_in_service_zone($1,$2,$3,51.112332,71.488433) ok',[city,street,house])).rows[0].ok;
 console.log('ZONE',zones.length,allowed);
 if(!allowed||!zones.length)throw Error('outside');
 const existing=await db.query("select id from connected_houses where domly_city_key(city)=domly_city_key($1) and (street_ru ilike '%йымбек%' or street_kk ilike '%йымбек%') and replace(house,' ','') in ('54/1','54-1')",[city]);
 if(!existing.rowCount){
 const id=(await db.query('insert into connected_houses(city,street_ru,street_kk,house,zone_id,active,latitude,longitude) values($1,$2,$3,$4,$5,true,51.112332,71.488433) returning id',[city,street,'Райымбек Батыр көшесі',house,zones.length===1?zones[0].id:null])).rows[0].id;
 await db.query("insert into audit_logs(action,entity_type,entity_id,payload) values('directory.house_added','connected_house',$1,$2)",[id,{city,street,house,source:'ops/astana-54-1'}]);
 }
 await db.query('COMMIT');console.log('HOUSE_RESULT',existing.rowCount?'existing':'added');
 }catch(e){await db.query('ROLLBACK');throw e}finally{await db.end()}
})().catch(e=>{console.error(e.code||e.message);process.exitCode=1});

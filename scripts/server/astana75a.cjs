const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
 await db.query('BEGIN');
 await db.query("SET LOCAL lock_timeout='3s'");
 const args=['Астана','проспект Кабанбай Батыра','75А',51.063195,71.404234];
 const result=await db.query(`update connected_houses h set latitude=$4::numeric,longitude=$5::numeric
 where city=$1 and street_ru=$2 and house=$3 and active and latitude is null and longitude is null
 and exists(select 1 from audit_logs where entity_id=h.id::text and action='directory.house_added' and payload->>'source'='ops/astana-75a')
 and domly_location_in_service_zone($1,$2,$3,$4::numeric,$5::numeric)
 returning id,latitude,longitude`,args);
 if(result.rowCount!==1)throw Error('address or coverage mismatch');
 const row=result.rows[0];
 await db.query("insert into audit_logs(action,entity_type,entity_id,payload) values('directory.coordinates_added','connected_house',$1,$2)",[row.id,{...row,source:'https://yandex.kz/maps/163/astana/house/qabanbay_batyr_dangghyly_75a/Y0gYcgdkS0YDQFtrfXx3cn1qYQ==/'}]);
 await db.query('COMMIT');console.log('HOUSE_RESULT',row.latitude,row.longitude);
 }catch(e){await db.query('ROLLBACK');throw e}finally{await db.end()}
})().catch(e=>{console.error(e.code||e.message);process.exitCode=1});

const { Database } = require('./dist/infrastructure/db/Database');
const db = new Database(process.env.DATABASE_URL);
db.query(`SELECT id,name_ru,description_ru,active,cleaning_count,months,base_price,price_per_m2,features
          FROM catalog_packages WHERE name_ru ~* 'ремонт|генеральн' OR features->>'isSpecial'='true'
          ORDER BY name_ru`).then(({rows})=>console.log('SPECIAL_CLEANINGS=' + JSON.stringify(rows)))
  .catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>db.close());

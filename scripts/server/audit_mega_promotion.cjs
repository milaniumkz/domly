const {Client} = require('pg');
const client = new Client({connectionString: process.env.DATABASE_URL});
async function main() {
  await client.connect();
  await client.query('BEGIN READ ONLY');
  try {
    const result = await client.query(`
      SELECT id, active, deleted_at IS NOT NULL AS deleted, starts_at, ends_at,
        presentation->>'showOnHome' AS show_on_home,
        banner_file_id IS NOT NULL AS has_banner_file,
        COALESCE(presentation->>'homeBannerImageUrl', '') <> '' AS has_home_image,
        COALESCE(presentation->>'bannerImageUrl', '') <> '' AS has_banner_image,
        id='b4108b9f-3c60-48a1-ba57-7bdd09cc6c14'::uuid AS originally_hidden,
        title_ru ILIKE '%мега%акци%' AS title_matches
      FROM promotions
      WHERE title_ru ILIKE '%мега%акци%' OR id='b4108b9f-3c60-48a1-ba57-7bdd09cc6c14'
      ORDER BY updated_at DESC LIMIT 10`);
    console.log(JSON.stringify(result.rows));
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
}
main().catch(error => {console.error(error.code ?? error.name); process.exit(1)});

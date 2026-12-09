const assert = require('node:assert/strict');

const profile = {
  organization: '1126-0077',
  agent: 'e9861526-c3e4-427b-8593-6deb402ae1a4',
  wabaChannel: '7ec21cbd-60c9-46d0-bad6-358231da79ac',
  welcomeTemplate: 'domly_welcome_anara_formal_20261126',
};
const restKey = process.env.MOON_AI_V11_REST_API_KEY ?? '';
const channelKey = process.env.MOON_AI_V11_CHANNEL_API_KEY ?? '';

async function read(path) {
  const url = new URL(
    `/api/v1/organizations/${profile.organization}/agents/${profile.agent}/${path}`,
    'https://app.moonai.kz',
  );
  const response = await fetch(url, {
    headers: {Authorization: `Bearer ${restKey}`, Accept: 'application/json'},
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert(response.ok, `MoonAI REST returned HTTP ${response.status}`);
  return response.json();
}

async function main() {
  assert(/^mai_[A-Za-z0-9_-]+$/.test(restKey), 'The staged REST secret is missing or has an unexpected format.');
  assert(/^mk_[A-Za-z0-9_-]+$/.test(channelKey), 'The staged API channel secret is missing or has an unexpected format.');
  const [functions, result] = await Promise.all([
    read('functions'),
    read(`channels/${profile.wabaChannel}/whatsapp-templates?status=APPROVED`),
  ]);
  assert(Array.isArray(functions.results), 'The agent functions response has an unexpected format.');
  const functionNames = functions.results.map(item => item.name).filter(name => typeof name === 'string' && /^[a-z0-9_]+$/i.test(name));
  assert(Array.isArray(result.templates), 'The WABA template response has an unexpected format.');
  const welcome = result.templates.find(item =>
    item.name === profile.welcomeTemplate && item.status === 'APPROVED' && item.language === 'ru');
  console.log(JSON.stringify({
    rest: 'verified',
    apiChannelSecret: 'present_format_checked_only',
    functions: functions.count ?? functions.results.length,
    functionNames,
    welcomeTemplate: welcome?.name ?? null,
    approvedRussianTemplates: result.templates.filter(item => item.status === 'APPROVED' && item.language === 'ru').map(item => item.name),
  }));
  assert(functionNames.includes('domly_book'), 'The agent booking function is missing.');
  assert(welcome, 'The approved Russian welcome template is missing.');
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : 'MoonAI read-only validation failed.');
  process.exitCode = 1;
});

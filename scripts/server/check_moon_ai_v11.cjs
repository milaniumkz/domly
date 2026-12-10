const assert = require('node:assert/strict');
const {createHmac,randomUUID} = require('node:crypto');
const {setTimeout: pause} = require('node:timers/promises');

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

async function probeChat() {
  const thread = randomUUID();
  const source = 'domly_preflight';
  const messageText = `Здравствуйте! Как называется ваш сервис? Только проверка ответа, заказ и счёт не оформляйте. Метка ${thread}.`;
  const response = await fetch('https://app.moonai.kz/api/v1/channels/api/messages', {
    method: 'POST',
    headers: {'X-API-Key': channelKey, 'Content-Type': 'application/json'},
    body: JSON.stringify({
      thread_id: thread,
      source,
      from_type: 'user',
      message_type: 'text',
      data: {text: messageText},
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert(response.ok, `MoonAI API channel returned HTTP ${response.status}`);
  const accepted = await response.json();
  assert(accepted.accepted === true && accepted.external_thread_id === thread &&
    accepted.thread_id === `api:${source}:${thread}`, 'The channel acceptance does not match the test conversation.');
  console.log('MoonAI API channel accepted the isolated test message.');
  let evidence = {state: 'not_visible', authors: []};
  for (let attempt = 0; attempt < 14; attempt++) {
    try {
      const matches = await read(`threads?${new URLSearchParams({message_text:thread,limit:'2'})}`);
      const conversation = matches.results?.[0];
      if (!conversation?.id) {
        await pause(4000);
        continue;
      }
      const history = await read(`threads/${encodeURIComponent(conversation.id)}/messages`);
      const messages = Array.isArray(history) ? history : history.results ?? history.messages ?? [];
      evidence = {state: history.thread_status ?? 'unknown', authors: messages.map(message => message.from_type).filter(type => ['user', 'agent', 'assistant', 'manager', 'system', 'template'].includes(type))};
      if (messages.some(message => ['agent', 'assistant'].includes(message.from_type))) {
        console.log(JSON.stringify({agentReply:true,threadStatus:evidence.state}));
        return;
      }
    } catch (error) {
      if (!(error instanceof assert.AssertionError) || !error.message.endsWith('HTTP 404')) throw error;
    }
    await pause(4000);
  }
  console.log(JSON.stringify(evidence));
  assert.fail('No agent reply was visible in the REST history within the test window.');
}

async function readProbeHistory() {
  const invoice = process.env.MOON_PROBE_MODE === 'kaspi-history';
  const query = new URLSearchParams({message_text:invoice ? 'Контрольный счёт DomLY 1.1' : 'Мой номер не нужен, заказ и счёт не оформляйте.', limit:'5'});
  const matches = await read(`threads?${query}`);
  const histories = [];
  for (const thread of matches.results ?? []) {
    if (typeof thread.id !== 'string') continue;
    const data = await read(`threads/${encodeURIComponent(thread.id)}/messages`);
    histories.push({
      state: data.thread_status ?? thread.status ?? 'unknown',
      ...(invoice ? {agentOutcome:(data.results ?? []).filter(message=>message.from_type==='agent').map(message=>{const text=String(message.data?.text ?? ''); return {error:/не удалось|ошибк|не могу|недоступ/i.test(text),invoiceMentioned:/сч[её]т/i.test(text),paymentRequested:/оплат/i.test(text)}})} : {}),
      authors: (data.results ?? []).map(message => message.from_type).filter(type => ['user', 'agent', 'assistant', 'manager', 'system', 'template'].includes(type)),
    });
  }
  console.log(JSON.stringify({found:matches.count ?? histories.length,histories}));
  assert(histories.some(history=>history.authors.includes('agent')), 'The staged agent reply could not be verified.');
}

async function readPaymentFunctions() {
  const result = await read('functions');
  const matched = (result.results ?? []).filter(item=>['create_order','domly_check_payment','domly_buy','payment_status','kaspi_status','domly_catalog','domly_catalog_quote','domly_book','domly_slots'].includes(item.name));
  console.log(JSON.stringify(matched.map(item=>({
    name:item.name,active:item.is_active,
    callback:item.url ? (()=>{try {return new URL(item.url).pathname==='/api/v1/payments/moon-ai/kaspi-status';} catch {return false;}})() : false,
    actions:Array.isArray(item.actions)?item.actions.map(action=>{
      const raw=JSON.stringify(action);
      return {type:[action.type,action.integration_type,action.action_type].find(value=>typeof value==='string'&&/^[a-z0-9_]+$/i.test(value))??null,
        hasDomlyCallback:raw.includes('/api/v1/payments/moon-ai/kaspi-status'),
        hasStatusField:/"status"\s*:/.test(raw),
        hasInvoiceSent:raw.includes('invoice_sent')};
    }):[],
    parameters:Array.isArray(item.parameters)?item.parameters.map(p=>p.name).filter(n=>typeof n==='string'&&/^[a-zA-Z0-9_]+$/.test(n)):[],
  }))));
}

async function verifyEndpoint() {
  const body=JSON.stringify({event_type:'test',event_id:randomUUID()});
  const signature='sha256='+createHmac('sha256',channelKey).update(body).digest('hex');
  const post=(json)=>fetch('https://domly.kz/api/v1/integrations/moon-ai/messages',{
    method:'POST',headers:{'Content-Type':'application/json','X-MoonAI-Signature':signature},
    body:json,signal:AbortSignal.timeout(12000),redirect:'error',
  });
  const accepted=await post(body);
  const result=await accepted.json();
  const altered=await post(body+' ');
  console.log(JSON.stringify({signedHttp:accepted.status,staged:result.data?.staged===true,alteredHttp:altered.status}));
  assert(accepted.ok && result.data?.staged===true && altered.status===401,'The public webhook did not pass staged verification.');
}

async function main() {
  assert(/^mai_[A-Za-z0-9_-]+$/.test(restKey), 'The staged REST secret is missing or has an unexpected format.');
  assert(/^mk_[A-Za-z0-9_-]+$/.test(channelKey), 'The staged API channel secret is missing or has an unexpected format.');
  if (process.env.MOON_PROBE_MODE === 'verify-endpoint') return verifyEndpoint();
  if (process.env.MOON_PROBE_MODE === 'payment-functions') return readPaymentFunctions();
  if (['chat-history','kaspi-history'].includes(process.env.MOON_PROBE_MODE)) return readProbeHistory();
  if (process.env.MOON_PROBE_MODE === 'chat-probe') return probeChat();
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

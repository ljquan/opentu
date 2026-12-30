import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { createBridge } from './server.mjs';
const origin = 'https://canvas.example';
async function setup(t) {
  let events, request, replies = [], starts = 0, closes = 0, startedImages = [];
  const bridge = createBridge({ origins: [origin, 'http://localhost:7200'], pairingCode: 'one-use-code', port: 0,
    adapterFactory: (event, call) => { events = event; request = call; return {
      open: async () => {}, createThread: async () => ({ thread: { id: 'thread' }, model: 'local-model', modelProvider: 'local-provider' }),
      start: async (_thread, _prompt, images) => { startedImages.push(images); starts++; return { turn: { id: 'turn' } }; }, reply: (id,result) => replies.push({ id,result }),
      interrupt: async () => {}, close: async () => { closes++; },
    }; },
  });
  const port = await bridge.listen(); t.after(() => bridge.close());
  const wrongHost = await new Promise((resolve,reject) => {
    const req = httpRequest({ hostname:'127.0.0.1',port,path:'/v1/status',headers:{Host:'attacker.example',Origin:origin} }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error',reject);req.end();
  });
  assert.equal(wrongHost,403);
  let token;
  async function fetchJson(path, body, options = {}) {
    const r = await fetch('http://127.0.0.1:' + port + '/v1/' + path, {
      method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...options.headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: await r.json(), headers: r.headers };
  }
  async function pair() { const p = await fetchJson('pair', { code: 'one-use-code' }); assert.equal(p.status,200); token = p.body.token; }
  async function run() { await pair(); assert.equal((await fetchJson('run', { runId: 'run-a', boardId: 'board-a', sessionId: 'session-a', prompt: 'create text' })).status,200); await new Promise(r => setTimeout(r,10)); }
  return { fetchJson, pair, run, events: message => events(message), request: message => request(message), replies, startedImages, starts: () => starts, closes: () => closes };
}
test('exact origins, host and short-lived one-use pairing', async t => {
  const s = await setup(t);
  assert.equal((await s.fetchJson('status')).body.protocolVersion,1);
  for (const headers of [{ Origin: 'https://evil.example' },{ Origin: 'null' }]) assert.equal((await s.fetchJson('status',undefined,{headers})).status,403);
  assert.equal((await s.fetchJson('run',{})).status,401);
  await s.pair();
  assert.equal((await s.fetchJson('pair',{code:'one-use-code'})).status,403);
  assert.equal((await s.fetchJson('events?runId=run-a',undefined,{headers:{Origin:'http://localhost:7200'}})).status,401);
});
test('duplicate run and receipts never execute twice; mismatched receipts rejected', async t => {
  const s = await setup(t); await s.run();
  await s.fetchJson('run', { runId:'run-a',boardId:'board-a',sessionId:'session-a',prompt:'create text' });
  assert.equal(s.starts(),1);
  s.request({ id:7,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',tool:'canvas_read_context',callId:'call-a',arguments:{}} });
  const event = await s.fetchJson('events?runId=run-a&after=0');
  assert.equal(event.body.events.at(-1).type,'tool');
  const receipt = {runId:'run-a',callId:'call-a',result:{success:true,data:{elements:[]}}};
  assert.equal((await s.fetchJson('receipt',receipt)).status,200);
  assert.equal((await s.fetchJson('receipt',receipt)).status,200);
  assert.equal(s.replies.length,1);
  assert.equal((await s.fetchJson('receipt',{...receipt,result:{success:false}})).status,409);
  assert.equal((await s.fetchJson('receipt',{...receipt,runId:'other'})).status,409);
});
test('only whitelisted dynamic tools; cancellation rejects delayed tool results', async t => {
  const s = await setup(t); await s.run();
  s.request({id:1,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',tool:'shell',callId:'shell',arguments:{}}});
  assert.equal(s.replies[0].result.success,false);
  await new Promise(r => setTimeout(r,5));
  assert.ok(s.closes() > 0);
  assert.equal((await s.fetchJson('receipt',{runId:'run-a',callId:'shell',result:{success:true}})).status,409);
});
test('strict fields reject executable paths/config and oversized prompts', async t => {
  const s = await setup(t); await s.pair();
  const valid = {runId:'run',boardId:'board',sessionId:'session',prompt:'draft'};
  for (const extra of [{cwd:'/tmp'},{method:'command/exec'},{config:{}},{prompt:'x'.repeat(64001)}]) {
    assert.equal((await s.fetchJson('run',{...valid,...extra})).status,400);
  }
  assert.equal(s.starts(),0);
});
test('completed messages expose only final text and safe model metadata', async t => {
  const s = await setup(t); await s.run();
  s.events({method:'item/reasoning/textDelta',params:{threadId:'thread',turnId:'turn',delta:'private'}});
  s.events({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',text:'已完成'}}});
  s.events({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
  const r = await s.fetchJson('events?runId=run-a');
  assert.deepEqual(r.body.events.map(event => event.type),['model','message','done']);
  assert.ok(!JSON.stringify(r.body).includes('private'));
});

test('image inputs reach adapter, are bounded and included in replay identity', async t => {
  const s = await setup(t); await s.pair();
  assert.equal((await s.fetchJson('status')).body.capabilities.imageInput, true);
  const body = { runId:'images',boardId:'board',sessionId:'session',prompt:'use reference',images:['data:image/png;base64,YWJj'] };
  for (const images of [null, ['file:///tmp/private.png'], ['blob:example'], ['data:text/plain;base64,YWJj'], ['https://user:secret@example.test/a'], Array(9).fill(body.images[0]), ['data:image/png;base64,' + 'A'.repeat(8 * 1024 * 1024)]]) {
    assert.equal((await s.fetchJson('run', {...body, images})).status, 400);
  }
  assert.equal(s.starts(), 0);
  assert.equal((await s.fetchJson('run',body)).status,200);
  await new Promise(r => setTimeout(r,10));
  assert.deepEqual(s.startedImages,[body.images]);
  assert.equal((await s.fetchJson('run',body)).status,200);
  assert.equal((await s.fetchJson('run',{...body,images:['https://example.test/different.png']})).status,409);
  assert.equal(s.starts(),1);
});

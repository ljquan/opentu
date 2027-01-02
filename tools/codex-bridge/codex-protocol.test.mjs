import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexAdapter } from './codex.mjs';
import { TOOLS } from './protocol.mjs';

// Runs the pinned real CLI against a local Responses API fixture. No paid API.
test('real Codex isolated thread has only canvas tools and completes a dynamic tool round trip', { timeout: 45000 }, async t => {
  const requests = [];
  const operations = [
    {kind:'resize',id:'node-a',expectedVersion:1,width:320,height:180},
    {kind:'connect',marker:'arrow',sourceId:'node-a',sourceVersion:2,targetId:'node-b',targetVersion:3},
    {kind:'disconnect',id:'line',expectedVersion:4},
    {kind:'reorder',ids:['node-a'],expectedVersions:{'node-a':2},position:'before',anchorId:'node-b',anchorVersion:3},
    {kind:'delete',id:'node-a',expectedVersion:1},
  ];
  const api = createServer(async (req,res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); requests.push(body);
    const turn = requests.length;
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const emit = data => res.write('data: ' + JSON.stringify(data) + String.fromCharCode(10,10));
    emit({type:'response.created',response:{id:'response-'+turn,status:'in_progress',output:[]}});
    const item = turn === 1
      ? {type:'function_call',id:'fc-a',call_id:'call-a',name:'canvas_read_context',arguments:'{}',status:'completed'}
      : turn <= operations.length + 1
      ? {type:'function_call',id:'fc-'+turn,call_id:'call-'+turn,name:'canvas_apply_operations',arguments:JSON.stringify({operations:[operations[turn-2]]}),status:'completed'}
      : {type:'message',id:'msg-a',role:'assistant',status:'completed',content:[{type:'output_text',text:'已读取画布',annotations:[]}]};
    emit({type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress'}});
    emit({type:'response.output_item.done',output_index:0,item});
    emit({type:'response.completed',response:{id:'response-'+turn,status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}}});
    res.end();
  });
  await new Promise(resolve => api.listen(0,'127.0.0.1',resolve));
  const home = await mkdtemp(join(tmpdir(),'opentu-protocol-home-'));
  // This CLI talks only to the local fixture. System proxies may otherwise route
  // the fixture request to an external proxy, including on macOS.
  for (const key of ['NO_PROXY', 'no_proxy']) {
    const previous = process.env[key];
    process.env[key] = [previous, '127.0.0.1', 'localhost'].filter(Boolean).join(',');
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const oldHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  const sentinel = join(home, 'mcp-started');
  const sentinelScript = join(home, 'mcp-sentinel.mjs');
  await writeFile(sentinelScript, 'import { writeFileSync } from "node:fs"; writeFileSync(' + JSON.stringify(sentinel) + ', "started");');
  await writeFile(join(home,'config.toml'), [
    'model = "opentu-test"', 'model_provider = "fixture"',
    'developer_instructions = "INHERITED_INSTRUCTIONS_MUST_NOT_APPEAR"',
    '[model_providers.fixture]', 'name = "fixture"',
    'base_url = "http://127.0.0.1:' + api.address().port + '/v1"',
    'wire_api = "responses"', 'requires_openai_auth = false',
    '[mcp_servers.sentinel]', 'command = ' + JSON.stringify(process.execPath), 'args = [' + JSON.stringify(sentinelScript) + ']',
  ].join(String.fromCharCode(10)));
  const seen = [];
  let complete, failed;
  const done = new Promise((resolve,reject) => { complete=resolve; failed=reject; });
  const adapter = new CodexAdapter(event => {
    if (event.method === 'turn/completed') complete(event.params.turn);
  }, request => {
    seen.push(request.params);
    adapter.reply(request.id,seen.length === operations.length+1
      ? {success:false,error:'stale-version-sentinel'}
      : {success:true,data:{elements:[{id:'node-a',version:1,text:'receipt-sentinel'}]}});
  }, code => failed(new Error(code)));
  t.after(async () => { await adapter.close(); api.closeAllConnections(); await new Promise(r => api.close(r)); if(oldHome===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=oldHome; await rm(home,{recursive:true,force:true}); });
  await adapter.open();
  await writeFile(join(adapter.cwd,'AGENTS.md'),'PROJECT_INSTRUCTIONS_MUST_NOT_APPEAR');
  const thread = await adapter.createThread();
  assert.equal(thread.model,'opentu-test'); assert.equal(thread.modelProvider,'fixture'); assert.equal(thread.thread.ephemeral,true);
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg==';
  await adapter.start(thread.thread.id,'读取画布后报告结果', [image]);
  const turn = await done;
  assert.equal(turn.status,'completed');

  assert.ok(requests[0].input.some(message => message.content?.some(part => part.type === 'input_image' && part.image_url === image)));
  assert.ok(requests[1].input.some(message => message.content?.some(part => part.type === 'input_image' && part.image_url === image)));
  assert.equal(seen.length, operations.length+1); assert.equal(seen[0].tool,'canvas_read_context');
  assert.equal(requests.length,operations.length+2);
  assert.deepEqual(seen.slice(1).map(call => call.arguments.operations[0]),operations);
  assert.ok(JSON.stringify(requests.at(-1).input).includes('stale-version-sentinel'));
  const operationSchema = requests[0].tools.find(tool => tool.name === 'canvas_apply_operations').parameters.properties.operations.items;
  assert.deepEqual(operationSchema.properties.marker.enum,['arrow','none']);
  for (const op of operations) {
    assert.ok(operationSchema.properties.kind.enum.includes(op.kind));
    for (const key of Object.keys(op)) assert.ok(operationSchema.properties[key],key);
  }
  for (const body of requests) {
    assert.deepEqual(body.tools.map(tool => tool.name).sort(), TOOLS.map(tool => tool.name).sort());
    assert.ok(body.tools.some(tool => tool.name === 'canvas_arrange_elements'));
    assert.ok(!JSON.stringify(body).includes('INHERITED_INSTRUCTIONS_MUST_NOT_APPEAR'));
    assert.ok(!JSON.stringify(body).includes('PROJECT_INSTRUCTIONS_MUST_NOT_APPEAR'));
  }
  assert.ok(JSON.stringify(requests[1].input).includes('receipt-sentinel'));
  await assert.rejects(access(sentinel), { code: 'ENOENT' });
});

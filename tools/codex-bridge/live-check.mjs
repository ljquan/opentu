// Opt-in smoke check against the user's locally configured model. No media requests.
import { CodexAdapter } from './codex.mjs';
if (!process.argv.includes('--allow-live-model')) throw new Error('Pass --allow-live-model to use the configured model service.');
const calls = [];
let finish;
const done = new Promise(resolve => { finish = resolve; });
const adapter = new CodexAdapter(event => {
  if (event.method === 'turn/completed') finish({ status:event.params.turn.status, error:!!event.params.turn.error });
}, request => {
  calls.push(request.params.tool);
  if(request.params.tool!=='canvas_read_context')adapter.reply(request.id,{success:false,error:'This check only permits reading fixture canvas data.'});
  else adapter.reply(request.id,{success:true,data:{boardId:'live-check',elements:[{id:'text-1',version:1,type:'geometry',text:'测试画布'}],visualContentIncluded:false}});
}, () => finish({status:'disconnected'}));
try {
  await adapter.open(); const thread = await adapter.createThread();
  console.log(JSON.stringify({model:thread.model,provider:thread.modelProvider,ephemeral:thread.thread.ephemeral}));
  await adapter.start(thread.thread.id,'这是 OpenTu 画布工具联通测试。请仅调用 canvas_read_context 一次，读到测试画布后简短回复验证通过。不要调用其他工具。');
  let timer;
  const result = await Promise.race([done,new Promise(resolve=>{timer=setTimeout(()=>resolve({status:'timeout'}),90000);})]);
  clearTimeout(timer);
  console.log(JSON.stringify({...result,canvasTools:calls}));
  if(result.status!=='completed'||calls.length!==1||calls[0]!=='canvas_read_context')process.exitCode=1;
} finally {await adapter.close();}

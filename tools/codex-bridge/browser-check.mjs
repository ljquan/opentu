import { chromium } from '../../node_modules/@playwright/test/index.mjs';
import { createBridge } from './server.mjs';
const origin = process.argv[2] || 'https://example.com';
const bridge = createBridge({origins:[origin],pairingCode:'https-test-pair',port:47291});
await bridge.listen();
const browser = await chromium.launch({channel:'chrome'});
try {
  const context = await browser.newContext({permissions:['local-network-access']});
  const page = await context.newPage();
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const result = await page.evaluate(async()=>{
    const status=await fetch('http://127.0.0.1:47291/v1/status',{mode:'cors'});
    const pair=await fetch('http://127.0.0.1:47291/v1/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:'https-test-pair'})});
    const session=await pair.json();
    return {secureContext:isSecureContext,origin:location.origin,status:status.status,pair:pair.status,paired:typeof session.token==='string'};
  });
  console.log(JSON.stringify({browser:browser.version(),...result}));
  if(!result.secureContext||!result.paired)process.exitCode=1;
} finally {await browser.close();await bridge.close();}

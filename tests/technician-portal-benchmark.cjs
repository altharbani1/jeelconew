// NODE_PATH=$(npm root -g) node tests/technician-portal-benchmark.cjs
// Both variants run on the same working tree. Only the portal components are
// loaded from the baseline commit for the first pass. No checkout or real RPC.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { resolve } = require('node:path');
const base = '48cfb8d4ca2dc852aec1fcc46c4d6dd3dfc2fdf4';
const api = 'http://127.0.0.1:54541';
process.env.VITE_SUPABASE_URL = api;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'synthetic';

async function measure(browser, before) {
  const { createServer } = await import('vite');
  const source = new Map();
  if (before) for (const file of ['components/Technician.tsx','components/TechnicianDetail.tsx']) {
    source.set(resolve(file),execFileSync('git',['show',base+':'+file],{encoding:'utf8'}));
  }
  const server = await createServer({
    logLevel:'error', server:{host:'127.0.0.1',port:5196,strictPort:true},
    plugins:[{name:'portal-benchmark',enforce:'pre',load:id=>source.get(id)}],
  });
  const page = await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true});
  try {
    await server.listen();
    const origin='http://127.0.0.1:5196';
    const user={id:crypto.randomUUID(),email:'test@example.invalid',role:'technician',status:'active',company_id:crypto.randomUUID()};
    const job={id:crypto.randomUUID(),number:'WO-42',priority:'high',status:'assigned',customer:'Test&#x20;Company',visit:true,date:'2026-12-15',location:'Site'};
    const jobs=[job,...Array.from({length:498},(_,i)=>({...job,id:'n'+i,customer:'customer'+i})),
      {id:'T1',status:'assigned',priority:'low',number:'TKT-12',description:'Fault A'}];
    const body=JSON.stringify({linked:true,jobs,...(before?{}:{revision:'0'.repeat(32)})});
    const errors=[];
    let start,lists=0;
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin===origin) return route.continue();
      if(url.origin===api){
        if(url.pathname==='/auth/v1/token') return route.fulfill({json:{user,access_token:'synthetic',
          refresh_token:'synthetic',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer'}});
        if(url.pathname==='/rest/v1/app_users') return route.fulfill({json:user});
        if(url.pathname==='/rest/v1/rpc/field_work' && request.postDataJSON().action==='list'){
          start??=performance.now();
          lists++;
          return route.fulfill({body,contentType:'application/json'});
        }
      }
      errors.push(url.pathname);
      return route.abort();
    });
    await page.goto(origin);
    await page.locator('input[type=email]').fill(user.email);
    await page.locator('input[type=password]').fill('Synthetic-password-1');
    await page.locator('button[type=submit]').click();
    await page.waitForURL('**/technician');
    await page.getByText('Test Company').first().waitFor();
    const metrics={variant:before?'before':'after',jobs:jobs.length,firstCustomerMs:Math.round(performance.now()-start),
      initialLists:lists,cards:await page.locator('.tech-card').count(),nodes:await page.locator('*').count()};
    await page.evaluate(()=>{for(let i=0;i<5;i++)document.dispatchEvent(new Event('visibilitychange'));});
    await page.waitForTimeout(1200);
    metrics.listsAfterBurst=lists;
    metrics.uncompressedListBytes=Buffer.byteLength(body)*lists;
    if(!before){
      await page.getByText(/عرض المزيد/).click();
      metrics.afterMore=await page.locator('.tech-card').count();
      assert.equal(metrics.afterMore,48);
      await page.locator('input[type=search]').fill('TKT-12');
      await page.getByText('TKT-12').waitFor();
      assert.equal(lists,metrics.listsAfterBurst);
    }
    assert.equal(metrics.cards,before?500:24);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify(metrics));
  } finally {
    await page.close();
    await server.close();
  }
}

(async()=>{
  const browser=await chromium.launch();
  try {
    await measure(browser,true);
    await measure(browser,false);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});

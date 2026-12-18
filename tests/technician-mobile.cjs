// Run with globally installed Playwright and Vite bound to loopback with synthetic settings.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true});
    page.setDefaultTimeout(6000);
    const user = {id:crypto.randomUUID(),email:'test@example.invalid',role:'technician',status:'active',company_id:crypto.randomUUID()};
    const report = {id:crypto.randomUUID(),items:['Doors']};
    const job = {id:crypto.randomUUID(),number:'WO-42',priority:'high',status:'assigned',customer:'Test&#x20;Company',visit:true,date:'2026-12-15',location:'Site'};
    const unexpected=[], uploads=[], failures=[];
    let finished=false, review=false, lists=0, revision="initial", failUpload=true, denied=false;
    const pixel=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64");
    page.on('pageerror',e=>failures.push(e.message));
    await page.route('**/*',async route=>{
      const request=route.request(), url=new URL(request.url());
      if(url.origin==='http://127.0.0.1:5192') return route.continue();
      if(url.origin!=='http://127.0.0.1:54541') {
        unexpected.push(url.origin);
        return route.abort();
      }
      if(url.pathname==='/auth/v1/logout') return route.fulfill({status:204});
      if(url.pathname==='/auth/v1/token') return route.fulfill({json:{user,access_token:'synthetic',
        refresh_token:'synthetic',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer'}});
      if(url.pathname==='/rest/v1/app_users' && url.searchParams.get('id')==='eq.'+user.id) return route.fulfill({json:user});
      if(review && url.pathname.startsWith('/storage/v1/object/')) return route.fulfill({body:pixel,contentType:'image/png'});
      if(url.pathname.startsWith('/storage/v1/object/visit-proof/'+report.id+'/')){
        if (failUpload && url.pathname.endsWith('/photo.jpg')) {
          failUpload=false;
          return route.fulfill({status:400,json:{message:'offline'}});
        }
        uploads.push(url.pathname);
        return route.fulfill({json:{Key:url.pathname}});
      }
      if(url.pathname==='/rest/v1/rpc/field_work'){
        const {action,payload}=request.postDataJSON();
        if (denied) return route.fulfill({status:403,json:{code:'42501',message:'disabled'}});
        if(action==='changes') return route.fulfill({json:{revision}});
        if(action==='list') lists++;
        if(review) return route.fulfill({json:{reviewer:true,items:report.items,reports:[{
          ...report,...finished,critical:true,started:new Date().toISOString(),finished:new Date().toISOString(),asset:'Test lift'
        }]}});
        if(action==='start') { job.report=report; job.status='in_progress'; }
        if(action==='finish') finished=payload;
        return route.fulfill({json:{revision,linked:true,jobs:finished?[]:[job,{id:'T1',status:'assigned',priority:'low',number:'TKT-12',description:'Fault A'}]}});
      }
      unexpected.push(url.pathname);
      return route.abort();
    });
    await page.goto('http://127.0.0.1:5192/');
    await page.locator('input[type=email]').fill(user.email);
    await page.locator('input[type=password]').fill('Synthetic-password-1');
    await page.locator('button[type=submit]').click();
    await page.waitForURL('**/technician');
    await page.getByText('Test Company').first().waitFor();
    assert(!(await page.locator('body').innerText()).includes(job.id));
    assert.equal(lists,1);
    revision='assigned';
    job.location='New site';
    const accountFilter = await page.evaluate(async () => {
      const {supabase} = await import('/services/supabaseClient.ts');
      const channel = supabase.getChannels().find(ch => ch.topic.includes('dispatch-'));
      const binding = channel.bindings.postgres_changes.find(b => b.filter.table === 'maintenance_invalidation');
      binding.callback({});
      binding.callback({});
      return binding.filter.filter;
    });
    assert.equal(accountFilter,'account=eq.'+user.id);
    await page.getByText('New site').first().waitFor({timeout:4000});
    assert.equal(lists,2);
    for (const width of [1366,360]) {
      await page.setViewportSize({width,height:780});
      await page.getByText('تصفية',{exact:true}).click();
      const filters=page.locator('.tech-toolbar select');
      await filters.first().selectOption('ticket');
      assert.equal(await page.locator('.tech-card').count(),1);
      await page.getByText('TKT-12').waitFor();
      await filters.first().selectOption('');
      await filters.last().selectOption('high');
      assert.equal(await page.locator('.tech-card').count(),1);
      await filters.last().selectOption('');
      await filters.nth(1).selectOption('completed');
      assert.equal(await page.locator('.tech-card').count(),0);
      await filters.nth(1).selectOption('');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.getByText('تصفية',{exact:true}).click();
    }
    await page.locator('input[type=search]').fill('WO-42');
    assert.equal(await page.locator('.tech-card').count(),1);
    await page.getByText('عرض التفاصيل').first().click();
    await page.getByText('بدء العمل').click();
    await page.locator('canvas').waitFor();
    const language=page.getByLabel('Language');
    await language.selectOption('2');
    await page.getByText('صارف کے دستخط',{exact:false}).first().waitFor();
    for(const lang of ['2','0','1']){
      await language.selectOption(lang);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await page.locator('form select').first().selectOption('critical');
    await page.locator('textarea').first().fill('test fault');
    await page.locator('[name=performed]').fill('Adjusted the door');
    for(const input of await page.locator('input[type=file]').all()) await input.setInputFiles({name:'test.png',mimeType:'image/png',buffer:await page.screenshot()});
    const finish=page.getByText('Finish and submit for review');
    assert(await finish.isDisabled());
    await page.locator('canvas').scrollIntoViewIfNeeded();
    const box=await page.locator('canvas').boundingBox();
    await page.mouse.move(box.x+10,box.y+10);
    await page.mouse.down();
    await page.mouse.move(box.x+120,box.y+50,{steps:6});
    await page.mouse.up();
    await finish.click();
    await page.getByText(/Upload failed/).waitFor();
    assert.equal(await page.locator('[name=performed]').inputValue(),'Adjusted the door');
    await finish.click();
    await page.getByText(/Submitted/).waitFor();
    assert.equal(finished.answers[0].result,'critical');
    assert.equal(uploads.length,3);
    assert.equal(finished.condition,'stopped');
    assert.equal(finished.performed,'Adjusted the door');
    denied=true;
    await page.getByText('Refresh',{exact:true}).click();
    await page.getByText(/Could not refresh/).waitFor();
    assert.equal(await page.locator('.tech-card').count(),0);
    assert.equal(await page.locator('.tech-stats').count(),0);
    denied=false;
    review=true;
    await page.evaluate(async logo=>{
      const {FieldReview}=await import('/components/FieldReview.tsx');
      const React=await import('/node_modules/.vite/deps/react.js');
      const {createRoot}=(await import(performance.getEntriesByType('resource').find(e=>e.name.includes('/react-dom_client.js')).name)).default;
      const host=document.createElement('div');
      document.body.prepend(host);
      createRoot(host).render(React.default.createElement(FieldReview,{technicians:[],logo}));
    },'data:image/png;base64,'+pixel.toString('base64'));
    await page.getByText('فحوص الفنيين والمراجعة الهندسية').click();
    await page.locator('details select').selectOption(report.id);
    await page.getByText('توثيق المعالجة').waitFor();
    assert.equal(await page.getByText('اعتماد التشغيل',{exact:true}).count(),0);
    const download=page.waitForEvent('download',{timeout:20000});
    await page.getByText('PDF',{exact:true}).click();
    const pdf=require('node:fs').readFileSync(await (await download).path());
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    await page.evaluate(()=>{
      const key=Object.keys(sessionStorage).find(k=>k.endsWith('-auth-token-timing'));
      const timing=JSON.parse(sessionStorage.getItem(key));
      timing.lastActivityAt=Date.now()-16*60_000;
      sessionStorage.setItem(key,JSON.stringify(timing));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.locator('input[type=email]').waitFor();
    assert.equal(await page.locator('.tech-portal').count(),0);
    assert(await page.evaluate(()=>!Object.keys(sessionStorage).some(k=>k.endsWith('-auth-token'))));
    assert.deepEqual(failures,[]);
    assert.deepEqual(unexpected,[]);
    console.log('Mobile portal passed');
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e);process.exitCode=1; });

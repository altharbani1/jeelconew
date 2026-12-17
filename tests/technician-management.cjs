// Start Vite on port 5197 with the synthetic Supabase URL http://127.0.0.1:54541.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function check(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 780 }, isMobile: width < 600, hasTouch: width < 600 });
  page.setDefaultTimeout(5000);
  const failures = [], requests = [], users = [{ id:'existing', name:'Existing', role:'technician', employee:'taken', linked:true, status:'active' }];
  page.on('pageerror', error => {console.error(error.message); failures.push(error.message)});
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === 'http://127.0.0.1:5197') return route.continue();
    if (url.origin !== 'http://127.0.0.1:54541') return route.abort();
    if (url.pathname === '/rest/v1/app_users') return route.fulfill({json:[]});
    if (url.pathname === '/rest/v1/rpc/field_work') {
      return route.fulfill({json:{users, items:[], reports:[], reviewer:false}});
    }
    if (url.pathname === '/functions/v1/user-admin') {
      const body = request.postDataJSON();
      requests.push(body);
      if (requests.length === 1) return route.fulfill({status:400,json:{error:'تعذّر ربط الموظف'}});
      users.push({id:'created', name:'New', role:'technician', employee:body.employee, linked:true, status:'active'});
      return route.fulfill({json:{id:'created'}});
    }
    return route.abort();
  });
  await page.goto('http://127.0.0.1:5197/');
  await page.locator('input[type=email]').waitFor();
  await page.evaluate(async () => {
    const { TechnicianManagement } = await import('/components/TechnicianManagement.tsx');
    const { AuthProvider } = await import('/contexts/AuthContext.tsx');
    const {LanguageProvider} = await import('/contexts/LanguageContext.tsx');
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const {createRoot} = (await import(performance.getEntriesByType('resource').find(e=>e.name.includes('/react-dom_client.js')).name)).default;
    document.querySelector('#root').hidden = true;
    const host = document.createElement('div');
    document.body.prepend(host);
    const technicians = ['free','taken'].map(id => ({id,name:id,role:'technician',status:'active'}));
    createRoot(host).render(React.createElement(LanguageProvider,null,React.createElement(AuthProvider,{cloudUser:{id:'admin',role:'admin',email:'admin@example.invalid',status:'active'}},
      React.createElement(TechnicianManagement,{technicians,employees:[...technicians,{id:'former',name:'former',status:'inactive'}],
        visits:[],tickets:[],today:'2026-12-17',onFilter:()=>{},history:()=>null,onVisit:id=>window.visit=id,onTicket:id=>window.ticket=id}))));
  });
  const button = name => page.getByRole('button',{name, exact:true});
  await button('إنشاء حساب فني').click();
  await page.getByTitle('الاسم الكامل').fill('New');
  await page.getByTitle('البريد الإلكتروني للمستخدم').fill('new@example.invalid');
  await page.getByTitle('كلمة المرور المؤقتة').fill('Synthetic-123');
  const save = page.getByTitle('حفظ المستخدم');
  if (await save.isEnabled()) await save.click();
  assert.equal(requests.length,0);
  const employee = page.locator('select:visible').filter({has:page.locator('option[value=free]')}).last();
  assert.deepEqual(await employee.locator('option').evaluateAll(options=>options.map(o=>o.value).filter(Boolean)),['free']);
  await employee.click({trial:true});
  await employee.selectOption('free');
  await save.click();
  await page.getByRole('alert').first().waitFor();
  assert.equal(requests.length,1);
  assert.equal(await employee.inputValue(),'free');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await save.click();
  await save.waitFor({state:'hidden'});
  assert.equal(requests.length,2);
  assert(requests.every(body=>body.employee==='free' && body.role==='technician' && body.action==='create'));
  await button('free').click();
  await button('إسناد زيارة').click();
  await button('إسناد بلاغ').click();
  assert.deepEqual(await page.evaluate(()=>[window.visit,window.ticket]),['free','free']);
  assert.deepEqual(failures,[]);
  await page.close();
  console.log('Technician management passed at width', width);
}
(async()=>{
  const browser=await chromium.launch();
  try { for (const width of [1366,360]) await check(browser,width); }
  finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});

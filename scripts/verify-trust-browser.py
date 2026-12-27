import asyncio,json,re
from pathlib import Path
from playwright.async_api import async_playwright,expect
ROOT=Path(__file__).resolve().parents[1];OUT=Path('/tmp/browser/pi-review-final');OUT.mkdir(parents=True,exist_ok=True)
KEYS=json.loads((ROOT/'web/src/lib/trust-keys.ts').read_text().split('= ',1)[1].rsplit(' as const;',1)[0])
PAGES=['index','app','attack','merchant','verify','developers','privacy','partner','admin','bnpl','brand','charity','circle','demo','docs','how-it-works','integrate','profile','sanad','installments','store','terms','roadmap','trust']
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True);ctx=await browser.new_context(viewport={'width':1280,'height':1800},service_workers='block');page=await ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  async def mock(route):
   u=route.request.url
   if '/api/health' in u:d={'ok':True,'lane':'mainnet','mode':'live'}
   elif '/api/config' in u:d={'lane':'mainnet','network':'mainnet','mode':'live','adsEnabled':False}
   elif '/api/bnpl/price' in u:d={'priceUsd':'0.5','source':'MEDIAN','sourcesUsed':['OKX','MEXC'],'fetchedAt':'2026-12-27T11:00:00Z','stale':False}
   elif '/api/me' in u:d={'user':None}
   else:return await route.continue_()
   await route.fulfill(status=200,content_type='application/json',body=json.dumps(d))
  await page.route('**/api/**',mock)
  try:
   count=0
   for lang in ['en','ar','fr','es','pt','id','hi']:
    for name in PAGES:
     response=await page.goto('http://localhost:3011/'+name+'.html?lang='+lang,wait_until='domcontentloaded')
     assert response.status == 200,(lang,name,response.status)
     await expect(page.locator('html')).to_have_attribute('lang',lang)
     await expect(page.get_by_role('heading',level=1)).to_be_visible()
     text=await page.locator('body').inner_text()
     assert 'Testnet prototype' not in text,(lang,name)
     if lang!='en':
      missed=[k for k in KEYS if len(k)>10 and not re.fullmatch(r'[A-Z_ ]+',k) and k in text]
      assert not missed,(lang,name,missed)
     for w in [320,390,768,1280]:
      await page.set_viewport_size({'width':w,'height':1800})
      assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(lang,name,w)
     count+=1
    await page.goto('http://localhost:3011/trust.html?lang='+lang,wait_until='domcontentloaded');await expect(page.locator('html')).to_have_attribute('lang',lang)
    await page.get_by_test_id('shock--80').click();await expect(page.get_by_test_id('shock-verdict')).to_be_visible()
    await page.get_by_test_id('worst-case').click();await expect(page.get_by_role('checkbox')).to_be_visible();await page.get_by_role('checkbox').check()
    await page.screenshot(path=str(OUT/(lang+'.png')))
    print('24 pages and four widths passed',lang,flush=True)
   await page.goto('http://localhost:3011/trust.html?lang=en',wait_until='domcontentloaded')
   contract=page.get_by_role('region',name='Plan terms before you commit',exact=True);action=contract.get_by_text('Open this plan in the app',exact=True)
   await expect(action).to_have_attribute('aria-disabled','true');await contract.get_by_test_id('worst-case').click();await contract.get_by_role('checkbox').check();await expect(action).to_have_attribute('aria-disabled','false')
   await page.get_by_test_id('shock-100').click();await expect(page.get_by_test_id('shock-verdict')).to_contain_text('minimum');await expect(action).to_have_attribute('aria-disabled','true')
   assert not errors,errors
   print('PASS',count,'page/language visits, 672 width checks, seven-language shock interaction and acceptance reset; no real payment')
  except Exception:
   print('FAILED',page.url);print(await page.locator('body').aria_snapshot());raise
  await browser.close()
asyncio.run(main())

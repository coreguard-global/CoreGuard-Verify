"""Local mock-only store, BNPL acceptance and private payment-history checks."""
import asyncio,json
from pathlib import Path
from playwright.async_api import async_playwright,expect
async def main():
 async with async_playwright() as p:
  b=await p.chromium.launch(headless=True);ctx=await b.new_context(viewport={'width':390,'height':1800},service_workers='block');page=await ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  async def mock(route):
   url=route.request.url
   if '/api/me' in url:data={'user':{'username':'reviewbuyer','uid':'test-review'}}
   elif '/api/health' in url:data={'ok':True,'lane':'mainnet','mode':'live'}
   elif '/api/config' in url:data={'lane':'mainnet','network':'mainnet','mode':'live','adsEnabled':False}
   elif '/api/profile/' in url:data={'level':'new','limits':{'active':3,'exposurePi':300},'usage':{'activeAsLender':0,'activeAsBorrower':0,'exposurePi':0}}
   elif '/api/bnpl/price' in url:data={'priceUsd':'0.5','source':'MEDIAN','sourcesUsed':['OKX','MEXC'],'fetchedAt':'2026-12-27T11:00:00Z','stale':True}
   elif '/api/bnpl/quote' in url:
    assert 'referencePriceUsd' not in route.request.post_data_json,'live quote must use system price authority'
    data={'plan':{'valueUsd':'100','referencePriceUsd':'0.5','bandPct':20,'feeBps':250,'tranches':[{'seq':i+1,'valueUsd':'25','maxPiAtFloor':'62.5','minPiAtCap':'41.6666667'} for i in range(4)],'totals':{'feeUsd':'2.5'}},'priceSource':'MULTI_SOURCE_LIVE','priceSourcesUsed':['OKX','MEXC'],'priceFetchedAt':'2026-12-27T11:00:00Z'}
   elif '/api/finance/eligibility' in url:data={'collateralPi':40,'eligible':True}
   elif '/api/bnpl/mine' in url:data={'groups':[{'source':'plan','refId':'test-plan','direction':'OWE','counterpartyUsername':'reviewseller','merchantId':None,'mallId':None,'title':'Review item','itemTitle':'Review item','installments':[{'source':'plan','refId':'test-plan','seq':1,'amountPi':'30','dueDate':'2027-01-05','status':'paid','receiptId':None,'invoiceId':'test-inv1','paidAt':None},{'source':'plan','refId':'test-plan','seq':2,'amountPi':'30','dueDate':'2027-02-04','status':'paid','receiptId':'test-receipt','invoiceId':'test-inv2','paidAt':'2026-12-27','paymentId':'test-payment','txid':'test-tx','refunds':[{'id':'test-refund','amountPi':'5','status':'AWAITING_TRANSFER','receiptId':'test-refund-receipt','settledAt':None}]}]}]}
   elif '/api/bnpl/notifications/mine' in url:data={'consent':None,'network':'mainnet','deliveryReady':False,'schedulerConfigured':False}
   elif '/api/store/items' in url:data={'items':[{'id':'test-item','invoiceId':'test-inv','username':'reviewseller','title':'Review item','amountPi':120,'sellerFeePercent':5,'kind':'text'}]}
   elif '/api/store/plans/mine' in url:data={'plans':[]}
   elif '/api/store/mine' in url:data={'items':[]}
   else:data={}
   await route.fulfill(status=200,content_type='application/json',body=json.dumps(data))
  await page.route('**/api/**',mock)
  try:
   await page.goto('http://localhost:3011/installments.html?view=owe&place=pi%3Areviewseller&plan=plan%3Atest-plan',wait_until='domcontentloaded')
   await expect(page.get_by_role('button',name='Copy repayment passport',exact=True)).to_be_visible()
   trail=page.get_by_role('listitem').filter(has=page.get_by_role('link',name='Pay with Pi',exact=True))
   await trail.get_by_text('Payment evidence trail',exact=True).click();await expect(page.get_by_text('Not independently verified',exact=True)).to_be_visible()
   trail2=page.get_by_role('listitem').filter(has=page.get_by_role('link',name='Receipt',exact=True))
   await trail2.get_by_text('Payment evidence trail',exact=True).click();await expect(page.get_by_text('test-tx',exact=True)).to_be_visible()
   await expect(page.get_by_text('AWAITING_TRANSFER · Transfer not confirmed',exact=True)).to_be_visible()
   await expect(page.get_by_role('link',name='Refund receipt',exact=True)).to_have_attribute('href','/verify?id=test-refund-receipt')
   assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
   print('mock history: UNKNOWN is not success; transaction and awaiting refund displayed')
   await page.goto('http://localhost:3011/store.html',wait_until='domcontentloaded');await page.get_by_role('button',name='Buy in installments',exact=True).click()
   review=page.get_by_role('region',name='Review installment plan',exact=True)
   await expect(review.get_by_role('button',name='Accept plan',exact=True)).to_be_disabled();await expect(review).to_contain_text('144.00');await expect(review).to_contain_text('5.00%')
   await review.get_by_test_id('worst-case').click();await review.get_by_role('checkbox').check();await expect(review.get_by_role('button',name='Accept plan',exact=True)).to_be_enabled()
   print('mock store: 24 Pi deposit and seller fee disclosed; acceptance gate exercised')
   await page.goto('http://localhost:3011/sanad.html?bnpl=1&amountUsd=100&tranches=4&referencePriceUsd=9',wait_until='domcontentloaded')
   quote=page.get_by_role('region',name='Plan terms before you commit',exact=True)
   await expect(quote.get_by_role('button',name='Create my plan',exact=True)).to_be_disabled()
   await quote.get_by_test_id('worst-case').click();await expect(quote).to_contain_text('290.00');await quote.get_by_role('checkbox').check();await expect(quote.get_by_role('button',name='Create my plan',exact=True)).to_be_enabled()
   print('mock live BNPL: client price omitted, issued limits and 40 Pi collateral displayed, acceptance gate exercised')
   assert not errors,errors
  except Exception:
   print('FAILED',page.url);print(await page.locator('body').aria_snapshot());raise
  await b.close()
asyncio.run(main())

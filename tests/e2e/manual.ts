import { browser } from '@wdio/globals'
it('manual inspection', async () => {
  console.log('Close the test window to finish')
  while ((await browser.getWindowHandles().catch(() => [])).length) await browser.pause(1000)
})

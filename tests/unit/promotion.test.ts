import { expect,test } from 'vitest'
import { promotionAllowed,promotionPath } from '../../src/promotion-rules'
import { toppingDefaults } from '../../src/toppings'
test('quick memo and promotion are independent default-off features',()=>{
  expect(toppingDefaults.quickMemoEnabled).toBe(false)
  expect(toppingDefaults.promotionEnabled).toBe(false)
})
test('promotion allows an existing ordinary folder or unregistered root but excludes registered and archive destinations',()=>{
 const registered=['Notes','Inbox']
 const settings={Notes:'Stored'}
 const archives=[{from:'Notes/Old.md',to:'Historical/Old.md'}]
 for(const folder of ['Notes','notes','Inbox','Stored','Stored/Nested','Inbox/Archive','Historical','.obsidian','Notes/.private'])
   expect(promotionAllowed(folder,registered,settings,archives)).toBe(false)
 for(const folder of ['','Projects','Notes/Project'])expect(promotionAllowed(folder,registered,settings,archives)).toBe(true)
 expect(promotionAllowed('',['',...registered],settings,archives)).toBe(false)
})
test('promotion filename keeps the Markdown extension and refuses hidden or invalid names',()=>{
 expect(promotionPath('Projects','Memo.md')).toBe('Projects/Memo.md')
 expect(promotionPath('','New title')).toBe('New title.md')
 expect(promotionPath('','Memo.md.md')).toBe('Memo.md.md')
 for(const filename of ['','..','../../escape','x/y','x\\y','.hidden.md','bad:note','.md'])
  expect(()=>promotionPath('Projects',filename)).toThrow()
})

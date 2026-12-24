import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
class Control {
  children=[];open=false
  setAttribute(k,v){this[k]=v}
  replaceChildren(...c){this.children=c}
  showModal(){this.open=true}
  close(){this.open=false}
}
test('sample selection, language, day, time and review dialog in simulated DOM',()=>{
 const html=readFileSync(new URL('../../preview/index.html',import.meta.url),'utf8')
 const items=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],new Control()]))
 const document={documentElement:{},createElement:()=>new Control(),getElementById:key=>items[key]}
 runInNewContext(readFileSync(new URL('../../preview/studio.js',import.meta.url),'utf8'),{document,Option:Control})
 assert.equal(items.menu.children.length,5)
 items.menu.children[1].onclick();items.day.value='1';items.day.onchange()
 items.times.children[1].onclick();const price=items.recap.textContent
 assert.equal(price,'Rp300.000 · 12:00–13:30 WIB')
 items.language.onclick();assert.equal(items.recap.textContent,price)
 items.action.onclick();assert.equal(items.review.open,true)
 assert.match(items.details.textContent,/Hair colour/);assert.match(items.details.textContent,/Wednesday/)
 items.close.onclick();assert.equal(items.review.open,false)
})

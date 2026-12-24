// Pure reference rules. Whole IDR and half-open time intervals.
function check(ok, message) { if (!ok) throw new RangeError(message) }
function amount(x) { check(Number.isSafeInteger(x) && x >= 0,'invalid amount'); return x }
export function overlaps(a,b) {
  for (const x of [a,b]) check(Number.isSafeInteger(x.start) && Number.isSafeInteger(x.end) && x.start<x.end,'invalid interval')
  return a.start<b.end && b.start<a.end
}
export function available(start, stages, open, busy) {
  check(stages.length>0,'empty service')
  return stages.every(({resource,offset,minutes})=>{
    check(Number.isSafeInteger(offset) && offset>=0 && Number.isSafeInteger(minutes) && minutes>0,'invalid stage')
    const slot={start:start+offset,end:start+offset+minutes}
    return open.some(x=>x.resource===resource && x.start<=slot.start && slot.end<=x.end)
      && !busy.some(x=>x.resource===resource && overlaps(slot,x))
  })
}
export function settle({service,retail=0,discount=0,tax=0,tip=0,deposit=0}) {
  ;[service,retail,discount,tax,tip,deposit].forEach(amount)
  const earned=amount(amount(service+retail)-discount)
  const total=amount(earned+tax+tip)
  check(deposit<=total,'excess deposit needs review')
  return {earned,total,due:total-deposit}
}
export function allocate(pool,weights) {
  amount(pool); weights.forEach(amount)
  const sum=BigInt(amount(weights.reduce((a,b)=>a+b,0)))
  check(sum>0n,'weights')
  const parts=weights.map((w,i)=>{const n=BigInt(pool)*BigInt(w);return {i,value:Number(n/sum),rem:n%sum}})
  let left=pool-parts.reduce((a,b)=>a+b.value,0)
  const order=[...parts].sort((a,b)=>a.rem===b.rem?a.i-b.i:a.rem>b.rem?1:-1)
  for(let i=0;i<left;i++)order[i].value++
  return parts.map(x=>x.value)
}

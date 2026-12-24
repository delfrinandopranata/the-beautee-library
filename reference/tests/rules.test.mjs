import test from 'node:test'
import assert from 'node:assert/strict'
import {available,overlaps,settle,allocate} from '../core/rules.mjs'
const stages=[['stylist',0,30],['chair',0,100],['basin',60,10],['stylist',60,30]].map(([resource,offset,minutes])=>({resource,offset,minutes}))
const open=['chair','stylist','basin'].map(resource=>({resource,start:540,end:1080}))
const occupied=(resource,start,end)=>[{resource,start,end}]
test('end-to-start adjacency',()=>assert.equal(overlaps({start:1,end:2},{start:2,end:3}),false))
test('processing allows other stylist work',()=>assert.equal(available(540,stages,open,occupied('stylist',570,600)),true))
test('processing keeps chair',()=>assert.equal(available(540,stages,open,occupied('chair',570,600)),false))
test('basin clash',()=>assert.equal(available(540,stages,open,occupied('basin',605,630)),false))
test('cleanup extends beyond closing',()=>assert.equal(available(990,stages,open,[]),false))
test('booking must fit roster',()=>assert.equal(available(540,stages,open.filter(x=>x.resource!=='stylist'),[]),false))
test('deposit does not reduce earned sales',()=>assert.deepEqual(settle({service:300000,retail:50000,discount:20000,deposit:100000,tip:10000}),{earned:330000,total:340000,due:240000}))
test('invalid money and excess review',()=>{for(const service of [-1,1.5,NaN])assert.throws(()=>settle({service}));assert.throws(()=>settle({service:1,deposit:2}))})
test('whole-IDR split with stable ties',()=>{assert.deepEqual(allocate(100001,[1,1]),[50001,50000]);for(let i=0;i<500;i++)assert.equal(allocate(i,[5,3,2]).reduce((a,b)=>a+b),i)})

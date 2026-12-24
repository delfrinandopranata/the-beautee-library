import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
const sql=readFileSync(new URL('../db/scheduling.sql',import.meta.url),'utf8')
function fixture(){
  const db=new DatabaseSync(':memory:')
  db.exec(sql)
  db.exec("INSERT INTO branches VALUES('a','Asia/Jakarta'),('b','Asia/Makassar'); INSERT INTO resources VALUES('p','person'),('c','chair'),('d','chair'); INSERT INTO assignments VALUES('a','p'),('a','c'),('b','p'),('b','d')")
  const hold=(id,branch='a',key=id)=>db.prepare("INSERT INTO visits VALUES(?,?,'owner',?,'example','held',unixepoch()+300,300000,1)").run(id,branch,key)
  const claim=(id,resource,start=100,end=200,branch='a')=>db.prepare('INSERT INTO claims VALUES(?,?,?,?,?,?)').run([id,resource,start].join('-'),branch,id,resource,start,end)
  const state=(id,to)=>db.prepare('UPDATE visits SET state=? WHERE id=?').run(to,id)
  return {db,hold,claim,state}
}
test('adjacent times work, overlap fails',()=>{let {hold,claim}=fixture();hold('1');hold('2');claim('1','p');claim('2','p',200,300);assert.throws(()=>claim('2','p',199,201),/resource_conflict/)})
test('cross-branch person is shared, chair is scoped',()=>{let {hold,claim}=fixture();hold('1');hold('2','b');claim('1','p');assert.throws(()=>claim('2','p',100,200,'b'),/resource_conflict/);assert.throws(()=>claim('1','d'),/FOREIGN KEY/)})
test('cancelled claim released, old booking cannot return',()=>{let {hold,claim,state}=fixture();hold('1');hold('2');claim('1','p');state('1','confirmed');state('1','cancelled');claim('2','p');assert.throws(()=>state('1','confirmed'),/invalid_transition/)})
test('expired hold ignored, no revival',()=>{let {db,hold,claim,state}=fixture();db.exec("INSERT INTO visits VALUES('old','a','owner','old','z','held',unixepoch()-1,1,1)");assert.throws(()=>claim('old','p'),/inactive_visit/);assert.throws(()=>state('old','confirmed'),/invalid_transition/);hold('new');claim('new','p')})
test('no unclaimed confirmation and no duplicate request key',()=>{let {hold,state}=fixture();hold('a');assert.throws(()=>state('a','confirmed'),/invalid_transition/);assert.throws(()=>hold('b','a','a'),/UNIQUE/)})
test('failed move preserves original claims in a local transaction',()=>{let {db,hold,claim}=fixture();hold('a');hold('b');claim('a','p');claim('b','p',300,400);db.exec("BEGIN;DELETE FROM claims WHERE visit='a'");assert.throws(()=>claim('a','p',350,450),/resource_conflict/);db.exec('ROLLBACK');assert.equal(db.prepare("SELECT starts FROM claims WHERE visit='a'").get().starts,100)})

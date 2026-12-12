import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function setup() {
  const state = {uid:'2101780961169797122', calls:0, env:{DEEPSEEK_API_KEY:'mock'}};
  const sdk = {init:()=>({auth:{getUserInfo:()=>({uid:state.uid})}})};
  const fetch = async (_,options)=>{
    state.calls++;
    state.request=JSON.parse(options.body);
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(state.data)}}]})};
  };
  const exports = {};
  runInNewContext(readFileSync('cloudbase/functions/estimateCalories/index.js','utf8'),
    {exports,require:()=>sdk,process:{env:state.env},fetch,AbortSignal});
  state.invoke = exports.main;
  return state;
}
const food = {kind:'food',text:'饭'};
test('estimates reject spoofed identities, invalid input and missing secrets before billing',async()=>{
  const s=setup();
  const uid=s.uid;
  s.uid=undefined;
  assert.ok((await s.invoke({...food,uid})).error);
  s.uid=uid;
  assert.ok((await s.invoke({...food,text:'x'.repeat(601)})).error);
  delete s.env.DEEPSEEK_API_KEY;
  assert.ok((await s.invoke(food)).error);
  assert.equal(s.calls,0);
});
test('sum validated items, enforce range and exercise duration, handle clarification',async()=>{
  const s=setup();
  const item={name:'测试',amount:'一份',kcal:120};
  s.data={items:[item,item],total:999,low:200,high:260};
  assert.equal((await s.invoke(food)).total,240);
  const exercise={kind:'exercise',weight:82,text:'步行'};
  assert.ok((await s.invoke(exercise)).error);
  s.data.minutes=30;
  assert.equal((await s.invoke(exercise)).minutes,30);
  assert.match(s.request.messages[0].content,/82公斤/);
  s.data.high=210;
  assert.ok((await s.invoke(food)).error);
  s.data={question:'走了多久？'};
  assert.equal((await s.invoke(exercise)).question,s.data.question);
});

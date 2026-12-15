'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {prepare,ci,sourceFor,kitNames,targetNames,REPO,TARGET_SOURCE,OLD_SOURCE,RETAINED_SOURCE,TARGET_CI,OLD,NEXT}=require('./sign-release57-kit-v2.cjs');
const commit='a'.repeat(40),id=100;
const steps=['Worker JavaScript syntax','Release55 monotonic recovery regressions','Core53 and terminal unit regressions','Nested tmux real terminal fixture','Remaining bridge regression tests','Chromium form smoke test (mobile viewport)'].map(name=>({name,status:'completed',conclusion:'success'}));
function fake(route){
 const target=route.includes(String(TARGET_CI)),source=target?TARGET_SOURCE:commit,run=target?TARGET_CI:id;
 if(route.includes('/jobs?'))return {total_count:1,jobs:[{name:'check',head_sha:source,run_id:run,run_attempt:1,status:'completed',conclusion:'success',steps}]};
 if(route.includes('/actions/runs/'))return {id:run,head_sha:source,head_branch:'main',event:'push',path:'.github/workflows/bridge-tooling-checks.yml',status:'completed',conclusion:'success',repository:{full_name:REPO},head_repository:{full_name:REPO},run_attempt:1};
 if(route.includes('/compare/'))return {status:'ahead',merge_base_commit:{sha:route.split('/compare/')[1].split('...')[0]}};
 throw Error('unexpected '+route);
}
test('release57 independent signer validates exact main CI and rejects wrong or failed run',()=>{
 ci(fake,commit,id);ci(fake,TARGET_SOURCE,TARGET_CI);
 assert.throws(()=>ci(route=>({...fake(route),conclusion:'failure'}),commit,id));
 assert.throws(()=>ci(fake,'b'.repeat(40),id));
});
test('release57 signing request requires exact complete fixed file closure before key use',()=>{
 const req={version:57,commit,testRun:id,helpers:Object.fromEntries(kitNames.map(n=>[n,'1'.repeat(40)])),target:Object.fromEntries(targetNames.map(n=>[n,'2'.repeat(40)]))};
 assert.throws(()=>prepare({...req,helpers:{...req.helpers,'../escape':'1'.repeat(40)}},{},()=>{throw Error('api must not be called');}),/Expected values/);
 assert.throws(()=>prepare(req,{BRIDGE_TARGET_REPO:'wrong'},()=>{throw Error('api must not be called');}),/Expected values/);
 assert.deepEqual(sourceFor('worker-release.cjs'),[TARGET_SOURCE,'worker-release.cjs']);
 assert.deepEqual(sourceFor('boot/runtime.cjs'),[RETAINED_SOURCE,'boot55/runtime.cjs']);
 assert.deepEqual(sourceFor('native/native-health.cjs'),[OLD_SOURCE,'native/native-health-55-detached.cjs']);
});

test('Release57 v2 preserves v1 and only accepts an empty exact v2 slot',()=>{
 const {publicationSlot,TAG,OUT}=require('./sign-release57-kit-v2.cjs');
 assert.equal(TAG,'bridge-release57-kit-v2');assert.equal(OUT,'release57-kit-v2.json');
 const p='repos/'+REPO,v1='refs/tags/bridge-release57-kit-v1';
 const originals={
  [p+'/git/ref/tags/bridge-release56-kit-v2']:{ref:'refs/tags/bridge-release56-kit-v2',object:{sha:'71fde9a06bb28d290d7e44556afcd6231c9ced1c'}},
  [p+'/git/ref/tags/bridge-release57-kit-v1']:{ref:v1,object:{type:'commit',sha:'29466db921291f7dd2a67e09c7bc9c6a82ca0025'}}};
 const fixture=route=>originals[route]??[{ref:'refs/tags/'+TAG+'-preview'}];
 assert.doesNotThrow(()=>publicationSlot(fixture,p));
 assert.throws(()=>publicationSlot(route=>route.includes('/matching-refs/')?[{ref:'refs/tags/'+TAG}]:fixture(route),p),/kit-v2-already-exists/);
 assert.throws(()=>publicationSlot(route=>route.endsWith('/git/ref/tags/bridge-release57-kit-v1')?{ref:v1,object:{type:'commit',sha:'0'.repeat(40)}}:fixture(route),p));
 assert.ok(kitNames.includes('tools/release57-legacy-drain.py'));
 assert.ok(kitNames.includes('tools/release57-legacy-drain.cjs'));
});

test('release57 installer CI must include offline transition and controlled reboot safety',()=>{
 assert.throws(()=>ci(fake,commit,id,true));
 const offline={name:'Release57 offline transition and installer kit',status:'completed',conclusion:'success'};
 const reboot={name:'Release57 controlled reboot safety and recovery',status:'completed',conclusion:'success'};
 const checked=extra=>route=>{const v=fake(route);if(v.jobs)v.jobs[0].steps=[...steps,...extra];return v;};
 assert.throws(()=>ci(checked([offline]),commit,id,true));
 assert.throws(()=>ci(checked([offline,{...reboot,conclusion:'skipped'}]),commit,id,true));
 assert.doesNotThrow(()=>ci(checked([offline,reboot]),commit,id,true));
});

test('Release57 v2 rejects a candidate-branch run and missing legacy helpers before using any key',()=>{
 const req={version:57,commit,testRun:id,helpers:Object.fromEntries(kitNames.map(n=>[n,'1'.repeat(40)])),target:Object.fromEntries(targetNames.map(n=>[n,'2'.repeat(40)]))};
 const missing={...req.helpers};delete missing['tools/release57-legacy-drain.py'];
 assert.throws(()=>prepare({...req,helpers:missing},{BRIDGE_TARGET_REPO:REPO},()=>assert.fail('no API calls')));
 const calls=[];
 assert.throws(()=>prepare(req,{BRIDGE_TARGET_REPO:REPO},route=>{calls.push(route);return {...fake(route),head_branch:'fix/release57-no-reboot'};}));
 assert.equal(calls.length,1);
});

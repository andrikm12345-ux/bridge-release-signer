'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {prepare,ci,sourceFor,kitNames,targetNames,REPO,TARGET_SOURCE,OLD_SOURCE,TARGET_CI,OLD,NEXT}=require('./sign-release56-kit.cjs');
const commit='a'.repeat(40),id=100;
const steps=['Worker JavaScript syntax','Release55 monotonic recovery regressions','Core53 and terminal unit regressions','Nested tmux real terminal fixture','Remaining bridge regression tests','Chromium form smoke test (mobile viewport)'].map(name=>({name,status:'completed',conclusion:'success'}));
function fake(route){
 const target=route.includes(String(TARGET_CI)),source=target?TARGET_SOURCE:commit,run=target?TARGET_CI:id;
 if(route.includes('/jobs?'))return {total_count:1,jobs:[{name:'check',head_sha:source,run_id:run,run_attempt:1,status:'completed',conclusion:'success',steps}]};
 if(route.includes('/actions/runs/'))return {id:run,head_sha:source,head_branch:'main',event:'push',path:'.github/workflows/bridge-tooling-checks.yml',status:'completed',conclusion:'success',repository:{full_name:REPO},head_repository:{full_name:REPO},run_attempt:1};
 if(route.includes('/compare/'))return {status:'ahead',merge_base_commit:{sha:route.split('/compare/')[1].split('...')[0]}};
 throw Error('unexpected '+route);
}
test('release56 independent signer validates exact main CI and rejects wrong or failed run',()=>{
 ci(fake,commit,id);ci(fake,TARGET_SOURCE,TARGET_CI);
 assert.throws(()=>ci(route=>({...fake(route),conclusion:'failure'}),commit,id));
 assert.throws(()=>ci(fake,'b'.repeat(40),id));
});
test('release56 signing request requires exact complete fixed file closure before key use',()=>{
 const req={version:56,commit,testRun:id,helpers:Object.fromEntries(kitNames.map(n=>[n,'1'.repeat(40)])),target:Object.fromEntries(targetNames.map(n=>[n,'2'.repeat(40)]))};
 assert.throws(()=>prepare({...req,helpers:{...req.helpers,'../escape':'1'.repeat(40)}},{},()=>{throw Error('api must not be called');}),/Expected values/);
 assert.throws(()=>prepare(req,{BRIDGE_TARGET_REPO:'wrong'},()=>{throw Error('api must not be called');}),/Expected values/);
 assert.deepEqual(sourceFor('worker-release.cjs'),[TARGET_SOURCE,'worker-release.cjs']);
 assert.deepEqual(sourceFor('boot/runtime.cjs'),[OLD_SOURCE,'boot55/runtime.cjs']);
 assert.deepEqual(sourceFor('native/native-health.cjs'),[TARGET_SOURCE,'native/native-health-55-detached.cjs']);
});

test('release56 corrected kit has an independent immutable publication slot',()=>{
 const {publicationSlot,TAG}=require('./sign-release56-kit.cjs');assert.equal(TAG,'bridge-release56-kit-v2');
 const previous={ref:'refs/tags/bridge-release56-kit-v1',object:{sha:'679ed05f8274a9205105e4c46b21f739f89e875e'}};
 const p='repos/'+REPO;
 const fake=route=>route===p+'/git/ref/tags/bridge-release56-kit-v1'?previous:[];
 assert.doesNotThrow(()=>publicationSlot(fake,p));
 assert.throws(()=>publicationSlot(route=>route.includes('/matching-refs/')?[{ref:'refs/tags/'+TAG}]:previous,p),/kit-v2-already-exists/);
 assert.throws(()=>publicationSlot(route=>route.includes('/matching-refs/')?[]:{...previous,object:{sha:'0'.repeat(40)}},p));
});

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {audit,ci,sourceFor,kitNames,targetNames,REPO,SIGNER,OWNER,OWNER_ID,WORKFLOW,ownerConfirmation,authorize,signerCI,
 TARGET_SOURCE,OLD_SOURCE,RETAINED_SOURCE,TARGET_CI,OLD,NEXT,releaseTag,standaloneRequest,retainedTarget,BASE_KIT}=require('./sign-release57-kit-v2.cjs');
const commit='a'.repeat(40),id=100;
const steps=['Worker JavaScript syntax','Release55 monotonic recovery regressions','Core53 and terminal unit regressions','Nested tmux real terminal fixture','Remaining bridge regression tests','Chromium form smoke test (mobile viewport)'].map(name=>({name,status:'completed',conclusion:'success'}));
function fake(route){
 const target=route.includes(String(TARGET_CI)),source=target?TARGET_SOURCE:commit,run=target?TARGET_CI:id;
 if(route.includes('/jobs?'))return {total_count:1,jobs:[{name:'check',head_sha:source,run_id:run,run_attempt:1,status:'completed',conclusion:'success',steps}]};
 if(route.includes('/actions/runs/'))return {id:run,head_sha:source,head_branch:'main',event:'push',path:'.github/workflows/bridge-tooling-checks.yml',status:'completed',conclusion:'success',repository:{full_name:REPO},head_repository:{full_name:REPO},run_attempt:1};
 if(route.includes('/compare/'))return {status:'ahead',merge_base_commit:{sha:route.split('/compare/')[1].split('...')[0]}};
 if(route.endsWith('/branches/main'))return {commit:{sha:commit}};
 throw Error('unexpected '+route);
}
test('release57 independent signer validates exact main CI and rejects wrong or failed run',()=>{
 ci(fake,commit,id);ci(fake,TARGET_SOURCE,TARGET_CI);
 assert.throws(()=>ci(route=>({...fake(route),conclusion:'failure'}),commit,id));
 assert.throws(()=>ci(fake,'b'.repeat(40),id));
});
test('release57 signing request requires exact complete fixed file closure before key use',()=>{
 const req={version:57,commit,testRun:id,helpers:Object.fromEntries(kitNames.map(n=>[n,'1'.repeat(40)])),target:Object.fromEntries(targetNames.map(n=>[n,'2'.repeat(40)]))};
 assert.throws(()=>audit({...req,helpers:{...req.helpers,'../escape':'1'.repeat(40)}},{},()=>{throw Error('api must not be called');}),/Expected values/);
 assert.throws(()=>audit(req,{BRIDGE_TARGET_REPO:'wrong'},()=>{throw Error('api must not be called');}),/Expected values/);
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
 originals[p+'/git/ref/tags/'+TAG]={ref:'refs/tags/'+TAG,object:{type:'commit',sha:BASE_KIT}};
 const fixture=route=>originals[route]??[{ref:'refs/tags/'+releaseTag(commit)+'-preview'}];
 assert.doesNotThrow(()=>publicationSlot(fixture,p,commit));
 assert.throws(()=>publicationSlot(route=>route.includes('/matching-refs/')?[{ref:'refs/tags/'+releaseTag(commit)}]:fixture(route),p,commit),/kit-tag-already-exists/);
 assert.throws(()=>publicationSlot(route=>route.endsWith('/git/ref/tags/bridge-release57-kit-v1')?{ref:v1,object:{type:'commit',sha:'0'.repeat(40)}}:fixture(route),p,commit));
 assert.notEqual(releaseTag(commit),releaseTag('b'.repeat(40)));
 assert.throws(()=>releaseTag('main'));
 assert.ok(kitNames.includes('tools/release57-legacy-drain.py'));
 assert.ok(kitNames.includes('tools/release57-legacy-drain.cjs'));
});
test('проверка принимает только отдельный request независимо от числа изменённых строк',()=>{
 for(const s of ['A','M'])assert.doesNotThrow(()=>standaloneRequest(`${s}\trelease57-kit-v2-request.json\n`));
 for(const s of ['', 'D\trelease57-kit-v2-request.json\n','M\trelease57-kit-v2-request.json\nM\t.github/workflows/check-release57-kit-v2.yml\n','T\trelease57-kit-v2-request.json\n'])
  assert.throws(()=>standaloneRequest(s),/request-only-commit-required/);
});
test('публикация создаёт только новый тег и не обновляет ref при конфликте',()=>{
 const {publish}=require('./sign-release57-kit-v2.cjs'),content=Buffer.from('комплект');
 const blob=crypto.createHash('sha1').update('blob '+content.length+'\0').update(content).digest('hex');
 const p='repos/'+REPO,tree='0'.repeat(40),created='1'.repeat(40),writes=[];
 const api=(route,method,body)=>{
  if(method==='POST')writes.push(route);
  if(route===p+'/git/blobs'&&method==='POST')return {sha:blob};
  if(route===p+'/git/trees')return {sha:tree};
  if(route===p+'/git/commits'){assert.deepEqual(body.parents,[commit]);return {sha:created};}
  if(route===p+'/git/blobs/'+blob)return {content:content.toString('base64'),encoding:'base64'};
  assert.deepEqual([route,method,body],[p+'/git/refs','POST',{ref:'refs/tags/'+releaseTag(commit),sha:created}]);
  throw Error('reference already exists');
 };
 assert.throws(()=>publish({p,source:commit,tree,content},api),/reference already exists/);
 assert.deepEqual(writes,['blobs','trees','commits','refs'].map(n=>p+'/git/'+n));
});
test('старый подписанный target переносится побайтно и сохраняет digest транзакции',()=>{
 const k=crypto.generateKeyPairSync('ed25519'),pub=k.publicKey.export({type:'spki',format:'pem'});
 const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
 const target=Object.fromEntries(targetNames.map(n=>[n,Buffer.from(n)])),index={sequence:57,signature:'fixture'};
 const indexDigest=sha(JSON.stringify(index)), bytes=Buffer.from(JSON.stringify({index,files:Object.fromEntries(targetNames.map(n=>[n,target[n].toString('base64')]))})+'\n');
 const m={repo:REPO,kind:'bridge-release57-installer-kit-v1',sequence:57,source:commit,testRun:id,workerBlob:NEXT,indexDigest,files:{'target.json':sha(bytes)}};
 const b={manifest:{...m,signature:crypto.sign(null,Buffer.from(JSON.stringify(m)),k.privateKey).toString('base64')},files:{'target.json':bytes.toString('base64')}};
 const opts={source:commit,testRun:id,indexDigest};
 assert.deepEqual(retainedTarget(b,target,pub,opts),{targetJson:bytes,indexDigest});
 assert.throws(()=>retainedTarget(b,{...target,[targetNames[0]]:Buffer.from('other')},pub,opts),/target-bytes/);
 assert.throws(()=>retainedTarget({...b,files:{'target.json':'e30='}},target,pub,opts),/base-target-hash/);
 assert.throws(()=>retainedTarget({...b,manifest:{...b.manifest,signature:Buffer.alloc(64).toString('base64')}},target,pub,opts),/base-kit-signature/);
 assert.throws(()=>retainedTarget(b,target,pub,{...opts,indexDigest:'0'.repeat(64)}));
});

test('release57 installer CI must include offline transition and controlled reboot safety',()=>{
 assert.throws(()=>ci(fake,commit,id,true));
 const offline={name:'Release57 offline transition and installer kit',status:'completed',conclusion:'success'};
 const reboot={name:'Release57 controlled reboot safety and recovery',status:'completed',conclusion:'success'};
 const checked=extra=>route=>{const v=fake(route);if(v.jobs)v.jobs[0].steps=[...steps,...extra];return v;};
 assert.throws(()=>ci(checked([offline]),commit,id,true));
 assert.throws(()=>ci(checked([offline,{...reboot,conclusion:'skipped'}]),commit,id,true));
 assert.doesNotThrow(()=>ci(checked([offline,reboot]),commit,id,true));
 assert.throws(()=>ci(route=>route.endsWith('/branches/main')?{commit:{sha:'c'.repeat(40)}}:checked([offline,reboot])(route),
  commit,id,true),/bridge-main-moved/);
});

test('Release57 v2 rejects a candidate-branch run and missing legacy helpers before using any key',()=>{
 const req={version:57,commit,testRun:id,helpers:Object.fromEntries(kitNames.map(n=>[n,'1'.repeat(40)])),target:Object.fromEntries(targetNames.map(n=>[n,'2'.repeat(40)]))};
 const missing={...req.helpers};delete missing['tools/release57-legacy-drain.py'];
 assert.throws(()=>audit({...req,helpers:missing},{BRIDGE_TARGET_REPO:REPO},()=>assert.fail('no API calls')));
 const calls=[];
 assert.throws(()=>audit(req,{BRIDGE_TARGET_REPO:REPO},route=>{calls.push(route);return {...fake(route),head_branch:'fix/release57-no-reboot'};}));
 assert.equal(calls.length,1);
});

test('owner dispatch confirms the exact request and Bridge CI; no extra keys or secrets',()=>{
 const raw=Buffer.from(JSON.stringify({commit,testRun:id})+'\n'),requestSha='d'.repeat(40);
 const env={GITHUB_REPOSITORY:SIGNER,GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:`${SIGNER}/${WORKFLOW}@refs/heads/main`,
  GITHUB_REF_PROTECTED:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',
  GITHUB_ACTOR:OWNER,GITHUB_ACTOR_ID:OWNER_ID,GITHUB_TRIGGERING_ACTOR:OWNER,GITHUB_SHA:requestSha};
 env.OWNER_CONFIRMATION=ownerConfirmation(raw,requestSha);
 assert.equal(env.OWNER_CONFIRMATION,`SIGN ${releaseTag(commit)} ${requestSha} ${commit} ${id}`);
 assert.deepEqual(authorize(raw,env),{commit,testRun:id});
 for(const nl of ['\n','\r\n']){
  const wrapped=`SIGN bridge-release57-kit-v2-${nl}  ${commit}${nl}  ${requestSha}${nl}  ${commit} ${id}${nl}`;
  assert.deepEqual(authorize(raw,{...env,OWNER_CONFIRMATION:wrapped}),{commit,testRun:id});
 }
 for(const value of [
  env.OWNER_CONFIRMATION.replace(commit,commit.slice(0,20)+'\n'+commit.slice(20)),
  env.OWNER_CONFIRMATION.replace(requestSha,requestSha.slice(0,20)+'\n'+requestSha.slice(20)),
  env.OWNER_CONFIRMATION.replace(` ${id}`,' 1\n00'),
  env.OWNER_CONFIRMATION.replace('v2-','v2- '),env.OWNER_CONFIRMATION.replace('v2-','v2-\u200b'),
  env.OWNER_CONFIRMATION.replace('v2-','v2-\r'),env.OWNER_CONFIRMATION+'\nextra',' '.repeat(513)
 ])assert.throws(()=>authorize(raw,{...env,OWNER_CONFIRMATION:value}),/owner-confirmation-/);
 for(const change of [{GITHUB_REF_PROTECTED:'false'},{GITHUB_REF:'refs/heads/candidate'},{GITHUB_RUN_ATTEMPT:'2'},
  {GITHUB_WORKFLOW_REF:'another/workflow'},{GITHUB_REPOSITORY:REPO},{GITHUB_EVENT_NAME:'push'},
  {GITHUB_ACTOR_ID:'0'},{GITHUB_ACTOR:'other'},{GITHUB_TRIGGERING_ACTOR:'automation'},
  {GITHUB_SHA:'b'.repeat(40)},{OWNER_CONFIRMATION:''},{OWNER_CONFIRMATION:env.OWNER_CONFIRMATION+' '}])
  assert.throws(()=>authorize(raw,{...env,...change}));
 assert.throws(()=>authorize(Buffer.from(JSON.stringify({commit,testRun:id+1})),env),/owner-confirmation-mismatch/);
 assert.throws(()=>authorize(Buffer.from(JSON.stringify({commit:'c'.repeat(40),testRun:id})),env),/owner-confirmation-mismatch/);
});

test('Signer audit binds the current protected main request SHA to a successful latest exact CI attempt',()=>{
 const r={id:21,path:'.github/workflows/check-release57-kit-v2.yml',head_sha:commit,head_branch:'main',event:'push',
  status:'completed',conclusion:'success',repository:{full_name:SIGNER},head_repository:{full_name:SIGNER},run_attempt:2};
 const j={name:'check',head_sha:commit,run_id:21,run_attempt:2,status:'completed',conclusion:'success',
  steps:[{name:'Audit and test signer policy',status:'completed',conclusion:'success'}]};
 function fixture(route){
  if(route.endsWith('/branches/main'))return {protected:true,commit:{sha:commit}};
  if(route.includes('/runs?')){assert.ok(route.includes('head_sha='+commit));return {workflow_runs:[r]};}
  assert.match(route,/\/runs\/21\/attempts\/2\/jobs\?per_page=100$/);
  return {total_count:1,jobs:[j]};
 }
 assert.doesNotThrow(()=>signerCI(fixture,commit));
 for(const change of [{conclusion:'failure'},{head_sha:'0'.repeat(40)},{head_branch:'other'},{event:'workflow_dispatch'}])
  assert.throws(()=>signerCI(route=>route.includes('/runs?')?{workflow_runs:[{...r,...change},r]}:fixture(route),commit));
 assert.throws(()=>signerCI(route=>route.endsWith('/branches/main')?{protected:false,commit:{sha:commit}}:fixture(route),commit));
 assert.throws(()=>signerCI(route=>route.includes('/jobs?')?{total_count:1,jobs:[{...j,run_attempt:1}]}:fixture(route),commit));
});

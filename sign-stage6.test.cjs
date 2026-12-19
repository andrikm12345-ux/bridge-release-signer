'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),c=require('node:crypto');
const {request,fromInputs,tag,authorize,androidGate,validate,seal,publish}=require('./sign-stage6.cjs');
const {REPO,SIGNER,OWNER,OWNER_ID,NEXT}=require('./sign-release57-kit-v2.cjs');
const json=x=>Buffer.from(JSON.stringify(x)),sha=x=>c.createHash('sha256').update(x).digest('hex');
const blob=x=>c.createHash('sha1').update('blob '+x.length+'\0').update(x).digest('hex');
function fixture(){
 const source='1'.repeat(40),testRun=42,revision=1,head='2'.repeat(40);
 const body=Buffer.from('fixture');
 const groups=['native-bootstrap','guest-bootstrap','meter','core','native-candidates','core-boot'];
 const files=Object.fromEntries(groups.map(g=>[g,{[g==='native-bootstrap'?'native/stage6-local-installer.cjs':'fixture.cjs']:sha(body)}]));
 const descriptors={source,testRun};
 const components={meter:descriptors,nativeMeter:descriptors,core:{...descriptors,worker:NEXT},
  coreBoot:{workerBlob:NEXT},nativeCore:descriptors,nativeBundle:{...descriptors,workerBlob:NEXT}};
 const manifest={repo:REPO,kind:'bridge-stage6-install-kit-v1',source,testRun,revision,components,files};
 const review={kind:'bridge-stage6-meter-review-v1',source,testRun,revision,...components,nativeCandidates:files['native-candidates'],
  nativeBootstrap:files['native-bootstrap'],guestBootstrap:files['guest-bootstrap']};
 const all=Object.fromEntries(groups.flatMap(g=>Object.keys(files[g]).map(n=>[`${g}/${n}`,body.toString('base64')])));
 const r=request(json({source,testRun,revision,digest:sha(json(manifest))}));
 const env={GITHUB_REPOSITORY:SIGNER,GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',
  GITHUB_WORKFLOW_REF:`${SIGNER}/.github/workflows/sign-stage6.yml@refs/heads/main`,GITHUB_EVENT_NAME:'workflow_dispatch',
  GITHUB_ACTOR:OWNER,GITHUB_ACTOR_ID:OWNER_ID,GITHUB_TRIGGERING_ACTOR:OWNER,GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:head,
  STAGE6_SOURCE:source,STAGE6_TEST_RUN:String(testRun),STAGE6_DIGEST:r.digest};
 return {r,env,head,b:{manifest,review,files:all}};
}
test('запрос допускает только владельца, защищённый main и точный комплект',()=>{
 const {r,env}=fixture();authorize(r,env);
 a.deepEqual(fromInputs(env),r);
 for(const bad of [{GITHUB_ACTOR_ID:'0'},{GITHUB_REF_PROTECTED:'false'},{GITHUB_RUN_ATTEMPT:'2'},
  {GITHUB_EVENT_NAME:'push'},{GITHUB_TRIGGERING_ACTOR:'someone'},{GITHUB_SHA:'main'},
  {STAGE6_DIGEST:r.digest.slice(0,8)+'\n'+r.digest.slice(8)},{STAGE6_DIGEST:'0'.repeat(64)},
  {STAGE6_SOURCE:'1'.repeat(39)},{STAGE6_SOURCE:'main'},{STAGE6_TEST_RUN:'042'},{STAGE6_TEST_RUN:'43'},
  {STAGE6_TEST_RUN:'42 '},{STAGE6_SOURCE:undefined}])
  a.throws(()=>authorize(r,{...env,...bad}));
 a.throws(()=>request(json({...r,source:'main'})));
});
test('подмена файла или метаданных запрещает подпись, семь подписей проверяются',()=>{
 const {r,b}=fixture();const approved=validate(r,json(b));
 for(const bad of [{...b,files:{...b.files,'core/fixture.cjs':'eA=='}},{...b,files:{...b.files,extra:'eA=='}},
  {...b,review:{...b.review,revision:2}},{...b,manifest:{...b.manifest,source:'f'.repeat(40)}}])a.throws(()=>validate(r,json(bad)));
 const {privateKey,publicKey}=c.generateKeyPairSync('ed25519');
 const pub=publicKey.export({format:'pem',type:'spki'});
 const result=JSON.parse(seal(approved,privateKey.export({format:'pem',type:'pkcs8'}),pub));
 a.equal(Object.keys(result.signatures).length,7);
 for(const [name,sig] of Object.entries(result.signatures))
  a.ok(c.verify(null,json(name==='kit'?result.manifest:result.manifest.components[name]),publicKey,Buffer.from(sig,'base64')));
});
test('публикация только создаёт новый ref после сверки байтов',()=>{
 const {r}=fixture(),p='repos/'+REPO,content=Buffer.from('fixture'),id='3'.repeat(40),digest=blob(content);
 const seen=[];
 const api=(u,m,body)=>{
  seen.push([u,m]);
  if(u.endsWith('/git/blobs'))return {sha:digest};
  if(u.endsWith('/git/trees')||u.endsWith('/git/commits'))return {sha:id};
  if(u.endsWith('/'+digest))return {encoding:'base64',content:content.toString('base64')};
  a.equal(u,p+'/git/refs');a.equal(m,'POST');a.equal(body.ref,'refs/tags/'+tag(r));
  return {ref:body.ref,object:{sha:id}};
 };
 a.equal(publish(api,{p,tree:id},r,content),id);
 a.ok(!seen.some(([,m])=>['PATCH','PUT','DELETE'].includes(m)));
});

test('Android QA проверяется на точном main и том же запуске; пропуск не считается успехом',()=>{
 const {r}=fixture(),p='repos/'+REPO,source=r.source;
 const run={id:123,run_attempt:2,status:'completed',conclusion:'success',head_sha:source,head_branch:'main',event:'push',
  path:'.github/workflows/stage6-android-emulator.yml',repository:{full_name:REPO},head_repository:{full_name:REPO}};
 const job={name:'Native Termux Android QA',head_sha:source,run_id:123,run_attempt:2,status:'completed',conclusion:'success',
  steps:['Подготовить SDK и проверенный APK','Проверить переход в настоящем Termux на чистом AVD'].map(name=>({name,status:'completed',conclusion:'success'}))};
 const api=(runs,jobs)=>url=>{
  if(url===`${p}/actions/workflows/stage6-android-emulator.yml/runs?branch=main&event=push&head_sha=${source}`)return {workflow_runs:runs};
  a.equal(url,`${p}/actions/runs/123/attempts/2/jobs?per_page=100`);return {total_count:jobs.length,jobs};
 };
 androidGate(api([run],[job]),source);
 for(const runs of [[],[{...run,head_sha:'a'.repeat(40)}],[{...run,event:'workflow_dispatch'}],
  [{...run,head_branch:'candidate/stage6-recovery-journal'}],[{...run,conclusion:'failure'},run]])
  a.throws(()=>androidGate(api(runs,[job]),source));
 for(const jobs of [[],[{...job,run_attempt:1}],[{...job,conclusion:'skipped'}],[{...job,steps:[job.steps[0]]}]])
  a.throws(()=>androidGate(api([run],jobs),source));
});

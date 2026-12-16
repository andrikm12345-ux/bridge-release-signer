'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),c=require('node:crypto');
const {request,tag,authorize,confirmation,validate,seal,publish}=require('./sign-stage6.cjs');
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
  OWNER_CONFIRMATION:confirmation(r,head)};
 return {r,env,head,b:{manifest,review,files:all}};
}
test('запрос допускает только владельца, защищённый main и точный комплект',()=>{
 const {r,env}=fixture();authorize(r,env);
 authorize(r,{...env,OWNER_CONFIRMATION:env.OWNER_CONFIRMATION.split(' ').join('\r\n')});
 for(const bad of [{GITHUB_ACTOR_ID:'0'},{GITHUB_REF_PROTECTED:'false'},{GITHUB_RUN_ATTEMPT:'2'},
  {OWNER_CONFIRMATION:env.OWNER_CONFIRMATION.replace(r.digest,r.digest.slice(0,8)+'\n'+r.digest.slice(8))}])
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

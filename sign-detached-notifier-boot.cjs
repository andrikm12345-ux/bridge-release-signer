'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {keys,signPayload}=require('./sign-helper-release-48.cjs');
const REPO='andrikm12345-ux/gpt-termux-bridge',CORE='9ac64f2d041dcaf3ddd1baf74d5615c121b4afa3';
const PATH='native/detached-notifier-boot.sh',TAG='bridge-notifier-boot-55-v1',MANIFEST='detached-notifier-boot.sig.json';
const hex=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const own=(o,fields)=>assert.deepEqual(Object.keys(o).sort(),fields.slice().sort());
// expectedCore is a fixture dependency only; CLI always uses the fixed CORE.
function prepare(req,env,api,expectedCore=CORE){
 assert.match(expectedCore,hex);
 own(req,['version','commit','testRun','hookSha256']);
 assert.equal(req.version,1);assert.match(req.commit,hex);assert.match(req.hookSha256,digest);
 assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
 assert.equal(env.BRIDGE_TARGET_REPO,REPO);
 const p='repos/'+REPO;
 const run=api(p+'/actions/runs/'+req.testRun);
 assert.equal(run.id,req.testRun);assert.equal(run.head_sha,req.commit);
 assert.equal(run.path,'.github/workflows/bridge-tooling-checks.yml');
 assert.equal(run.head_branch,'main');assert.equal(run.event,'push');
 assert.equal(run.status,'completed');assert.equal(run.conclusion,'success');
 assert.equal(run.repository?.full_name,REPO);assert.equal(run.head_repository?.full_name,REPO);
 assert.ok(Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0);
 const jobs=api(p+'/actions/runs/'+req.testRun+'/attempts/'+run.run_attempt+'/jobs?per_page=100');
 assert.equal(jobs.total_count,1);assert.equal(jobs.jobs.length,1);
 const j=jobs.jobs[0];assert.equal(j.name,'check');assert.equal(j.head_sha,req.commit);
 assert.equal(j.run_id,req.testRun);assert.equal(j.run_attempt,run.run_attempt);
 assert.equal(j.status,'completed');assert.equal(j.conclusion,'success');
 for(const n of ['Detached notification boot isolation','Release55 monotonic recovery regressions','Remaining bridge regression tests'])
 assert.equal(j.steps.filter(s=>s.name===n&&s.status==='completed'&&s.conclusion==='success').length,1);
 const cmp=api(p+'/compare/'+req.commit+'...main');
 assert.ok(['identical','ahead'].includes(cmp.status)&&cmp.merge_base_commit?.sha===req.commit);
 const read=name=>{
  const f=api(p+'/contents/'+name+'?ref='+req.commit);
  assert.equal(f.type,'file');assert.equal(f.path,name);assert.equal(f.encoding,'base64');
  const b=Buffer.from(f.content,'base64');assert.ok(b.length>0&&b.length<=1000000);assert.equal(blob(b),f.sha);return b;
 };
 assert.equal(blob(read('worker-release.cjs')),expectedCore);
 assert.equal(hash(read(PATH)),req.hookSha256);
 const prior=api(p+'/git/ref/tags/bridge-bundle-release-55');
 assert.equal(prior.ref,'refs/tags/bridge-bundle-release-55');
 assert.equal(prior.object.sha,'2eab3d21860ccf4d213562dff8babdf6492b2454');
 const refs=api(p+'/git/matching-refs/tags/'+TAG);
 assert.ok(Array.isArray(refs)&&!refs.some(x=>x.ref==='refs/tags/'+TAG));
 const tree=api(p+'/git/commits/'+req.commit);
 assert.equal(tree.sha,req.commit);assert.match(tree.tree.sha,hex);
 const {key,pub}=keys(env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
 const payload={repo:REPO,kind:'bridge-detached-notifier-boot-v1',coreSequence:55,workerBlob:expectedCore,source:req.commit,testRun:req.testRun,path:PATH,sha256:req.hookSha256};
 const manifest=JSON.stringify(signPayload(payload,key,pub),null,2)+'\n';
 return {prefix:p,source:req.commit,tree:tree.tree.sha,manifest};
}
function publish(s,api){
 const t=api(s.prefix+'/git/trees','POST',{base_tree:s.tree,tree:[{path:MANIFEST,mode:'100644',type:'blob',content:s.manifest}]});
 assert.match(t.sha,hex);
 const c=api(s.prefix+'/git/commits','POST',{message:'Signed detached notifier boot for Core55',tree:t.sha,parents:[s.source]});
 assert.match(c.sha,hex);
 const f=api(s.prefix+'/contents/'+MANIFEST+'?ref='+c.sha);
 assert.equal(f.type,'file');assert.equal(f.path,MANIFEST);assert.equal(f.encoding,'base64');
 assert.equal(Buffer.from(f.content,'base64').toString('utf8'),s.manifest);
 const ref='refs/tags/'+TAG;
 const result=api(s.prefix+'/git/refs','POST',{ref,sha:c.sha});assert.equal(result.ref,ref);assert.equal(result.object.sha,c.sha);return c.sha;
}
function api(endpoint,method='GET',body){
 const args=['api','--method',method,endpoint];if(body!==undefined)args.push('--input','-');
 return JSON.parse(execFileSync('gh',args,{env:{PATH:process.env.PATH,HOME:process.env.HOME,GH_TOKEN:process.env.PRIVATE_RELEASE_TOKEN},input:body===undefined?undefined:JSON.stringify(body),encoding:'utf8',timeout:30000,maxBuffer:4000000,stdio:['pipe','pipe','pipe']}));
}
if(require.main===module)try{
 assert.equal(process.env.SIGNING_ENABLED,'true');
 assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');
 assert.equal(process.env.GITHUB_REF,'refs/heads/main');
 const req=JSON.parse(fs.readFileSync('detached-notifier-boot-request.json','utf8'));
 console.log('signed notifier boot: '+publish(prepare(req,process.env,api),api));
}catch{console.error('notifier-boot-signing-blocked');process.exitCode=1;}
module.exports={prepare,publish,REPO,CORE,PATH,TAG,MANIFEST};

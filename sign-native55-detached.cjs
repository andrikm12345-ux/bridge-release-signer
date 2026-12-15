'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {keys,signPayload}=require('./sign-helper-release-48.cjs');
const REPO='andrikm12345-ux/gpt-termux-bridge',CORE='9ac64f2d041dcaf3ddd1baf74d5615c121b4afa3';
const MAP=Object.freeze({'native-health.cjs':'native/native-health-55-detached.cjs','native-startup.cjs':'native/native-startup-55-detached.cjs','native-boot-hook.sh':'native/native-boot-hook-55-detached.sh'});
const INSTALLER='native/migrate-native-55-detached.cjs',TAG='bridge-native55-detached-v1',NATIVE='native-detached-control.sig.json',BOOTSTRAP='native-detached-migration.sig.json';
const PATHS=[...Object.values(MAP),INSTALLER];
const hex=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const own=(o,fields)=>assert.deepEqual(Object.keys(o).sort(),fields.slice().sort());
// expectedCore is a fixture dependency only; CLI always uses the fixed CORE.
function prepare(req,env,api,expectedCore=CORE){
 assert.match(expectedCore,hex);
 own(req,['version','commit','testRun','files']);
 assert.equal(req.version,1);assert.match(req.commit,hex);own(req.files,PATHS);for(const p of PATHS)assert.match(req.files[p],digest);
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
 for(const n of ['Detached notification boot isolation','Detached notifier health evidence','Native55 detached migration','Release55 monotonic recovery regressions','Remaining bridge regression tests'])
 assert.equal(j.steps.filter(s=>s.name===n&&s.status==='completed'&&s.conclusion==='success').length,1);
 const cmp=api(p+'/compare/'+req.commit+'...main');
 assert.ok(['identical','ahead'].includes(cmp.status)&&cmp.merge_base_commit?.sha===req.commit);
 const read=name=>{
  const f=api(p+'/contents/'+name+'?ref='+req.commit);
  assert.equal(f.type,'file');assert.equal(f.path,name);assert.equal(f.encoding,'base64');
  const b=Buffer.from(f.content,'base64');assert.ok(b.length>0&&b.length<=1000000);assert.equal(blob(b),f.sha);return b;
 };
 assert.equal(blob(read('worker-release.cjs')),expectedCore);
 for(const name of PATHS)assert.equal(hash(read(name)),req.files[name]);
 const prior=api(p+'/git/ref/tags/bridge-bundle-release-55');
 assert.equal(prior.ref,'refs/tags/bridge-bundle-release-55');
 assert.equal(prior.object.sha,'2eab3d21860ccf4d213562dff8babdf6492b2454');
 const addon=api(p+'/git/ref/tags/bridge-notifier-boot-55-v1');assert.equal(addon.ref,'refs/tags/bridge-notifier-boot-55-v1');assert.equal(addon.object.sha,'584153ceea4f7b7270ef98bc129cc5c9080aea3f');
 const refs=api(p+'/git/matching-refs/tags/'+TAG);
 assert.ok(Array.isArray(refs)&&!refs.some(x=>x.ref==='refs/tags/'+TAG));
 const tree=api(p+'/git/commits/'+req.commit);
 assert.equal(tree.sha,req.commit);assert.match(tree.tree.sha,hex);
 const {key,pub}=keys(env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
 const files=Object.fromEntries(Object.entries(MAP).map(([name,source])=>[name,req.files[source]]));
 const native=JSON.stringify(signPayload({repo:REPO,kind:'bridge-native-control-v1',workerBlob:expectedCore,sequence:55,source:req.commit,testRun:req.testRun,files},key,pub),null,2)+'\n';
 const bootstrap=JSON.stringify(signPayload({repo:REPO,kind:'bridge-native55-detached-migration-v1',coreSequence:55,workerBlob:expectedCore,source:req.commit,testRun:req.testRun,nativeManifestSha256:hash(Buffer.from(native)),installerPath:INSTALLER,installerSha256:req.files[INSTALLER]},key,pub),null,2)+'\n';
 return {prefix:p,source:req.commit,tree:tree.tree.sha,manifests:{[NATIVE]:native,[BOOTSTRAP]:bootstrap}};
}
function publish(s,api){
 own(s.manifests,[NATIVE,BOOTSTRAP]);
 const t=api(s.prefix+'/git/trees','POST',{base_tree:s.tree,tree:Object.entries(s.manifests).map(([path,content])=>({path,mode:'100644',type:'blob',content}))});
 assert.match(t.sha,hex);
 const c=api(s.prefix+'/git/commits','POST',{message:'Signed native55 detached diagnostic migration',tree:t.sha,parents:[s.source]});
 assert.match(c.sha,hex);
 for(const [path,content] of Object.entries(s.manifests)){
  const f=api(s.prefix+'/contents/'+path+'?ref='+c.sha);
  assert.equal(f.type,'file');assert.equal(f.path,path);assert.equal(f.encoding,'base64');
  assert.equal(Buffer.from(f.content,'base64').toString('utf8'),content);
 }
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
 const req=JSON.parse(fs.readFileSync('native55-detached-request.json','utf8'));
 console.log('signed native55 detached diagnostics: '+publish(prepare(req,process.env,api),api));
}catch{console.error('native55-detached-signing-blocked');process.exitCode=1;}
module.exports={prepare,publish,REPO,CORE,MAP,PATHS,INSTALLER,TAG,NATIVE,BOOTSTRAP};

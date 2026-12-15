'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {gitBlob,sign}=require('./sign-release.cjs');
const {keys,signPayload}=require('./sign-helper-release-48.cjs');
const oldRelease=require('./bundle-release-54-request.json');
const REPO='andrikm12345-ux/gpt-termux-bridge',WORKFLOW='.github/workflows/bridge-tooling-checks.yml';
const hex=/^[a-f0-9]{40}$/,sha256=/^[a-f0-9]{64}$/;
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const groups=[
 ['bridge-cold-boot-v1','cold-boot.sig.json','boot',['ctl.cjs','native-launcher.sh','runtime.cjs','supervisor.cjs','termux-boot-hook.sh','trust.cjs']],
 ['bridge-physical-adb-v1','physical-adb.sig.json','qa',['physical-adb.cjs','physical-adb-policy.cjs','physical-adb-transport.cjs','physical-adb-fixture.cjs']],
];
const local=['tools/install-release-bundle-183.cjs','tools/install-control-178.cjs','tools/control-178-pins.json','tools/rollout-168-pins.json',
 'dashboard/state-proot-178.cjs','dashboard/view-178.cjs','termux-sidecars-178.sh','tools/plus-quota-dashboard-181.cjs'];
const sourceFor=(dir,n)=>dir==='boot'&&['ctl.cjs','runtime.cjs','supervisor.cjs'].includes(n)?'boot55/'+n:dir+'/'+n;
// Independently enumerated fixed component ABI; never execute code from the target checkout.
const componentFiles={
 core:['active.cjs'],boot:groups[0][3],
 native:['native-health.cjs','native-startup.cjs','native-boot-hook.sh'],qa:groups[1][3],
 updater:['component-release-54.cjs','component-format-54.cjs','component-format-55.cjs','component-preflight-54.cjs','component-bundle-55.cjs','offline-preflight-55.cjs','offline-transaction-55.cjs','install-release-bundle-55.cjs']
};
const mapping=Object.fromEntries(componentFiles.native.map(n=>[n,'native/'+n.replace(/\.(cjs|sh)$/,'-55.$1')]));
const componentSource=(c,n)=>c==='core'?'worker-release.cjs':c==='native'?mapping[n]:c==='updater'?'tools/'+n:sourceFor(c,n);
const expectedFiles=[...Object.entries(componentFiles).flatMap(([c,ns])=>ns.map(n=>componentSource(c,n))).filter(n=>n!=='worker-release.cjs'),...local,'boot/runtime.cjs','termux-sidecars-51.sh','native/install-native-bundle-55.cjs','native/update-release-55.cjs'];
const requiredSteps=['Worker JavaScript syntax','Release55 monotonic recovery regressions','Release54 paid accounting and signed component plan','Core53 and terminal unit regressions','Nested tmux real terminal fixture','Remaining bridge regression tests','Chromium form smoke test (mobile viewport)'];
const own=(o,fields)=>assert.deepEqual(Object.keys(o).sort(),[...fields].sort());
function validate(req){
 own(req,['version','commit','blob','testRun','sequence','files']);
 assert.equal(req.version,55);assert.match(req.commit,hex);assert.match(req.blob,hex);
 assert.ok(Number.isSafeInteger(req.testRun)&&req.testRun>0);
 assert.equal(req.sequence,55);
 own(req.files,expectedFiles);for(const v of Object.values(req.files))assert.match(v,sha256);
}
function prepare(req,env,api,old=oldRelease){
 validate(req);assert.equal(env.BRIDGE_TARGET_REPO,REPO);
 const prefix='repos/'+REPO;
 const run=api(prefix+'/actions/runs/'+req.testRun);
 assert.equal(run.id,req.testRun);assert.equal(run.head_sha,req.commit);assert.equal(run.path,WORKFLOW);
 assert.equal(run.head_branch,'main');assert.equal(run.event,'push');
 assert.equal(run.status,'completed');assert.equal(run.conclusion,'success');
 assert.equal(run.repository?.full_name,REPO);assert.equal(run.head_repository?.full_name,REPO);
 assert.ok(Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0);
 const jobs=api(prefix+'/actions/runs/'+req.testRun+'/attempts/'+run.run_attempt+'/jobs?per_page=100');
 assert.equal(jobs.total_count,1);assert.equal(jobs.jobs.length,1);
 const j=jobs.jobs[0];assert.equal(j.name,'check');assert.equal(j.run_id,req.testRun);assert.equal(j.run_attempt,run.run_attempt);
 assert.equal(j.head_sha,req.commit);assert.equal(j.status,'completed');assert.equal(j.conclusion,'success');
 for(const n of requiredSteps)assert.equal(j.steps.filter(s=>s.name===n&&s.status==='completed'&&s.conclusion==='success').length,1);
 const source=api(prefix+'/git/commits/'+req.commit);
 assert.equal(source.sha,req.commit);assert.match(source.tree.sha,hex);
 const compare=api(prefix+'/compare/'+req.commit+'...main');
 assert.ok(['identical','ahead'].includes(compare.status)&&compare.merge_base_commit?.sha===req.commit);
 const tags=api(prefix+'/git/matching-refs/tags/bridge-');
 assert.ok(Array.isArray(tags));
 const numbers=tags.map(t=>/^refs\/tags\/bridge-(?:release|helper-release|bundle-release)-(\d+)$/.exec(t.ref))
  .filter(Boolean).map(m=>Number(m[1]));
 assert.ok(numbers.length&&numbers.every(Number.isSafeInteger)&&req.sequence===Math.max(...numbers)+1);
 const read=name=>{
  const file=api(prefix+'/contents/'+name+'?ref='+req.commit);
  assert.equal(file.type,'file');assert.equal(file.path,name);assert.equal(file.encoding,'base64');
  const bytes=Buffer.from(file.content,'base64');assert.ok(bytes.length&&bytes.length<=1000000);
  assert.equal(gitBlob(bytes),file.sha);return bytes;
 };
 const worker=read('worker-release.cjs');assert.equal(gitBlob(worker),req.blob);
 assert.ok(worker.includes(Buffer.from('const BRIDGE_PLUS_QUOTA_181 = 1;')));
 for(const name of expectedFiles)assert.equal(hash(read(name)),req.files[name],name);
 assert.ok(worker.includes(Buffer.from('const BRIDGE_PLUS_QUOTA_PANEL_181 = "'+req.files['tools/plus-quota-dashboard-181.cjs']+'";')));
 const pins=JSON.parse(read('tools/control-178-pins.json'));
 for(const name of ['tools/install-control-178.cjs','dashboard/state-proot-178.cjs','dashboard/view-178.cjs','termux-sidecars-178.sh'])
  assert.equal(pins.sha256[name],req.files[name],name);
 assert.equal(old.sequence,54);assert.notEqual(req.blob,old.blob);
 for(const name of expectedFiles)if(Object.hasOwn(old.files,name))assert.equal(req.files[name],old.files[name],name);
 // The versioned installer independently verifies the old worker, source index and every new byte.
 const installer=read('tools/install-release-bundle-55.cjs').toString('utf8');
 assert.ok(installer.includes("const oldWorker='"+old.blob+"';"));
 assert.ok(installer.includes("m.sequence===55"));
 const {key,pub}=keys(env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
 const workerSignature=sign(REPO,worker,req.sequence,env.BRIDGE_SIGNING_KEY,env.BRIDGE_PUBLIC_KEY);
 const payloads=groups.map(([kind,name,dir,files])=>[name,signPayload({repo:REPO,kind,workerBlob:req.blob,
  sequence:req.sequence,files:Object.fromEntries(files.map(file=>[file,req.files[sourceFor(dir,file)]]))},key,pub)]);
 const native=signPayload({repo:REPO,kind:'bridge-native-control-v1',workerBlob:req.blob,sequence:req.sequence,source:req.commit,testRun:req.testRun,files:Object.fromEntries(Object.entries(mapping).map(([n,p])=>[n,req.files[p]]))},key,pub);
 const components={};
 for(const [component,names] of Object.entries(componentFiles)){
  const files=Object.fromEntries(names.map(n=>[n,read(componentSource(component,n)).toString('base64')]));
  components[component]={sha256:hash(Buffer.from(JSON.stringify({version:1,component,files}))),protocol:1};
 }
 const componentManifest=signPayload({repo:REPO,kind:'bridge-component-release-v1',sequence:req.sequence,previousSequence:54,source:req.commit,testRun:req.testRun,components},key,pub);
 const index=signPayload({repo:REPO,kind:'bridge-complete-bundle-v2',source:req.commit,testRun:req.testRun,
  workerBlob:req.blob,sequence:req.sequence,files:req.files},key,pub);
 return {prefix,source:req.commit,tree:source.tree.sha,sequence:req.sequence,rows:[
  ['worker-release.sig.json',workerSignature],...payloads,['native-control.sig.json',native],['release-bundle.sig.json',index],['component-release.sig.json',componentManifest],
 ].map(([path,object])=>({path,content:JSON.stringify(object,null,2)+'\n'}))};
}
function publish(staged,api){
 const {prefix,source,tree,sequence,rows}=staged;
 const signedTree=api(prefix+'/git/trees','POST',{base_tree:tree,tree:rows.map(row=>({path:row.path,mode:'100644',type:'blob',content:row.content}))});
 assert.match(signedTree.sha,hex);
 const commit=api(prefix+'/git/commits','POST',{message:'Independently signed complete Bridge bundle '+sequence,tree:signedTree.sha,parents:[source]});
 assert.match(commit.sha,hex);
 // Check every byte before publishing the tag. A failed check leaves no installable ref.
 for(const row of rows){
  const saved=api(prefix+'/contents/'+row.path+'?ref='+commit.sha);
  assert.equal(saved.type,'file');assert.equal(saved.path,row.path);assert.equal(saved.encoding,'base64');
  assert.equal(Buffer.from(saved.content,'base64').toString('utf8'),row.content);
 }
 const ref='refs/tags/bridge-bundle-release-'+sequence;
 const result=api(prefix+'/git/refs','POST',{ref,sha:commit.sha});
 assert.equal(result.ref,ref);assert.equal(result.object.sha,commit.sha);
 return commit.sha;
}
function api(endpoint,method='GET',body){
 const args=['api','--method',method,endpoint];
 if(body!==undefined)args.push('--input','-');
 const env={PATH:process.env.PATH,HOME:process.env.HOME,GH_TOKEN:process.env.PRIVATE_RELEASE_TOKEN};
 return JSON.parse(execFileSync('gh',args,{env,input:body===undefined?undefined:JSON.stringify(body),
  encoding:'utf8',timeout:30000,maxBuffer:4000000,stdio:['pipe','pipe','pipe']}));
}
if(require.main===module){try{
 assert.equal(process.env.SIGNING_ENABLED,'true','signing-disabled');
 assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch','manual-dispatch-required');
 assert.equal(process.env.GITHUB_REF,'refs/heads/main','protected-main-required');
 const req=JSON.parse(fs.readFileSync('bundle-release-55-request.json','utf8'));
 const staged=prepare(req,process.env,api);
 console.log('signed release 55: '+publish(staged,api));
}catch{console.error('release-55-signing-blocked');process.exitCode=1;}}
module.exports={prepare,publish,expectedFiles,groups,componentFiles,componentSource,requiredSteps};

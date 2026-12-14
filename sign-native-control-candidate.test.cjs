'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
const {mapping,makeNativeManifest}=require('./sign-native-control-candidate.cjs');
test('native manifest matches startup payload and rejects altered bytes or old sequence',()=>{
 const {privateKey:key,publicKey:pub}=crypto.generateKeyPairSync('ed25519');
 const bytes=Object.fromEntries(Object.values(mapping).map(p=>[p,Buffer.from(p)]));
 const req={commit:'a'.repeat(40),blob:'b'.repeat(40),sequence:50,testRun:42,files:Object.fromEntries(Object.entries(bytes).map(([p,b])=>[p,crypto.createHash('sha256').update(b).digest('hex')]))};
 const m=makeNativeManifest(req,p=>bytes[p],key,pub),{signature,...payload}=m;
 a.equal(m.kind,'bridge-native-control-v1');a.equal(m.workerBlob,req.blob);a.equal(m.source,req.commit);a.equal(m.sequence,50);a.equal(m.testRun,42);
 a.deepEqual(Object.keys(m.files),Object.keys(mapping));
 a.equal(crypto.verify(null,Buffer.from(JSON.stringify(payload)),pub,Buffer.from(signature,'base64')),true);
 a.throws(()=>makeNativeManifest({...req,sequence:49},p=>bytes[p],key,pub));
 a.throws(()=>makeNativeManifest(req,p=>Buffer.from('changed'),key,pub));
});

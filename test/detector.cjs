const {test}=require('node:test'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process')
test('AI detector disabled does not invent a score',async()=>{delete process.env.AI_MODEL_PATH;const d=require('../server/detector.cjs');const r=await d.predict(Buffer.alloc(0));assert.equal(r.available,false);assert.equal(r.aiClassScore,undefined)})
test('invalid configured model fails closed',()=>{const r=spawnSync(process.execPath,['-e',"const d=require('./server/detector.cjs');d.predict(Buffer.alloc(0)).then(x=>{console.log(JSON.stringify(x));console.log(d.status())})"],{cwd:process.cwd(),env:{...process.env,AI_MODEL_PATH:'/tmp/no-civic-model-exists'},encoding:'utf8'});assert.equal(r.status,0);assert.match(r.stdout,/AI_DETECTOR_UNAVAILABLE/);assert.match(r.stdout,/load_failed/)})
test('detector turns on by default when pinned weights exist, flag-only',{skip:!require('fs').existsSync(require('path').join(__dirname,'..','models','ai-image-detection.onnx'))},async()=>{delete process.env.AI_MODEL_PATH;delete process.env.AI_DETECTOR;const sharp=require('sharp'),d=require('../server/detector.cjs');const img=await sharp({create:{width:64,height:64,channels:3,background:'#808080'}}).png().toBuffer();const r=await d.predict(img);assert.equal(r.available,true);assert.equal(r.decision,'human_review');assert.equal(r.calibrated,false);assert.equal(r.accuracyOnCivicPhotos,null);assert.equal(d.status(),'local_experimental_unvalidated')})
test('AI_DETECTOR=off forces not_connected',()=>{const r=spawnSync(process.execPath,['-e',"const d=require('./server/detector.cjs');console.log(d.status())"],{cwd:process.cwd(),env:{...process.env,AI_DETECTOR:'off'},encoding:'utf8'});assert.match(r.stdout,/not_connected/)})

/* Ensemble rule: two of three must agree before anything is flagged for review. */
const {decide,scoreFromLogits}=require('../server/detector.cjs')
const vote=flagged=>({id:'m',aiClassScore:flagged?0.9:0.1,threshold:0.5,flagged})
test('agreement rule needs two flagged models, not one',()=>{
 assert.equal(decide([vote(true),vote(false),vote(false)],2).flagged,false)
 assert.equal(decide([vote(true),vote(true),vote(false)],2).flagged,true)
 assert.equal(decide([vote(true),vote(true),vote(true)],2).flagged,true)
 assert.equal(decide([vote(false),vote(false),vote(false)],2).flagged,false)
 assert.equal(decide([vote(true)],2).flagged,false)
 assert.equal(decide([],2).flagged,false)
})
test('agreement rule reports what it saw',()=>{
 const r=decide([vote(true),vote(true),vote(false)],2)
 assert.deepEqual({agreement:r.agreement,required:r.required,used:r.used},{agreement:2,required:2,used:3})
})
test('logit scoring rejects values it cannot use',()=>{
 assert.throws(()=>scoreFromLogits([1],0))
 assert.throws(()=>scoreFromLogits([1,NaN],0))
 assert.throws(()=>scoreFromLogits([Infinity,-Infinity],1))
 assert.ok(Math.abs(scoreFromLogits([0,0],0)-0.5)<1e-9)
})
test('a flagged image is still only a review flag, never a rejection',{skip:!require('fs').existsSync(require('path').join(__dirname,'..','models','ai-image-detection.onnx'))},async()=>{
 delete process.env.AI_MODEL_PATH;delete process.env.AI_DETECTOR
 const sharp=require('sharp'),d=require('../server/detector.cjs')
 const img=await sharp({create:{width:96,height:96,channels:3,background:'#123456'}}).png().toBuffer()
 const r=await d.predict(img)
 assert.equal(r.available,true)
 assert.equal(r.decision,'human_review')
 assert.equal(typeof r.ensemble.flagged,'boolean')
 assert.ok(['AI_IMAGE_ENSEMBLE_FLAGGED','AI_MODEL_SCORE_UNVALIDATED'].includes(r.reason))
 assert.equal(r.ensemble.required,2)
 assert.ok(r.ensemble.votes.length>=1)
 for(const v of r.ensemble.votes){assert.ok(v.aiClassScore>=0&&v.aiClassScore<=1);assert.equal(typeof v.flagged,'boolean')}
 assert.equal(d.status(),'local_experimental_unvalidated')
})

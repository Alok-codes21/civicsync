// End-to-end: capture metadata and the detector are review aids. Nothing here may change a
// complaint's state, reject a photo, or claim a validated provenance result.
process.env.DEMO_CITIZEN_PASSWORD = process.env.DEMO_CITIZEN_PASSWORD || 'demo123'
process.env.DEMO_MODE='true';process.env.DB_PATH=':memory:';process.env.DEMO_ROUTES='true';process.env.AI_DETECTOR='off'
const {test,after}=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp')
const {app,db,stop}=require('../server/index.cjs'),server=app.listen(0),base='http://127.0.0.1:'+server.address().port,tokens={}
const LAT=28.67,LON=77.45

async function photo(exif,shade='#556677'){
 const pipeline=sharp({create:{width:320,height:240,channels:3,background:shade}}).jpeg()
 return (await (exif?pipeline.withMetadata({exif}):pipeline).toBuffer()).toString('base64')
}
async function call(path,user,body,status=200){
 const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(tokens[user]?{Authorization:'Bearer '+tokens[user]}:{})},body:body?JSON.stringify(body):undefined})
 const d=await r.json();assert.equal(r.status,status,JSON.stringify(d));return d
}
let id
const cp=()=>'/api/complaints/'+id
const row=()=>db.prepare('SELECT status,resolvedTs FROM complaints WHERE id=?').get(id)
after(async()=>{await new Promise(r=>server.close(r));stop()})

test('setup: sign in and file a complaint at a known place',async()=>{
 for(const u of ['alok','verma','reviewer','supervisor'])tokens[u]=(await call('/api/login',null,{username:u,password:'demo123'})).token
 id=(await call('/api/complaints','alok',{title:'Photo checks',description:'Synthetic photo-verification regression',category:'Garbage Collection',ward:'Ward 12 - Gomti Nagar',lat:LAT,lon:LON},201)).acknowledgementNumber
})

test('an edited photo is flagged for review and never rejected',async()=>{
 const before=row()
 const b64=await photo({IFD0:{Software:'Adobe Photoshop 25.0'}})
 const d=await call(cp()+'/evidence','alok',{stage:'before',mime:'image/jpeg',base64:b64},201)
 assert.ok(d.reasons.includes('EXIF_EDITING_SOFTWARE'),JSON.stringify(d.reasons))
 assert.equal(d.trustLevel,'high_risk')
 assert.equal(d.decision,'human_review')
 assert.equal(d.provenanceSignal.validated,false)
 assert.equal(d.provenanceSignal.editingSoftware,'Adobe Photoshop 25.0')
 assert.equal(d.aiSignal.available,false)
 assert.equal(d.aiSignal.reason,'AI_DETECTOR_UNAVAILABLE')
 assert.deepEqual(row(),before)
})

test('an old capture time in metadata is flagged for review',async()=>{
 const b64=await photo({IFD0:{DateTime:'2020:01:01 10:00:00'}},'#665544')
 const d=await call(cp()+'/evidence','alok',{stage:'before',mime:'image/jpeg',base64:b64},201)
 assert.ok(d.reasons.includes('EXIF_CAPTURE_TIME_OLD'),JSON.stringify(d.reasons))
 assert.equal(d.decision,'human_review')
})

test('metadata GPS far from the complaint is flagged with the distance kept',async()=>{
 const b64=await photo({IFD3:{GPSLatitudeRef:'N',GPSLatitude:'26/1 50/1 0/1',GPSLongitudeRef:'E',GPSLongitude:'80/1 55/1 0/1'}},'#445566')
 const d=await call(cp()+'/evidence','alok',{stage:'before',mime:'image/jpeg',base64:b64},201)
 assert.ok(d.reasons.includes('EXIF_GPS_MISMATCH'),JSON.stringify(d.reasons))
 assert.ok(d.provenanceSignal.distanceMetres>1000)
 assert.equal(d.trustLevel,'high_risk')
})

test('a plain photo with no metadata is not treated as suspicious evidence',async()=>{
 const b64=await photo(null,'#334455')
 const d=await call(cp()+'/evidence','alok',{stage:'before',mime:'image/jpeg',base64:b64},201)
 assert.ok(d.reasons.includes('EXIF_METADATA_ABSENT'),JSON.stringify(d.reasons))
 assert.notEqual(d.trustLevel,'high_risk')
})

test('the complaint keeps its state and every signal stays a review reason',async()=>{
 const r=row()
 assert.notEqual(r.status,'Rejected')
 assert.notEqual(r.status,'Resolved')
 assert.equal(r.resolvedTs,null)
 const stored=db.prepare('SELECT reasons,riskReasons,trustLevel,reviewDecision FROM evidence WHERE complaintId=? ORDER BY ts').all(id)
 assert.ok(stored.length>=4)
 for(const e of stored){assert.ok(JSON.parse(e.reasons).length>0);assert.equal(e.reviewDecision,null)}
})

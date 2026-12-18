const {test}=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp')
const exif=require('../server/exif.cjs'),provenance=require('../server/provenance.cjs')

const jpegWithExif=exif=>sharp({create:{width:320,height:240,channels:3,background:'#556677'}})
 .jpeg().withMetadata({exif}).toBuffer()

test('reads editor software, capture time and GPS from a JPEG',async()=>{
 const buf=await jpegWithExif({IFD0:{Make:'TestCam',Model:'X1',Software:'Adobe Photoshop 25.0',DateTime:'2026:12:10 10:00:00'},IFD3:{GPSLatitudeRef:'N',GPSLatitude:'28/1 38/1 0/1',GPSLongitudeRef:'E',GPSLongitude:'77/1 20/1 0/1'}})
 const meta=exif.read(buf)
 assert.equal(meta.present,true)
 assert.equal(meta.make,'TestCam')
 assert.equal(meta.software,'Adobe Photoshop 25.0')
 assert.equal(meta.dateTime,Date.UTC(2026,11,10,10,0,0))
 assert.ok(Math.abs(meta.gps.lat-28.6333)<0.001)
 assert.ok(Math.abs(meta.gps.lon-77.3333)<0.001)
})
test('a photo without metadata is reported as absent, not as suspicious proof',async()=>{
 const buf=await sharp({create:{width:64,height:64,channels:3,background:'#808080'}}).jpeg().toBuffer()
 const meta=exif.read(buf)
 assert.equal(meta.present,false)
 const r=await provenance.inspectOriginal(buf)
 assert.deepEqual(r.signals,['EXIF_METADATA_ABSENT'])
 assert.equal(r.validated,false)
})
test('editing software in metadata raises a review signal only',async()=>{
 const buf=await jpegWithExif({IFD0:{Software:'GIMP 2.10'}})
 const r=await provenance.inspectOriginal(buf)
 assert.ok(r.signals.includes('EXIF_EDITING_SOFTWARE'))
 assert.equal(r.editingSoftware,'GIMP 2.10')
 assert.equal(r.validated,false)
 assert.equal(r.status,'unsupported')
})
test('an old capture time raises a review signal',async()=>{
 const buf=await jpegWithExif({IFD0:{DateTime:'2020:01:01 10:00:00'}})
 const r=await provenance.inspectOriginal(buf,{now:Date.now()})
 assert.ok(r.signals.includes('EXIF_CAPTURE_TIME_OLD'))
})
test('a future capture time raises a review signal',async()=>{
 const buf=await jpegWithExif({IFD0:{DateTime:'2031:01:01 10:00:00'}})
 const r=await provenance.inspectOriginal(buf,{now:Date.now()})
 assert.ok(r.signals.includes('EXIF_CAPTURE_TIME_FUTURE'))
})
test('metadata time far from the declared capture time raises a review signal',async()=>{
 const buf=await jpegWithExif({IFD0:{DateTime:'2026:12:17 10:00:00'}})
 const r=await provenance.inspectOriginal(buf,{now:Date.now(),declaredCapturedTs:Date.UTC(2026,11,1,10,0,0)})
 assert.ok(r.signals.includes('EXIF_CAPTURE_TIME_MISMATCH'))
})
test('GPS in metadata far from the complaint location raises a review signal',async()=>{
 const buf=await jpegWithExif({IFD3:{GPSLatitudeRef:'N',GPSLatitude:'26/1 50/1 0/1',GPSLongitudeRef:'E',GPSLongitude:'80/1 55/1 0/1'}})
 const r=await provenance.inspectOriginal(buf,{complaintLat:28.67,complaintLon:77.45})
 assert.ok(r.signals.includes('EXIF_GPS_MISMATCH'))
 assert.ok(r.distanceMetres>1000)
})
test('GPS in metadata close to the complaint location raises no GPS signal',async()=>{
 const buf=await jpegWithExif({IFD3:{GPSLatitudeRef:'N',GPSLatitude:'28/1 40/1 12/1',GPSLongitudeRef:'E',GPSLongitude:'77/1 27/1 0/1'}})
 const r=await provenance.inspectOriginal(buf,{complaintLat:28.67,complaintLon:77.45})
 assert.ok(!r.signals.includes('EXIF_GPS_MISMATCH'))
 assert.ok(r.distanceMetres<150)
})
test('PNG generation parameters are reported as generator metadata',async()=>{
 const base=await sharp({create:{width:64,height:64,channels:3,background:'#abcdef'}}).png().toBuffer()
 const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type,'latin1'),data]);const crc=Buffer.alloc(4);return Buffer.concat([len,body,crc])}
 const text=Buffer.concat([Buffer.from('parameters\0','latin1'),Buffer.from('a photo, Steps: 30, Sampler: Euler a, CFG scale: 7, Seed: 42','latin1')])
 const inserted=Buffer.concat([base.subarray(0,33),chunk('tEXt',text),base.subarray(33)])
 const r=await provenance.inspectOriginal(inserted)
 assert.ok(r.signals.includes('EXIF_GENERATOR_METADATA'))
 assert.equal(r.generatorMetadata,'parameters')
})
test('malformed and truncated metadata never throws',async()=>{
 const jpeg=await sharp({create:{width:32,height:32,channels:3,background:'#000000'}}).jpeg().toBuffer()
 for(const bytes of [Buffer.alloc(0),Buffer.from([0xff,0xd8,0xff,0xe1,0,8,0x45,0x78,0x69,0x66,0,0]),jpeg.subarray(0,40),Buffer.from('not an image')]){
  const meta=exif.read(bytes);assert.equal(meta.present,false)
  const r=await provenance.inspectOriginal(bytes);assert.equal(r.validated,false);assert.ok(Array.isArray(r.signals))
 }
})
test('EXIF dates parse only real values',()=>{
 assert.equal(exif.parseExifDate('2026:12:10 10:00:00'),Date.UTC(2026,11,10,10,0,0))
 assert.equal(exif.parseExifDate('2026-12-10T10:00:00'),Date.UTC(2026,11,10,10,0,0))
 assert.equal(exif.parseExifDate('not a date'),null)
 assert.equal(exif.parseExifDate('2026:13:40 10:00:00'),null)
 assert.equal(exif.dmsToDegrees([28,38,0]),28.633333333333333)
 assert.equal(exif.dmsToDegrees([28]),null)
})

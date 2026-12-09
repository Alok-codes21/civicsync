// Deployment-only labelling. Does not change the full integrated application.
const fs = require('node:fs');
const file = require('node:path').join(__dirname, '../frontend/dist/index.html');
let html = fs.readFileSync(file, 'utf8');
// Fetch the pinned, checksum-verified local model at build time so the free host can run it (no paid API, no image upload).
let detectorOn = false;
if (process.env.AI_DETECTOR !== 'off') {
  try {
    require('node:child_process').execFileSync(process.execPath, [require('node:path').join(__dirname, 'download-model.cjs')], { stdio: 'inherit' });
    detectorOn = fs.existsSync(require('node:path').join(__dirname, '../models/ai-image-detection.onnx'));
  } catch (e) { console.error('Detector model download failed; detector stays off:', e.message); }
}
if (!html.includes('civic-free-demo-info')) {
  html = html.replace('<title>project</title>', '<title>CivicSync - Demo</title>');
  fs.writeFileSync(file, html);
}

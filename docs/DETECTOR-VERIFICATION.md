# Photo verification: what was run and what it scored

Updated 18 December 2026 on branch `photo-verification-v2`. This records execution and measured
scores, not a claim of accuracy on real civic photos.

## What runs

Two independent checks run on every evidence upload, before any complaint state changes:

1. **Capture metadata** (`server/exif.cjs`, `server/provenance.cjs`) reads the ORIGINAL bytes
   before Sharp re-encodes them: camera make/model, editing software, capture time, GPS, and PNG
   text chunks that carry generation settings. Findings become review reasons
   (`EXIF_EDITING_SOFTWARE`, `EXIF_GENERATOR_SOFTWARE`, `EXIF_GENERATOR_METADATA`,
   `EXIF_CAPTURE_TIME_OLD`, `EXIF_CAPTURE_TIME_FUTURE`, `EXIF_CAPTURE_TIME_MISMATCH`,
   `EXIF_GPS_MISMATCH`). A photo with no metadata gets `EXIF_METADATA_ABSENT`, which is neutral.
2. **Three-model ensemble** (`server/detector.cjs`) scores the re-encoded image locally with
   CapCheck/CIFAKE ViT, SMOGY Swin and MetaProof v3. Each model votes AI when it clears its own
   threshold (0.5, 0.5, 0.91); two or more votes raise `AI_IMAGE_ENSEMBLE_FLAGGED`.

Neither check can accept, reject, close or resolve a complaint. Both only set review priority and
add a reason the reviewer sees. `decision` is always `human_review`.

## Reproduce

1. `npm ci`
2. `npm run setup:detector` downloads the three pinned ONNX files (301 MB total) into ignored
   `models/`, verifying each SHA-256 against `docs/detector-models.json`.
3. `node --test test/detector.cjs test/exif.cjs test/photo-verification.cjs`
4. `node scripts/fetch-eval-set.cjs` builds the labelled set in ignored `eval/images/`.
5. `node scripts/evaluate-ensemble.cjs --limit 48` scores it (resumable, writes `eval/results.json`).

## Measured on 192 labelled images (18 Dec 2026)

| class | label | n | ensemble flag rate | CapCheck | SMOGY | MetaProof |
| --- | --- | --- | --- | --- | --- | --- |
| real_civic | real | 14 | 7.1% flagged | 85.7% flagged | 7.1% | 0% |
| cifake_sd14 | ai | 24 | 100% | 100% | 100% | 0% |
| diffusion_2022_23 | ai | 96 | 84.4% | 94.8% | 86.5% | 25% |
| imagen4_2025 | ai | 26 | 100% | 100% | 92.3% | 73.1% |
| flux2_2026 | ai | 32 | 100% | 100% | 68.8% | 100% |

Overall AI detection 163/178 (91.6%). False positives on real civic photos 1/14 (7.1%) for the
ensemble against 12/14 (85.7%) for CapCheck alone: the agreement rule is what stops a single
trigger-happy model from flagging real potholes and rubbish heaps.

Agreement histogram: 0 votes 3, 1 vote 25, 2 votes 103, 3 votes 61.

## Limits that matter

- 14 real photos is a small sample; 1 false positive there is a wide interval. It is not a
  population false-positive rate.
- The real photos come from Wikimedia Commons, not from phones in Ghaziabad. Framing, compression
  and subject mix differ from the complaint stream.
- FLUX.2 scores 100% here, but that class is one dataset of three FLUX.2 variants. GPT Image 2,
  Nano Banana 2 and Qwen Image have no public labelled set and were not measured.
- Scores are not calibrated probabilities. The image is re-encoded before inference, so EXIF and
  container details cannot influence the model.
- MetaProof and SMOGY weights are non-commercial licences (CC-BY-NC-SA-4.0, CC-BY-NC-4.0). Fine
  for this prototype; they must be replaced before any commercial use.

Sources: `docs/detector-models.json`, `eval/manifest.json`, `eval/results.json`,
https://huggingface.co/onnx-community/ai-image-detection-ONNX,
https://huggingface.co/onnx-community/SMOGY-Ai-images-detector-ONNX,
https://huggingface.co/1anc6/metaproof-detector

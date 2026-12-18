# Photo-verification evaluation set

The detector is judged on labelled public images, never on citizen uploads.

- `manifest.json` records every image: class, label, source, licence, attribution and SHA-256.
- `images/` holds the downloaded files and is git-ignored; `node scripts/fetch-eval-set.cjs`
  rebuilds it. `--local` rebuilds the manifest from files already on disk.
- `results.json` is the last run, one row per image with each model's score and the agreement.
- Run it with `node scripts/evaluate-ensemble.cjs --limit 48` (chunked and resumable).

Composition (192 images, built 18 Dec 2026):

| class | label | n | what it is |
| --- | --- | --- | --- |
| real_civic | real | 14 | Wikimedia Commons photos of potholes, garbage, drains and broken lights |
| cifake_sd14 | ai | 24 | CIFAKE test split, Stable Diffusion 1.4 fakes at 32x32 |
| diffusion_2022_23 | ai | 96 | ELSA_D3: SD 1.4, SD 2.1, SDXL and DeepFloyd IF |
| imagen4_2025 | ai | 26 | Rapidata Imagen 4 Ultra |
| flux2_2026 | ai | 32 | Rapidata FLUX.2 (dev, flex, pro) |

Two sources were dropped during the build: the Rapidata Seedream 3 and Recraft v3 sets serve the
same image bytes for every row, and the comparison slot of each Rapidata set does not record which
generator produced it. Neither is usable as a labelled set, so neither is counted.

2026 closed generators (GPT Image 2, Nano Banana 2, Qwen Image) have no public labelled set. The
newest class here is FLUX.2, and its result says nothing about those.

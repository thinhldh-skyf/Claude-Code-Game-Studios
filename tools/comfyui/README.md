# ComfyUI art pipeline

Batch-generates the Đông Hồ-style scene art for Hình Nhân into `content/assets/`.
The current backgrounds and item icons are the approved artwork from the design
canvas; this tool fills in the remaining scenes (workshop, room, well, yard, gate)
and lets you regenerate any asset.

## Use
1. Start ComfyUI (default on `:8188`) with a checkpoint installed.
2. Run from the repo root:

```bash
COMFYUI_URL=http://127.0.0.1:8188 CKPT=yourModel.safetensors \
    python3 -I tools/comfyui/generate.py
```

Generate only specific assets:

```bash
ONLY=bg/well.jpg,bg/yard.jpg python3 -I tools/comfyui/generate.py
```

Then point the chapter data at the new files (e.g. set a scene's `"bg"` to
`"bg/well.jpg"` in `content/chapters/c1.json`).

## Files
- `prompts.json` — shared `style` + `negative` and one entry per asset (`out`,
  `prompt`, `width`, `height`).
- `generate.py` — stdlib-only ComfyUI client (queues a txt2img graph, polls
  `/history`, downloads via `/view`). No Python dependencies.

## Notes
- For the signature look, train or load a Đông Hồ LoRA and add it to the graph in
  `generate.py` (insert a `LoraLoader` node between `CheckpointLoaderSimple` and
  the samplers). The prompt `style` string already encodes the palette and motifs.
- Item icons want transparent PNGs; generate on a flat background and matte, or
  use an SDXL model with a `RemBG` node.

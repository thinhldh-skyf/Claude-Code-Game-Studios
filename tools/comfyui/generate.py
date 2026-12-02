#!/usr/bin/env python3
"""Batch-generate Hình Nhân art with a running ComfyUI server (stdlib only).

Reads tools/comfyui/prompts.json and queues one txt2img job per item, then writes
the result under content/assets/<out>. Nothing here runs unless you point it at a
live ComfyUI. Run with -I so a planted module in the cwd cannot hijack imports:

    COMFYUI_URL=http://127.0.0.1:8188 CKPT=yourModel.safetensors \
        python3 -I tools/comfyui/generate.py

Env:
    COMFYUI_URL   ComfyUI base URL            (default http://127.0.0.1:8188)
    CKPT          checkpoint filename ComfyUI knows (default sd_xl_base_1.0.safetensors)
    STEPS, CFG, SEED  sampler params          (defaults 28, 6.5, random)
    ONLY          comma list of 'out' paths to generate (default: all)
"""
import json
import os
import pathlib
import random
import sys
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
ASSETS = ROOT / "content" / "assets"
PROMPTS = pathlib.Path(__file__).with_name("prompts.json")

BASE = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188").rstrip("/")
CKPT = os.environ.get("CKPT", "sd_xl_base_1.0.safetensors")
STEPS = int(os.environ.get("STEPS", "28"))
CFG = float(os.environ.get("CFG", "6.5"))


def _post(path, payload):
    req = urllib.request.Request(
        BASE + path, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def _get(path):
    with urllib.request.urlopen(BASE + path, timeout=30) as r:
        return r.read()


def graph(prompt, negative, w, h, seed):
    """Minimal ComfyUI API-format txt2img graph."""
    return {
        "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": CKPT}},
        "5": {"class_type": "EmptyLatentImage", "inputs": {"width": w, "height": h, "batch_size": 1}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["4", 1]}},
        "7": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["4", 1]}},
        "3": {"class_type": "KSampler", "inputs": {
            "seed": seed, "steps": STEPS, "cfg": CFG, "sampler_name": "dpmpp_2m",
            "scheduler": "karras", "denoise": 1.0,
            "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0]}},
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}},
        "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "hinhnhan", "images": ["8", 0]}},
    }


def generate(item, style, negative, only):
    out = item["out"]
    if only and out not in only:
        return
    seed = int(os.environ.get("SEED", random.randint(0, 2**31)))
    g = graph(f"{style}, {item['prompt']}", negative, item.get("width", 1280), item.get("height", 720), seed)
    pid = _post("/prompt", {"prompt": g})["prompt_id"]
    print(f"queued {out} (prompt_id={pid}) …", flush=True)
    for _ in range(600):  # up to ~10 min
        hist = json.loads(_get(f"/history/{pid}") or b"{}")
        if pid in hist:
            imgs = [img for n in hist[pid]["outputs"].values() for img in n.get("images", [])]
            if imgs:
                img = imgs[0]
                data = _get(f"/view?filename={img['filename']}&subfolder={img.get('subfolder','')}&type={img['type']}")
                dest = ASSETS / out
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(data)
                print(f"  -> wrote {dest.relative_to(ROOT)} ({len(data)} bytes)")
                return
        time.sleep(1)
    print(f"  !! timed out waiting for {out}", file=sys.stderr)


def main():
    cfg = json.loads(PROMPTS.read_text())
    only = set(filter(None, os.environ.get("ONLY", "").split(",")))
    try:
        _get("/system_stats")
    except Exception as e:  # noqa: BLE001
        print(f"ComfyUI not reachable at {BASE}: {e}\nStart ComfyUI, then re-run.", file=sys.stderr)
        sys.exit(1)
    for item in cfg["items"]:
        generate(item, cfg["style"], cfg["negative"], only)


if __name__ == "__main__":
    main()

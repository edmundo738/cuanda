#!/usr/bin/env python3
"""
Downloads genuine CC0 Poly Haven 3D models (1K) and AmbientCG PBR textures (1K-JPG)
from the zuujis-cc0 GitHub mirror and packs each Poly Haven glTF+bin+diff texture
into a self-contained .glb file ready for Cúanda Engine's WebGL2 GLB loader!
"""
import json, os, struct, urllib.request, urllib.error

OUT_TEX = "assets/house_pack/textures"
OUT_MOD = "assets/house_pack/models"
os.makedirs(OUT_TEX, exist_ok=True)
os.makedirs(OUT_MOD, exist_ok=True)

HEADERS_JSON = {"User-Agent": "cuanda-engine-asset-fetcher", "Accept": "application/vnd.github+json"}
HEADERS_RAW  = {"User-Agent": "cuanda-engine-asset-fetcher", "Accept": "application/vnd.github.raw"}

def gh_json(url):
    req = urllib.request.Request(url, headers=HEADERS_JSON)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))

def gh_raw(url):
    req = urllib.request.Request(url, headers=HEADERS_RAW)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()

# ---------------------------------------------------------------------------
# 1. AmbientCG 1K-JPG PBR Diffuse Textures (CC0)
# ---------------------------------------------------------------------------
AMBIENTCG_TEXTURES = [
    ("noir_cobble_diff.jpg",   "zuujis-cc0/ambientcg-materials-paving-stones",   "PavingStones005/1K-JPG"),
    ("noir_zinc_diff.jpg",     "zuujis-cc0/ambientcg-materials-corrugated-steel","CorrugatedSteel005/1K-JPG"),
    ("noir_brick_diff.jpg",    "zuujis-cc0/ambientcg-materials-bricks",          "Bricks005/1K-JPG"),
    ("noir_concrete_diff.jpg", "zuujis-cc0/ambientcg-materials-concrete",        "Concrete005/1K-JPG"),
    ("noir_rust_diff.jpg",     "zuujis-cc0/ambientcg-materials-rust",            "Rust004/1K-JPG"),
]

print("=== 1. Fetching AmbientCG 1K PBR Textures (CC0) ===")
for out_name, repo, folder in AMBIENTCG_TEXTURES:
    out_path = os.path.join(OUT_TEX, out_name)
    items = gh_json(f"https://api.github.com/repos/{repo}/contents/{folder}")
    color_item = next((x for x in items if "Color.jpg" in x["name"] or "Color.png" in x["name"]), None)
    if not color_item:
        print(f"  ⚠️  No Color map found in {repo}/{folder}")
        continue
    data = gh_raw(color_item["url"])
    with open(out_path, "wb") as f:
        f.write(data)
    print(f"  ✅ {out_path} <- {repo}/{folder}/{color_item['name']} ({len(data)//1024} KB)")

# ---------------------------------------------------------------------------
# 2. Poly Haven 1K 3D Models (CC0) -> Self-Contained GLB with Embedded Diffuse JPG
# ---------------------------------------------------------------------------
POLYHAVEN_MODELS = [
    ("noir_street_lamp.glb",   "zuujis-cc0/polyhaven-models-lighting",                       "street_lamp_01"),
    ("noir_wall_lamp.glb",     "zuujis-cc0/polyhaven-models-lighting",                       "industrial_wall_lamp"),
    ("noir_trash_can.glb",     "zuujis-cc0/polyhaven-models-containers-and-storage",         "metal_trash_can"),
    ("noir_trashbag.glb",      "zuujis-cc0/polyhaven-models-containers-and-storage",         "trashbag"),
    ("noir_barrel.glb",        "zuujis-cc0/polyhaven-models-containers-and-storage",         "Barrel_01"),
    ("noir_wooden_crate.glb",  "zuujis-cc0/polyhaven-models-containers-and-storage",         "wooden_crate_01"),
    ("noir_aircon.glb",        "zuujis-cc0/polyhaven-models-industrial-and-infrastructure",  "exterior_aircon_unit"),
    ("noir_manhole.glb",       "zuujis-cc0/polyhaven-models-industrial-and-infrastructure",  "water_manhole_cover"),
    ("noir_rollershutter.glb", "zuujis-cc0/polyhaven-models-architecture",                   "rollershutter_door"),
]

def pack_glb(gltf, bin_chunks):
    # Pad BIN buffer to 4 bytes
    bin_blob = bytearray()
    for ch in bin_chunks:
        bin_blob.extend(ch)
        while len(bin_blob) % 4 != 0:
            bin_blob.append(0)
    gltf["buffers"] = [{"byteLength": len(bin_blob)}]
    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)
    header = struct.pack("<4sII", b"glTF", 2, total_len)
    jchunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    bchunk = struct.pack("<II", len(bin_blob),   0x004E4942) + bytes(bin_blob)
    return header + jchunk + bchunk

print("\n=== 2. Fetching & Packing Poly Haven 1K 3D Models (CC0 -> GLB) ===")
for out_name, repo, model_dir in POLYHAVEN_MODELS:
    out_path = os.path.join(OUT_MOD, out_name)
    root_items = gh_json(f"https://api.github.com/repos/{repo}/contents/{model_dir}/1k")
    gltf_item = next((x for x in root_items if x["name"].endswith(".gltf")), None)
    bin_item  = next((x for x in root_items if x["name"].endswith(".bin")),  None)
    if not gltf_item or not bin_item:
        print(f"  ⚠️  Missing gltf/bin for {model_dir}")
        continue

    gltf = json.loads(gh_raw(gltf_item["url"]).decode("utf-8"))
    bin_data = gh_raw(bin_item["url"])
    while len(bin_data) % 4 != 0:
        bin_data += b"\x00"

    chunks = [bin_data]
    cur_offset = len(bin_data)

    # Fetch textures folder so we can embed ONLY the diffuse/albedo map(s) referenced by baseColorTexture
    tex_items = gh_json(f"https://api.github.com/repos/{repo}/contents/{model_dir}/1k/textures")
    tex_by_name = {x["name"]: x for x in tex_items}

    # Find image indices used as baseColorTexture
    used_img_indices = set()
    tex_list = gltf.get("textures", [])
    for mat in gltf.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        if "baseColorTexture" in pbr:
            tidx = pbr["baseColorTexture"]["index"]
            if tidx < len(tex_list) and "source" in tex_list[tidx]:
                used_img_indices.add(tex_list[tidx]["source"])
        # Strip non-diffuse textures (normal/arm/orm) to keep GLBs fast & lightweight for WebGL2
        pbr.pop("metallicRoughnessTexture", None)
        mat.pop("normalTexture", None)
        mat.pop("occlusionTexture", None)

    images = gltf.get("images", [])
    bvs = gltf.setdefault("bufferViews", [])
    for idx, img in enumerate(images):
        uri = img.get("uri", "")
        fname = os.path.basename(uri)
        if idx in used_img_indices and fname in tex_by_name:
            img_bytes = gh_raw(tex_by_name[fname]["url"])
            bv_idx = len(bvs)
            bvs.append({
                "buffer": 0,
                "byteOffset": cur_offset,
                "byteLength": len(img_bytes),
            })
            chunks.append(img_bytes)
            cur_offset += len(img_bytes)
            if cur_offset % 4 != 0:
                pad = 4 - (cur_offset % 4)
                chunks.append(b"\x00" * pad)
                cur_offset += pad
            img.pop("uri", None)
            img["bufferView"] = bv_idx
            img["mimeType"] = "image/png" if fname.lower().endswith(".png") else "image/jpeg"
        else:
            # Unused extra map (roughness/normal) — point cleanly to a 1x1 dummy or remove uri
            img.pop("uri", None)

    # Filter out orphan textures/images cleanly by rewriting indices if needed
    # Keep images array stable: any stripped image gets a tiny 1x1 gray PNG embedded? Better: remove references cleanly.
    valid_imgs = [i for i, img in enumerate(images) if "bufferView" in img]
    if len(valid_imgs) < len(images):
        old_to_new_img = {old: new for new, old in enumerate(valid_imgs)}
        gltf["images"] = [images[i] for i in valid_imgs]
        new_texs = []
        old_to_new_tex = {}
        for ti, tx in enumerate(tex_list):
            src = tx.get("source")
            if src in old_to_new_img:
                old_to_new_tex[ti] = len(new_texs)
                tx["source"] = old_to_new_img[src]
                new_texs.append(tx)
        gltf["textures"] = new_texs
        for mat in gltf.get("materials", []):
            pbr = mat.get("pbrMetallicRoughness", {})
            if "baseColorTexture" in pbr:
                oi = pbr["baseColorTexture"]["index"]
                if oi in old_to_new_tex:
                    pbr["baseColorTexture"]["index"] = old_to_new_tex[oi]
                else:
                    pbr.pop("baseColorTexture", None)

    glb_bytes = pack_glb(gltf, chunks)
    with open(out_path, "wb") as f:
        f.write(glb_bytes)
    print(f"  ✅ {out_path} ({len(glb_bytes)//1024} KB, embedded {len(gltf.get('images',[]))} diff tex)")

print("\n🎉 All CC0 Noir Pack assets downloaded & packed cleanly!")

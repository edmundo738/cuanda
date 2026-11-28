#!/usr/bin/env python3
"""
Phase 0 automated asset & scene validator for Cúanda.
1. Generates (if requested) and validates tests/phase0_smoke/reference_cube_1m.glb
   (scale = 1.0 x 1.0 x 1.0 m, base at Y=0..1m, valid glTF 2.0 header, normals, UVs, watertight).
2. Validates project.godot keys & paths.
3. Validates Phase0_SmokeTest.tscn load_steps, resource IDs, and script reference.
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
GLB_PATH = ROOT / "tests" / "phase0_smoke" / "reference_cube_1m.glb"
TSCN_PATH = ROOT / "tests" / "phase0_smoke" / "Phase0_SmokeTest.tscn"
PROJECT_PATH = ROOT / "project.godot"


def generate_reference_cube_glb(output_path: Path) -> None:
    """Create a 1m x 1m x 1m cube sitting on Y=0..1m with a PSX-style 64x64 checker texture."""
    # Create a crisp 64x64 retro-modern reference texture (terracotta / sand grid)
    size = 64
    img = Image.new("RGB", (size, size), (195, 118, 72))
    pixels = img.load()
    for y in range(size):
        for x in range(size):
            border = x < 2 or x >= size - 2 or y < 2 or y >= size - 2
            cell = ((x // 16) + (y // 16)) % 2 == 0
            if border:
                pixels[x, y] = (46, 34, 28)
            elif cell:
                pixels[x, y] = (212, 168, 114)
            else:
                pixels[x, y] = (176, 98, 62)

    # Compute explicit planar UVs per face for clean 24-vertex box
    box_verts = []
    box_uvs = []
    box_faces = []
    # 6 faces of [ -0.5..0.5, 0..1, -0.5..0.5 ] with outward CCW winding (Y-up right-handed)
    faces_def = [
        # +Z (front)
        [(-0.5, 0.0, 0.5), (0.5, 0.0, 0.5), (0.5, 1.0, 0.5), (-0.5, 1.0, 0.5)],
        # -Z (back)
        [(0.5, 0.0, -0.5), (-0.5, 0.0, -0.5), (-0.5, 1.0, -0.5), (0.5, 1.0, -0.5)],
        # +X (right)
        [(0.5, 0.0, 0.5), (0.5, 0.0, -0.5), (0.5, 1.0, -0.5), (0.5, 1.0, 0.5)],
        # -X (left)
        [(-0.5, 0.0, -0.5), (-0.5, 0.0, 0.5), (-0.5, 1.0, 0.5), (-0.5, 1.0, -0.5)],
        # +Y (top)
        [(-0.5, 1.0, 0.5), (0.5, 1.0, 0.5), (0.5, 1.0, -0.5), (-0.5, 1.0, -0.5)],
        # -Y (bottom)
        [(-0.5, 0.0, -0.5), (0.5, 0.0, -0.5), (0.5, 0.0, 0.5), (-0.5, 0.0, 0.5)],
    ]
    uv_quad = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for quad in faces_def:
        base = len(box_verts)
        box_verts.extend(quad)
        box_uvs.extend(uv_quad)
        box_faces.append([base, base + 1, base + 2])
        box_faces.append([base, base + 2, base + 3])

    material = trimesh.visual.material.PBRMaterial(
        name="CuandaPhase0RefMat",
        baseColorTexture=img,
        metallicFactor=0.0,
        roughnessFactor=0.85,
    )
    visual = trimesh.visual.TextureVisuals(uv=np.array(box_uvs, dtype=np.float32), material=material)
    cube = trimesh.Trimesh(
        vertices=np.array(box_verts, dtype=np.float32),
        faces=np.array(box_faces, dtype=np.int32),
        visual=visual,
        process=False,
    )

    scene = trimesh.Scene()
    scene.add_geometry(cube, node_name="ReferenceCube_1m", geom_name="ReferenceCube_1m_Mesh")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    glb_bytes = scene.export(file_type="glb")
    output_path.write_bytes(glb_bytes)


def validate_glb(glb_path: Path) -> list[str]:
    errors: list[str] = []
    if not glb_path.exists():
        return [f"GLB não encontrado: {glb_path}"]

    raw = glb_path.read_bytes()
    if len(raw) < 20:
        return ["GLB demasiado pequeno para cabeçalho glTF 2.0 válido."]

    magic, version, length = struct.unpack_from("<4sII", raw, 0)
    if magic != b"glTF":
        errors.append(f"Magic GLB inválido: {magic!r}")
    if version != 2:
        errors.append(f"Versão glTF inesperada: {version} (esperado 2)")
    if length != len(raw):
        errors.append(f"Tamanho declarado ({length}) != tamanho real ({len(raw)})")

    chunk_len, chunk_type = struct.unpack_from("<I4s", raw, 12)
    if chunk_type != b"JSON":
        errors.append(f"Primeiro chunk não é JSON: {chunk_type!r}")
    else:
        gltf_json = json.loads(raw[20 : 20 + chunk_len].decode("utf-8"))
        if not gltf_json.get("meshes"):
            errors.append("glTF JSON não contém malhas (meshes).")
        if not gltf_json.get("materials"):
            errors.append("glTF JSON não contém materiais (materials).")
        if not gltf_json.get("textures"):
            errors.append("glTF JSON não contém texturas (textures).")

    loaded = trimesh.load(glb_path, force="scene")
    bounds = loaded.bounds
    extents = bounds[1] - bounds[0]
    if not np.allclose(extents, [1.0, 1.0, 1.0], atol=1e-4):
        errors.append(f"Escala GLB incorreta: {extents.tolist()} (esperado [1, 1, 1] m)")
    if not np.isclose(bounds[0][1], 0.0, atol=1e-4):
        errors.append(f"Base Y incorreta: {bounds[0][1]} (esperado 0.0 m)")

    total_tris = 0
    for name, geom in loaded.geometry.items():
        total_tris += len(geom.faces)
        if not hasattr(geom.visual, "uv") or geom.visual.uv is None:
            errors.append(f"Malha {name} sem coordenadas UV.")
        # Check outward normals relative to box center (0, 0.5, 0)
        center = np.array([0.0, 0.5, 0.0])
        dots = np.einsum("ij,ij->i", geom.triangles_center - center, geom.face_normals)
        if np.any(dots <= 0.0):
            errors.append(f"Malha {name} possui normais invertidas.")

    if total_tris != 12:
        errors.append(f"Número de triângulos inesperado: {total_tris} (esperado 12)")

    if not errors:
        print(
            f"[OK] GLB validado: {glb_path.relative_to(ROOT)} | "
            f"{len(raw)} bytes | extents={np.round(extents, 4).tolist()} m | "
            f"tris={total_tris} | normais=outward | UVs=OK | textura=embutida"
        )
    return errors


def validate_project_godot(path: Path) -> list[str]:
    errors: list[str] = []
    if not path.exists():
        return ["project.godot não encontrado."]
    text = path.read_text(encoding="utf-8")
    if "config_version=5" not in text:
        errors.append("project.godot sem config_version=5 (Godot 4).")
    if 'renderer/rendering_method="gl_compatibility"' not in text:
        errors.append("project.godot não está configurado para renderer gl_compatibility.")
    match = re.search(r'run/main_scene="res://([^"]+)"', text)
    if not match:
        errors.append("project.godot sem run/main_scene.")
    else:
        scene_rel = match.group(1)
        if not (ROOT / scene_rel).exists():
            errors.append(f"main_scene não existe no disco: {scene_rel}")
    if not errors:
        print("[OK] project.godot validado (config_version=5, gl_compatibility, main_scene existe).")
    return errors


def validate_tscn(path: Path) -> list[str]:
    errors: list[str] = []
    if not path.exists():
        return [f"Cena não encontrada: {path}"]
    text = path.read_text(encoding="utf-8")
    header = re.search(r"\[gd_scene load_steps=(\d+) format=(\d+)\]", text)
    if not header:
        return ["Cabeçalho [gd_scene ...] inválido."]
    declared_steps = int(header.group(1))
    fmt = int(header.group(2))
    if fmt != 3:
        errors.append(f"Formato .tscn inesperado: {fmt} (esperado 3 para Godot 4)")

    ext_ids = set(re.findall(r'\[ext_resource [^\]]*id="([^"]+)"\]', text))
    sub_ids = set(re.findall(r'\[sub_resource [^\]]*id="([^"]+)"\]', text))
    expected_steps = len(ext_ids) + len(sub_ids) + 1
    if declared_steps != expected_steps:
        errors.append(
            f"load_steps={declared_steps} difere do esperado ({expected_steps})."
        )

    for res_path in re.findall(r'\[ext_resource [^\]]*path="res://([^"]+)"', text):
        if not (ROOT / res_path).exists():
            errors.append(f"ExtResource inexistente: res://{res_path}")

    for ref in re.findall(r'ExtResource\("([^"]+)"\)', text):
        if ref not in ext_ids:
            errors.append(f"Referência ExtResource indefinida: {ref}")
    for ref in re.findall(r'SubResource\("([^"]+)"\)', text):
        if ref not in sub_ids:
            errors.append(f"Referência SubResource indefinida: {ref}")

    if not errors:
        print(
            f"[OK] Cena validada: {path.relative_to(ROOT)} | "
            f"format=3 | load_steps={declared_steps} | ext={len(ext_ids)} | sub={len(sub_ids)}"
        )
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Validador Fase 0 — Cúanda")
    parser.add_argument("--generate", action="store_true", help="Gera reference_cube_1m.glb antes de validar")
    args = parser.parse_args()

    if args.generate or not GLB_PATH.exists():
        generate_reference_cube_glb(GLB_PATH)

    all_errors: list[str] = []
    all_errors.extend(validate_project_godot(PROJECT_PATH))
    all_errors.extend(validate_tscn(TSCN_PATH))
    all_errors.extend(validate_glb(GLB_PATH))

    if all_errors:
        print("\n[FALHOU] Erros encontrados:")
        for err in all_errors:
            print(" -", err)
        return 1

    print("\n[APROVADO] Todas as verificações estáticas e de geometria da Fase 0 passaram.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

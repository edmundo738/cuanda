#pragma once

#include "cuanda/math.hpp"
#include <cstdint>
#include <string>
#include <vector>

namespace cuanda {

struct Vertex {
    Vec3 position;
    Vec3 normal;
    Vec2 uv;
};

struct PbrMaterialData {
    std::string name;
    Vec3 base_color{1.0f, 1.0f, 1.0f};
    float metallic = 0.0f;
    float roughness = 0.85f;
    bool double_sided = false;
    bool alpha_mask = false;
    float alpha_cutoff = 0.5f;

    // Embedded or external baseColor / emissive texture payload (raw PNG/JPEG bytes)
    std::vector<uint8_t> base_color_tex;
    std::string base_color_mime;
    std::vector<uint8_t> emissive_tex;
    std::string emissive_mime;

    bool has_base_color_tex() const { return !base_color_tex.empty(); }
    bool has_emissive_tex() const { return !emissive_tex.empty(); }
};

struct MeshData {
    std::string name;
    std::vector<Vertex> vertices;
    std::vector<uint32_t> indices;
    Vec3 base_color{0.8f, 0.45f, 0.25f};
    PbrMaterialData material;
    AABB bounds;
    bool valid = false;
};

// Native glTF 2.0 binary (.glb) loader written in zero-dependency C++20.
// Supports POSITION, NORMAL, TEXCOORD_0, indices, PBR metallic-roughness factors,
// alphaMode/doubleSided, embedded bufferView PNG/JPEG textures, and external URI fallback.
class GlbLoader {
public:
    static bool load(const std::string& path, MeshData& out_mesh, std::string& out_error);
};

} // namespace cuanda

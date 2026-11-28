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

struct MeshData {
    std::string name;
    std::vector<Vertex> vertices;
    std::vector<uint32_t> indices;
    Vec3 base_color{0.8f, 0.45f, 0.25f};
    AABB bounds;
    bool valid = false;
};

// Native glTF 2.0 binary (.glb) loader written in zero-dependency C++20.
// Supports POSITION (VEC3/FLOAT), NORMAL (VEC3/FLOAT), TEXCOORD_0 (VEC2/FLOAT),
// and indices (UNSIGNED_SHORT / UNSIGNED_INT / UNSIGNED_BYTE).
class GlbLoader {
public:
    static bool load(const std::string& path, MeshData& out_mesh, std::string& out_error);
};

} // namespace cuanda

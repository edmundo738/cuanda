#include "cuanda/cuanda_ffi.h"
#include "cuanda/glb_loader.hpp"

#include <algorithm>
#include <cmath>
#include <string>

extern "C" {

uint32_t cuanda_core_abi_version(void) {
    return 1u;
}

int32_t cuanda_core_validate_glb(
    const char* path,
    uint32_t* out_vertices,
    uint32_t* out_triangles
) {
    if (!path) return -1;
    cuanda::MeshData mesh;
    std::string err;
    if (!cuanda::GlbLoader::load(path, mesh, err)) {
        return -2;
    }
    if (out_vertices) *out_vertices = static_cast<uint32_t>(mesh.vertices.size());
    if (out_triangles) *out_triangles = static_cast<uint32_t>(mesh.indices.size() / 3);
    return 0;
}

CuandaSectorCoord cuanda_core_world_to_sector(float world_x, float world_z) {
    // 60 km² reference grid: 10 km (X: -5000..+5000m) x 6 km (Z: -3000..+3000m), 1 km² sectors
    int32_t sx = static_cast<int32_t>(std::floor((world_x + 5000.0f) / 1000.0f));
    int32_t sz = static_cast<int32_t>(std::floor((world_z + 3000.0f) / 1000.0f));
    uint8_t inside = (sx >= 0 && sx < 10 && sz >= 0 && sz < 6) ? 1u : 0u;
    return CuandaSectorCoord{sx, sz, inside};
}

#ifndef CUANDA_WITH_RUST
// Fallback implementations matching the exact Rust crate semantics when rustc is absent.
// When linked with libcuanda_gameplay.a (-DCUANDA_WITH_RUST), the Rust implementations take over.

CuandaGameplayState cuanda_rust_gameplay_init(void) {
    CuandaGameplayState st{};
    st.kwanza_balance = 25000;
    st.wanted_level = 0;
    st.reputation = 0;
    st.needs = CuandaNeeds{100.0f, 88.0f, 92.0f, 100.0f, 100.0f};
    return st;
}

void cuanda_rust_gameplay_tick(CuandaGameplayState* state, float dt_seconds, uint8_t is_sprinting) {
    if (!state || dt_seconds <= 0.0f) return;
    float drain = is_sprinting ? 1.8f : 0.08f;
    state->needs.energy    = std::max(0.0f, state->needs.energy    - drain * dt_seconds);
    state->needs.hunger    = std::max(0.0f, state->needs.hunger    - 0.03f * dt_seconds);
    state->needs.hydration = std::max(0.0f, state->needs.hydration - 0.05f * dt_seconds);
    if (!is_sprinting) {
        state->needs.energy = std::min(100.0f, state->needs.energy + 0.65f * dt_seconds);
    }
}

int32_t cuanda_rust_apply_transaction(CuandaGameplayState* state, int64_t delta_kwanza) {
    if (!state) return -1;
    if (delta_kwanza < 0 && state->kwanza_balance + delta_kwanza < 0) {
        return -2; // Saldo insuficiente
    }
    state->kwanza_balance += delta_kwanza;
    return 0;
}

CuandaSectorCoord cuanda_rust_world_to_sector(float world_x, float world_z) {
    return cuanda_core_world_to_sector(world_x, world_z);
}
#endif

} // extern "C"

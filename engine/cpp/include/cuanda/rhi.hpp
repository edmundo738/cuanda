#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/math.hpp"
#include "cuanda/npc.hpp"

#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace cuanda {

// ---------------------------------------------------------------------------
// Platform-Independent Rendering Abstraction (RHI)
// C++20 Simulation Core -> IRenderBackend -> { Software, Vulkan, DX12, WebGL2Bridge }
// Native PC (Windows/Linux via Vulkan / DX12) is the primary long-term target;
// Software rasterizer provides headless CI/audit verification;
// WebGL2 viewer serves as a secondary live-preview & web export backend.
// ---------------------------------------------------------------------------

enum class RenderBackendKind : uint8_t {
    Software = 0,
    Vulkan = 1,
    DirectX12 = 2,
    WebGL2Bridge = 3
};

inline const char* render_backend_name(RenderBackendKind k) {
    switch (k) {
        case RenderBackendKind::Software:     return "SoftwareCPU";
        case RenderBackendKind::Vulkan:       return "Vulkan1.3";
        case RenderBackendKind::DirectX12:    return "DirectX12";
        case RenderBackendKind::WebGL2Bridge: return "WebGL2Bridge";
    }
    return "Unknown";
}

// Visual Style Layer (Presentation Layer — independent of graphics backend!)
enum class VisualStylePreset : uint8_t {
    ModernPbr = 0,
    PsxRetro = 1,
    StylizedAngola = 2
};

inline const char* visual_style_name(VisualStylePreset p) {
    switch (p) {
        case VisualStylePreset::ModernPbr:      return "ModernPBR";
        case VisualStylePreset::PsxRetro:       return "PSXRetro";
        case VisualStylePreset::StylizedAngola: return "StylizedAngola";
    }
    return "ModernPBR";
}

struct VisualStyleConfig {
    VisualStylePreset preset = VisualStylePreset::ModernPbr;
    float vertex_snap_grid = 0.0f;   // 0 = smooth, >0 (e.g. 160.0) = PSX vertex quantization
    float dither_strength = 0.0f;    // 0..1 ordered Bayer dithering
    float color_precision = 255.0f;  // 255 = 8-bit full, 31 = PSX 5-bit color feel
    float warmth_boost = 1.0f;       // Luanda equatorial warm sunlight bias
    float fog_density = 0.008f;
    float exposure = 1.0f;

    static VisualStyleConfig from_preset(VisualStylePreset p) {
        VisualStyleConfig cfg;
        cfg.preset = p;
        switch (p) {
            case VisualStylePreset::ModernPbr:
                cfg.vertex_snap_grid = 0.0f;
                cfg.dither_strength = 0.0f;
                cfg.color_precision = 255.0f;
                cfg.warmth_boost = 1.04f;
                cfg.fog_density = 0.006f;
                cfg.exposure = 1.0f;
                break;
            case VisualStylePreset::PsxRetro:
                cfg.vertex_snap_grid = 180.0f;
                cfg.dither_strength = 0.65f;
                cfg.color_precision = 31.0f;
                cfg.warmth_boost = 1.08f;
                cfg.fog_density = 0.015f;
                cfg.exposure = 0.96f;
                break;
            case VisualStylePreset::StylizedAngola:
                cfg.vertex_snap_grid = 0.0f;
                cfg.dither_strength = 0.12f;
                cfg.color_precision = 255.0f;
                cfg.warmth_boost = 1.14f;
                cfg.fog_density = 0.009f;
                cfg.exposure = 1.05f;
                break;
        }
        return cfg;
    }
};

struct FrustumPlane {
    Vec3 normal{0.0f, 1.0f, 0.0f};
    float d = 0.0f; // plane eq: dot(normal, p) + d >= 0 is inside
};

struct Frustum {
    std::array<FrustumPlane, 6> planes{}; // left, right, bottom, top, near, far

    // Conservative AABB frustum test: returns false only if AABB is completely outside a plane
    bool intersects_aabb(const AABB& box) const {
        for (const auto& pl : planes) {
            Vec3 p_vertex{
                pl.normal.x >= 0.0f ? box.max.x : box.min.x,
                pl.normal.y >= 0.0f ? box.max.y : box.min.y,
                pl.normal.z >= 0.0f ? box.max.z : box.min.z
            };
            if (dot(pl.normal, p_vertex) + pl.d < 0.0f) return false;
        }
        return true;
    }
};

struct RenderCamera {
    Vec3 position{0.0f, 1.7f, 5.0f};
    Vec3 target{0.0f, 1.0f, 0.0f};
    Vec3 up{0.0f, 1.0f, 0.0f};
    float fov_y_deg = 58.0f;
    float near_plane = 0.1f;
    float far_plane = 180.0f;
    float aspect = 16.0f / 9.0f;

    Frustum extract_frustum() const {
        Frustum fr{};
        Vec3 fwd = (target - position).normalized();
        Vec3 right = cross(fwd, up).normalized();
        Vec3 cam_up = cross(right, fwd).normalized();

        const float half_v = std::tan(fov_y_deg * 0.5f * kPi / 180.0f);
        const float half_h = half_v * aspect;

        auto make_plane = [](const Vec3& point, const Vec3& n) {
            Vec3 nn = n.normalized();
            return FrustumPlane{nn, -dot(nn, point)};
        };

        // Near & Far
        fr.planes[4] = make_plane(position + fwd * near_plane, fwd);
        fr.planes[5] = make_plane(position + fwd * far_plane, fwd * -1.0f);

        // Left, Right, Bottom, Top (normals pointing inward)
        Vec3 right_edge = (fwd + right * half_h).normalized();
        Vec3 left_edge  = (fwd - right * half_h).normalized();
        Vec3 top_edge   = (fwd + cam_up * half_v).normalized();
        Vec3 bot_edge   = (fwd - cam_up * half_v).normalized();

        fr.planes[0] = make_plane(position, cross(left_edge, cam_up));      // Left
        fr.planes[1] = make_plane(position, cross(cam_up, right_edge));     // Right
        fr.planes[2] = make_plane(position, cross(right, bot_edge));        // Bottom
        fr.planes[3] = make_plane(position, cross(top_edge, right));        // Top
        return fr;
    }
};

struct AtmosphereSettings {
    Vec3 sun_dir{0.58f, 0.72f, 0.38f};
    Vec3 sun_color{1.0f, 0.94f, 0.84f};
    float sun_intensity = 1.15f;
    Vec3 sky_zenith{0.22f, 0.48f, 0.82f};
    Vec3 sky_horizon{0.82f, 0.88f, 0.95f};
    Vec3 ground_bounce{0.34f, 0.24f, 0.18f};
    Vec3 fog_color{0.78f, 0.83f, 0.90f};
    float fog_start = 24.0f;
    float fog_end = 110.0f;
};

struct WindowConfig {
    std::string title = "Cúanda Engine — Native PC";
    int width = 1280;
    int height = 720;
    bool vsync = true;
    bool fullscreen = false;
    VisualStyleConfig style = VisualStyleConfig::from_preset(VisualStylePreset::ModernPbr);
};

struct RenderFrameStats {
    const char* backend_name = "Unknown";
    const char* style_name = "ModernPBR";
    int width = 0;
    int height = 0;
    uint32_t draw_calls = 0;
    uint32_t entities_visible = 0;
    uint32_t entities_culled = 0;
    uint32_t npcs_rendered = 0;
    uint32_t triangles_rendered = 0;
    double frame_time_ms = 0.0;
};

struct MeshHandle    { uint32_t id = 0; bool valid() const { return id != 0; } };
struct TextureHandle { uint32_t id = 0; bool valid() const { return id != 0; } };

class IRenderBackend {
public:
    virtual ~IRenderBackend() = default;

    virtual RenderBackendKind backend_kind() const = 0;
    virtual const char* backend_name() const = 0;
    virtual bool supports_realtime_window() const = 0;

    virtual bool initialize(const WindowConfig& cfg, std::string& out_error) = 0;
    virtual void shutdown() = 0;

    virtual void set_visual_style(const VisualStyleConfig& style) = 0;
    virtual const VisualStyleConfig& visual_style() const = 0;

    virtual MeshHandle upload_mesh(const MeshData& mesh) = 0;
    virtual TextureHandle upload_texture_rgba8(const uint8_t* rgba, int w, int h) = 0;

    virtual void begin_frame(const RenderCamera& cam, const AtmosphereSettings& atmo) = 0;
    virtual void render_scene(const WorldScene& scene, const std::vector<NpcAgent>* npcs = nullptr) = 0;
    virtual RenderFrameStats end_frame() = 0;

    // Optional CPU readback for headless CI inspection, golden frames, and PPM/PNG dumps
    virtual bool readback_rgb8(std::vector<uint8_t>& out_rgb, int& out_w, int& out_h) const = 0;
    virtual bool save_ppm(const std::string& path, std::string& out_error) const = 0;
};

// Factory functions
std::unique_ptr<IRenderBackend> create_render_backend(RenderBackendKind kind);
RenderBackendKind default_native_backend_kind();
bool is_vulkan_compiled_in();

} // namespace cuanda

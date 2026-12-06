#include "cuanda/rhi.hpp"
#include "cuanda/rasterizer.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>

namespace cuanda {

namespace {

// 4x4 Bayer matrix normalized to [-0.5, +0.5] for PSX Retro visual style layer
constexpr float kBayer4x4[4][4] = {
    { -0.46875f,  0.03125f, -0.34375f,  0.15625f },
    {  0.28125f, -0.21875f,  0.40625f, -0.09375f },
    { -0.28125f,  0.21875f, -0.40625f,  0.09375f },
    {  0.46875f, -0.03125f,  0.34375f, -0.15625f }
};

class SoftwareRenderBackend final : public IRenderBackend {
public:
    RenderBackendKind backend_kind() const override { return RenderBackendKind::Software; }
    const char* backend_name() const override { return "SoftwareCPU"; }
    bool supports_realtime_window() const override { return false; }

    bool initialize(const WindowConfig& cfg, std::string& out_error) override {
        if (cfg.width <= 0 || cfg.height <= 0) {
            out_error = "Invalid framebuffer dimensions";
            return false;
        }
        width_ = cfg.width;
        height_ = cfg.height;
        style_ = cfg.style;
        raster_ = std::make_unique<SoftwareRasterizer>(width_, height_);
        initialized_ = true;
        return true;
    }

    void shutdown() override {
        raster_.reset();
        initialized_ = false;
    }

    void set_visual_style(const VisualStyleConfig& style) override { style_ = style; }
    const VisualStyleConfig& visual_style() const override { return style_; }

    MeshHandle upload_mesh(const MeshData& mesh) override {
        uploaded_meshes_.push_back(mesh);
        return MeshHandle{static_cast<uint32_t>(uploaded_meshes_.size())};
    }

    TextureHandle upload_texture_rgba8(const uint8_t* /*rgba*/, int /*w*/, int /*h*/) override {
        return TextureHandle{++next_tex_id_};
    }

    void begin_frame(const RenderCamera& cam, const AtmosphereSettings& atmo) override {
        frame_start_ = std::chrono::steady_clock::now();
        cam_ = cam;
        cam_.aspect = static_cast<float>(width_) / static_cast<float>(std::max(1, height_));
        atmo_ = atmo;
        stats_ = RenderFrameStats{};
        stats_.backend_name = backend_name();
        stats_.style_name = visual_style_name(style_.preset);
        stats_.width = width_;
        stats_.height = height_;
    }

    void render_scene(const WorldScene& scene, const std::vector<NpcAgent>* npcs) override {
        if (!initialized_ || !raster_) return;

        // Build filtered scene using genuine 6-plane Frustum Culling!
        const Frustum fr = cam_.extract_frustum();
        WorldScene culled_scene;
        culled_scene.name = scene.name;
        culled_scene.meshes = scene.meshes;
        culled_scene.entities.reserve(scene.entities.size() + (npcs ? npcs->size() * 6 : 0));

        for (const auto& e : scene.entities) {
            AABB box = e.world_aabb();
            // Inflate slightly to account for rotated/glTF meshes
            box.min -= Vec3{0.25f, 0.25f, 0.25f};
            box.max += Vec3{0.25f, 0.25f, 0.25f};
            if (fr.intersects_aabb(box)) {
                culled_scene.entities.push_back(e);
                stats_.entities_visible++;
                stats_.draw_calls++;
            } else {
                stats_.entities_culled++;
            }
        }

        // Inject articulated 3D NPC geometry (legs, torso, arms, head) into software rasterizer!
        if (npcs) {
            for (const auto& a : *npcs) {
                AABB npc_box{a.position - Vec3{0.5f, 0.0f, 0.5f}, a.position + Vec3{0.5f, 1.9f, 0.5f}};
                if (!fr.intersects_aabb(npc_box)) {
                    stats_.entities_culled++;
                    continue;
                }
                stats_.npcs_rendered++;

                const bool sitting = (a.state == NpcState::UsingObject);
                const float y_base = a.position.y;
                const float leg_h   = sitting ? 0.42f : 0.74f;
                const float torso_y = y_base + leg_h;
                const float arm_y   = torso_y + 0.04f;
                const float head_y  = torso_y + 0.58f;
                const float c = std::cos(a.yaw);
                const float s = std::sin(a.yaw);
                const Vec3 right_v{c, 0.0f, -s};

                auto add_part = [&](Vec3 pos, Vec3 sz, Vec3 col) {
                    Entity p;
                    p.kind = EntityKind::StaticBox;
                    p.position = pos;
                    p.size = sz;
                    p.rotation_y = a.yaw;
                    p.color = col;
                    culled_scene.entities.push_back(p);
                    stats_.draw_calls++;
                };

                // Entity::position is bottom-center of each limb box
                add_part(a.position + right_v * -0.10f + Vec3{0, 0.0f, 0}, {0.14f, leg_h, 0.15f}, a.pants_color);
                add_part(a.position + right_v *  0.10f + Vec3{0, 0.0f, 0}, {0.14f, leg_h, 0.15f}, a.pants_color);
                add_part(Vec3{a.position.x, torso_y, a.position.z}, {0.38f, 0.56f, 0.22f}, a.shirt_color);
                add_part(Vec3{a.position.x, arm_y, a.position.z} + right_v * -0.26f, {0.11f, 0.48f, 0.12f}, a.shirt_color * 0.92f);
                add_part(Vec3{a.position.x, arm_y, a.position.z} + right_v *  0.26f, {0.11f, 0.48f, 0.12f}, a.shirt_color * 0.92f);
                add_part(Vec3{a.position.x, head_y, a.position.z}, {0.24f, 0.26f, 0.24f}, a.skin_color);
            }
        }

        raster_->render_camera(culled_scene, cam_.position, cam_.target, cam_.fov_y_deg);
        stats_.triangles_rendered = static_cast<uint32_t>(raster_->triangles_drawn());

        // Apply Visual Style Layer post-process (PSX ordered Bayer dither + color quantization / Stylized Angola warmth)
        apply_visual_style_post();
    }

    RenderFrameStats end_frame() override {
        const auto elapsed = std::chrono::steady_clock::now() - frame_start_;
        stats_.frame_time_ms = std::chrono::duration<double, std::milli>(elapsed).count();
        return stats_;
    }

    bool readback_rgb8(std::vector<uint8_t>& out_rgb, int& out_w, int& out_h) const override {
        if (!raster_) return false;
        out_rgb = raster_->rgb_buffer();
        out_w = raster_->width();
        out_h = raster_->height();
        return true;
    }

    bool save_ppm(const std::string& path, std::string& out_error) const override {
        if (!raster_) {
            out_error = "SoftwareRenderBackend not initialized";
            return false;
        }
        if (!raster_->save_ppm(path)) {
            out_error = "Failed to write PPM to " + path;
            return false;
        }
        return true;
    }

private:
    void apply_visual_style_post() {
        if (!raster_) return;
        const bool need_post = (style_.dither_strength > 0.001f ||
                                style_.color_precision < 254.0f ||
                                std::fabs(style_.warmth_boost - 1.0f) > 0.01f ||
                                std::fabs(style_.exposure - 1.0f) > 0.01f);
        if (!need_post) return;

        auto& rgb = raster_->rgb_buffer_mut();
        const float levels = std::max(4.0f, style_.color_precision);
        for (int y = 0; y < height_; ++y) {
            for (int x = 0; x < width_; ++x) {
                const size_t idx = static_cast<size_t>((y * width_ + x) * 3);
                float r = (rgb[idx + 0] / 255.0f) * style_.exposure * style_.warmth_boost;
                float g = (rgb[idx + 1] / 255.0f) * style_.exposure * (0.98f + 0.02f * style_.warmth_boost);
                float b = (rgb[idx + 2] / 255.0f) * style_.exposure / std::max(0.85f, style_.warmth_boost);

                if (style_.dither_strength > 0.001f) {
                    const float d = kBayer4x4[y & 3][x & 3] * style_.dither_strength * (1.0f / levels);
                    r += d; g += d; b += d;
                }
                if (levels < 254.0f) {
                    r = std::floor(std::clamp(r, 0.0f, 1.0f) * levels + 0.5f) / levels;
                    g = std::floor(std::clamp(g, 0.0f, 1.0f) * levels + 0.5f) / levels;
                    b = std::floor(std::clamp(b, 0.0f, 1.0f) * levels + 0.5f) / levels;
                }
                rgb[idx + 0] = static_cast<uint8_t>(std::clamp(r, 0.0f, 1.0f) * 255.0f);
                rgb[idx + 1] = static_cast<uint8_t>(std::clamp(g, 0.0f, 1.0f) * 255.0f);
                rgb[idx + 2] = static_cast<uint8_t>(std::clamp(b, 0.0f, 1.0f) * 255.0f);
            }
        }
    }

    int width_ = 0;
    int height_ = 0;
    bool initialized_ = false;
    VisualStyleConfig style_{};
    RenderCamera cam_{};
    AtmosphereSettings atmo_{};
    RenderFrameStats stats_{};
    std::unique_ptr<SoftwareRasterizer> raster_;
    std::vector<MeshData> uploaded_meshes_;
    uint32_t next_tex_id_ = 0;
    std::chrono::steady_clock::time_point frame_start_{};
};

} // namespace

// Declared in rhi_vulkan.cpp & rhi_dx12.cpp
std::unique_ptr<IRenderBackend> create_vulkan_backend();
std::unique_ptr<IRenderBackend> create_dx12_backend();

std::unique_ptr<IRenderBackend> create_render_backend(RenderBackendKind kind) {
    switch (kind) {
        case RenderBackendKind::Software:
            return std::make_unique<SoftwareRenderBackend>();
        case RenderBackendKind::Vulkan:
            return create_vulkan_backend();
        case RenderBackendKind::DirectX12:
            return create_dx12_backend();
        case RenderBackendKind::WebGL2Bridge:
            return std::make_unique<SoftwareRenderBackend>();
    }
    return std::make_unique<SoftwareRenderBackend>();
}

RenderBackendKind default_native_backend_kind() {
    if (is_vulkan_compiled_in()) return RenderBackendKind::Vulkan;
    return RenderBackendKind::Software;
}

} // namespace cuanda

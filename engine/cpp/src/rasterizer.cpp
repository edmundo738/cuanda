#include "cuanda/rasterizer.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <limits>

namespace cuanda {

SoftwareRasterizer::SoftwareRasterizer(int width, int height)
    : width_(width),
      height_(height),
      color_buf_(static_cast<size_t>(width * height * 3), 0),
      depth_buf_(static_cast<size_t>(width * height), 1.0f) {}

void SoftwareRasterizer::clear_sky() {
    std::fill(depth_buf_.begin(), depth_buf_.end(), 1.0f);
    for (int y = 0; y < height_; ++y) {
        float t = static_cast<float>(y) / static_cast<float>(std::max(1, height_ - 1));
        // Warm Luanda coastal sky gradient
        Vec3 top{0.22f, 0.47f, 0.76f};
        Vec3 horizon{0.84f, 0.78f, 0.68f};
        Vec3 col = top * (1.0f - t) + horizon * t;
        uint8_t r = static_cast<uint8_t>(clampf(col.x, 0.0f, 1.0f) * 255.0f);
        uint8_t g = static_cast<uint8_t>(clampf(col.y, 0.0f, 1.0f) * 255.0f);
        uint8_t b = static_cast<uint8_t>(clampf(col.z, 0.0f, 1.0f) * 255.0f);
        for (int x = 0; x < width_; ++x) {
            size_t idx = static_cast<size_t>((y * width_ + x) * 3);
            color_buf_[idx + 0] = r;
            color_buf_[idx + 1] = g;
            color_buf_[idx + 2] = b;
        }
    }
}

void SoftwareRasterizer::draw_triangle(
    const Vec3& p0, const Vec3& p1, const Vec3& p2,
    const Vec3& face_normal,
    const Vec3& base_color,
    const Mat4& view_proj,
    const Vec3& cam_pos
) {
    constexpr float kClipW = 0.15f;
    Vec4 poly_in[3] = {
        view_proj.mul({p0.x, p0.y, p0.z, 1.0f}),
        view_proj.mul({p1.x, p1.y, p1.z, 1.0f}),
        view_proj.mul({p2.x, p2.y, p2.z, 1.0f}),
    };

    // Sutherland-Hodgman clip against near plane (w >= kClipW)
    Vec4 poly_out[4];
    int out_count = 0;
    for (int i = 0; i < 3; ++i) {
        const Vec4& a = poly_in[i];
        const Vec4& b = poly_in[(i + 1) % 3];
        bool a_in = a.w >= kClipW;
        bool b_in = b.w >= kClipW;
        if (a_in) {
            poly_out[out_count++] = a;
        }
        if (a_in != b_in) {
            float t = (kClipW - a.w) / (b.w - a.w);
            poly_out[out_count++] = {
                a.x + (b.x - a.x) * t,
                a.y + (b.y - a.y) * t,
                a.z + (b.z - a.z) * t,
                a.w + (b.w - a.w) * t,
            };
        }
    }
    if (out_count < 3) return;

    auto to_screen = [&](const Vec4& c) -> Vec3 {
        float inv_w = 1.0f / c.w;
        float ndc_x = c.x * inv_w;
        float ndc_y = c.y * inv_w;
        float ndc_z = c.z * inv_w;
        return {
            (ndc_x * 0.5f + 0.5f) * static_cast<float>(width_),
            (1.0f - (ndc_y * 0.5f + 0.5f)) * static_cast<float>(height_),
            ndc_z * 0.5f + 0.5f,
        };
    };

    auto edge = [](const Vec3& a, const Vec3& b, float px, float py) {
        return (px - a.x) * (b.y - a.y) - (py - a.y) * (b.x - a.x);
    };

    // Directional sunlit Luanda lighting + warm atmospheric fog
    Vec3 sun_dir = Vec3{0.48f, 0.78f, 0.40f}.normalized();
    float ndotl = std::max(0.0f, dot(face_normal.normalized(), sun_dir));
    float light = 0.34f + 0.66f * ndotl;

    Vec3 tri_center = (p0 + p1 + p2) * (1.0f / 3.0f);
    float dist = (tri_center - cam_pos).length();
    float fog = clampf((dist - 14.0f) / 42.0f, 0.0f, 0.75f);
    Vec3 fog_color{0.84f, 0.78f, 0.68f};

    Vec3 lit = base_color * light;
    Vec3 final_col = lit * (1.0f - fog) + fog_color * fog;

    uint8_t r = static_cast<uint8_t>(clampf(final_col.x, 0.0f, 1.0f) * 255.0f);
    uint8_t g = static_cast<uint8_t>(clampf(final_col.y, 0.0f, 1.0f) * 255.0f);
    uint8_t b = static_cast<uint8_t>(clampf(final_col.z, 0.0f, 1.0f) * 255.0f);

    for (int tri = 0; tri < out_count - 2; ++tri) {
        Vec3 s0 = to_screen(poly_out[0]);
        Vec3 s1 = to_screen(poly_out[tri + 1]);
        Vec3 s2 = to_screen(poly_out[tri + 2]);

        float area = edge(s0, s1, s2.x, s2.y);
        if (std::fabs(area) < 1e-4f) continue;

        int min_x = std::max(0, static_cast<int>(std::floor(std::min({s0.x, s1.x, s2.x}))));
        int max_x = std::min(width_ - 1, static_cast<int>(std::ceil(std::max({s0.x, s1.x, s2.x}))));
        int min_y = std::max(0, static_cast<int>(std::floor(std::min({s0.y, s1.y, s2.y}))));
        int max_y = std::min(height_ - 1, static_cast<int>(std::ceil(std::max({s0.y, s1.y, s2.y}))));
        if (min_x > max_x || min_y > max_y) continue;

        float inv_area = 1.0f / area;
        bool drawn = false;

        for (int y = min_y; y <= max_y; ++y) {
            for (int x = min_x; x <= max_x; ++x) {
                float px = static_cast<float>(x) + 0.5f;
                float py = static_cast<float>(y) + 0.5f;
                float w0 = edge(s1, s2, px, py) * inv_area;
                float w1 = edge(s2, s0, px, py) * inv_area;
                float w2 = edge(s0, s1, px, py) * inv_area;
                if (w0 >= 0.0f && w1 >= 0.0f && w2 >= 0.0f) {
                    float z = w0 * s0.z + w1 * s1.z + w2 * s2.z;
                    size_t pidx = static_cast<size_t>(y * width_ + x);
                    if (z >= 0.0f && z < depth_buf_[pidx]) {
                        depth_buf_[pidx] = z;
                        color_buf_[pidx * 3 + 0] = r;
                        color_buf_[pidx * 3 + 1] = g;
                        color_buf_[pidx * 3 + 2] = b;
                        drawn = true;
                    }
                }
            }
        }
        if (drawn) ++triangles_drawn_;
    }
}

void SoftwareRasterizer::draw_box(const Entity& e, const Mat4& view_proj, const Vec3& cam_pos) {
    AABB b = e.world_aabb();
    Vec3 v[8] = {
        {b.min.x, b.min.y, b.max.z}, {b.max.x, b.min.y, b.max.z},
        {b.max.x, b.max.y, b.max.z}, {b.min.x, b.max.y, b.max.z},
        {b.min.x, b.min.y, b.min.z}, {b.max.x, b.min.y, b.min.z},
        {b.max.x, b.max.y, b.min.z}, {b.min.x, b.max.y, b.min.z},
    };
    struct Quad { int a, b, c, d; Vec3 n; };
    const Quad quads[6] = {
        {0, 1, 2, 3, { 0,  0,  1}}, // +Z
        {5, 4, 7, 6, { 0,  0, -1}}, // -Z
        {1, 5, 6, 2, { 1,  0,  0}}, // +X
        {4, 0, 3, 7, {-1,  0,  0}}, // -X
        {3, 2, 6, 7, { 0,  1,  0}}, // +Y
        {4, 5, 1, 0, { 0, -1,  0}}, // -Y
    };
    for (const auto& q : quads) {
        draw_triangle(v[q.a], v[q.b], v[q.c], q.n, e.color, view_proj, cam_pos);
        draw_triangle(v[q.a], v[q.c], v[q.d], q.n, e.color, view_proj, cam_pos);
    }
}

void SoftwareRasterizer::draw_mesh(
    const Entity& e,
    const MeshData& mesh,
    const Mat4& view_proj,
    const Vec3& cam_pos
) {
    for (size_t i = 0; i + 2 < mesh.indices.size(); i += 3) {
        const Vertex& v0 = mesh.vertices[mesh.indices[i]];
        const Vertex& v1 = mesh.vertices[mesh.indices[i + 1]];
        const Vertex& v2 = mesh.vertices[mesh.indices[i + 2]];
        Vec3 p0 = v0.position + e.position;
        Vec3 p1 = v1.position + e.position;
        Vec3 p2 = v2.position + e.position;
        Vec3 n = (v0.normal + v1.normal + v2.normal).normalized();
        draw_triangle(p0, p1, p2, n, e.color, view_proj, cam_pos);
    }
}

void SoftwareRasterizer::render(const WorldScene& scene, const PlayerState& camera_player) {
    triangles_drawn_ = 0;
    clear_sky();

    Vec3 eye = camera_player.eye_position();
    Vec3 target = eye + camera_player.look_dir();
    float aspect = static_cast<float>(width_) / static_cast<float>(std::max(1, height_));
    Mat4 proj = Mat4::perspective(deg_to_rad(65.0f), aspect, 0.1f, 150.0f);
    Mat4 view = Mat4::look_at(eye, target, {0.0f, 1.0f, 0.0f});
    Mat4 vp = proj * view;

    for (const auto& e : scene.entities) {
        if (e.kind == EntityKind::Door && e.state_open) continue;
        if (e.kind == EntityKind::GlbModel && e.mesh_index >= 0 &&
            static_cast<size_t>(e.mesh_index) < scene.meshes.size()) {
            draw_mesh(e, scene.meshes[static_cast<size_t>(e.mesh_index)], vp, eye);
        } else {
            draw_box(e, vp, eye);
        }
    }
}

bool SoftwareRasterizer::save_ppm(const std::string& path) const {
    std::ofstream out(path, std::ios::binary);
    if (!out) return false;
    out << "P6\n" << width_ << " " << height_ << "\n255\n";
    out.write(reinterpret_cast<const char*>(color_buf_.data()),
              static_cast<std::streamsize>(color_buf_.size()));
    return static_cast<bool>(out);
}

} // namespace cuanda

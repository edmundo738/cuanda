#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/math.hpp"
#include "cuanda/physics.hpp"
#include <cstdint>
#include <string>
#include <vector>

namespace cuanda {

// Headless C++20 Software 3D Rasterizer with Sutherland-Hodgman near-plane clipping.
// Powers automated AI visual self-tests, including a 4-view multi-camera diagnostic sheet
// (Hero 3/4, Top-Down Map, Side Elevation, Player Eye-Level).
class SoftwareRasterizer {
public:
    SoftwareRasterizer(int width, int height);

    void render(const WorldScene& scene, const PlayerState& camera_player);
    void render_camera(const WorldScene& scene, const Vec3& eye, const Vec3& target, float fov_deg = 65.0f);

    // Renders a 2x2 diagnostic contact sheet (Hero, Top-Down, Side, Eye-Level) into a single buffer
    static SoftwareRasterizer render_inspect_sheet(const WorldScene& scene, int panel_w = 480, int panel_h = 270);

    bool save_ppm(const std::string& path) const;

    int width() const { return width_; }
    int height() const { return height_; }
    const std::vector<uint8_t>& rgb_buffer() const { return color_buf_; }
    std::vector<uint8_t>& rgb_buffer_mut() { return color_buf_; }
    int triangles_drawn() const { return triangles_drawn_; }

private:
    int width_;
    int height_;
    std::vector<uint8_t> color_buf_;
    std::vector<float> depth_buf_;
    int triangles_drawn_ = 0;

    void clear_sky();
    void draw_triangle(
        const Vec3& p0, const Vec3& p1, const Vec3& p2,
        const Vec3& face_normal,
        const Vec3& base_color,
        const Mat4& view_proj,
        const Vec3& cam_pos
    );
    void draw_box(const Entity& e, const Mat4& view_proj, const Vec3& cam_pos);
    void draw_mesh(const Entity& e, const MeshData& mesh, const Mat4& view_proj, const Vec3& cam_pos);
    void blit_panel(const SoftwareRasterizer& panel, int dst_x, int dst_y);
};

} // namespace cuanda

#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/math.hpp"
#include "cuanda/physics.hpp"
#include <cstdint>
#include <string>
#include <vector>

namespace cuanda {

// Headless C++20 Software 3D Rasterizer (PSX-modernized shading + Z-buffer + atmospheric fog).
// Allows visual self-tests inside headless environments without a GPU, and exports PPM images.
class SoftwareRasterizer {
public:
    SoftwareRasterizer(int width, int height);

    void render(const WorldScene& scene, const PlayerState& camera_player);
    bool save_ppm(const std::string& path) const;

    int width() const { return width_; }
    int height() const { return height_; }
    const std::vector<uint8_t>& rgb_buffer() const { return color_buf_; }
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
};

} // namespace cuanda

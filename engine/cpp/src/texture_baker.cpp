#include "cuanda/texture_baker.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace cuanda {
namespace {

uint32_t hash2d(int x, int y, int period, uint32_t seed) {
    int wx = ((x % period) + period) % period;
    int wy = ((y % period) + period) % period;
    uint32_t h = static_cast<uint32_t>(wx) * 374761393u + static_cast<uint32_t>(wy) * 668265263u + seed * 1442695041u;
    h = (h ^ (h >> 13)) * 1274126177u;
    return h ^ (h >> 16);
}

float noise01(int x, int y, int period, uint32_t seed) {
    return static_cast<float>(hash2d(x, y, period, seed) & 0xFFFFu) / 65535.0f;
}

float smooth_tile_noise(float x, float y, int period, uint32_t seed) {
    int ix = static_cast<int>(std::floor(x));
    int iy = static_cast<int>(std::floor(y));
    float fx = x - static_cast<float>(ix);
    float fy = y - static_cast<float>(iy);
    fx = fx * fx * (3.0f - 2.0f * fx);
    fy = fy * fy * (3.0f - 2.0f * fy);

    float n00 = noise01(ix,     iy,     period, seed);
    float n10 = noise01(ix + 1, iy,     period, seed);
    float n01 = noise01(ix,     iy + 1, period, seed);
    float n11 = noise01(ix + 1, iy + 1, period, seed);
    float nx0 = n00 + (n10 - n00) * fx;
    float nx1 = n01 + (n11 - n01) * fx;
    return nx0 + (nx1 - nx0) * fy;
}

uint8_t to_u8(float v) {
    return static_cast<uint8_t>(std::clamp(v, 0.0f, 1.0f) * 255.0f);
}

void write_u16(std::vector<uint8_t>& b, uint16_t v) {
    b.push_back(static_cast<uint8_t>(v & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
}
void write_u32(std::vector<uint8_t>& b, uint32_t v) {
    b.push_back(static_cast<uint8_t>(v & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 16) & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 24) & 0xFF));
}

} // namespace

std::vector<std::string> TextureBaker::supported_materials() {
    return {
        "asphalt", "concrete", "terracotta", "wood", "wood_light",
        "sandstone", "plaster", "fabric", "metal_dark", "glb_checker"
    };
}

bool TextureBaker::bake_bmp(const std::string& mat, std::vector<uint8_t>& out_bmp) {
    constexpr int W = kTexSize;
    constexpr int H = kTexSize;
    constexpr uint32_t row_bytes = W * 3;
    constexpr uint32_t img_bytes = row_bytes * H;
    constexpr uint32_t file_size = 54 + img_bytes;

    out_bmp.clear();
    out_bmp.reserve(file_size);

    out_bmp.push_back('B'); out_bmp.push_back('M');
    write_u32(out_bmp, file_size);
    write_u16(out_bmp, 0); write_u16(out_bmp, 0);
    write_u32(out_bmp, 54);

    write_u32(out_bmp, 40);
    write_u32(out_bmp, static_cast<uint32_t>(W));
    write_u32(out_bmp, static_cast<uint32_t>(H));
    write_u16(out_bmp, 1);
    write_u16(out_bmp, 24);
    write_u32(out_bmp, 0);
    write_u32(out_bmp, img_bytes);
    write_u32(out_bmp, 2835);
    write_u32(out_bmp, 2835);
    write_u32(out_bmp, 0);
    write_u32(out_bmp, 0);

    for (int y = H - 1; y >= 0; --y) {
        for (int x = 0; x < W; ++x) {
            float u = static_cast<float>(x) / static_cast<float>(W);
            float v = static_cast<float>(y) / static_cast<float>(H);
            float r = 0.5f, g = 0.5f, b = 0.5f;

            float fine = noise01(x, y, W, 11);
            float med  = smooth_tile_noise(u * 8.0f, v * 8.0f, 8, 23);
            float low  = smooth_tile_noise(u * 4.0f, v * 4.0f, 4, 41);

            if (mat == "asphalt") {
                float base = 0.17f + 0.07f * fine + 0.05f * med - 0.03f * low;
                r = base * 0.98f; g = base * 1.00f; b = base * 1.05f;
                // Clean centered dashed line (aligned cleanly via local UVs!)
                if (std::fabs(v - 0.50f) < 0.025f && (x % 64) < 34) {
                    float paint = 0.80f + 0.10f * fine;
                    r = paint * 0.96f; g = paint * 0.90f; b = paint * 0.70f;
                }
            } else if (mat == "concrete") {
                float tile = ((x % 64) < 2 || (y % 64) < 2) ? -0.09f : 0.0f;
                float base = 0.48f + 0.06f * fine + 0.09f * med + 0.05f * low + tile;
                r = base * 1.02f; g = base * 1.00f; b = base * 0.96f;
            } else if (mat == "terracotta") {
                int row = y / 16;
                int bx = (x + (row % 2) * 16) % 32;
                int by = y % 16;
                bool mortar = (bx < 2 || by < 2);
                if (mortar) {
                    float m = 0.50f + 0.07f * fine;
                    r = m * 0.98f; g = m * 0.92f; b = m * 0.84f;
                } else {
                    float brick_var = noise01((x + (row % 2) * 16) / 32, row, 16, 73);
                    float vmul = 0.80f + 0.16f * brick_var + 0.07f * fine - 0.05f * low;
                    r = 0.74f * vmul; g = 0.34f * vmul; b = 0.21f * vmul;
                }
            } else if (mat == "wood") {
                int plank = x / 21;
                bool seam = (x % 21) < 2;
                float grain = 0.5f + 0.5f * std::sin((u * 48.0f + low * 3.5f + static_cast<float>(plank)) * 3.14159f);
                float base = 0.74f + 0.18f * grain + 0.07f * fine;
                if (seam) base *= 0.44f;
                r = 0.48f * base; g = 0.29f * base; b = 0.16f * base;
            } else if (mat == "wood_light") {
                int plank = y / 16;
                bool seam = (y % 16) < 2;
                float grain = 0.5f + 0.5f * std::sin((v * 42.0f + low * 2.8f + static_cast<float>(plank)) * 3.14159f);
                float base = 0.78f + 0.16f * grain + 0.06f * fine;
                if (seam) base *= 0.62f;
                r = 0.72f * base; g = 0.52f * base; b = 0.32f * base;
            } else if (mat == "sandstone") {
                float band = 0.5f + 0.5f * std::sin((v * 6.0f + med * 1.4f) * 6.28318f);
                float base = 0.64f + 0.09f * band + 0.07f * fine + 0.05f * low;
                if ((x % 64) < 2 || (y % 32) < 2) base *= 0.88f;
                r = base * 1.04f; g = base * 0.94f; b = base * 0.78f;
            } else if (mat == "plaster") {
                float weather = 0.88f + 0.10f * low + 0.05f * fine - 0.06f * med;
                r = 0.86f * weather; g = 0.75f * weather; b = 0.58f * weather;
            } else if (mat == "fabric") {
                // Warm woven textile (bed blanket / cushion with subtle plaid weave)
                float weave = ((x % 4 < 2) ^ (y % 4 < 2)) ? 0.05f : -0.05f;
                float stripe = ((x % 32) < 4 || (y % 32) < 4) ? -0.10f : 0.0f;
                float base = 0.72f + weave + stripe + 0.05f * fine;
                r = base * 0.36f; g = base * 0.56f; b = base * 0.72f;
            } else if (mat == "metal_dark") {
                float brush = 0.5f + 0.5f * std::sin(v * 90.0f + fine * 1.5f);
                float base = 0.22f + 0.07f * brush + 0.06f * med;
                r = base * 0.95f; g = base * 0.98f; b = base * 1.05f;
            } else if (mat == "glb_checker") {
                bool border = (x < 4 || x >= W - 4 || y < 4 || y >= H - 4);
                bool cell = (((x / 32) + (y / 32)) % 2) == 0;
                if (border) { r = 0.18f; g = 0.14f; b = 0.11f; }
                else if (cell) { r = 0.86f; g = 0.68f; b = 0.42f; }
                else { r = 0.70f; g = 0.39f; b = 0.24f; }
                r += (fine - 0.5f) * 0.04f;
                g += (fine - 0.5f) * 0.04f;
                b += (fine - 0.5f) * 0.04f;
            } else {
                return false;
            }

            out_bmp.push_back(to_u8(b));
            out_bmp.push_back(to_u8(g));
            out_bmp.push_back(to_u8(r));
        }
    }
    return true;
}

} // namespace cuanda

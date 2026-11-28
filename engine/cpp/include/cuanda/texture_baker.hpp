#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace cuanda {

// Deterministic C++20 PSX-modernized Seamless Texture Baker.
// Generates crisp, tileable 128x128 textures (zero randomness, 100% reproducible)
// and encodes them as uncompressed 24-bit BMP images for instant browser WebGL2 upload.
class TextureBaker {
public:
    static constexpr int kTexSize = 128;

    static bool bake_bmp(const std::string& material_name, std::vector<uint8_t>& out_bmp);
    static std::vector<std::string> supported_materials();
};

} // namespace cuanda

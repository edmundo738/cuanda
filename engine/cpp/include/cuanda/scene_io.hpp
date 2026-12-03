#pragma once

#include "cuanda/ecs.hpp"
#include <string>

namespace cuanda {

// Loads handcrafted declarative .cuanda.json scene files into WorldScene,
// resolving any referenced .glb meshes through GlbLoader.
class SceneIO {
public:
    static bool load_from_file(
        const std::string& json_path,
        const std::string& repo_root,
        WorldScene& out_scene,
        std::string& out_error
    );
};

} // namespace cuanda

#pragma once

#include "cuanda/ecs.hpp"
#include <string>
#include <vector>

namespace cuanda {

enum class AuditSeverity : uint8_t {
    Info = 0,
    Warning = 1,
    Error = 2,
};

struct AuditIssue {
    AuditSeverity severity = AuditSeverity::Info;
    std::string code;
    std::string entity_name;
    std::string message;
};

struct AuditReport {
    int entity_count = 0;
    int glb_mesh_count = 0;
    int total_triangles = 0;
    int error_count = 0;
    int warning_count = 0;
    std::vector<AuditIssue> issues;

    bool passed() const { return error_count == 0; }
    std::string to_json() const;
};

// AI-Native Automated Scene Auditor:
// Programmatically catches 3D world-building defects that an AI without a GUI editor
// could otherwise miss: floating props, overlapping solid colliders, invalid scales,
// unwalkable stairs (> step_height), missing GLB meshes, or bad pivot grounding.
class SceneAuditor {
public:
    static AuditReport audit(const WorldScene& scene);
};

} // namespace cuanda

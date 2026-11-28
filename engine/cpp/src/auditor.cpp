#include "cuanda/auditor.hpp"
#include "cuanda/physics.hpp"

#include <cmath>
#include <sstream>

namespace cuanda {
namespace {

std::string esc(const std::string& s) {
    std::string out;
    for (char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else out.push_back(c);
    }
    return out;
}

// Strict interior overlap > tolerance (touching faces are allowed!)
bool strict_overlap(const AABB& a, const AABB& b, float tol = 0.008f) {
    return (a.min.x + tol < b.max.x && a.max.x - tol > b.min.x) &&
           (a.min.y + tol < b.max.y && a.max.y - tol > b.min.y) &&
           (a.min.z + tol < b.max.z && a.max.z - tol > b.min.z);
}

} // namespace

AuditReport SceneAuditor::audit(const WorldScene& scene) {
    AuditReport rep;
    rep.entity_count = static_cast<int>(scene.entities.size());
    rep.glb_mesh_count = static_cast<int>(scene.meshes.size());

    auto add = [&](AuditSeverity sev, const std::string& code,
                   const std::string& ent, const std::string& msg) {
        if (sev == AuditSeverity::Error) ++rep.error_count;
        else if (sev == AuditSeverity::Warning) ++rep.warning_count;
        rep.issues.push_back({sev, code, ent, msg});
    };

    // 1. Validate each entity's geometry, scale, GLB link, and grounding
    for (size_t i = 0; i < scene.entities.size(); ++i) {
        const auto& e = scene.entities[i];
        if (e.size.x <= 0.01f || e.size.y <= 0.01f || e.size.z <= 0.01f) {
            add(AuditSeverity::Error, "INVALID_SIZE", e.name, "Dimensão <= 1 cm detetada.");
        }

        if (e.kind == EntityKind::GlbModel) {
            if (e.mesh_index < 0 || static_cast<size_t>(e.mesh_index) >= scene.meshes.size()) {
                add(AuditSeverity::Error, "MISSING_GLB", e.name,
                    "Malha GLB não carregada: " + e.glb_rel_path);
            } else {
                const auto& m = scene.meshes[static_cast<size_t>(e.mesh_index)];
                rep.total_triangles += static_cast<int>(m.indices.size() / 3);
                if (m.indices.size() / 3 > 5000) {
                    add(AuditSeverity::Warning, "HIGH_POLY_PSX", e.name,
                        "Modelo excede orçamento PSX (> 5000 triângulos).");
                }
            }
        } else {
            rep.total_triangles += 12;
        }

        // Check floating entities (base Y > 0.02m with no supporting solid beneath)
        if (e.tag != "ground" && e.position.y > 0.02f) {
            AABB eb = e.world_aabb();
            bool supported = false;
            for (size_t j = 0; j < scene.entities.size(); ++j) {
                if (i == j || !scene.entities[j].solid) continue;
                AABB sb = scene.entities[j].world_aabb();
                bool horiz_touch = (eb.min.x < sb.max.x + 0.02f && eb.max.x > sb.min.x - 0.02f) &&
                                   (eb.min.z < sb.max.z + 0.02f && eb.max.z > sb.min.z - 0.02f);
                if (horiz_touch && std::fabs(sb.max.y - eb.min.y) <= 0.03f) {
                    supported = true;
                    break;
                }
            }
            if (!supported) {
                add(AuditSeverity::Error, "FLOATING_ENTITY", e.name,
                    "Objeto a flutuar sem suporte sólido por baixo (Y=" + std::to_string(e.position.y) + "m).");
            }
        }

        // Check climbable height reachability
        if (e.climbable && e.size.y > PhysicsWorld::kMaxClimbHeight) {
            add(AuditSeverity::Warning, "UNREACHABLE_CLIMB", e.name,
                "Altura de muro escalável excede PhysicsWorld::kMaxClimbHeight (1.65m).");
        }
    }

    // 2. Pairwise solid collider overlap check (catches accidental intersections / z-fighting!)
    for (size_t i = 0; i < scene.entities.size(); ++i) {
        if (!scene.entities[i].solid) continue;
        AABB a = scene.entities[i].world_aabb();
        for (size_t j = i + 1; j < scene.entities.size(); ++j) {
            if (!scene.entities[j].solid) continue;
            AABB b = scene.entities[j].world_aabb();
            if (strict_overlap(a, b)) {
                add(AuditSeverity::Error, "SOLID_OVERLAP",
                    scene.entities[i].name + " <-> " + scene.entities[j].name,
                    "Colisores sólidos sobrepostos (risco de z-fighting ou bloqueio físico).");
            }
        }
    }

    return rep;
}

std::string AuditReport::to_json() const {
    std::ostringstream ss;
    ss << "{\"passed\":" << (passed() ? "true" : "false")
       << ",\"entity_count\":" << entity_count
       << ",\"glb_mesh_count\":" << glb_mesh_count
       << ",\"total_triangles\":" << total_triangles
       << ",\"error_count\":" << error_count
       << ",\"warning_count\":" << warning_count
       << ",\"issues\":[";
    for (size_t i = 0; i < issues.size(); ++i) {
        if (i > 0) ss << ",";
        const char* sev = issues[i].severity == AuditSeverity::Error ? "error"
                        : issues[i].severity == AuditSeverity::Warning ? "warning" : "info";
        ss << "{\"severity\":\"" << sev << "\""
           << ",\"code\":\"" << esc(issues[i].code) << "\""
           << ",\"entity\":\"" << esc(issues[i].entity_name) << "\""
           << ",\"message\":\"" << esc(issues[i].message) << "\"}";
    }
    ss << "]}";
    return ss.str();
}

} // namespace cuanda

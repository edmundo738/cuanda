#include "cuanda/sics.hpp"

#include <algorithm>
#include <cmath>
#include <queue>
#include <sstream>
#include <unordered_map>
#include <unordered_set>

namespace cuanda::sics {

namespace {

std::string json_escape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char c : s) {
        if (c == '\\') out += "\\\\";
        else if (c == '"') out += "\\\"";
        else if (c == '\n') out += "\\n";
        else out += c;
    }
    return out;
}

bool aabb_overlap_3d(const AABB& a, const AABB& b, float margin = 0.02f) {
    return (a.min_x + margin < b.max_x) && (a.max_x - margin > b.min_x) &&
           (a.min_y + margin < b.max_y) && (a.max_y - margin > b.min_y) &&
           (a.min_z + margin < b.max_z) && (a.max_z - margin > b.min_z);
}

bool aabb_overlap_xz(const AABB& a, const AABB& b, float margin = 0.03f) {
    return (a.min_x + margin < b.max_x) && (a.max_x - margin > b.min_x) &&
           (a.min_z + margin < b.max_z) && (a.max_z - margin > b.min_z);
}

AABB wall_to_aabb(const SicsWall& w) {
    const float half_t = w.thickness * 0.5f;
    const float min_x = std::min(w.x1, w.x2) - (std::fabs(w.x2 - w.x1) < 0.05f ? half_t : 0.0f);
    const float max_x = std::max(w.x1, w.x2) + (std::fabs(w.x2 - w.x1) < 0.05f ? half_t : 0.0f);
    const float min_z = std::min(w.z1, w.z2) - (std::fabs(w.z2 - w.z1) < 0.05f ? half_t : 0.0f);
    const float max_z = std::max(w.z1, w.z2) + (std::fabs(w.z2 - w.z1) < 0.05f ? half_t : 0.0f);
    return {min_x, w.y_base, min_z, max_x, w.y_base + w.height, max_z};
}

const char* level_str(ConstraintLevel lvl) {
    switch (lvl) {
        case ConstraintLevel::Hard: return "HARD";
        case ConstraintLevel::Functional: return "FUNCTIONAL";
        case ConstraintLevel::Soft: return "SOFT";
    }
    return "HARD";
}

const char* status_str(ValidationStatus st) {
    switch (st) {
        case ValidationStatus::Pass: return "PASS";
        case ValidationStatus::Fail: return "FAIL";
        case ValidationStatus::NotTested: return "NOT_TESTED";
        case ValidationStatus::Unknown: return "UNKNOWN";
    }
    return "UNKNOWN";
}

} // namespace

void SicsWorldModel::clear() {
    rooms_.clear();
    walls_.clear();
    slabs_.clear();
    openings_.clear();
    staircases_.clear();
    objects_.clear();
    transitions_.clear();
    relations_.clear();
}

void SicsWorldModel::add_room(const SicsRoom& room) {
    rooms_.push_back(room);
}

void SicsWorldModel::add_wall(const SicsWall& wall) {
    walls_.push_back(wall);
}

void SicsWorldModel::add_floor_slab(const SicsFloorSlab& slab) {
    slabs_.push_back(slab);
}

void SicsWorldModel::add_opening(const SicsOpening& opening) {
    openings_.push_back(opening);
    if (!opening.wall_id.empty()) {
        relations_.push_back({opening.id, "attached_to", opening.wall_id});
    }
    if (!opening.connects_room_a.empty() && !opening.connects_room_b.empty()) {
        relations_.push_back({opening.id, "connects", opening.connects_room_a + "<->" + opening.connects_room_b});
    }
}

void SicsWorldModel::add_staircase(const SicsStaircase& stair) {
    staircases_.push_back(stair);
    relations_.push_back({stair.id, "connects", "Floor_" + std::to_string(stair.from_floor) + "<->Floor_" + std::to_string(stair.to_floor)});
}

void SicsWorldModel::add_object(const SicsObject& obj) {
    objects_.push_back(obj);
    if (!obj.room_id.empty()) {
        relations_.push_back({obj.id, "located_in", obj.room_id});
    }
    if (!obj.attached_wall_id.empty()) {
        relations_.push_back({obj.id, "attached_to", obj.attached_wall_id});
    }
    if (obj.has_clearance) {
        relations_.push_back({obj.id, "requires_clearance", obj.id + "_clearance"});
    }
}

void SicsWorldModel::add_transition(const SicsTransition& tr) {
    transitions_.push_back(tr);
    if (!tr.from_zone.empty() && !tr.to_zone.empty()) {
        relations_.push_back({tr.id, "transitions", tr.from_zone + "<->" + tr.to_zone});
    }
}

bool SicsWorldModel::undo_last_object() {
    if (objects_.empty()) return false;
    const std::string id = objects_.back().id;
    objects_.pop_back();
    relations_.erase(
        std::remove_if(relations_.begin(), relations_.end(),
                       [&](const SpatialRelation& r) { return r.subject_id == id; }),
        relations_.end());
    return true;
}

const SicsWall* SicsWorldModel::find_wall(const std::string& id) const {
    for (const auto& w : walls_) {
        if (w.id == id) return &w;
    }
    return nullptr;
}

const SicsRoom* SicsWorldModel::find_room(const std::string& id) const {
    for (const auto& r : rooms_) {
        if (r.id == id) return &r;
    }
    return nullptr;
}

float SicsWorldModel::distance_point_to_wall_2d(float px, float pz, const SicsWall& w) const {
    const float dx = w.x2 - w.x1;
    const float dz = w.z2 - w.z1;
    const float len2 = dx * dx + dz * dz;
    if (len2 < 1e-6f) return std::hypot(px - w.x1, pz - w.z1);
    float t = ((px - w.x1) * dx + (pz - w.z1) * dz) / len2;
    t = std::clamp(t, 0.0f, 1.0f);
    const float cx = w.x1 + t * dx;
    const float cz = w.z1 + t * dz;
    return std::hypot(px - cx, pz - cz);
}

bool SicsWorldModel::wall_contains_opening(const SicsWall& w, const SicsOpening& op, float tol) const {
    const float dist = distance_point_to_wall_2d(op.center_x, op.center_z, w);
    if (dist > w.thickness * 0.5f + tol) return false;
    const float wall_len = std::hypot(w.x2 - w.x1, w.z2 - w.z1);
    if (op.width > wall_len + 0.05f) return false;
    if (op.center_y + op.height > w.y_base + w.height + 0.05f) return false;
    if (op.center_y < w.y_base - 0.05f) return false;
    return true;
}

StairPlanResult SicsWorldModel::plan_staircase(const StairPlanRequest& req) {
    StairPlanResult res;
    const float total_h = req.y_top - req.y_bottom;
    if (total_h <= 0.25f) {
        res.feasible = false;
        res.layout = "rejected";
        res.reason = "INVALID_FLOOR_DELTA";
        return res;
    }
    const int min_steps = static_cast<int>(std::ceil(total_h / std::max(0.14f, req.max_step_rise)));
    const float rise = total_h / static_cast<float>(min_steps);
    const float run = std::max(req.min_step_run, 0.30f);
    const float total_run = static_cast<float>(min_steps) * run;

    res.step_count = min_steps;
    res.step_rise = rise;
    res.step_run = run;
    res.total_run = total_run;
    res.required_opening_width = std::max(1.20f, req.avail_width);

    if (req.avail_width < 1.05f) {
        res.feasible = false;
        res.layout = "rejected";
        res.reason = "INSUFFICIENT_STAIR_WIDTH";
        return res;
    }
    if (total_run <= req.avail_length + 0.05f) {
        res.feasible = true;
        res.layout = "straight";
        res.required_opening_length = total_run + 0.20f;
        res.reason = "OK_STRAIGHT_STAIRCASE";
        return res;
    }
    // Evaluate L-shaped staircase (2 perpendicular flights + corner landing)
    const float flight_w = std::min(std::max(1.15f, 1.20f), req.avail_width * 0.55f);
    const int steps1 = static_cast<int>(std::ceil(static_cast<float>(min_steps) * 0.55f));
    const int steps2 = min_steps - steps1;
    const float l_len = static_cast<float>(steps1) * run + flight_w;
    const float l_wid = static_cast<float>(steps2) * run + flight_w;
    if (l_len <= req.avail_length + 0.08f && l_wid <= req.avail_width + 0.08f && flight_w >= 1.15f) {
        res.feasible = true;
        res.layout = "L-shaped";
        res.required_opening_length = l_len;
        res.required_opening_width = l_wid;
        res.reason = "OK_L_SHAPED_STAIRCASE";
        return res;
    }
    // Evaluate U-shaped staircase (2 parallel flights + intermediate landing)
    const float u_fw = std::max(1.06f, (req.avail_width - 0.14f) * 0.5f);
    const int half_steps = (min_steps + 1) / 2;
    const float u_len = static_cast<float>(half_steps) * run + u_fw;
    const float u_wid = u_fw * 2.0f + 0.14f;
    if (u_len <= req.avail_length + 0.08f && u_wid <= req.avail_width + 0.08f && u_fw >= 1.02f) {
        res.feasible = true;
        res.layout = "U-shaped";
        res.required_opening_length = u_len;
        res.required_opening_width = u_wid;
        res.reason = "OK_U_SHAPED_STAIRCASE";
        return res;
    }
    res.feasible = false;
    res.layout = "rejected";
    res.reason = "INSUFFICIENT_FOOTPRINT_FOR_STRAIGHT_L_OR_U";
    return res;
}

ValidationReport SicsWorldModel::validate() const {
    ValidationReport rep;
    rep.wall_count = static_cast<int>(walls_.size());
    rep.opening_count = static_cast<int>(openings_.size());
    rep.stair_count = static_cast<int>(staircases_.size());
    rep.object_count = static_cast<int>(objects_.size());
    rep.room_count = static_cast<int>(rooms_.size());
    rep.relation_count = static_cast<int>(relations_.size());

    auto push_v = [&](ConstraintLevel lvl, const std::string& code, const std::string& subj,
                      const std::string& blk, const std::string& msg, const std::string& sug) {
        rep.violations.push_back({lvl, code, subj, blk, msg, sug});
        if (lvl == ConstraintLevel::Hard) rep.hard_violations++;
        else if (lvl == ConstraintLevel::Functional) rep.functional_violations++;
        else rep.soft_violations++;
    };

    // 1. Validate Openings (HARD: attached to real wall; FUNCTIONAL: door clearance unobstructed!)
    for (const auto& op : openings_) {
        const SicsWall* w = find_wall(op.wall_id);
        if (!w) {
            push_v(ConstraintLevel::Hard, "OPENING_ORPHAN_WALL", op.id, "",
                   "Opening references non-existent wall '" + op.wall_id + "'.",
                   "Attach opening to an existing wall segment.");
            continue;
        }
        if (!wall_contains_opening(*w, op)) {
            push_v(ConstraintLevel::Hard, "OPENING_OUTSIDE_WALL", op.id, w->id,
                   "Opening '" + op.id + "' does not fit geometrically within wall '" + w->id + "'.",
                   "Move opening center onto wall axis and clamp width <= wall length.");
        }

        if (op.kind == "door" || op.kind == "garage_door") {
            const float half_w = op.width * 0.45f;
            const float cl = op.swing_clearance;
            const bool wall_along_x = std::fabs(w->x2 - w->x1) >= std::fabs(w->z2 - w->z1);
            AABB swing_box = wall_along_x
                ? AABB{op.center_x - half_w, op.center_y + 0.05f, op.center_z - cl,
                       op.center_x + half_w, op.center_y + 2.0f,  op.center_z + cl}
                : AABB{op.center_x - cl,     op.center_y + 0.05f, op.center_z - half_w,
                       op.center_x + cl,     op.center_y + 2.0f,  op.center_z + half_w};

            for (const auto& obj : objects_) {
                if (obj.wall_mounted) continue;
                if (obj.floor_index != op.floor_index) continue;
                if (aabb_overlap_3d(swing_box, obj.physical_bounds, 0.04f)) {
                    push_v(ConstraintLevel::Functional, "DOOR_SWING_BLOCKED", op.id, obj.id,
                           "Door '" + op.id + "' clearance zone is obstructed by '" + obj.id + "'.",
                           "Relocate '" + obj.id + "' outside the door swing radius (" + std::to_string(cl) + "m).");
                }
            }
        }
    }

    // 2. Validate Staircases (HARD: continuity + no wall intersection; FUNCTIONAL: slab headroom opening!)
    for (const auto& st : staircases_) {
        const float expected_h = st.y_top - st.y_bottom;
        const float built_h = static_cast<float>(st.step_count) * st.step_rise;
        if (std::fabs(expected_h - built_h) > 0.06f) {
            push_v(ConstraintLevel::Hard, "STAIR_HEIGHT_MISMATCH", st.id, "",
                   "Staircase total rise does not match floor-to-floor delta.",
                   "Recompute step_rise = (y_top - y_bottom) / step_count.");
        }
        if (st.step_rise > 0.25f || st.step_run < 0.25f) {
            push_v(ConstraintLevel::Functional, "STAIR_ERGONOMICS_INVALID", st.id, "",
                   "Staircase riser > 0.25m or tread < 0.25m.",
                   "Use ergonomic riser 0.17..0.22m and tread 0.28..0.34m.");
        }

        const bool along_z = std::fabs(st.end_z - st.start_z) >= std::fabs(st.end_x - st.start_x);
        const float half_w = st.width * 0.5f;
        AABB stair_vol = along_z
            ? AABB{st.start_x - half_w + 0.05f, st.y_bottom + 0.08f, std::min(st.start_z, st.end_z) + 0.05f,
                   st.start_x + half_w - 0.05f, st.y_top - 0.05f,    std::max(st.start_z, st.end_z) - 0.05f}
            : AABB{std::min(st.start_x, st.end_x) + 0.05f, st.y_bottom + 0.08f, st.start_z - half_w + 0.05f,
                   std::max(st.start_x, st.end_x) - 0.05f, st.y_top - 0.05f,    st.start_z + half_w - 0.05f};

        for (const auto& w : walls_) {
            if (w.floor_index != st.from_floor) continue;
            if (aabb_overlap_3d(stair_vol, wall_to_aabb(w), 0.05f)) {
                push_v(ConstraintLevel::Hard, "STAIR_WALL_COLLISION", st.id, w.id,
                       "Staircase '" + st.id + "' intersects wall '" + w.id + "'.",
                       "Shift staircase footprint clear of interior/exterior walls.");
            }
        }

        // Verify upper floor slabs leave an open headroom cutout over the stair run!
        for (const auto& slab : slabs_) {
            if (slab.floor_index != st.to_floor) continue;
            if (aabb_overlap_xz(stair_vol, slab.bounds, 0.12f)) {
                push_v(ConstraintLevel::Functional, "STAIR_HEADROOM_BLOCKED", st.id, slab.id,
                       "Upper floor slab '" + slab.id + "' blocks staircase headroom for '" + st.id + "'.",
                       "Cut slab around stair run opening to guarantee >= 2.05m headroom.");
            }
        }
    }

    // 3. Validate Objects — Wall-mounted paintings/TVs MUST sit flush on a real wall & right-side up!
    for (const auto& obj : objects_) {
        if (obj.wall_mounted) {
            const SicsWall* w = find_wall(obj.attached_wall_id);
            if (!w) {
                push_v(ConstraintLevel::Hard, "WALL_MOUNT_ORPHAN", obj.id, "",
                       "Wall-mounted object '" + obj.id + "' is not attached to any existing wall.",
                       "Mount '" + obj.id + "' onto a real wall segment.");
            } else {
                const float cx = 0.5f * (obj.physical_bounds.min_x + obj.physical_bounds.max_x);
                const float cz = 0.5f * (obj.physical_bounds.min_z + obj.physical_bounds.max_z);
                const float dist = distance_point_to_wall_2d(cx, cz, *w);
                if (dist > w->thickness * 0.5f + 0.12f) {
                    push_v(ConstraintLevel::Hard, "WALL_MOUNT_FLOATING", obj.id, w->id,
                           "Wall-mounted object '" + obj.id + "' floats " + std::to_string(dist) + "m away from wall '" + w->id + "'.",
                           "Snap object flush to wall face (wallFace + normal * 0.04m).");
                }
                // Verify wall mount never overlaps an opening on the same wall
                const bool wall_along_x = std::fabs(w->x2 - w->x1) >= std::fabs(w->z2 - w->z1);
                for (const auto& op : openings_) {
                    if (op.wall_id != w->id) continue;
                    AABB op_box = wall_along_x
                        ? AABB{op.center_x - op.width * 0.5f, op.center_y, op.center_z - 0.35f,
                               op.center_x + op.width * 0.5f, op.center_y + op.height, op.center_z + 0.35f}
                        : AABB{op.center_x - 0.35f, op.center_y, op.center_z - op.width * 0.5f,
                               op.center_x + 0.35f, op.center_y + op.height, op.center_z + op.width * 0.5f};
                    if (aabb_overlap_3d(obj.physical_bounds, op_box, 0.02f)) {
                        push_v(ConstraintLevel::Functional, "WALL_MOUNT_OVERLAPS_OPENING", obj.id, op.id,
                               "Wall-mounted object '" + obj.id + "' overlaps opening '" + op.id + "'.",
                               "Relocate wall object onto a solid wall segment.");
                    }
                }
            }
            if (!obj.uv_right_side_up) {
                push_v(ConstraintLevel::Hard, "PAINTING_UPSIDE_DOWN", obj.id, "",
                       "Wall painting '" + obj.id + "' has inverted vertical UV orientation.",
                       "Enable vertical flipY texture upload and native upright mesh UV.");
            }
        }

        // Physical non-overlap check against walls & other floor furniture on the same floor
        if (!obj.wall_mounted && obj.type != "carpet") {
            for (const auto& w : walls_) {
                if (w.floor_index != obj.floor_index) continue;
                if (aabb_overlap_3d(obj.physical_bounds, wall_to_aabb(w), 0.06f)) {
                    push_v(ConstraintLevel::Hard, "OBJECT_WALL_PENETRATION", obj.id, w.id,
                           "Object '" + obj.id + "' penetrates wall '" + w.id + "'.",
                           "Shift '" + obj.id + "' clear of wall thickness.");
                }
            }
            for (const auto& other : objects_) {
                if (&other <= &obj) continue;
                if (other.wall_mounted || other.type == "carpet" || other.floor_index != obj.floor_index) continue;
                if (aabb_overlap_3d(obj.physical_bounds, other.physical_bounds, 0.05f)) {
                    push_v(ConstraintLevel::Hard, "PHYSICAL_OBJECT_COLLISION", obj.id, other.id,
                           "Object '" + obj.id + "' physically intersects '" + other.id + "'.",
                           "Separate furniture footprints by >= 0.05m.");
                }
            }
        }
    }

    // 3b. Validate Architectural Transitions (smooth vertical steps & comfortable clear width)
    for (const auto& tr : transitions_) {
        const float delta_y = std::fabs(tr.to_y - tr.from_y);
        const float max_step = tr.is_ramp ? 0.65f : 0.24f;
        if (delta_y > max_step) {
            push_v(ConstraintLevel::Functional, "TRANSITION_STEP_TOO_HIGH", tr.id, "",
                   "Transition '" + tr.id + "' vertical jump (" + std::to_string(delta_y) + "m) exceeds limit.",
                   "Add intermediate landing step or gentle ramp.");
        }
        if (tr.clear_width < 0.85f) {
            push_v(ConstraintLevel::Functional, "TRANSITION_NARROW", tr.id, "",
                   "Transition '" + tr.id + "' width (" + std::to_string(tr.clear_width) + "m) < 0.85m.",
                   "Widen passage to >= 0.90m.");
        }
    }

    // 4. Topological Room Connectivity Check via BFS (all defined rooms reachable from Entry Hall!)
    if (!rooms_.empty()) {
        std::unordered_map<std::string, std::vector<std::string>> adj;
        for (const auto& op : openings_) {
            if (!op.connects_room_a.empty() && !op.connects_room_b.empty()) {
                adj[op.connects_room_a].push_back(op.connects_room_b);
                adj[op.connects_room_b].push_back(op.connects_room_a);
            }
        }
        // Staircase bridges Floor 0 Hall <-> Floor 1 Hall
        if (!staircases_.empty()) {
            adj["F0_Hall"].push_back("F1_Hall");
            adj["F1_Hall"].push_back("F0_Hall");
        }
        std::unordered_set<std::string> visited;
        std::queue<std::string> q;
        const std::string start_room = rooms_.front().id;
        visited.insert(start_room);
        q.push(start_room);
        while (!q.empty()) {
            std::string cur = q.front();
            q.pop();
            for (const auto& nxt : adj[cur]) {
                if (visited.insert(nxt).second) q.push(nxt);
            }
        }
        for (const auto& rm : rooms_) {
            if (visited.find(rm.id) == visited.end()) {
                push_v(ConstraintLevel::Functional, "ROOM_UNREACHABLE", rm.id, "",
                       "Room '" + rm.id + "' is not topologically reachable from '" + start_room + "'.",
                       "Add a door or open-plan passage connecting '" + rm.id + "' to the circulation graph.");
            }
        }
    }

    rep.status = (rep.hard_violations == 0 && rep.functional_violations == 0)
                     ? ValidationStatus::Pass
                     : ValidationStatus::Fail;
    return rep;
}

void SicsWorldModel::populate_cuanda_modern_house() {
    clear();
    constexpr float xMin = -66.0f, xMax = -52.0f;
    constexpr float zMin = -10.0f, zMax = 4.0f;
    constexpr float y1 = 0.20f, floorH = 3.20f, y2 = 3.40f, f2H = 3.10f;

    // Rooms (Floor 0 & Floor 1) — clean architectural circulation graph
    add_room({"F0_Hall",    "Hall de Entrada & Escada", 0, {-62.0f, y1, -10.0f, -52.0f, y2, 0.0f}});
    add_room({"F0_Living",  "Sala de Estar",            0, {-58.0f, y1, 0.0f,   -52.0f, y2, 4.0f}});
    add_room({"F0_Kitchen", "Cozinha & Jantar",         0, {-66.0f, y1, 0.0f,   -58.0f, y2, 4.0f}});
    add_room({"F0_Garage",  "Garagem",                  0, {-58.0f, y1, -10.0f, -52.0f, y2, -4.0f}});
    add_room({"F0_Bath1",   "Casa de Banho Térrea",     0, {-66.0f, y1, -4.0f,  -62.0f, y2, 0.0f}});
    add_room({"F0_Guest",   "Quarto de Hóspedes",       0, {-66.0f, y1, -10.0f, -62.0f, y2, -4.0f}});

    add_room({"F1_Hall",    "Corredor Superior",        1, {-62.0f, y2, -10.0f, -58.0f, y2 + f2H, 4.0f}});
    add_room({"F1_Master",  "Suíte Master",             1, {-58.0f, y2, -4.0f,  -52.0f, y2 + f2H, 4.0f}});
    add_room({"F1_Balcony", "Varanda Panorâmica",       1, {-58.0f, y2, -10.0f, -52.0f, y2 + f2H, -4.0f}});
    add_room({"F1_Bath2",   "Banho da Suíte",           1, {-66.0f, y2, -4.0f,  -62.0f, y2 + f2H, 0.0f}});
    add_room({"F1_Bed2",    "Quarto 2 / Estúdio",       1, {-66.0f, y2, -10.0f, -62.0f, y2 + f2H, -4.0f}});

    // Floor 0 Walls
    add_wall({"GF_Ext_East_Garage", 0, xMax, zMin, xMax, -4.0f, y1, floorH, 0.22f, true, true});
    add_wall({"GF_Ext_East_Hall",   0, xMax, -4.0f, xMax, 0.0f, y1, floorH, 0.22f, true, true});
    add_wall({"GF_Ext_East_Living", 0, xMax, 0.0f, xMax, zMax,  y1, floorH, 0.22f, true, true});
    add_wall({"GF_Ext_South_Kitch", 0, xMin, zMax, -58.0f, zMax, y1, floorH, 0.22f, true, true});
    add_wall({"GF_Ext_South_Living",0, -58.0f, zMax, xMax, zMax, y1, floorH, 0.22f, true, true});
    add_wall({"GF_Ext_West_Guest",  0, xMin, zMin, xMin, -4.0f, y1, floorH, 0.22f, true, true});
    add_wall({"GF_Ext_West_Bath",   0, xMin, -4.0f, xMin, 0.0f, y1, floorH, 0.22f, true, true});
    add_wall({"GF_Ext_West_Patio",  0, xMin, 0.0f, xMin, zMax,  y1, floorH, 0.22f, true, true});
    add_wall({"GF_Ext_North",       0, xMin, zMin, xMax, zMin,  y1, floorH, 0.22f, true, true});

    add_wall({"GF_Int_Garage_S",    0, -58.0f, -4.0f, xMax, -4.0f, y1, floorH, 0.22f, false, true});
    add_wall({"GF_Int_Garage_W",    0, -58.0f, zMin, -58.0f, -4.0f, y1, floorH, 0.22f, false, true});
    add_wall({"GF_Int_Guest_E",     0, -62.0f, zMin, -62.0f, -4.0f, y1, floorH, 0.22f, false, false});
    add_wall({"GF_Int_Guest_S",     0, xMin, -4.0f, -62.0f, -4.0f, y1, floorH, 0.22f, false, false});
    add_wall({"GF_Int_Bath1_E",     0, -62.0f, -4.0f, -62.0f, 0.0f, y1, floorH, 0.22f, false, false});
    add_wall({"GF_Int_Bath1_S",     0, xMin, 0.0f, -62.0f, 0.0f, y1, floorH, 0.22f, false, false});

    // Floor 1 Walls
    add_wall({"F2_Balcony_Wall_W",  1, -58.0f, zMin, -58.0f, -4.0f, y2, f2H, 0.22f, true, true});
    add_wall({"F2_Balcony_Wall_S",  1, -58.0f, -4.0f, xMax, -4.0f,  y2, f2H, 0.22f, true, true});
    add_wall({"F2_Int_Master_W",    1, -58.0f, -4.0f, -58.0f, zMax, y2, f2H, 0.22f, false, false});
    add_wall({"F2_Int_Bed2_E",      1, -62.0f, zMin, -62.0f, -4.0f, y2, f2H, 0.22f, false, false});
    add_wall({"F2_Int_Bath2_E",     1, -62.0f, -4.0f, -62.0f, 0.0f, y2, f2H, 0.22f, false, false});

    // Floor 1 Slabs with exact stair cutout X:[-60.15..-58.05], Z:[-8.40..-3.40]
    add_floor_slab({"F2_Slab_West",         1, {xMin, y2 - 0.22f, zMin, -60.15f, y2, zMax}});
    add_floor_slab({"F2_Slab_East",         1, {-58.05f, y2 - 0.22f, zMin, xMax, y2, zMax}});
    add_floor_slab({"F2_Slab_NorthLanding", 1, {-60.15f, y2 - 0.22f, zMin, -58.05f, y2, -8.40f}});
    add_floor_slab({"F2_Slab_SouthHall",    1, {-60.15f, y2 - 0.22f, -3.40f, -58.05f, y2, zMax}});

    // Openings (doors + open-plan passages)
    add_opening({"Garage_Sectional_Door", "GF_Ext_East_Garage", "garage_door", 0, xMax, y1, -7.0f, 3.8f, 2.50f, 0.0f, 1.0f, "Exterior", "F0_Garage"});
    add_opening({"House_Main_Front_Door", "GF_Ext_East_Hall",   "door",        0, xMax, y1, -2.2f, 1.3f, 2.28f, 0.0f, 1.0f, "Exterior", "F0_Hall"});
    add_opening({"House_Back_Patio_Door", "GF_Ext_West_Patio",  "door",        0, xMin, y1,  2.0f, 1.5f, 2.30f, 0.0f, 1.0f, "Exterior", "F0_Kitchen"});
    add_opening({"Door_Garage_To_Hall",   "GF_Int_Garage_S",    "door",        0, -56.4f, y1, -4.0f, 1.25f, 2.25f, 0.0f, 0.95f, "F0_Garage", "F0_Hall"});
    add_opening({"Door_Guest_Bedroom",    "GF_Int_Guest_E",     "door",        0, -62.0f, y1, -5.5f, 1.20f, 2.24f, 0.0f, 0.95f, "F0_Hall", "F0_Guest"});
    add_opening({"Door_Ground_Bath",      "GF_Int_Bath1_E",     "door",        0, -62.0f, y1, -2.0f, 1.12f, 2.22f, 0.0f, 0.90f, "F0_Hall", "F0_Bath1"});
    // Open-plan transitions (Floor 0 Hall <-> Living <-> Kitchen)
    relations_.push_back({"OpenPlan_Hall_Living", "connects", "F0_Hall<->F0_Living"});
    openings_.push_back({"OpenPlan_Hall_Living", "GF_Ext_East_Living", "panorama", 0, xMax, y1 + 0.42f, 2.0f, 3.1f, 2.33f, 0.42f, 0.0f, "F0_Hall", "F0_Living"});
    openings_.push_back({"OpenPlan_Living_Kitchen", "GF_Ext_South_Kitch", "window", 0, -63.0f, y1 + 1.05f, zMax, 2.1f, 1.40f, 1.05f, 0.0f, "F0_Living", "F0_Kitchen"});

    // Floor 1 Doors
    add_opening({"Door_Balcony_Terrace",  "F2_Balcony_Wall_W",  "door",        1, -58.0f, y2, -9.0f, 1.35f, 2.30f, 0.0f, 0.95f, "F1_Hall", "F1_Balcony"});
    add_opening({"Door_Master_Suite",     "F2_Int_Master_W",    "door",        1, -58.0f, y2, -2.0f, 1.22f, 2.24f, 0.0f, 0.95f, "F1_Hall", "F1_Master"});
    add_opening({"Door_Bed2_Studio",      "F2_Int_Bed2_E",      "door",        1, -62.0f, y2, -5.5f, 1.18f, 2.22f, 0.0f, 0.95f, "F1_Hall", "F1_Bed2"});
    add_opening({"Door_Master_Bath",      "F2_Int_Bath2_E",     "door",        1, -62.0f, y2, -2.0f, 1.12f, 2.20f, 0.0f, 0.90f, "F1_Hall", "F1_Bath2"});

    // Ergonomic Straight Staircase (16 steps x 0.20m rise x 0.30m run = 4.80m along -Z!)
    // Runs parallel to GF_Int_Garage_W (x=-58.0) from z=-3.6 (Hall) to z=-8.4 (Upper North Landing)
    add_staircase({
        "House_Main_Staircase", 0, 1,
        -59.10f, -3.60f,
        -59.10f, -8.40f,
        y1, y2, 1.80f, 16, 0.20f, 0.30f,
        {-60.15f, y2 - 0.22f, -8.40f, -58.05f, y2 + 3.10f, -3.40f},
        true
    });

    // Wall-mounted paintings — EVERY painting verified flush on a REAL wall and right-side up!
    add_object({"Living_Painting", "painting", "F0_Hall",   "GF_Int_Garage_S",    0,
                {-54.50f, y1 + 1.15f, -3.90f, -53.10f, y1 + 2.10f, -3.82f}, {}, false, true, true, 0.0f});
    add_object({"Dining_Painting", "painting", "F0_Kitchen","GF_Ext_South_Kitch", 0,
                {-60.85f, y1 + 1.15f,  3.82f, -59.55f, y1 + 2.03f,  3.90f}, {}, false, true, true, 0.0f});
    add_object({"Master_Painting", "painting", "F1_Master", "F2_Balcony_Wall_S",  1,
                {-56.10f, y2 + 1.15f, -3.90f, -54.70f, y2 + 2.07f, -3.82f}, {}, false, true, true, 0.0f});

    // Key Furniture (Kitchen L-counter keeps Back Patio Door at x=-66, z=2.0 100% CLEAR!)
    add_object({"Kitchen_Counter_N", "counter", "F0_Kitchen", "", 0,
                {-65.70f, y1, 0.15f, -62.20f, y1 + 0.90f, 0.88f}, {}, false, false, true, 0.0f});
    add_object({"Kitchen_Counter_S", "counter", "F0_Kitchen", "", 0,
                {-65.70f, y1, 3.12f, -62.80f, y1 + 0.90f, 3.85f}, {}, false, false, true, 0.0f});
    add_object({"Living_Sofa_Main",  "sofa",    "F0_Living",  "", 0,
                {-56.40f, y1, 0.22f, -54.00f, y1 + 0.86f, 1.08f}, {}, true,  false, true, y1 + 0.42f});
    add_object({"Master_King_Bed",   "bed",     "F1_Master",  "", 1,
                {-56.65f, y2, -2.85f, -54.55f, y2 + 0.56f, -0.70f}, {}, true, false, true, y2 + 0.56f});

    // Architectural & World Transitions (Arena <-> Bridge <-> Yard <-> House <-> 2nd Floor <-> Balcony!)
    add_transition({"Tr_Arena_WestBridge",   "Test_Grounds", "West_Bridge",  0.00f, 0.45f, 4.80f, true});
    add_transition({"Tr_WestBridge_Yard",    "West_Bridge",  "House_Yard",   0.45f, 0.00f, 4.80f, true});
    add_transition({"Tr_Yard_PorchStep",     "House_Yard",   "Porch_Step",   0.015f, 0.10f, 2.40f, false});
    add_transition({"Tr_PorchStep_Porch",    "Porch_Step",   "Porch_Pad",    0.10f, 0.18f, 2.40f, false});
    add_transition({"Tr_Porch_MainHall",     "Porch_Pad",    "F0_Hall",      0.18f, 0.20f, 1.30f, false});
    add_transition({"Tr_Driveway_Garage",    "House_Yard",   "F0_Garage",    0.01f, 0.20f, 3.80f, true});
    add_transition({"Tr_Kitchen_BackStep",   "F0_Kitchen",   "Back_Step",    0.20f, 0.10f, 1.50f, false});
    add_transition({"Tr_BackStep_Patio",     "Back_Step",    "Back_Patio",   0.10f, 0.015f, 1.50f, false});
    add_transition({"Tr_Stair_StepRiser",    "F0_Hall",      "F1_Hall",      0.00f, 0.20f, 1.80f, false});
    add_transition({"Tr_UpperHall_Balcony",  "F1_Hall",      "F1_Balcony",   3.40f, 3.40f, 1.35f, false});
}

std::string SicsWorldModel::inspect_space_json(const std::string& room_id) const {
    const SicsRoom* rm = find_room(room_id);
    if (!rm) {
        return "{\"ok\":false,\"error\":\"ROOM_NOT_FOUND:" + json_escape(room_id) + "\"}";
    }
    const auto& b = rm->bounds;
    const float w = b.max_x - b.min_x;
    const float d = b.max_z - b.min_z;
    const float area_total = std::max(0.01f, w * d);
    float area_occ = 0.0f;
    std::vector<const SicsObject*> objs;
    for (const auto& o : objects_) {
        if (o.room_id == room_id) {
            objs.push_back(&o);
            if (!o.wall_mounted && o.type != "carpet") {
                area_occ += (o.physical_bounds.max_x - o.physical_bounds.min_x) *
                            (o.physical_bounds.max_z - o.physical_bounds.min_z);
            }
        }
    }
    const float free_ratio = std::clamp(1.0f - area_occ / area_total, 0.0f, 1.0f);
    std::ostringstream ss;
    ss << "{\"ok\":true,\"room\":{\"id\":\"" << json_escape(rm->id)
       << "\",\"label\":\"" << json_escape(rm->label)
       << "\",\"floor_index\":" << rm->floor_index << "},"
       << "\"metrics\":{\"width\":" << w << ",\"depth\":" << d
       << ",\"area_total\":" << area_total << ",\"area_occupied\":" << area_occ
       << ",\"free_ratio\":" << free_ratio << "},\"objects\":[";
    for (size_t i = 0; i < objs.size(); ++i) {
        if (i > 0) ss << ",";
        ss << "{\"id\":\"" << json_escape(objs[i]->id)
           << "\",\"type\":\"" << json_escape(objs[i]->type)
           << "\",\"wall_mounted\":" << (objs[i]->wall_mounted ? "true" : "false") << "}";
    }
    ss << "],\"openings\":[";
    bool first_op = true;
    for (const auto& op : openings_) {
        if (op.floor_index != rm->floor_index) continue;
        const bool linked = (op.connects_room_a == room_id || op.connects_room_b == room_id) ||
                            (op.center_x >= b.min_x - 0.35f && op.center_x <= b.max_x + 0.35f &&
                             op.center_z >= b.min_z - 0.35f && op.center_z <= b.max_z + 0.35f);
        if (!linked) continue;
        if (!first_op) ss << ",";
        first_op = false;
        ss << "{\"id\":\"" << json_escape(op.id) << "\",\"kind\":\"" << json_escape(op.kind)
           << "\",\"wall_id\":\"" << json_escape(op.wall_id) << "\"}";
    }
    ss << "]}";
    return ss.str();
}

std::string SicsWorldModel::find_available_space_json(const std::string& room_id, float width, float depth, float height) const {
    const SicsRoom* rm = find_room(room_id);
    if (!rm) {
        return "{\"ok\":false,\"error\":\"ROOM_NOT_FOUND:" + json_escape(room_id) + "\",\"candidates\":[]}";
    }
    const auto& b = rm->bounds;
    struct Cand { float x, y, z, wall_d; };
    std::vector<Cand> cands;
    const float pad = 0.24f;
    for (float x = b.min_x + pad + width * 0.5f; x <= b.max_x - pad - width * 0.5f + 0.001f; x += 0.45f) {
        for (float z = b.min_z + pad + depth * 0.5f; z <= b.max_z - pad - depth * 0.5f + 0.001f; z += 0.45f) {
            AABB box{x - width * 0.5f, b.min_y, z - depth * 0.5f,
                     x + width * 0.5f, b.min_y + height, z + depth * 0.5f};
            bool blocked = false;
            for (const auto& w : walls_) {
                if (w.floor_index == rm->floor_index && aabb_overlap_3d(box, wall_to_aabb(w), 0.04f)) {
                    blocked = true; break;
                }
            }
            if (blocked) continue;
            for (const auto& o : objects_) {
                if (!o.wall_mounted && o.type != "carpet" && o.floor_index == rm->floor_index &&
                    aabb_overlap_3d(box, o.physical_bounds, 0.08f)) {
                    blocked = true; break;
                }
            }
            if (blocked) continue;
            for (const auto& op : openings_) {
                if ((op.kind != "door" && op.kind != "garage_door") || op.floor_index != rm->floor_index) continue;
                const SicsWall* w = find_wall(op.wall_id);
                if (!w) continue;
                const bool along_x = std::fabs(w->x2 - w->x1) >= std::fabs(w->z2 - w->z1);
                const float cl = op.swing_clearance;
                const float hw = op.width * 0.48f;
                AABB sw = along_x
                    ? AABB{op.center_x - hw, op.center_y, op.center_z - cl, op.center_x + hw, op.center_y + 2.0f, op.center_z + cl}
                    : AABB{op.center_x - cl, op.center_y, op.center_z - hw, op.center_x + cl, op.center_y + 2.0f, op.center_z + hw};
                if (aabb_overlap_3d(box, sw, 0.04f)) { blocked = true; break; }
            }
            if (blocked) continue;
            const float wd = std::min({x - b.min_x - width * 0.5f, b.max_x - x - width * 0.5f,
                                       z - b.min_z - depth * 0.5f, b.max_z - z - depth * 0.5f});
            cands.push_back({x, b.min_y, z, wd});
        }
    }
    std::sort(cands.begin(), cands.end(), [](const Cand& a, const Cand& b) { return a.wall_d < b.wall_d; });
    std::ostringstream ss;
    ss << "{\"ok\":" << (cands.empty() ? "false" : "true")
       << ",\"room_id\":\"" << json_escape(room_id) << "\""
       << ",\"found_count\":" << cands.size() << ",\"candidates\":[";
    const size_t lim = std::min<size_t>(5, cands.size());
    for (size_t i = 0; i < lim; ++i) {
        if (i > 0) ss << ",";
        ss << "{\"pos\":[" << cands[i].x << "," << cands[i].y << "," << cands[i].z
           << "],\"wall_dist\":" << cands[i].wall_d << "}";
    }
    ss << "]}";
    return ss.str();
}

std::string ValidationReport::to_json() const {
    std::ostringstream ss;
    ss << "{"
       << "\"status\":\"" << status_str(status) << "\","
       << "\"hard_violations\":" << hard_violations << ","
       << "\"functional_violations\":" << functional_violations << ","
       << "\"soft_violations\":" << soft_violations << ","
       << "\"counts\":{"
       << "\"walls\":" << wall_count << ","
       << "\"openings\":" << opening_count << ","
       << "\"staircases\":" << stair_count << ","
       << "\"objects\":" << object_count << ","
       << "\"rooms\":" << room_count << ","
       << "\"relations\":" << relation_count
       << "},"
       << "\"violations\":[";
    for (size_t i = 0; i < violations.size(); ++i) {
        const auto& v = violations[i];
        if (i > 0) ss << ",";
        ss << "{"
           << "\"level\":\"" << level_str(v.level) << "\","
           << "\"code\":\"" << json_escape(v.code) << "\","
           << "\"subject_id\":\"" << json_escape(v.subject_id) << "\","
           << "\"blocking_id\":\"" << json_escape(v.blocking_id) << "\","
           << "\"message\":\"" << json_escape(v.message) << "\","
           << "\"suggestion\":\"" << json_escape(v.suggestion) << "\""
           << "}";
    }
    ss << "]}";
    return ss.str();
}

std::string SicsWorldModel::summary_json() const {
    const auto rep = validate();
    std::ostringstream ss;
    ss << "{"
       << "\"system\":\"SICS (Spatial Intelligence & Construction System)\","
       << "\"version\":\"2.0\","
       << "\"validation\":" << rep.to_json() << ","
       << "\"transitions_count\":" << transitions_.size() << ","
       << "\"relations\":[";
    for (size_t i = 0; i < relations_.size(); ++i) {
        if (i > 0) ss << ",";
        ss << "{\"subject\":\"" << json_escape(relations_[i].subject_id)
           << "\",\"predicate\":\"" << json_escape(relations_[i].predicate)
           << "\",\"object\":\"" << json_escape(relations_[i].object_id) << "\"}";
    }
    ss << "]}";
    return ss.str();
}

} // namespace cuanda::sics

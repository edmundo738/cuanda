#pragma once
// ============================================================================
// Cúanda Engine — SICS (Spatial Intelligence & Construction System) v1.0
// ============================================================================
// Independent C++20 geometric, topological & functional reasoning kernel.
// Provides:
//  1. Dual World Representation (Geometry + Semantic/Functional Relations Graph)
//  2. Three-Tier Constraint Hierarchy (Hard, Functional, Soft)
//  3. Parametric Staircase & Opening Planners with Clearance/Headroom Verification
//  4. Independent Validator returning structured PASS/FAIL evidence for AI Agents
// ============================================================================

#include <string>
#include <vector>

namespace cuanda::sics {

struct Vec3 {
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;
};

struct AABB {
    float min_x = 0.0f, min_y = 0.0f, min_z = 0.0f;
    float max_x = 0.0f, max_y = 0.0f, max_z = 0.0f;
};

enum class ConstraintLevel {
    Hard,       // Must never be violated (physics, attachment, real openings)
    Functional, // Object usability (door swing clearance, stair headroom, reachability)
    Soft        // Ergonomic / aesthetic preferences (alignment, balance)
};

enum class ValidationStatus {
    Pass,
    Fail,
    NotTested,
    Unknown
};

struct SicsWall {
    std::string id;
    int floor_index = 0;
    float x1 = 0.0f, z1 = 0.0f;
    float x2 = 0.0f, z2 = 0.0f;
    float y_base = 0.0f;
    float height = 3.2f;
    float thickness = 0.22f;
    bool exterior = false;
    bool structural = true;
};

struct SicsOpening {
    std::string id;
    std::string wall_id;
    std::string kind; // "door", "garage_door", "window", "panorama"
    int floor_index = 0;
    float center_x = 0.0f, center_y = 0.0f, center_z = 0.0f;
    float width = 1.2f;
    float height = 2.25f;
    float sill_y = 0.0f;
    float swing_clearance = 1.05f;
    std::string connects_room_a;
    std::string connects_room_b;
};

struct SicsFloorSlab {
    std::string id;
    int floor_index = 1;
    AABB bounds;
};

struct SicsStaircase {
    std::string id;
    int from_floor = 0;
    int to_floor = 1;
    float start_x = 0.0f, start_z = 0.0f;
    float end_x = 0.0f, end_z = 0.0f;
    float y_bottom = 0.0f;
    float y_top = 3.2f;
    float width = 1.6f;
    int step_count = 16;
    float step_rise = 0.20f;
    float step_run = 0.30f;
    AABB opening_cutout; // Expected cutout in upper floor slab
    bool has_opening_cutout = false;
};

struct SicsObject {
    std::string id;
    std::string type; // "bed", "sofa", "chair", "bench", "table", "counter", "painting", "tv", "wardrobe"
    std::string room_id;
    std::string attached_wall_id; // Required for paintings / wall-mounted TVs
    int floor_index = 0;
    AABB physical_bounds;
    AABB clearance_bounds;
    bool has_clearance = false;
    bool wall_mounted = false;
    bool uv_right_side_up = true;
    float seat_surface_y = 0.0f;
};

struct SicsRoom {
    std::string id;
    std::string label;
    int floor_index = 0;
    AABB bounds;
};

struct SpatialRelation {
    std::string subject_id;
    std::string predicate; // "attached_to", "located_in", "connects", "requires_clearance", "transitions"
    std::string object_id;
};

struct SicsTransition {
    std::string id;
    std::string from_zone;
    std::string to_zone;
    float from_y = 0.0f;
    float to_y = 0.0f;
    float clear_width = 1.2f;
    bool is_ramp = false;
};

struct ConstraintViolation {
    ConstraintLevel level = ConstraintLevel::Hard;
    std::string code;
    std::string subject_id;
    std::string blocking_id;
    std::string message;
    std::string suggestion;
};

struct StairPlanRequest {
    float y_bottom = 0.20f;
    float y_top = 3.40f;
    float avail_length = 5.20f;
    float avail_width = 1.80f;
    float max_step_rise = 0.20f;
    float min_step_run = 0.28f;
    float min_headroom = 2.05f;
};

struct StairPlanResult {
    bool feasible = false;
    std::string layout; // "straight", "L-shaped", "rejected"
    int step_count = 0;
    float step_rise = 0.0f;
    float step_run = 0.0f;
    float total_run = 0.0f;
    float required_opening_length = 0.0f;
    float required_opening_width = 0.0f;
    std::string reason;
};

struct ValidationReport {
    ValidationStatus status = ValidationStatus::NotTested;
    int hard_violations = 0;
    int functional_violations = 0;
    int soft_violations = 0;
    int wall_count = 0;
    int opening_count = 0;
    int stair_count = 0;
    int object_count = 0;
    int room_count = 0;
    int relation_count = 0;
    std::vector<ConstraintViolation> violations;

    std::string to_json() const;
};

class SicsWorldModel {
public:
    void clear();

    // Structured AI Tool / Builder operations
    void add_room(const SicsRoom& room);
    void add_wall(const SicsWall& wall);
    void add_floor_slab(const SicsFloorSlab& slab);
    void add_opening(const SicsOpening& opening);
    void add_staircase(const SicsStaircase& stair);
    void add_object(const SicsObject& obj);
    void add_transition(const SicsTransition& tr);
    bool undo_last_object();

    // Parametric planners
    static StairPlanResult plan_staircase(const StairPlanRequest& req);

    // Spatial queries & AI Tool responses
    const SicsWall* find_wall(const std::string& id) const;
    const SicsRoom* find_room(const std::string& id) const;
    float distance_point_to_wall_2d(float px, float pz, const SicsWall& w) const;
    bool wall_contains_opening(const SicsWall& w, const SicsOpening& op, float tol = 0.16f) const;
    std::string inspect_space_json(const std::string& room_id) const;
    std::string find_available_space_json(const std::string& room_id, float width, float depth, float height = 0.85f) const;

    // Populate the canonical Cúanda 2-story modern house model (mirrors wfc_house_builder.js)
    void populate_cuanda_modern_house();

    // Independent validator — audits geometry, topology & functionality without trusting builder claims
    ValidationReport validate() const;

    const std::vector<SicsWall>& walls() const { return walls_; }
    const std::vector<SicsOpening>& openings() const { return openings_; }
    const std::vector<SicsStaircase>& staircases() const { return staircases_; }
    const std::vector<SicsObject>& objects() const { return objects_; }
    const std::vector<SicsRoom>& rooms() const { return rooms_; }
    const std::vector<SicsTransition>& transitions() const { return transitions_; }
    const std::vector<SpatialRelation>& relations() const { return relations_; }

    std::string summary_json() const;

private:
    std::vector<SicsRoom> rooms_;
    std::vector<SicsWall> walls_;
    std::vector<SicsFloorSlab> slabs_;
    std::vector<SicsOpening> openings_;
    std::vector<SicsStaircase> staircases_;
    std::vector<SicsObject> objects_;
    std::vector<SicsTransition> transitions_;
    std::vector<SpatialRelation> relations_;
};

} // namespace cuanda::sics

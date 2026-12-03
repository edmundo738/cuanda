#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/math.hpp"

#include <cstdint>
#include <unordered_map>
#include <vector>

namespace cuanda {

// 2D Spatial Hash Broadphase for O(1) collision & interaction candidate queries.
// Scales cleanly from 35 entities in Test Grounds to 10,000+ entities across Luanda 60 km².
class SpatialHash2D {
public:
    explicit SpatialHash2D(float cell_size = 4.0f);

    void clear();
    void rebuild(const std::vector<Entity>& entities);
    void insert(uint32_t entity_index, const AABB& bounds);

    // Returns deduplicated indices into the entities vector whose AABB cells overlap query_box
    void query(const AABB& query_box, std::vector<uint32_t>& out_indices) const;

    size_t cell_count() const { return cells_.size(); }
    float cell_size() const { return cell_size_; }

private:
    static int64_t pack_cell(int32_t cx, int32_t cz);
    int32_t to_cell(float coord) const;

    float cell_size_;
    float inv_cell_size_;
    std::unordered_map<int64_t, std::vector<uint32_t>> cells_;
    mutable std::vector<uint32_t> visit_stamp_;
    mutable uint32_t current_stamp_ = 1;
};

} // namespace cuanda

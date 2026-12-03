#include "cuanda/spatial_hash.hpp"

#include <cmath>

namespace cuanda {

SpatialHash2D::SpatialHash2D(float cell_size)
    : cell_size_(cell_size > 0.25f ? cell_size : 4.0f),
      inv_cell_size_(1.0f / cell_size_) {}

int64_t SpatialHash2D::pack_cell(int32_t cx, int32_t cz) {
    return (static_cast<int64_t>(cx) << 32) | static_cast<uint32_t>(cz);
}

int32_t SpatialHash2D::to_cell(float coord) const {
    return static_cast<int32_t>(std::floor(coord * inv_cell_size_));
}

void SpatialHash2D::clear() {
    cells_.clear();
    visit_stamp_.clear();
    current_stamp_ = 1;
}

void SpatialHash2D::rebuild(const std::vector<Entity>& entities) {
    cells_.clear();
    visit_stamp_.assign(entities.size(), 0);
    current_stamp_ = 1;
    for (uint32_t i = 0; i < static_cast<uint32_t>(entities.size()); ++i) {
        insert(i, entities[i].world_aabb());
    }
}

void SpatialHash2D::insert(uint32_t entity_index, const AABB& bounds) {
    if (entity_index >= visit_stamp_.size()) {
        visit_stamp_.resize(static_cast<size_t>(entity_index) + 1, 0);
    }
    const int32_t min_x = to_cell(bounds.min.x);
    const int32_t max_x = to_cell(bounds.max.x);
    const int32_t min_z = to_cell(bounds.min.z);
    const int32_t max_z = to_cell(bounds.max.z);
    for (int32_t cz = min_z; cz <= max_z; ++cz) {
        for (int32_t cx = min_x; cx <= max_x; ++cx) {
            cells_[pack_cell(cx, cz)].push_back(entity_index);
        }
    }
}

void SpatialHash2D::query(const AABB& query_box, std::vector<uint32_t>& out_indices) const {
    out_indices.clear();
    if (++current_stamp_ == 0) {
        std::fill(visit_stamp_.begin(), visit_stamp_.end(), 0);
        current_stamp_ = 1;
    }

    const int32_t min_x = to_cell(query_box.min.x);
    const int32_t max_x = to_cell(query_box.max.x);
    const int32_t min_z = to_cell(query_box.min.z);
    const int32_t max_z = to_cell(query_box.max.z);

    for (int32_t cz = min_z; cz <= max_z; ++cz) {
        for (int32_t cx = min_x; cx <= max_x; ++cx) {
            auto it = cells_.find(pack_cell(cx, cz));
            if (it == cells_.end()) continue;
            for (uint32_t idx : it->second) {
                if (idx < visit_stamp_.size() && visit_stamp_[idx] != current_stamp_) {
                    visit_stamp_[idx] = current_stamp_;
                    out_indices.push_back(idx);
                }
            }
        }
    }
}

} // namespace cuanda

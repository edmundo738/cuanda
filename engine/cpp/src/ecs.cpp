#include "cuanda/ecs.hpp"

#include <cctype>

namespace cuanda {

Entity* WorldScene::find_by_id(uint32_t id) {
    for (auto& e : entities) {
        if (e.id == id) return &e;
    }
    return nullptr;
}

const Entity* WorldScene::find_by_id(uint32_t id) const {
    for (const auto& e : entities) {
        if (e.id == id) return &e;
    }
    return nullptr;
}

Entity* WorldScene::find_by_entity_id(const std::string& eid) {
    for (auto& e : entities) {
        if (e.entity_id == eid) return &e;
    }
    return nullptr;
}

const Entity* WorldScene::find_by_entity_id(const std::string& eid) const {
    for (const auto& e : entities) {
        if (e.entity_id == eid) return &e;
    }
    return nullptr;
}

std::string WorldScene::slugify_id(const std::string& name) {
    std::string out;
    out.reserve(name.size());
    bool last_us = false;
    for (char c : name) {
        unsigned char uc = static_cast<unsigned char>(c);
        if (std::isalnum(uc)) {
            out.push_back(static_cast<char>(std::tolower(uc)));
            last_us = false;
        } else if (!last_us && !out.empty()) {
            out.push_back('_');
            last_us = true;
        }
    }
    while (!out.empty() && out.back() == '_') out.pop_back();
    return out.empty() ? "entity" : out;
}

} // namespace cuanda

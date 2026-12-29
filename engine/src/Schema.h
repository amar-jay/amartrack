#pragma once
// Field schemas for every write route. The ApiServer validates request bodies
// against these (unknown fields and wrong types are rejected), and GET /api/schema
// publishes them so agents can discover object fields without reading source.

#include <json.hpp>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>

namespace amartrack {

using json = nlohmann::json;

struct FieldSpec {
    std::string name;
    std::string type;  // number | integer | string | boolean | object | array | notes | strings
    std::string description;
};

struct InvalidRequest : std::invalid_argument {
    using std::invalid_argument::invalid_argument;
};

const std::map<std::string, std::vector<FieldSpec>>& requestSchemas();
const std::vector<FieldSpec>& noteSchema();
const std::vector<FieldSpec>& automationPointSchema();

// Throws InvalidRequest when body has unknown or mistyped fields for the named schema.
void validateRequest(const std::string& schemaName, const json& body);

json schemasJson();

} // namespace amartrack

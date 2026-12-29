#include "Schema.h"

#include <set>

namespace amartrack {

namespace {
const std::vector<FieldSpec> kRegion = {
    {"offsetSeconds", "number", "Source position (seconds) heard at the clip's left edge"},
    {"sourceStartSeconds", "number", "Alias of offsetSeconds for region import"},
    {"sourceEndSeconds", "number", "Source end (seconds); sets the clip length when lengthBeats is omitted"},
    {"gainDb", "number", "Clip gain, -48 to +12 dB"},
    {"fadeInBeats", "number", "Fade-in length in beats"},
    {"fadeOutBeats", "number", "Fade-out length in beats"},
    {"pitchSemitones", "number", "Pitch shift, -24 to +24"},
    {"speedRatio", "number", "Playback speed, 0.25 to 4"},
    {"reverse", "boolean", "Play the region backwards"},
    {"tune", "tune", "Pitch correction: {scale: key|chromatic, strength 0-1, retuneMs, preserveVibrato, notes: [{startBeat, endBeat?, note|midi}], onlyListedNotes}, or false to restore the original"},
    {"muted", "boolean", "Mute the clip"},
};

std::vector<FieldSpec> join(std::vector<FieldSpec> a, const std::vector<FieldSpec>& b) {
    a.insert(a.end(), b.begin(), b.end());
    return a;
}
} // namespace

const std::vector<FieldSpec>& automationPointSchema() {
    static const std::vector<FieldSpec> s = {
        {"beat", "number", "Absolute arrangement beat"},
        {"value", "number", "dB for volume, -1..1 for pan, the parameter range for plugin targets"},
        {"curve", "number", "-1..1 shape of the segment to the next point; 0 is linear"},
    };
    return s;
}

const std::vector<FieldSpec>& noteSchema() {
    static const std::vector<FieldSpec> s = {
        {"id", "string", "Existing note ID (ignored when adding)"},
        {"pitch", "integer", "MIDI pitch 0-127"},
        {"startBeat", "number", "Position in the clip's source sequence, beats"},
        {"lengthBeats", "number", "Duration in beats (min 0.05)"},
        {"velocity", "integer", "1-127"},
    };
    return s;
}

const std::map<std::string, std::vector<FieldSpec>>& requestSchemas() {
    static const std::map<std::string, std::vector<FieldSpec>> s = {
        {"newSession", {{"name", "string", ""}, {"tempo", "number", "BPM 40-240"}, {"keyRoot", "integer", "0=C … 11=B"},
                        {"keyScale", "string", "major | minor"}}},
        {"loadTemplate", {{"template", "string", "lofi_sketch | house_groove | empty"}}},
        {"saveSession", {{"filePath", "string", "Absolute engine path; default sessions/<name>.tracktionedit"}}},
        {"loadSession", {{"filePath", "string", "Absolute engine path"}}},
        {"updateSession", {{"tempo", "number", "BPM"}, {"timeSigNumerator", "integer", ""}, {"timeSigDenominator", "integer", ""},
                           {"keyRoot", "integer", "0-11"}, {"keyScale", "string", "major | minor"},
                           {"loopEnabled", "boolean", ""}, {"loopStartBeat", "number", ""}, {"loopEndBeat", "number", ""},
                           {"playheadBeat", "number", ""}, {"masterVolumeDb", "number", ""}, {"masterPan", "number", "-1 to 1"}}},
        {"beginTransaction", {{"title", "string", "Shown on the review card"}, {"prompt", "string", "Why: the cue or intent"}}},
        {"abortTransaction", {}},
        {"addTrack", {{"name", "string", ""}, {"type", "string", "midi | drums | audio | bus (a return track for sends)"},
                      {"instrumentPreset", "string", "Synth or drum-kit preset"}, {"color", "string", "#rrggbb"}}},
        {"updateTrack", {{"name", "string", ""}, {"color", "string", ""}, {"volumeDb", "number", ""}, {"pan", "number", "-1 to 1"},
                         {"mute", "boolean", ""}, {"solo", "boolean", ""}, {"armed", "boolean", ""},
                         {"instrumentPreset", "string", ""}}},
        {"addMidiClip", {{"name", "string", ""}, {"startBeat", "number", "Arrangement beat"}, {"lengthBeats", "number", ""},
                         {"notes", "notes", "Initial notes"}}},
        {"addAudioClip", join({{"name", "string", ""}, {"sourceFile", "string", "Absolute engine path of a WAV"},
                               {"startBeat", "number", "Arrangement beat"},
                               {"lengthBeats", "number", "Timeline length; default the source (region) length"},
                               {"generateStyle", "string", "vinyl_texture | synth_riser | ambient_pad (generates audio)"},
                               {"bars", "integer", "Length for generateStyle"}}, kRegion)},
        {"updateClip", join({{"name", "string", ""}, {"startBeat", "number", ""}, {"lengthBeats", "number", ""}}, kRegion)},
        {"splitClip", {{"splitBeat", "number", "Arrangement beat strictly inside the clip"}}},
        {"duplicateClip", {{"targetStartBeat", "number", "Default: the clip's end"}}},
        {"addNotes", {{"notes", "notes", ""}}},
        {"replaceClipNotes", {{"notes", "notes", ""}}},
        {"updateNote", {{"pitch", "integer", ""}, {"startBeat", "number", ""}, {"lengthBeats", "number", ""}, {"velocity", "integer", ""}}},
        {"deleteNotes", {{"noteIds", "strings", ""}}},
        {"quantizeClip", {{"gridBeats", "number", "Default 0.25"}, {"strength", "number", "0-1, default 1"}}},
        {"humanizeClip", {{"timingBeats", "number", "Default 0.03"}, {"velocityRange", "integer", "Default 12"}}},
        {"transposeClip", {{"semitones", "integer", ""}}},
        {"addPlugin", {{"type", "string", "eq | compressor | reverb | delay | chorus | phaser | lowpass | highpass | pitchshift | "
                                          "impulse_response | deesser | vocal_chain (adds highpass, compressor, eq, de-esser, plate reverb)"}}},
        {"updatePlugin", {{"enabled", "boolean", ""},
                          {"parameters", "object", "Parameter ID → value; IDs are in the plugin's serialized parameters; unknown IDs are rejected"},
                          {"mode", "string", "lowpass | highpass (filter plugins)"},
                          {"impulseResponse", "string", "room | plate | hall, or an absolute engine WAV path (impulse_response plugins)"},
                          {"levelDb", "number", "Send level in dB, -60..6 (send plugins)"},
                          {"preFader", "boolean", "Move a send before/after the track fader"}}},
        {"addSend", {{"busTrackId", "string", "A track created with type bus"},
                     {"levelDb", "number", "Default -12"},
                     {"preFader", "boolean", "Default false (post-fader)"}}},
        {"addMarker", {{"name", "string", ""}, {"beat", "number", ""}, {"color", "string", ""}}},
        {"setAutomation", {{"target", "string", "volume | pan | plugin/<pluginId>/<paramId> (see getAutomation)"},
                           {"points", "points", "Replaces the lane; [] clears it"}}},
        {"bounce", {{"startBeat", "number", "Default 0"}, {"endBeat", "number", "Default: session end"},
                    {"trackIds", "strings", "Only these tracks (default: the mix, honouring mute/solo)"},
                    {"name", "string", "Asset and clip name"},
                    {"targetTrackId", "string", "Also place the bounce on this track (an edit)"},
                    {"placeAtBeat", "number", "Where to place it; default startBeat"}}},
        {"collectProject", {{"directory", "string", "Empty engine directory; default exports/<name>-<time>"},
                            {"zip", "boolean", "Also write <directory>.zip"}}},
        {"undo", {}},
        {"redo", {}},
        {"revertTransaction", {}},
    };
    return s;
}

namespace {
bool matches(const std::string& type, const json& v) {
    if (type == "number") return v.is_number();
    if (type == "integer") return v.is_number_integer() || (v.is_number_float() && v.get<double>() == static_cast<long long>(v.get<double>()));
    if (type == "string") return v.is_string();
    if (type == "boolean") return v.is_boolean();
    if (type == "object") return v.is_object();
    if (type == "strings") {
        if (!v.is_array()) return false;
        for (const auto& item : v) if (!item.is_string()) return false;
        return true;
    }
    if (type == "notes" || type == "points") return v.is_array();
    if (type == "tune") return v.is_object() || v.is_boolean();
    return true;
}

void check(const std::string& where, const std::vector<FieldSpec>& fields, const json& body) {
    static const std::set<std::string> meta = {"actor", "transactionToken", "expectedRevision", "dryRun", "force"};
    if (!body.is_object()) throw InvalidRequest(where + ": request body must be a JSON object");
    for (const auto& [key, value] : body.items()) {
        if (meta.count(key)) continue;
        const FieldSpec* spec = nullptr;
        for (const auto& f : fields) if (f.name == key) { spec = &f; break; }
        if (!spec) {
            std::string allowed;
            for (const auto& f : fields) allowed += (allowed.empty() ? "" : ", ") + f.name;
            throw InvalidRequest("Unknown field \"" + key + "\" for " + where + ". Allowed: " + (allowed.empty() ? "(none)" : allowed));
        }
        if (!matches(spec->type, value)) {
            throw InvalidRequest("Field \"" + key + "\" for " + where + " must be " + spec->type + ", got " + value.type_name());
        }
        if (spec->type == "notes" || spec->type == "points") {
            const auto& itemSchema = spec->type == "notes" ? noteSchema() : automationPointSchema();
            for (size_t i = 0; i < value.size(); ++i) {
                check(where + " " + key + "[" + std::to_string(i) + "]", itemSchema, value[i]);
            }
        }
    }
}
} // namespace

void validateRequest(const std::string& schemaName, const json& body) {
    auto it = requestSchemas().find(schemaName);
    if (it == requestSchemas().end()) return;
    check(schemaName, it->second, body);
}

json schemasJson() {
    auto fieldsJson = [](const std::vector<FieldSpec>& fields) {
        json props = json::object();
        for (const auto& f : fields) {
            json p;
            if (f.type == "notes") p = {{"type", "array"}, {"items", {{"$ref", "#/note"}}}};
            else if (f.type == "points") p = {{"type", "array"}, {"items", {{"$ref", "#/automationPoint"}}}};
            else if (f.type == "strings") p = {{"type", "array"}, {"items", {{"type", "string"}}}};
            else if (f.type == "tune") p = {{"type", json::array({"object", "boolean"})}};
            else p = {{"type", f.type}};
            if (!f.description.empty()) p["description"] = f.description;
            props[f.name] = p;
        }
        return json{{"type", "object"}, {"additionalProperties", false}, {"properties", props}};
    };
    json out = json::object();
    for (const auto& [name, fields] : requestSchemas()) out[name] = fieldsJson(fields);
    out["note"] = fieldsJson(noteSchema());
    out["automationPoint"] = fieldsJson(automationPointSchema());
    out["responses"] = {
        {"compact", "With ?compact=1 or X-Amartrack-Compact: 1, writes return {ok, revision, status, …result fields} "
                    "without the full session and history. Default responses include the full session."},
        {"transaction.audition", {
            {"scope", "passage | song | none"},
            {"startBeat", "Rendered range start (absolute beat, bar-aligned)"},
            {"endBeat", "Rendered range end"},
            {"songEndBeat", "End of the longer version; full-song renders cover 0..songEndBeat"},
            {"changedStartBeat", "First changed beat (passage scope)"},
            {"changedEndBeat", "Last changed beat (passage scope)"},
            {"before", "{startSeconds, endSeconds} of the range in the before version"},
            {"after", "{startSeconds, endSeconds} of the range in the after version"},
            {"passageAvailable", "Both passage WAVs rendered"},
            {"reason", "Why the scope is song or none"}}},
        {"audio", "GET /api/audio/transactions/{id}/{before|after}?scope=song|passage; song is the default and starts at beat 0"},
        {"revert", {
            {"ok", "true: {revertedId, plan, transaction (the new \"Revert: …\" transaction with diff and audition), session, history}"},
            {"plan", "[{id, action: delete | recreate | restore, entity | from/to}] for tracks, clips, notes, plugins, session, markers"},
            {"revert_conflict", "409 {conflicts: [{id, kind, reason, before, after, current, changedBy: [{id, title, actor}]}], plan}; nothing changed"},
            {"dryRun", "?dryRun=true or X-Amartrack-Dry-Run: the same response with dryRun: true, session unchanged"}}}
    };
    out["meta"] = {{"actor", "agent | musician"}, {"transactionToken", "Sent automatically by the SDK inside a transaction"},
                   {"expectedRevision", "Reject unless the session is at this revision"},
                   {"dryRun", "Validate and simulate without changing the session"},
                   {"force", "Replace an unsaved session (session replacement only)"}};
    return out;
}

} // namespace amartrack

#include "DiffEngine.h"
#include <map>
#include <set>

#include <chrono>
#include <cmath>
#include <ctime>
#include <iomanip>
#include <sstream>
#include <unordered_map>

namespace amartrack {

namespace {
bool approxEqual(double a, double b, double eps = 1e-3) {
    return std::fabs(a - b) <= eps;
}

std::string fmtNum(double v, int prec = 2) {
    std::ostringstream oss;
    oss << std::fixed << std::setprecision(prec) << v;
    return oss.str();
}

std::string noteNameFromRoot(int root) {
    static const char* names[12] = {"C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"};
    return names[((root % 12) + 12) % 12];
}

std::string makeNoteFingerprint(const json& n) {
    int p = n.value("pitch", 60);
    int b = static_cast<int>(std::llround(n.value("startBeat", 0.0) * 100.0));
    return std::to_string(p) + "@" + std::to_string(b);
}
} // namespace

std::string DiffEngine::nowIso8601() {
    auto now = std::chrono::system_clock::now();
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    std::tm tmUtc{};
    gmtime_r(&t, &tmUtc);
    std::ostringstream oss;
    oss << std::put_time(&tmUtc, "%Y-%m-%dT%H:%M:%SZ");
    return oss.str();
}

std::string DiffEngine::nextId() {
    ++counter_;
    std::ostringstream oss;
    oss << "tx_" << std::setw(4) << std::setfill('0') << counter_;
    return oss.str();
}

json DiffEngine::computeDiff(const json& beforeState, const json& afterState) {
    json diff;
    diff["tracksAdded"] = json::array();
    diff["tracksRemoved"] = json::array();
    diff["tracksModified"] = json::array();
    diff["clipsAdded"] = json::array();
    diff["clipsRemoved"] = json::array();
    diff["clipsModified"] = json::array();
    diff["pluginsChanged"] = json::array();
    diff["markersChanged"] = json::array();

    std::vector<std::string> summaryParts;

    // Tempo / TimeSig / Key
    double bTempo = beforeState.value("tempo", 120.0);
    double aTempo = afterState.value("tempo", 120.0);
    if (!approxEqual(bTempo, aTempo, 0.05)) {
        diff["tempoChanged"] = {{"before", bTempo}, {"after", aTempo}};
        summaryParts.push_back("Tempo " + fmtNum(bTempo, 0) + " -> " + fmtNum(aTempo, 0) + " BPM");
    }

    std::string bTs = std::to_string(beforeState.value("timeSigNumerator", 4)) + "/" +
                      std::to_string(beforeState.value("timeSigDenominator", 4));
    std::string aTs = std::to_string(afterState.value("timeSigNumerator", 4)) + "/" +
                      std::to_string(afterState.value("timeSigDenominator", 4));
    if (bTs != aTs) {
        diff["timeSigChanged"] = {{"before", bTs}, {"after", aTs}};
        summaryParts.push_back("Time sig " + bTs + " -> " + aTs);
    }

    std::string bKey = noteNameFromRoot(beforeState.value("keyRoot", 0)) + " " + beforeState.value("keyScale", "minor");
    std::string aKey = noteNameFromRoot(afterState.value("keyRoot", 0)) + " " + afterState.value("keyScale", "minor");
    if (bKey != aKey) {
        diff["keyChanged"] = {{"before", bKey}, {"after", aKey}};
        summaryParts.push_back("Key " + bKey + " -> " + aKey);
    }

    // Index tracks by ID
    std::unordered_map<std::string, json> beforeTracks;
    std::unordered_map<std::string, json> afterTracks;
    if (beforeState.contains("tracks") && beforeState["tracks"].is_array()) {
        for (const auto& t : beforeState["tracks"]) {
            beforeTracks[t.value("id", "")] = t;
        }
    }
    if (afterState.contains("tracks") && afterState["tracks"].is_array()) {
        for (const auto& t : afterState["tracks"]) {
            afterTracks[t.value("id", "")] = t;
        }
    }

    int totalNotesAdded = 0;
    int totalNotesRemoved = 0;
    int totalNotesModified = 0;

    // Added & modified tracks
    if (afterState.contains("tracks") && afterState["tracks"].is_array()) {
        for (const auto& at : afterState["tracks"]) {
            std::string tid = at.value("id", "");
            std::string tname = at.value("name", "Track");
            auto it = beforeTracks.find(tid);
            if (it == beforeTracks.end()) {
                diff["tracksAdded"].push_back({
                    {"trackId", tid},
                    {"name", tname},
                    {"type", at.value("type", "midi")},
                    {"instrumentPreset", at.value("instrumentPreset", "")}
                });
                // Also list clips created on the new track
                if (at.contains("clips") && at["clips"].is_array()) {
                    for (const auto& c : at["clips"]) {
                        int nc = (c.contains("notes") && c["notes"].is_array()) ? static_cast<int>(c["notes"].size()) : 0;
                        totalNotesAdded += nc;
                        diff["clipsAdded"].push_back({
                            {"clipId", c.value("id", "")},
                            {"trackId", tid},
                            {"trackName", tname},
                            {"name", c.value("name", "Clip")},
                            {"type", c.value("type", "midi")},
                            {"startBeat", c.value("startBeat", 0.0)},
                            {"lengthBeats", c.value("lengthBeats", 4.0)},
                            {"noteCount", nc}
                        });
                    }
                }
            } else {
                const auto& bt = it->second;
                std::vector<std::string> tChanges;
                if (bt.value("name", "") != tname) {
                    tChanges.push_back("Renamed: " + bt.value("name", "") + " -> " + tname);
                }
                if (!approxEqual(bt.value("volumeDb", 0.0), at.value("volumeDb", 0.0), 0.1)) {
                    tChanges.push_back("Volume: " + fmtNum(bt.value("volumeDb", 0.0), 1) + " -> " + fmtNum(at.value("volumeDb", 0.0), 1) + " dB");
                }
                if (!approxEqual(bt.value("pan", 0.0), at.value("pan", 0.0), 0.02)) {
                    tChanges.push_back("Pan: " + fmtNum(bt.value("pan", 0.0), 2) + " -> " + fmtNum(at.value("pan", 0.0), 2));
                }
                if (bt.value("mute", false) != at.value("mute", false)) {
                    tChanges.push_back(at.value("mute", false) ? "Muted" : "Unmuted");
                }
                if (bt.value("solo", false) != at.value("solo", false)) {
                    tChanges.push_back(at.value("solo", false) ? "Soloed" : "Unsoloed");
                }
                if (bt.value("instrumentPreset", "") != at.value("instrumentPreset", "")) {
                    tChanges.push_back("Preset: " + bt.value("instrumentPreset", "") + " -> " + at.value("instrumentPreset", ""));
                }
                {
                    std::map<std::string, json> bLanes, aLanes;
                    if (bt.contains("automation")) for (const auto& l : bt["automation"]) bLanes[l.value("target", "")] = l;
                    if (at.contains("automation")) for (const auto& l : at["automation"]) aLanes[l.value("target", "")] = l;
                    std::set<std::string> targets;
                    for (const auto& [k, _] : bLanes) targets.insert(k);
                    for (const auto& [k, _] : aLanes) targets.insert(k);
                    for (const auto& target : targets) {
                        auto b = bLanes.count(target) ? bLanes[target]["points"] : json::array();
                        auto a2 = aLanes.count(target) ? aLanes[target]["points"] : json::array();
                        if (b != a2) {
                            auto name = (aLanes.count(target) ? aLanes[target] : bLanes[target]).value("name", target);
                            tChanges.push_back(a2.empty() ? "Automation cleared: " + name
                                                          : "Automation: " + name + " (" + std::to_string(a2.size()) + " points)");
                        }
                    }
                }
                if (!tChanges.empty()) {
                    diff["tracksModified"].push_back({
                        {"trackId", tid},
                        {"name", tname},
                        {"changes", tChanges}
                    });
                }

                // Compare plugins
                std::unordered_map<std::string, json> bPlugs, aPlugs;
                if (bt.contains("plugins")) for (const auto& p : bt["plugins"]) bPlugs[p.value("id", "")] = p;
                if (at.contains("plugins")) for (const auto& p : at["plugins"]) aPlugs[p.value("id", "")] = p;

                for (const auto& [pid, ap] : aPlugs) {
                    auto pit = bPlugs.find(pid);
                    if (pit == bPlugs.end()) {
                        diff["pluginsChanged"].push_back({
                            {"trackId", tid}, {"trackName", tname},
                            {"pluginName", ap.value("name", "Plugin")},
                            {"action", "added"},
                            {"details", "Added " + ap.value("name", "Plugin")}
                        });
                    } else {
                        const auto& bp = pit->second;
                        std::vector<std::string> pChanges;
                        if (bp.value("enabled", true) != ap.value("enabled", true)) {
                            pChanges.push_back(ap.value("enabled", true) ? "Enabled" : "Bypassed");
                        }
                        if (bp.contains("parameters") && ap.contains("parameters")) {
                            std::unordered_map<std::string, double> bVals;
                            for (const auto& pr : bp["parameters"]) bVals[pr.value("id", "")] = pr.value("value", 0.0);
                            for (const auto& pr : ap["parameters"]) {
                                auto id = pr.value("id", "");
                                if (bVals.count(id) && !approxEqual(bVals[id], pr.value("value", 0.0), 0.01)) {
                                    pChanges.push_back(pr.value("name", id) + " -> " + pr.value("label", fmtNum(pr.value("value", 0.0))));
                                }
                            }
                        }
                        if (!pChanges.empty()) {
                            std::string det;
                            for (size_t i = 0; i < pChanges.size() && i < 3; ++i) {
                                if (i > 0) det += ", ";
                                det += pChanges[i];
                            }
                            diff["pluginsChanged"].push_back({
                                {"trackId", tid}, {"trackName", tname},
                                {"pluginName", ap.value("name", "Plugin")},
                                {"action", "modified"},
                                {"details", det}
                            });
                        }
                    }
                }
                for (const auto& [pid, bp] : bPlugs) {
                    if (!aPlugs.count(pid)) {
                        diff["pluginsChanged"].push_back({
                            {"trackId", tid}, {"trackName", tname},
                            {"pluginName", bp.value("name", "Plugin")},
                            {"action", "removed"},
                            {"details", "Removed " + bp.value("name", "Plugin")}
                        });
                    }
                }

                // Compare clips
                std::unordered_map<std::string, json> bClips, aClips;
                if (bt.contains("clips")) for (const auto& c : bt["clips"]) bClips[c.value("id", "")] = c;
                if (at.contains("clips")) for (const auto& c : at["clips"]) aClips[c.value("id", "")] = c;

                for (const auto& [cid, ac] : aClips) {
                    auto cit = bClips.find(cid);
                    if (cit == bClips.end()) {
                        int nc = (ac.contains("notes") && ac["notes"].is_array()) ? static_cast<int>(ac["notes"].size()) : 0;
                        totalNotesAdded += nc;
                        diff["clipsAdded"].push_back({
                            {"clipId", cid}, {"trackId", tid}, {"trackName", tname},
                            {"name", ac.value("name", "Clip")},
                            {"type", ac.value("type", "midi")},
                            {"startBeat", ac.value("startBeat", 0.0)},
                            {"lengthBeats", ac.value("lengthBeats", 4.0)},
                            {"noteCount", nc}
                        });
                    } else {
                        const auto& bc = cit->second;
                        std::vector<std::string> cChanges;
                        if (bc.value("name", "") != ac.value("name", "")) {
                            cChanges.push_back("Renamed to " + ac.value("name", ""));
                        }
                        if (!approxEqual(bc.value("startBeat", 0.0), ac.value("startBeat", 0.0), 0.01)) {
                            cChanges.push_back("Moved beat " + fmtNum(bc.value("startBeat", 0.0), 2) + " -> " + fmtNum(ac.value("startBeat", 0.0), 2));
                        }
                        if (!approxEqual(bc.value("lengthBeats", 0.0), ac.value("lengthBeats", 0.0), 0.01)) {
                            cChanges.push_back("Length " + fmtNum(bc.value("lengthBeats", 0.0), 2) + " -> " + fmtNum(ac.value("lengthBeats", 0.0), 2) + " beats");
                        }
                        if (bc.value("muted", false) != ac.value("muted", false)) {
                            cChanges.push_back(ac.value("muted", false) ? "Muted" : "Unmuted");
                        }
                        if (ac.value("type", "") == "audio") {
                            if (!approxEqual(bc.value("gainDb", 0.0), ac.value("gainDb", 0.0), 0.1)) {
                                cChanges.push_back("Gain " + fmtNum(bc.value("gainDb", 0.0), 1) + " -> " + fmtNum(ac.value("gainDb", 0.0), 1) + " dB");
                            }
                            if (!approxEqual(bc.value("fadeInBeats", 0.0), ac.value("fadeInBeats", 0.0), 0.02)) {
                                cChanges.push_back("Fade-in " + fmtNum(ac.value("fadeInBeats", 0.0), 2) + " beats");
                            }
                            if (!approxEqual(bc.value("fadeOutBeats", 0.0), ac.value("fadeOutBeats", 0.0), 0.02)) {
                                cChanges.push_back("Fade-out " + fmtNum(ac.value("fadeOutBeats", 0.0), 2) + " beats");
                            }
                            if (!approxEqual(bc.value("pitchSemitones", 0.0), ac.value("pitchSemitones", 0.0), 0.05)) {
                                cChanges.push_back("Pitch " + fmtNum(ac.value("pitchSemitones", 0.0), 1) + " st");
                            }
                            if (!approxEqual(bc.value("speedRatio", 1.0), ac.value("speedRatio", 1.0), 0.01)) {
                                cChanges.push_back("Speed " + fmtNum(ac.value("speedRatio", 1.0), 2) + "x");
                            }
                        }

                        // Diff MIDI notes
                        json notesAdded = json::array();
                        json notesRemoved = json::array();
                        json notesModified = json::array();

                        if (bc.contains("notes") && ac.contains("notes") && bc["notes"].is_array() && ac["notes"].is_array()) {
                            std::unordered_map<std::string, json> bNotesById, aNotesById;
                            for (const auto& n : bc["notes"]) bNotesById[n.value("id", makeNoteFingerprint(n))] = n;
                            for (const auto& n : ac["notes"]) aNotesById[n.value("id", makeNoteFingerprint(n))] = n;

                            for (const auto& [nid, an] : aNotesById) {
                                auto nit = bNotesById.find(nid);
                                if (nit == bNotesById.end()) {
                                    notesAdded.push_back(an);
                                } else {
                                    const auto& bn = nit->second;
                                    bool changed =
                                        bn.value("pitch", 0) != an.value("pitch", 0) ||
                                        !approxEqual(bn.value("startBeat", 0.0), an.value("startBeat", 0.0), 0.005) ||
                                        !approxEqual(bn.value("lengthBeats", 0.0), an.value("lengthBeats", 0.0), 0.005) ||
                                        bn.value("velocity", 0) != an.value("velocity", 0);
                                    if (changed) {
                                        notesModified.push_back({{"before", bn}, {"after", an}});
                                    }
                                }
                            }
                            for (const auto& [nid, bn] : bNotesById) {
                                if (!aNotesById.count(nid)) {
                                    notesRemoved.push_back(bn);
                                }
                            }
                        }

                        if (!notesAdded.empty()) {
                            cChanges.push_back("+" + std::to_string(notesAdded.size()) + " notes");
                            totalNotesAdded += static_cast<int>(notesAdded.size());
                        }
                        if (!notesRemoved.empty()) {
                            cChanges.push_back("-" + std::to_string(notesRemoved.size()) + " notes");
                            totalNotesRemoved += static_cast<int>(notesRemoved.size());
                        }
                        if (!notesModified.empty()) {
                            cChanges.push_back("~" + std::to_string(notesModified.size()) + " notes edited");
                            totalNotesModified += static_cast<int>(notesModified.size());
                        }

                        if (!cChanges.empty()) {
                            diff["clipsModified"].push_back({
                                {"clipId", cid}, {"trackId", tid}, {"trackName", tname},
                                {"name", ac.value("name", "Clip")},
                                {"changes", cChanges},
                                {"notesAdded", notesAdded},
                                {"notesRemoved", notesRemoved},
                                {"notesModified", notesModified}
                            });
                        }
                    }
                }
                for (const auto& [cid, bc] : bClips) {
                    if (!aClips.count(cid)) {
                        diff["clipsRemoved"].push_back({
                            {"clipId", cid}, {"trackId", tid}, {"trackName", tname},
                            {"name", bc.value("name", "Clip")}
                        });
                    }
                }
            }
        }
    }

    // Removed tracks
    if (beforeState.contains("tracks") && beforeState["tracks"].is_array()) {
        for (const auto& bt : beforeState["tracks"]) {
            std::string tid = bt.value("id", "");
            if (!afterTracks.count(tid)) {
                diff["tracksRemoved"].push_back({
                    {"trackId", tid},
                    {"name", bt.value("name", "Track")}
                });
            }
        }
    }

    // Compare markers
    std::unordered_map<std::string, json> bMarkers, aMarkers;
    if (beforeState.contains("markers")) for (const auto& m : beforeState["markers"]) bMarkers[m.value("id", "")] = m;
    if (afterState.contains("markers")) for (const auto& m : afterState["markers"]) aMarkers[m.value("id", "")] = m;
    for (const auto& [mid, am] : aMarkers) {
        if (!bMarkers.count(mid)) {
            diff["markersChanged"].push_back({{"action", "added"}, {"name", am.value("name", "")}, {"beat", am.value("beat", 0.0)}});
        }
    }
    for (const auto& [mid, bm] : bMarkers) {
        if (!aMarkers.count(mid)) {
            diff["markersChanged"].push_back({{"action", "removed"}, {"name", bm.value("name", "")}, {"beat", bm.value("beat", 0.0)}});
        }
    }

    // Build human-readable summary
    if (!diff["tracksAdded"].empty()) {
        summaryParts.push_back("+" + std::to_string(diff["tracksAdded"].size()) + " track" + (diff["tracksAdded"].size() > 1 ? "s" : ""));
    }
    if (!diff["tracksRemoved"].empty()) {
        summaryParts.push_back("-" + std::to_string(diff["tracksRemoved"].size()) + " track" + (diff["tracksRemoved"].size() > 1 ? "s" : ""));
    }
    if (!diff["clipsAdded"].empty()) {
        summaryParts.push_back("+" + std::to_string(diff["clipsAdded"].size()) + " clip" + (diff["clipsAdded"].size() > 1 ? "s" : ""));
    }
    if (!diff["clipsRemoved"].empty()) {
        summaryParts.push_back("-" + std::to_string(diff["clipsRemoved"].size()) + " clip" + (diff["clipsRemoved"].size() > 1 ? "s" : ""));
    }
    if (totalNotesAdded > 0) summaryParts.push_back("+" + std::to_string(totalNotesAdded) + " notes");
    if (totalNotesRemoved > 0) summaryParts.push_back("-" + std::to_string(totalNotesRemoved) + " notes");
    if (totalNotesModified > 0) summaryParts.push_back("~" + std::to_string(totalNotesModified) + " notes");
    if (!diff["pluginsChanged"].empty()) {
        summaryParts.push_back(std::to_string(diff["pluginsChanged"].size()) + " FX change" + (diff["pluginsChanged"].size() > 1 ? "s" : ""));
    }
    if (!diff["tracksModified"].empty() && summaryParts.empty()) {
        summaryParts.push_back(std::to_string(diff["tracksModified"].size()) + " track mix change" + (diff["tracksModified"].size() > 1 ? "s" : ""));
    }
    if (!diff["clipsModified"].empty() && summaryParts.empty()) {
        summaryParts.push_back(std::to_string(diff["clipsModified"].size()) + " clip edit" + (diff["clipsModified"].size() > 1 ? "s" : ""));
    }

    std::string summary;
    for (size_t i = 0; i < summaryParts.size(); ++i) {
        if (i > 0) summary += " · ";
        summary += summaryParts[i];
    }
    if (summary.empty()) summary = "Session updated";
    diff["summary"] = summary;

    return diff;
}

json DiffEngine::toPublicJson(const StoredTransaction& tx) {
    return {
        {"id", tx.id},
        {"revisionBefore", tx.revisionBefore},
        {"revisionAfter", tx.revisionAfter},
        {"actor", tx.actor},
        {"title", tx.title},
        {"prompt", tx.prompt},
        {"summary", tx.summary},
        {"timestamp", tx.timestamp},
        {"status", tx.status},
        {"diff", tx.diff},
        // True when the version can be fetched (rendered on demand from the snapshot if needed).
        {"hasBeforeAudio", !tx.beforeAudioPath.empty() || !tx.audition.is_null()},
        {"hasAfterAudio", !tx.afterAudioPath.empty() || !tx.audition.is_null()},
        {"audition", tx.audition}
    };
}

std::string DiffEngine::beginTransaction(const std::string& actor,
                                         const std::string& title,
                                         const std::string& prompt,
                                         int revisionBefore,
                                         const json& beforeSnapshot,
                                         const std::string& beforeEditXml,
                                         const json& beforeMeta,
                                         const std::string& beforeAudioPath) {
    ActiveTransaction act;
    act.id = nextId();
    act.revisionBefore = revisionBefore;
    act.actor = actor;
    act.title = title;
    act.prompt = prompt;
    act.beforeSnapshot = beforeSnapshot;
    act.beforeEditXml = beforeEditXml;
    act.beforeMeta = beforeMeta;
    act.beforeAudioPath = beforeAudioPath;
    active_ = std::move(act);
    return active_->id;
}

std::optional<StoredTransaction> DiffEngine::commitTransaction(int revisionAfter,
                                                               const json& afterSnapshot,
                                                               const std::string& afterEditXml,
                                                               const json& afterMeta,
                                                               const std::string& afterAudioPath) {
    if (!active_.has_value()) return std::nullopt;

    StoredTransaction tx;
    tx.id = active_->id;
    tx.revisionBefore = active_->revisionBefore;
    tx.revisionAfter = revisionAfter;
    tx.actor = active_->actor;
    tx.title = active_->title;
    tx.prompt = active_->prompt;
    tx.timestamp = nowIso8601();
    tx.status = (tx.actor == "agent") ? "pending_review" : "accepted";
    tx.diff = computeDiff(active_->beforeSnapshot, afterSnapshot);
    tx.summary = tx.diff.value("summary", tx.title);
    tx.beforeEditXml = active_->beforeEditXml;
    tx.afterEditXml = afterEditXml;
    tx.beforeMeta = active_->beforeMeta;
    tx.afterMeta = afterMeta;
    tx.beforeAudioPath = active_->beforeAudioPath;
    tx.afterAudioPath = afterAudioPath;

    active_.reset();
    history_.push_back(tx);
    return tx;
}

StoredTransaction DiffEngine::recordImmediate(const std::string& actor,
                                              const std::string& title,
                                              int revisionBefore,
                                              int revisionAfter,
                                              const json& beforeSnapshot,
                                              const json& afterSnapshot,
                                              const std::string& beforeEditXml,
                                              const std::string& afterEditXml,
                                              const json& beforeMeta,
                                              const json& afterMeta,
                                              const std::string& beforeAudioPath,
                                              const std::string& afterAudioPath) {
    StoredTransaction tx;
    tx.id = nextId();
    tx.revisionBefore = revisionBefore;
    tx.revisionAfter = revisionAfter;
    tx.actor = actor;
    tx.title = title;
    tx.timestamp = nowIso8601();
    tx.status = (actor == "agent") ? "pending_review" : "accepted";
    tx.diff = computeDiff(beforeSnapshot, afterSnapshot);
    tx.summary = tx.diff.value("summary", title);
    tx.beforeEditXml = beforeEditXml;
    tx.afterEditXml = afterEditXml;
    tx.beforeMeta = beforeMeta;
    tx.afterMeta = afterMeta;
    tx.beforeAudioPath = beforeAudioPath;
    tx.afterAudioPath = afterAudioPath;

    history_.push_back(tx);
    // Keep ledger bounded to last 100 entries for memory safety
    if (history_.size() > 100) {
        history_.erase(history_.begin());
    }
    return tx;
}

bool DiffEngine::acceptTransaction(const std::string& txId) {
    auto* tx = findTransactionMutable(txId);
    if (!tx) return false;
    tx->status = "accepted";
    return true;
}

bool DiffEngine::markReverted(const std::string& txId) {
    auto* tx = findTransactionMutable(txId);
    if (!tx) return false;
    tx->status = "reverted";
    return true;
}

void DiffEngine::setAfterAudioPath(const std::string& txId, const std::string& path) {
    if (auto* tx = findTransactionMutable(txId)) tx->afterAudioPath = path;
}

void DiffEngine::setBeforeAudioPath(const std::string& txId, const std::string& path) {
    if (auto* tx = findTransactionMutable(txId)) tx->beforeAudioPath = path;
}

const StoredTransaction* DiffEngine::findTransaction(const std::string& txId) const {
    for (const auto& tx : history_) {
        if (tx.id == txId) return &tx;
    }
    return nullptr;
}

StoredTransaction* DiffEngine::findTransactionMutable(const std::string& txId) {
    for (auto& tx : history_) {
        if (tx.id == txId) return &tx;
    }
    return nullptr;
}

json DiffEngine::historyJson() const {
    json arr = json::array();
    // Most recent first
    for (auto it = history_.rbegin(); it != history_.rend(); ++it) {
        arr.push_back(toPublicJson(*it));
    }
    return arr;
}

void DiffEngine::clear() {
    active_.reset();
    history_.clear();
}

} // namespace amartrack

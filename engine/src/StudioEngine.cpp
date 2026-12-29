#include "StudioEngine.h"
#include "DrumKitGenerator.h"
#include "SynthPresets.h"
#include "DeEsser.h"
#include "PitchAnalysis.h"

#include <algorithm>
#include <cstdio>
#include <iostream>
#include <cmath>
#include <random>
#include <sstream>
#include <unordered_set>
#include <set>
#include <map>

namespace amartrack {

namespace {

// Offline rendering runs on the message thread. Use Tracktion's synchronous
// audio processing so it cannot wait on a proxy timer on that same thread.
constexpr auto kStudioEditRole = te::Edit::proxiesDisabled;

// Custom headless-safe Tracktion UIBehaviour so Renderer::renderToFile works without GUI dialogs
class HeadlessUIBehaviour : public te::UIBehaviour {
public:
    void runTaskWithProgressBar(te::ThreadPoolJobWithProgress& task) override {
        while (task.runJob() != juce::ThreadPoolJob::jobHasFinished) {
            // Run synchronously to completion
        }
    }
};

// Custom EngineBehaviour avoiding crashes when running headless without hardware audio devices
class StudioEngineBehaviour : public te::EngineBehaviour {
public:
    bool autoInitialiseDeviceManager() override { return false; }
    bool enableReadAheadForTimeStretchNodes() override { return true; }
};

class StudioPropertyStorage : public te::PropertyStorage {
public:
    explicit StudioPropertyStorage(const juce::File& dir)
        : te::PropertyStorage("Amartrack"), dir_(dir) {
        dir_.createDirectory();
    }
    juce::File getAppPrefsFolder() override { return dir_; }
private:
    juce::File dir_;
};

const juce::Identifier kAmarId("amarId");
const juce::Identifier kAmarType("amarType");
const juce::Identifier kAmarColor("amarColor");
const juce::Identifier kAmarPreset("amarPreset");
const juce::Identifier kAmarArmed("amarArmed");
const juce::Identifier kAmarReversedFrom("amarReversedFrom");

std::string defaultTrackColor(int index) {
    static const char* palette[] = {
        "#f59e0b", "#22d3ee", "#a855f7", "#10b981",
        "#f43f5e", "#3b82f6", "#ec4899", "#84cc16"
    };
    return palette[index % 8];
}

double clampVal(double v, double lo, double hi) {
    return std::max(lo, std::min(hi, v));
}

} // namespace

// =============================================================================
// SessionMeta
// =============================================================================

json SessionMeta::toJson() const {
    json mArr = json::array();
    for (const auto& m : markers) {
        mArr.push_back({{"id", m.id}, {"name", m.name}, {"beat", m.beat}, {"color", m.color}});
    }
    return {
        {"id", id},
        {"name", name},
        {"keyRoot", keyRoot},
        {"keyScale", keyScale},
        {"playheadBeat", playheadBeat},
        {"loopEnabled", loopEnabled},
        {"loopStartBeat", loopStartBeat},
        {"loopEndBeat", loopEndBeat},
        {"minLengthBeats", minLengthBeats},
        {"markers", mArr}
    };
}

SessionMeta SessionMeta::fromJson(const json& j) {
    SessionMeta m;
    m.id = j.value("id", "session_1");
    m.name = j.value("name", "Untitled Session");
    m.keyRoot = j.value("keyRoot", 2);
    m.keyScale = j.value("keyScale", "minor");
    m.playheadBeat = j.value("playheadBeat", 0.0);
    m.loopEnabled = j.value("loopEnabled", true);
    m.loopStartBeat = j.value("loopStartBeat", 0.0);
    m.loopEndBeat = j.value("loopEndBeat", 16.0);
    m.minLengthBeats = j.value("minLengthBeats", 32.0);
    if (j.contains("markers") && j["markers"].is_array()) {
        for (const auto& mj : j["markers"]) {
            MarkerItem item;
            item.id = mj.value("id", "");
            item.name = mj.value("name", "Section");
            item.beat = mj.value("beat", 0.0);
            item.color = mj.value("color", "#f59e0b");
            m.markers.push_back(item);
        }
    }
    return m;
}

// =============================================================================
// StudioEngine Construction / Lifecycle
// =============================================================================

StudioEngine::StudioEngine(const juce::File& workspaceDir)
    : workspaceDir_(workspaceDir),
      sessionsDir_(workspaceDir.getChildFile("sessions")),
      drumKitDir_(workspaceDir.getChildFile("assets/drumkits")),
      audioDir_(workspaceDir.getChildFile("assets/audio")),
      renderCacheDir_(workspaceDir.getChildFile("cache/renders")) {
    workspaceDir_.createDirectory();
    sessionsDir_.createDirectory();
    drumKitDir_.createDirectory();
    audioDir_.createDirectory();
    renderCacheDir_.createDirectory();

    auto prefsDir = workspaceDir_.getChildFile("prefs");
    engine_ = std::make_unique<te::Engine>(
        "Amartrack",
        std::make_unique<HeadlessUIBehaviour>(),
        std::make_unique<StudioEngineBehaviour>());

    // Not in Tracktion's default built-ins; needed for convolution reverb (and to load
    // sessions that use it).
    engine_->getPluginManager().createBuiltInType<te::ImpulseResponsePlugin>();
    engine_->getPluginManager().createBuiltInType<DeEsserPlugin>();

    // Pre-generate studio drum kit WAVs so first track creation is instantaneous
    DrumKitGenerator::ensureDrumKit(drumKitDir_, "lofi");

    // Restore the working session from the crash-safe autosave. Only a workspace
    // without one starts from the default template. Restarting the engine (or its
    // container) must never replace the musician's session.
    autosaveFile_ = workspaceDir_.getChildFile("autosave").getChildFile("current.tracktionedit");
    if (!restoreAutosave()) {
        loadTemplate("lofi_sketch");
    }
}

StudioEngine::~StudioEngine() {
    if (edit_) {
        edit_->getTransport().stop(false, false);
        edit_.reset();
    }
    engine_.reset();
}

std::string StudioEngine::genId(const std::string& prefix) const {
    int n = idSeq_.fetch_add(1);
    return prefix + "_" + std::to_string(n);
}

std::string StudioEngine::ensureTrackId(te::AudioTrack& track) const {
    if (!track.state.hasProperty(kAmarId)) {
        track.state.setProperty(kAmarId, juce::String(genId("trk")), nullptr);
    }
    return track.state.getProperty(kAmarId).toString().toStdString();
}

std::string StudioEngine::ensureClipId(te::Clip& clip) const {
    if (!clip.state.hasProperty(kAmarId)) {
        clip.state.setProperty(kAmarId, juce::String(genId("clp")), nullptr);
    }
    return clip.state.getProperty(kAmarId).toString().toStdString();
}

std::string StudioEngine::ensureNoteId(te::MidiNote& note) const {
    if (!note.state.hasProperty(kAmarId)) {
        note.state.setProperty(kAmarId, juce::String(genId("nt")), nullptr);
    }
    return note.state.getProperty(kAmarId).toString().toStdString();
}

std::string StudioEngine::ensurePluginId(te::Plugin& plugin) const {
    if (!plugin.state.hasProperty(kAmarId)) {
        plugin.state.setProperty(kAmarId, juce::String(genId("plg")), nullptr);
    }
    return plugin.state.getProperty(kAmarId).toString().toStdString();
}

te::AudioTrack* StudioEngine::findTrackById(const std::string& trackId) const {
    if (!edit_) return nullptr;
    for (auto* track : te::getAudioTracks(*edit_)) {
        if (ensureTrackId(*track) == trackId) return track;
    }
    return nullptr;
}

te::Clip* StudioEngine::findClipById(const std::string& clipId, te::AudioTrack** outTrack) const {
    if (!edit_) return nullptr;
    for (auto* track : te::getAudioTracks(*edit_)) {
        for (auto* clip : track->getClips()) {
            if (ensureClipId(*clip) == clipId) {
                if (outTrack) *outTrack = track;
                return clip;
            }
        }
    }
    return nullptr;
}

te::Plugin* StudioEngine::findPluginById(te::AudioTrack& track, const std::string& pluginId) const {
    for (auto* p : track.pluginList.getPlugins()) {
        if (ensurePluginId(*p) == pluginId) return p;
    }
    return nullptr;
}

double StudioEngine::computeSessionLengthBeats() const {
    double maxBeat = std::max(meta_.minLengthBeats, meta_.loopEndBeat);
    if (edit_) {
        for (auto* track : te::getAudioTracks(*edit_)) {
            for (auto* clip : track->getClips()) {
                double endBeat = edit_->tempoSequence.toBeats(clip->getPosition().getEnd()).inBeats();
                maxBeat = std::max(maxBeat, std::ceil(endBeat / 4.0) * 4.0);
            }
        }
    }
    return std::max(16.0, maxBeat);
}

// =============================================================================
// Serialization
// =============================================================================

json StudioEngine::serializePlugin(te::Plugin& plugin) const {
    std::string pid = ensurePluginId(plugin);
    std::string ptype = plugin.getPluginType().toStdString();
    std::string friendlyType = ptype;
    if (ptype == te::FourOscPlugin::xmlTypeName) friendlyType = "four_osc";
    else if (ptype == te::SamplerPlugin::xmlTypeName) friendlyType = "sampler";
    else if (ptype == te::EqualiserPlugin::xmlTypeName) friendlyType = "equaliser";
    else if (ptype == te::CompressorPlugin::xmlTypeName) friendlyType = "compressor";
    else if (ptype == te::ReverbPlugin::xmlTypeName) friendlyType = "reverb";
    else if (ptype == te::DelayPlugin::xmlTypeName) friendlyType = "delay";
    else if (ptype == te::ChorusPlugin::xmlTypeName) friendlyType = "chorus";
    else if (ptype == te::LowPassPlugin::xmlTypeName) friendlyType = "lowpass";
    else if (ptype == te::PhaserPlugin::xmlTypeName) friendlyType = "phaser";
    else if (ptype == te::PitchShiftPlugin::xmlTypeName) friendlyType = "pitchshift";
    else if (ptype == te::ImpulseResponsePlugin::xmlTypeName) friendlyType = "impulse_response";
    else if (ptype == te::AuxSendPlugin::xmlTypeName) friendlyType = "send";
    else if (ptype == DeEsserPlugin::xmlTypeName) friendlyType = "deesser";

    json params = json::array();
    auto autoParams = plugin.getAutomatableParameters();
    // Limit FourOsc huge param list to the most musical, studio-critical parameters
    auto isKeyFourOscParam = [](const std::string& id) {
        static const std::unordered_set<std::string> keep = {
            "filterFreq", "filterResonance", "filterAmount",
            "ampAttack", "ampDecay", "ampSustain", "ampRelease",
            "reverbMix", "reverbSize", "delayMix", "delayFeedback",
            "chorusMix", "distortion", "masterLevel"
        };
        return keep.count(id) > 0;
    };

    for (auto* param : autoParams) {
        if (!param) continue;
        std::string paramId = param->paramID.toStdString();
        if (friendlyType == "four_osc" && !isKeyFourOscParam(paramId)) {
            continue;
        }
        auto range = param->getValueRange();
        params.push_back({
            {"id", paramId},
            {"name", param->getParameterName().toStdString()},
            {"value", param->getCurrentValue()},
            {"min", range.getStart()},
            {"max", range.getEnd()},
            {"defaultValue", param->getDefaultValue().value_or(param->getCurrentValue())},
            {"label", param->getCurrentValueAsString().toStdString()}
        });
    }

    json out = {
        {"id", pid},
        {"type", friendlyType},
        {"name", plugin.getName().toStdString()},
        {"enabled", plugin.isEnabled()},
        {"isInstrument", plugin.isSynth()},
        {"parameters", params}
    };
    if (auto* lp = dynamic_cast<te::LowPassPlugin*>(&plugin)) out["mode"] = lp->isLowPass() ? "lowpass" : "highpass";
    if (auto* ir = dynamic_cast<te::ImpulseResponsePlugin*>(&plugin)) out["impulseResponse"] = ir->name.get().toStdString();
    if (auto* send = dynamic_cast<te::AuxSendPlugin*>(&plugin)) {
        auto* busTrack = busTrackFor(send->getBusNumber());
        out["busTrackId"] = busTrack ? json(ensureTrackId(*busTrack)) : json(nullptr);
        out["bus"] = send->getBusNumber();
        out["levelDb"] = std::round(send->getGainDb() * 10.0) / 10.0;
        // Pre-fader when the send comes before the track's volume plugin.
        bool pre = true;
        if (auto* owner = plugin.getOwnerTrack()) {
            for (auto* p : owner->pluginList.getPlugins()) {
                if (p == &plugin) break;
                if (dynamic_cast<te::VolumeAndPanPlugin*>(p)) { pre = false; break; }
            }
        }
        out["preFader"] = pre;
    }
    return out;
}

json StudioEngine::serializeClip(te::Clip& clip, const std::string& trackId) const {
    std::string cid = ensureClipId(clip);
    auto pos = clip.getPosition();
    double startBeat = edit_->tempoSequence.toBeats(pos.getStart()).inBeats();
    double endBeat = edit_->tempoSequence.toBeats(pos.getEnd()).inBeats();
    double lengthBeats = std::max(0.25, endBeat - startBeat);

    std::string color = clip.state.getProperty(kAmarColor, "").toString().toStdString();
    if (color.empty()) {
        color = "#" + clip.getColour().toDisplayString(false).toStdString();
    }

    json j = {
        {"id", cid},
        {"trackId", trackId},
        {"name", clip.getName().toStdString()},
        {"color", color},
        {"startBeat", std::round(startBeat * 1000.0) / 1000.0},
        {"lengthBeats", std::round(lengthBeats * 1000.0) / 1000.0},
        {"muted", clip.isMuted()}
    };

    if (auto* midiClip = dynamic_cast<te::MidiClip*>(&clip)) {
        j["type"] = "midi";
        j["contentOffsetBeats"] = midiClip->getContentBeatAtTime(pos.getStart()).inBeats();
        json notesArr = json::array();
        auto& seq = midiClip->getSequence();
        for (auto* note : seq.getNotes()) {
            notesArr.push_back({
                {"id", ensureNoteId(*note)},
                {"pitch", note->getNoteNumber()},
                {"startBeat", std::round(note->getStartBeat().inBeats() * 1000.0) / 1000.0},
                {"lengthBeats", std::round(note->getLengthBeats().inBeats() * 1000.0) / 1000.0},
                {"velocity", note->getVelocity()}
            });
        }
        j["notes"] = notesArr;
    } else if (auto* waveClip = dynamic_cast<te::WaveAudioClip*>(&clip)) {
        j["type"] = "audio";
        auto srcFile = waveClip->getOriginalFile();
        j["sourceFile"] = srcFile.getFullPathName().toStdString();
        j["offsetSeconds"] = pos.getOffset().inSeconds();
        j["gainDb"] = waveClip->getGainDB();
        double bpm = edit_->tempoSequence.getTempo(0)->getBpm();
        double beatsPerSec = bpm / 60.0;
        j["fadeInBeats"] = std::round(waveClip->getFadeIn().inSeconds() * beatsPerSec * 1000.0) / 1000.0;
        j["fadeOutBeats"] = std::round(waveClip->getFadeOut().inSeconds() * beatsPerSec * 1000.0) / 1000.0;
        j["pitchSemitones"] = waveClip->getPitchChange();
        j["speedRatio"] = waveClip->getSpeedRatio();
        j["reversed"] = clip.state.hasProperty(kAmarReversedFrom);
        j["tuned"] = clip.state.hasProperty("amarTunedFrom");
        if (j["tuned"].get<bool>()) {
            j["tunedFrom"] = clip.state.getProperty("amarTunedFrom").toString().toStdString();
            try { j["tune"] = json::parse(clip.state.getProperty("amarTune").toString().toStdString()); } catch (...) {}
        }
        if (j["reversed"].get<bool>()) j["reversedFrom"] = clip.state.getProperty(kAmarReversedFrom).toString().toStdString();
        // Peaks cover the region the clip actually plays, not the whole source file.
        double regionStart = pos.getOffset().inSeconds();
        double regionLength = pos.getLength().inSeconds() * waveClip->getSpeedRatio();
        double sourceDuration = te::AudioFile(*engine_, srcFile).getLength();
        j["sourceDurationSeconds"] = std::round(sourceDuration * 1000.0) / 1000.0;
        j["sourceEndSeconds"] = std::round((regionStart + regionLength) * 1000.0) / 1000.0;
        j["peaks"] = cachedPeaks(srcFile, regionStart, regionLength, 160);
    } else {
        j["type"] = "midi";
        j["notes"] = json::array();
    }

    return j;
}

json StudioEngine::serializeTrack(te::AudioTrack& track, int index) const {
    std::string tid = ensureTrackId(track);
    std::string ttype = track.state.getProperty(kAmarType, "midi").toString().toStdString();
    std::string color = track.state.getProperty(kAmarColor, juce::String(defaultTrackColor(index))).toString().toStdString();
    std::string preset = track.state.getProperty(kAmarPreset, "rhodes").toString().toStdString();
    bool armed = static_cast<bool>(track.state.getProperty(kAmarArmed, false));

    float volDb = 0.0f;
    float pan = 0.0f;
    if (auto* vp = track.getVolumePlugin()) {
        volDb = te::volumeFaderPositionToDB(vp->getSliderPos());
        pan = vp->getPan();
    }

    json pluginsArr = json::array();
    for (auto* p : track.pluginList.getPlugins()) {
        if (!p) continue;
        // Skip internal Volume/LevelMeter from user FX rack list (controlled via channel strip fader/pan)
        if (dynamic_cast<te::VolumeAndPanPlugin*>(p) != nullptr ||
            dynamic_cast<te::LevelMeterPlugin*>(p) != nullptr ||
            dynamic_cast<te::AuxReturnPlugin*>(p) != nullptr) {
            continue;
        }
        pluginsArr.push_back(serializePlugin(*p));
    }

    json clipsArr = json::array();
    for (auto* clip : track.getClips()) {
        if (!clip) continue;
        clipsArr.push_back(serializeClip(*clip, tid));
    }

    return {
        {"id", tid},
        {"index", index},
        {"name", track.getName().toStdString()},
        {"type", ttype},
        {"color", color},
        {"volumeDb", std::round(volDb * 10.0) / 10.0},
        {"pan", std::round(pan * 100.0) / 100.0},
        {"mute", track.isMuted(false)},
        {"solo", track.isSolo(false)},
        {"armed", armed},
        {"instrumentPreset", preset},
        {"plugins", pluginsArr},
        {"clips", clipsArr},
        {"automation", serializeAutomation(track, false)},
        {"bus", busNumberOf(track) >= 0 ? json(busNumberOf(track)) : json(nullptr)}
    };
}

// =============================================================================
// Buses (aux return tracks) and sends
// =============================================================================

int StudioEngine::busNumberOf(te::AudioTrack& track) const {
    for (auto* p : track.pluginList.getPlugins()) {
        if (auto* ret = dynamic_cast<te::AuxReturnPlugin*>(p)) return ret->busNumber.get();
    }
    return -1;
}

te::AudioTrack* StudioEngine::busTrackFor(int bus) const {
    for (auto* t : te::getAudioTracks(*edit_)) if (busNumberOf(*t) == bus) return t;
    return nullptr;
}

json StudioEngine::addSend(const std::string& trackId, const std::string& busTrackId, double levelDb, bool preFader,
                           const std::string& actor) {
    auto* track = findTrackById(trackId);
    auto* bus = findTrackById(busTrackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};
    if (!bus) return {{"ok", false}, {"error", "Bus track not found: " + busTrackId}};
    int busNumber = busNumberOf(*bus);
    if (busNumber < 0) return {{"ok", false}, {"code", "invalid_argument"}, {"error", busTrackId + " is not a bus track (create one with addTrack type \"bus\")"}};
    if (busNumberOf(*track) >= 0) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "Sends from bus tracks are not supported"}};
    for (auto* p : track->pluginList.getPlugins()) {
        if (auto* s = dynamic_cast<te::AuxSendPlugin*>(p); s && s->getBusNumber() == busNumber) {
            return {{"ok", false}, {"code", "invalid_argument"},
                    {"error", "Track already sends to that bus (plugin " + ensurePluginId(*p) + "); change it with updatePlugin"}};
        }
    }

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    auto plugin = edit_->getPluginCache().createNewPlugin(te::AuxSendPlugin::xmlTypeName, {});
    auto* send = dynamic_cast<te::AuxSendPlugin*>(plugin.get());
    if (!send) return {{"ok", false}, {"error", "Could not create a send"}};
    send->busNumber = busNumber;
    send->setGainDb(static_cast<float>(clampVal(levelDb, -60.0, 6.0)));
    track->pluginList.insertPlugin(plugin, sendInsertIndex(*track, preFader), nullptr);
    ensurePluginId(*plugin);

    finalizeMutation(actor, "Send \"" + track->getName().toStdString() + "\" to \"" + bus->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"plugin", serializePlugin(*plugin)}, {"session", getSessionState()}};
}

int StudioEngine::sendInsertIndex(te::AudioTrack& track, bool preFader) const {
    // Pre-fader: just before the volume plugin. Post-fader: just after it (before the meter).
    auto plugins = track.pluginList.getPlugins();
    for (int i = 0; i < plugins.size(); ++i) {
        if (dynamic_cast<te::VolumeAndPanPlugin*>(plugins[i].get())) return preFader ? i : i + 1;
    }
    return plugins.size();
}

// =============================================================================
// Automation
// =============================================================================

std::vector<StudioEngine::AutomationTarget> StudioEngine::automationTargets(te::AudioTrack& track) const {
    std::vector<AutomationTarget> out;
    if (auto* vp = track.getVolumePlugin()) {
        if (vp->volParam) out.push_back({"volume", "Volume", "dB", -60.0, 6.0, vp->volParam.get()});
        if (vp->panParam) out.push_back({"pan", "Pan", "-1 left … 1 right", -1.0, 1.0, vp->panParam.get()});
    }
    for (auto* p : track.pluginList.getPlugins()) {
        if (dynamic_cast<te::VolumeAndPanPlugin*>(p) || dynamic_cast<te::LevelMeterPlugin*>(p)) continue;
        auto pid = ensurePluginId(*p);
        for (auto* param : p->getAutomatableParameters()) {
            if (!param) continue;
            auto range = param->getValueRange();
            if (dynamic_cast<te::AuxSendPlugin*>(p)) {
                out.push_back({"plugin/" + pid + "/" + param->paramID.toStdString(),
                               p->getName().toStdString() + " level", "dB", -60.0, 6.0, param, true});
                continue;
            }
            out.push_back({"plugin/" + pid + "/" + param->paramID.toStdString(),
                           p->getName().toStdString() + " " + param->getParameterName().toStdString(),
                           "parameter value", range.getStart(), range.getEnd(), param});
        }
    }
    return out;
}

double StudioEngine::automationToUser(const AutomationTarget& t, float raw) const {
    return (t.id == "volume" || t.faderDb) ? te::volumeFaderPositionToDB(raw) : raw;
}

float StudioEngine::automationFromUser(const AutomationTarget& t, double value) const {
    double v = clampVal(value, t.min, t.max);
    return (t.id == "volume" || t.faderDb) ? te::decibelsToVolumeFaderPosition(static_cast<float>(v)) : static_cast<float>(v);
}

json StudioEngine::serializeAutomation(te::AudioTrack& track, bool includeEmpty) const {
    json lanes = json::array();
    for (const auto& t : automationTargets(track)) {
        auto& curve = t.param->getCurve();
        int n = curve.getNumPoints();
        if (n == 0 && !includeEmpty) continue;
        json points = json::array();
        for (int i = 0; i < n; ++i) {
            double beat = edit_->tempoSequence.toBeats(curve.getPointTime(i)).inBeats();
            points.push_back({{"beat", std::round(beat * 1000.0) / 1000.0},
                              {"value", std::round(automationToUser(t, curve.getPointValue(i)) * 1000.0) / 1000.0},
                              {"curve", curve.getPointCurve(i)}});
        }
        json lane = {{"target", t.id}, {"name", t.name}, {"unit", t.unit}, {"min", t.min}, {"max", t.max}, {"points", points}};
        if (includeEmpty) lane["value"] = std::round(automationToUser(t, t.param->getCurrentValue()) * 1000.0) / 1000.0;
        lanes.push_back(lane);
    }
    return lanes;
}

json StudioEngine::getAutomation(const std::string& trackId) const {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};
    return {{"ok", true}, {"trackId", trackId}, {"lanes", serializeAutomation(*track, true)}};
}

json StudioEngine::setAutomation(const std::string& trackId, const std::string& target, const json& points,
                                 const std::string& actor) {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};
    auto targets = automationTargets(*track);
    const AutomationTarget* t = nullptr;
    for (const auto& candidate : targets) if (candidate.id == target) { t = &candidate; break; }
    if (!t) {
        return {{"ok", false}, {"code", "invalid_argument"},
                {"error", "Unknown automation target \"" + target + "\" on " + trackId
                          + ". Use volume, pan, or plugin/<pluginId>/<paramId> (see the track's automation targets)."}};
    }
    if (!points.is_array()) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "points must be an array"}};
    std::vector<std::tuple<double, double, double>> parsed;
    for (const auto& p : points) {
        double beat = p.value("beat", -1.0), value = p.value("value", 0.0), curve = p.value("curve", 0.0);
        if (beat < 0.0) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "Every point needs a nonnegative beat"}};
        if (value < t->min - 1e-9 || value > t->max + 1e-9) {
            return {{"ok", false}, {"code", "invalid_argument"},
                    {"error", "Value " + juce::String(value).toStdString() + " is outside " + t->name + " range ["
                              + juce::String(t->min).toStdString() + ", " + juce::String(t->max).toStdString() + "]"}};
        }
        if (curve < -1.0 || curve > 1.0) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "curve must be between -1 and 1"}};
        parsed.emplace_back(beat, value, curve);
    }
    std::sort(parsed.begin(), parsed.end());

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    auto& curveRef = t->param->getCurve();
    curveRef.clear();
    for (const auto& [beat, value, curve] : parsed) {
        curveRef.addPoint(edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(beat)),
                          automationFromUser(*t, value), static_cast<float>(curve));
    }

    finalizeMutation(actor, (parsed.empty() ? "Clear " : "Automate ") + t->name + " on \"" + track->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    json lane;
    for (const auto& l : serializeAutomation(*track, true)) if (l["target"] == target) lane = l;
    return {{"ok", true}, {"trackId", trackId}, {"lane", lane}, {"session", getSessionState()}};
}

json StudioEngine::getSessionState() const {
    double tempo = 120.0;
    int tsNum = 4, tsDen = 4;
    if (edit_) {
        if (auto* t = edit_->tempoSequence.getTempo(0)) tempo = t->getBpm();
        if (auto* ts = edit_->tempoSequence.getTimeSig(0)) {
            tsNum = ts->numerator.get();
            tsDen = ts->denominator.get();
        }
    }

    float masterVolDb = 0.0f;
    float masterPan = 0.0f;
    if (edit_) {
        if (auto vp = edit_->getMasterVolumePlugin()) {
            masterVolDb = te::volumeFaderPositionToDB(vp->getSliderPos());
            masterPan = vp->getPan();
        }
    }

    json tracksArr = json::array();
    if (edit_) {
        int idx = 0;
        for (auto* track : te::getAudioTracks(*edit_)) {
            tracksArr.push_back(serializeTrack(*track, idx++));
        }
    }

    json markersArr = json::array();
    for (const auto& m : meta_.markers) {
        markersArr.push_back({{"id", m.id}, {"name", m.name}, {"beat", m.beat}, {"color", m.color}});
    }

    return {
        {"id", meta_.id},
        {"name", meta_.name},
        {"filePath", currentEditFile_.getFullPathName().toStdString()},
        {"tempo", std::round(tempo * 100.0) / 100.0},
        {"timeSigNumerator", tsNum},
        {"timeSigDenominator", tsDen},
        {"keyRoot", meta_.keyRoot},
        {"keyScale", meta_.keyScale},
        {"lengthBeats", computeSessionLengthBeats()},
        {"loopEnabled", meta_.loopEnabled},
        {"loopStartBeat", meta_.loopStartBeat},
        {"loopEndBeat", meta_.loopEndBeat},
        {"playheadBeat", meta_.playheadBeat},
        {"isPlaying", edit_ ? edit_->getTransport().isPlaying() : false},
        {"canUndo", !undoStack_.empty()},
        {"canRedo", !redoStack_.empty()},
        {"revision", revision_},
        {"audioRevision", audioRevision_},
        {"markers", markersArr},
        {"tracks", tracksArr},
        {"masterVolumeDb", std::round(masterVolDb * 10.0) / 10.0},
        {"masterPan", std::round(masterPan * 100.0) / 100.0}
    };
}

// =============================================================================
// Snapshot / Undo / Redo / Transaction Infrastructure
// =============================================================================

std::string StudioEngine::exportEditXml() const {
    if (!edit_) return "";
    edit_->flushState();
    return edit_->state.toXmlString().toStdString();
}

bool StudioEngine::restoreFromSnapshot(const std::string& editXml, const json& metaJson) {
    if (editXml.empty()) return false;
    auto xml = juce::XmlDocument::parse(juce::String(editXml));
    if (!xml) return false;
    auto tree = juce::ValueTree::fromXml(*xml);
    if (!tree.isValid()) return false;

    if (edit_) {
        edit_->getTransport().stop(false, false);
    }

    edit_ = te::loadEditFromState(*engine_, tree, kStudioEditRole);
    if (!edit_) return false;

    // Reload SamplerPlugin buffers from disk after XML restore
    for (auto* track : te::getAudioTracks(*edit_)) {
        for (auto* p : track->pluginList.getPlugins()) {
            if (auto* sampler = dynamic_cast<te::SamplerPlugin*>(p)) {
                if (sampler->getNumSounds() == 0) {
                    std::string preset = track->state.getProperty(kAmarPreset, "drum_kit_lofi").toString().toStdString();
                    SynthPresets::loadDrumKitIntoSampler(*sampler, drumKitDir_, preset);
                }
            }
        }
    }

    meta_ = SessionMeta::fromJson(metaJson);
    return true;
}

void StudioEngine::pushUndoPoint(const std::string& editXml, const json& metaJson, int rev) {
    undoStack_.push_back({editXml, metaJson, rev});
    if (undoStack_.size() > 60) {
        undoStack_.erase(undoStack_.begin());
    }
    redoStack_.clear();
}

void StudioEngine::finalizeMutation(const std::string& actor, const std::string& title,
                                    const json& beforeState, const std::string& beforeXml,
                                    const json& beforeMeta, bool audioChanged) {
    int revBefore = revision_;
    ++revision_;
    if (audioChanged) ++audioRevision_;

    // If inside an active grouped transaction (e.g., an Agent turn), defer ledger commit until commitTransaction()
    if (!diffEngine_.hasActiveTransaction()) {
        pushUndoPoint(beforeXml, beforeMeta, revBefore);
        auto afterState = getSessionState();
        auto afterXml = exportEditXml();
        auto afterMeta = meta_.toJson();
        diffEngine_.recordImmediate(actor, title, revBefore, revision_,
                                    beforeState, afterState,
                                    beforeXml, afterXml,
                                    beforeMeta, afterMeta);
    }
    notifyChange();
}

void StudioEngine::notifyChange() {
    if (!restoring_ && !diffEngine_.hasActiveTransaction()) {
        autosave();
    }
    if (onChange_) {
        onChange_(getSessionState());
    }
}

// =============================================================================
// Session Safety: autosave, replacement guards, write ownership
// =============================================================================

namespace {
// Media references in an edit may be relative to the edit file. Snapshots written
// elsewhere (autosave, recovery) must resolve them against the original location.
void absolutizeSources(juce::ValueTree tree, const juce::File& baseDir) {
    static const juce::Identifier sourceId("source");
    if (tree.hasProperty(sourceId)) {
        auto value = tree.getProperty(sourceId).toString();
        if (value.isNotEmpty() && !value.startsWith("id:") && !juce::File::isAbsolutePath(value)) {
            tree.setProperty(sourceId, baseDir.getChildFile(value).getFullPathName(), nullptr);
        }
    }
    for (int i = 0; i < tree.getNumChildren(); ++i) absolutizeSources(tree.getChild(i), baseDir);
}

bool writeEditSnapshot(const juce::ValueTree& state, const juce::File& baseDir, const juce::File& target) {
    auto copy = state.createCopy();
    absolutizeSources(copy, baseDir);
    auto xml = copy.createXml();
    if (!xml) return false;
    target.getParentDirectory().createDirectory();
    auto temporary = target.getSiblingFile(target.getFileName() + ".tmp");
    if (!xml->writeTo(temporary)) return false;
    // rename(2) replaces the previous snapshot atomically.
    return std::rename(temporary.getFullPathName().toRawUTF8(), target.getFullPathName().toRawUTF8()) == 0;
}
} // namespace

void StudioEngine::autosave() {
    if (!edit_ || autosaveFile_ == juce::File()) return;
    edit_->flushState();
    auto state = edit_->state;
    state.setProperty("amartrackMeta", juce::String(meta_.toJson().dump()), nullptr);
    json info = {
        {"filePath", currentEditFile_.getFullPathName().toStdString()},
        {"revision", revision_},
        {"dirty", isDirty()},
        {"savedAt", juce::Time::getCurrentTime().toISO8601(true).toStdString()}
    };
    auto copy = state.createCopy();
    copy.setProperty("amartrackAutosave", juce::String(info.dump()), nullptr);
    if (!writeEditSnapshot(copy, currentEditFile_.getParentDirectory(), autosaveFile_)) {
        std::cerr << "[amartrack-engine] WARNING: autosave failed: " << autosaveFile_.getFullPathName() << std::endl;
    }
}

bool StudioEngine::restoreAutosave() {
    if (!autosaveFile_.existsAsFile()) return false;
    auto loaded = te::loadEditFromFile(*engine_, autosaveFile_, kStudioEditRole);
    if (!loaded) {
        // Keep the unreadable file for inspection rather than overwriting it.
        auto kept = autosaveFile_.getSiblingFile("unreadable-" + juce::String(juce::Time::currentTimeMillis()) + ".tracktionedit");
        autosaveFile_.moveFileTo(kept);
        std::cerr << "[amartrack-engine] Autosave could not be parsed; moved to " << kept.getFullPathName() << std::endl;
        return false;
    }
    edit_ = std::move(loaded);

    json info = json::object();
    try {
        info = json::parse(edit_->state.getProperty("amartrackAutosave", "{}").toString().toStdString());
    } catch (...) {}
    edit_->state.removeProperty("amartrackAutosave", nullptr);
    try {
        meta_ = SessionMeta::fromJson(json::parse(edit_->state.getProperty("amartrackMeta", "{}").toString().toStdString()));
    } catch (...) {
        meta_ = SessionMeta{};
    }
    if (meta_.id.empty()) meta_.id = genId("sess");

    auto path = info.value("filePath", std::string());
    currentEditFile_ = path.empty() ? sessionsDir_.getChildFile(genId("session") + ".tracktionedit") : juce::File(path);

    for (auto* track : te::getAudioTracks(*edit_)) {
        for (auto* p : track->pluginList.getPlugins()) {
            if (auto* sampler = dynamic_cast<te::SamplerPlugin*>(p)) {
                if (sampler->getNumSounds() == 0) {
                    std::string preset = track->state.getProperty(kAmarPreset, "drum_kit_lofi").toString().toStdString();
                    SynthPresets::loadDrumKitIntoSampler(*sampler, drumKitDir_, preset);
                }
            }
        }
    }

    revision_ = std::max(1, info.value("revision", 1)) + 1;
    savedRevision_ = info.value("dirty", true) ? -1 : revision_;
    ++audioRevision_;
    std::cout << "[amartrack-engine] Restored working session \"" << meta_.name << "\" from autosave"
              << (isDirty() ? " (unsaved changes)" : "") << std::endl;
    return true;
}

json StudioEngine::statusJson() const {
    json lock = nullptr;
    if (diffEngine_.hasActiveTransaction()) {
        lock = {{"transactionId", activeTxId_}, {"title", activeTxTitle_}, {"actor", activeTxActor_}};
    }
    return {
        {"sessionId", meta_.id},
        {"sessionName", meta_.name},
        {"filePath", currentEditFile_.getFullPathName().toStdString()},
        {"revision", revision_},
        {"dirty", isDirty()},
        {"lock", lock},
        {"autosavePath", autosaveFile_.getFullPathName().toStdString()}
    };
}

json StudioEngine::guardReplace(bool force, std::string& backupPath) {
    if (diffEngine_.hasActiveTransaction()) {
        return {{"ok", false}, {"code", "transaction_active"},
                {"error", "Cannot replace the session while transaction " + activeTxId_ + " (\"" + activeTxTitle_
                          + "\") is active. Commit or abort it first."},
                {"status", statusJson()}};
    }
    if (!isDirty() || !edit_) return nullptr;
    if (!force) {
        return {{"ok", false}, {"code", "unsaved_changes"},
                {"error", "The open session \"" + meta_.name + "\" has unsaved changes (revision "
                          + std::to_string(revision_) + "). Save it first, or pass force to replace it; "
                          "a recovery copy is kept in sessions/.recovery."},
                {"status", statusJson()}};
    }
    edit_->flushState();
    auto state = edit_->state.createCopy();
    state.setProperty("amartrackMeta", juce::String(meta_.toJson().dump()), nullptr);
    auto stamp = juce::Time::getCurrentTime().formatted("%Y%m%d-%H%M%S").toStdString();
    auto target = sessionsDir_.getChildFile(".recovery").getChildFile(
        juce::File::createLegalFileName(juce::String(meta_.name)) + "-" + juce::String(stamp) + "-r"
        + juce::String(revision_) + ".tracktionedit");
    if (!writeEditSnapshot(state, currentEditFile_.getParentDirectory(), target)) {
        return {{"ok", false}, {"code", "backup_failed"},
                {"error", "Refusing to replace the session: could not write recovery copy to "
                          + target.getFullPathName().toStdString()}};
    }
    backupPath = target.getFullPathName().toStdString();
    return nullptr;
}

// =============================================================================
// Bounce (render to a new asset) and Collect (portable bundle)
// =============================================================================

json StudioEngine::bounce(double startBeat, double endBeat, const std::vector<std::string>& trackIds,
                          const std::string& name, const std::string& targetTrackId, double placeAtBeat,
                          const std::string& actor) {
    if (!targetTrackId.empty() && !findTrackById(targetTrackId)) {
        return {{"ok", false}, {"code", "invalid_argument"}, {"error", "Target track not found: " + targetTrackId}};
    }
    auto label = name.empty() ? std::string("Bounce") : name;
    auto file = audioDir_.getChildFile("bounces").getChildFile(
        juce::File::createLegalFileName(juce::String(label)) + "-r" + juce::String(revision_) + "-" + juce::String(genId("b")) + ".wav");
    double endB = endBeat >= 0.0 ? endBeat : computeSessionLengthBeats();
    auto error = renderEditRangeToFile(file, startBeat, endB, trackIds);
    if (!error.empty()) return {{"ok", false}, {"code", "render_failed"}, {"error", error}};

    json provenance = {
        {"kind", "bounce"}, {"sessionId", meta_.id}, {"sessionName", meta_.name}, {"revision", revision_},
        {"startBeat", startBeat}, {"endBeat", endB}, {"trackIds", trackIds}, {"tempo", edit_->tempoSequence.getTempo(0)->getBpm()},
        {"createdAt", juce::Time::getCurrentTime().toISO8601(true).toStdString()}
    };
    file.withFileExtension("json").replaceWithText(provenance.dump(2));

    json out = {{"ok", true}, {"file", file.getFullPathName().toStdString()}, {"provenance", provenance}};
    if (!targetTrackId.empty()) {
        auto placed = addAudioClip(targetTrackId, label, file.getFullPathName().toStdString(),
                                   placeAtBeat >= 0.0 ? placeAtBeat : startBeat, -1.0, actor);
        if (!placed.value("ok", false)) return placed;
        out["clip"] = placed["clip"];
        out["session"] = placed["session"];
    }
    return out;
}

json StudioEngine::collectProject(const std::string& directory, bool zip) {
    if (!edit_) return {{"ok", false}, {"error", "No session is open"}};
    auto legal = juce::File::createLegalFileName(juce::String(meta_.name));
    auto stamp = juce::Time::getCurrentTime().formatted("%Y%m%d-%H%M%S");
    juce::File dest = directory.empty()
        ? workspaceDir_.getChildFile("exports").getChildFile(legal + "-" + stamp)
        : juce::File(directory);
    if (dest.exists() && dest.getNumberOfChildFiles(juce::File::findFilesAndDirectories) > 0) {
        return {{"ok", false}, {"code", "invalid_argument"}, {"error", "Bundle directory is not empty: " + dest.getFullPathName().toStdString()}};
    }
    auto media = dest.getChildFile("media");
    media.createDirectory();

    edit_->flushState();
    auto state = edit_->state.createCopy();
    state.setProperty("amartrackMeta", juce::String(meta_.toJson().dump()), nullptr);
    absolutizeSources(state, currentEditFile_.getParentDirectory());

    json assets = json::array();
    json missing = json::array();
    std::map<std::string, std::string> copied;  // absolute source -> relative bundle path
    std::function<void(juce::ValueTree)> visit = [&](juce::ValueTree tree) {
        static const juce::Identifier sourceId("source");
        if (tree.hasProperty(sourceId)) {
            auto value = tree.getProperty(sourceId).toString();
            juce::File f(value);
            if (value.isNotEmpty() && juce::File::isAbsolutePath(value)) {
                auto key = f.getFullPathName().toStdString();
                if (!copied.count(key)) {
                    if (!f.existsAsFile()) {
                        missing.push_back(key);
                        copied[key] = "";
                    } else {
                        auto hash = juce::SHA256(f).toHexString().substring(0, 12);
                        auto rel = "media/" + hash + "-" + f.getFileName();
                        f.copyFileTo(dest.getChildFile(rel));
                        copied[key] = rel.toStdString();
                        assets.push_back({{"path", rel.toStdString()}, {"originalPath", key},
                                          {"sha256", juce::SHA256(f).toHexString().toStdString()}, {"bytes", f.getSize()}});
                    }
                }
                if (!copied[key].empty()) tree.setProperty(sourceId, juce::String(copied[key]), nullptr);
            }
        }
        for (int i = 0; i < tree.getNumChildren(); ++i) visit(tree.getChild(i));
    };
    visit(state);

    auto editFile = dest.getChildFile(legal + ".tracktionedit");
    auto xml = state.createXml();
    if (!xml || !xml->writeTo(editFile)) return {{"ok", false}, {"error", "Failed to write bundled edit"}};

    // Verify the relocated bundle: every relative reference must resolve beside the edit.
    json unresolved = json::array();
    for (const auto& [_, rel] : copied) {
        if (!rel.empty() && !dest.getChildFile(rel).existsAsFile()) unresolved.push_back(rel);
    }
    json manifest = {{"session", meta_.name}, {"edit", editFile.getFileName().toStdString()},
                     {"revision", revision_}, {"createdAt", juce::Time::getCurrentTime().toISO8601(true).toStdString()},
                     {"assets", assets}, {"missing", missing}};
    dest.getChildFile("manifest.json").replaceWithText(manifest.dump(2));

    // ok means the bundle was written; complete means every referenced file is inside it.
    json out = {{"ok", true}, {"complete", missing.empty() && unresolved.empty()},
                {"directory", dest.getFullPathName().toStdString()},
                {"edit", editFile.getFullPathName().toStdString()}, {"assets", assets.size()},
                {"missing", missing}, {"unresolved", unresolved}};
    if (zip) {
        juce::ZipFile::Builder builder;
        for (const auto& f : dest.findChildFiles(juce::File::findFiles, true)) {
            builder.addFile(f, 6, legal + "/" + f.getRelativePathFrom(dest).replaceCharacter('\\', '/'));
        }
        auto zipFile = dest.getSiblingFile(dest.getFileName() + ".zip");
        zipFile.deleteFile();
        juce::FileOutputStream stream(zipFile);
        if (!stream.openedOk() || !builder.writeToStream(stream, nullptr)) {
            out["zipError"] = "Bundle written, but the zip could not be created";
        } else {
            stream.flush();
            out["zip"] = zipFile.getFullPathName().toStdString();
        }
    }
    return out;
}

json StudioEngine::dryRun(const std::function<json()>& mutation) {
    // Simulate on the live edit, then restore everything: edit, meta, revisions,
    // undo/redo, review history, and caches. No events or autosave are emitted.
    auto xml = exportEditXml();
    auto meta = meta_.toJson();
    auto revision = revision_, audioRevision = audioRevision_, saved = savedRevision_;
    auto undo = undoStack_, redo = redoStack_;
    auto diff = diffEngine_;
    auto callback = std::move(onChange_);
    onChange_ = nullptr;
    bool previousRestoring = restoring_;
    restoring_ = true;
    json result;
    try {
        result = mutation();
    } catch (...) {
        result = {{"ok", false}, {"error", "Mutation threw during dry run"}};
    }
    restoreFromSnapshot(xml, meta);
    revision_ = revision; audioRevision_ = audioRevision; savedRevision_ = saved;
    undoStack_ = std::move(undo); redoStack_ = std::move(redo);
    diffEngine_ = std::move(diff);
    onChange_ = std::move(callback);
    restoring_ = previousRestoring;
    result.erase("session");
    result.erase("history");
    result["dryRun"] = true;
    return result;
}

json StudioEngine::checkWrite(const json& guard) const {
    if (diffEngine_.hasActiveTransaction() && !activeTxToken_.empty()) {
        auto token = guard.is_object() && guard.contains("transactionToken") && guard["transactionToken"].is_string()
            ? guard["transactionToken"].get<std::string>() : std::string();
        if (token != activeTxToken_) {
            return {{"ok", false}, {"code", "transaction_locked"},
                    {"error", "The session is locked by transaction " + activeTxId_ + " (\"" + activeTxTitle_
                              + "\", " + activeTxActor_ + "). Wait for it to finish, or abort it with force."},
                    {"status", statusJson()}};
        }
    }
    if (guard.is_object() && guard.contains("expectedRevision") && !guard["expectedRevision"].is_null()) {
        int expected = guard["expectedRevision"].is_number_integer() ? guard["expectedRevision"].get<int>() : -1;
        if (expected != revision_) {
            return {{"ok", false}, {"code", "revision_conflict"},
                    {"error", "Expected session revision " + guard["expectedRevision"].dump() + " but it is at "
                              + std::to_string(revision_) + ". Re-inspect the session and retry."},
                    {"status", statusJson()}};
        }
    }
    return nullptr;
}

bool StudioEngine::checkTransactionOwner(const json& guard, bool force, json& error) const {
    if (!diffEngine_.hasActiveTransaction() || activeTxToken_.empty() || force) return true;
    auto token = guard.value("transactionToken", std::string());
    if (token == activeTxToken_) return true;
    error = {{"ok", false}, {"code", "transaction_locked"},
             {"error", "Transaction " + activeTxId_ + " (\"" + activeTxTitle_ + "\") belongs to another client. "
                       "Pass its transactionToken, or force to abort it."},
             {"status", statusJson()}};
    return false;
}

json StudioEngine::beginTransaction(const std::string& actor, const std::string& title,
                                    const std::string& prompt) {
    if (diffEngine_.hasActiveTransaction()) {
        return {{"ok", false}, {"error", "A transaction is already active; commit or abort it before beginning another"}};
    }
    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    // No render at begin: the audition passage is only known at commit, and the
    // "before" version is rendered from this snapshot then (or on demand).
    std::string beforeAudioPath;

    std::string txId = diffEngine_.beginTransaction(
        actor, title, prompt, revision_,
        beforeState, beforeXml, beforeMeta, beforeAudioPath);

    // The token identifies the owner. While the transaction is active, the HTTP API
    // only admits writes, commit and abort that present it.
    activeTxToken_ = juce::Uuid().toString().toStdString();
    activeTxId_ = txId;
    activeTxTitle_ = title;
    activeTxActor_ = actor;

    return {{"ok", true}, {"transactionId", txId}, {"transactionToken", activeTxToken_},
            {"revisionBefore", revision_}};
}

json StudioEngine::commitTransaction() {
    if (!diffEngine_.hasActiveTransaction()) {
        return {{"ok", false}, {"error", "No active transaction"}};
    }

    auto active = *diffEngine_.activeTransaction();
    // Push single grouped undo point representing the entire transaction!
    pushUndoPoint(active.beforeEditXml, active.beforeMeta, active.revisionBefore);

    ++revision_;
    ++audioRevision_;

    auto afterState = getSessionState();
    auto afterXml = exportEditXml();
    auto afterMeta = meta_.toJson();

    // Passage-scoped A/B: render only the bars that changed (padded, bar-aligned),
    // both versions over the same beat range so they line up in song time.
    auto audition = computeAuditionRange(active.beforeSnapshot, afterState);
    std::string beforePassage, afterPassage;
    if (audition["scope"] != "none") {
        double a = audition["startBeat"], b = audition["endBeat"];
        auto beforeFile = renderCacheDir_.getChildFile("before_passage_" + active.id + ".wav");
        auto afterFile = renderCacheDir_.getChildFile("after_passage_" + active.id + ".wav");
        auto beforeError = renderSnapshotRange(active.beforeEditXml, a, b, beforeFile);
        auto afterError = renderEditRangeToFile(afterFile, a, b);
        if (beforeError.empty()) beforePassage = beforeFile.getFullPathName().toStdString();
        else audition["beforeError"] = beforeError;
        if (afterError.empty()) afterPassage = afterFile.getFullPathName().toStdString();
        else audition["afterError"] = afterError;
    }
    // Seconds per version: a tempo change inside the transaction moves the same beats.
    auto secondsIn = [](const json& state, double beat) { return beat * 60.0 / std::max(1.0, state.value("tempo", 120.0)); };
    double a = audition["startBeat"], b = audition["endBeat"];
    audition["before"] = {{"startSeconds", secondsIn(active.beforeSnapshot, a)}, {"endSeconds", secondsIn(active.beforeSnapshot, b)}};
    audition["after"] = {{"startSeconds", secondsIn(afterState, a)}, {"endSeconds", secondsIn(afterState, b)}};
    audition["passageAvailable"] = !beforePassage.empty() && !afterPassage.empty();

    auto committed = diffEngine_.commitTransaction(revision_, afterState, afterXml, afterMeta, "");
    if (committed) {
        if (auto* stored = diffEngine_.findTransactionMutable(committed->id)) {
            stored->audition = audition;
            stored->beforePassagePath = beforePassage;
            stored->afterPassagePath = afterPassage;
            committed = *stored;
        }
    }
    activeTxToken_.clear();
    activeTxId_.clear();
    notifyChange();

    return {
        {"ok", true},
        {"transaction", committed ? DiffEngine::toPublicJson(*committed) : json(nullptr)},
        {"session", afterState}
    };
}

json StudioEngine::abortTransaction() {
    if (!diffEngine_.hasActiveTransaction()) {
        return {{"ok", false}, {"error", "No active transaction"}};
    }
    auto active = *diffEngine_.activeTransaction();
    diffEngine_.abortTransaction();
    activeTxToken_.clear();
    activeTxId_.clear();
    restoreFromSnapshot(active.beforeEditXml, active.beforeMeta);
    ++revision_;
    ++audioRevision_;
    notifyChange();
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::acceptTransaction(const std::string& txId) {
    if (!diffEngine_.acceptTransaction(txId)) {
        return {{"ok", false}, {"error", "Transaction not found"}};
    }
    notifyChange();
    return {{"ok", true}, {"history", diffEngine_.historyJson()}};
}

json StudioEngine::undo() {
    if (undoStack_.empty()) {
        return {{"ok", false}, {"error", "Nothing to undo"}, {"session", getSessionState()}};
    }
    redoStack_.push_back({exportEditXml(), meta_.toJson(), revision_});
    auto snap = undoStack_.back();
    undoStack_.pop_back();

    if (!restoreFromSnapshot(snap.editXml, snap.meta)) {
        return {{"ok", false}, {"error", "Undo failed"}};
    }
    ++revision_;
    ++audioRevision_;
    notifyChange();
    return {{"ok", true}, {"session", getSessionState()}, {"history", diffEngine_.historyJson()}};
}

json StudioEngine::redo() {
    if (redoStack_.empty()) {
        return {{"ok", false}, {"error", "Nothing to redo"}, {"session", getSessionState()}};
    }
    undoStack_.push_back({exportEditXml(), meta_.toJson(), revision_});
    auto snap = redoStack_.back();
    redoStack_.pop_back();

    if (!restoreFromSnapshot(snap.editXml, snap.meta)) {
        return {{"ok", false}, {"error", "Redo failed"}};
    }
    ++revision_;
    ++audioRevision_;
    notifyChange();
    return {{"ok", true}, {"session", getSessionState()}, {"history", diffEngine_.historyJson()}};
}

// =============================================================================
// Session Creation / Templates / Persistence
// =============================================================================

json StudioEngine::newSession(const std::string& name, double tempo,
                              int keyRoot, const std::string& keyScale) {
    if (edit_) {
        edit_->getTransport().stop(false, false);
    }

    currentEditFile_ = sessionsDir_.getChildFile(genId("session") + ".tracktionedit");
    auto editId = te::ProjectItemID::createNewID(0);
    edit_ = te::Edit::createEdit({
        .engine = *engine_,
        .editState = te::loadEditFromFile(*engine_, {}, editId),
        .editProjectItemID = editId,
        .role = kStudioEditRole,
        .editFileRetriever = [file = currentEditFile_] { return file; }
    });
    edit_->ensureNumberOfAudioTracks(0);
    // Remove any default blank tracks so we start clean
    while (te::getAudioTracks(*edit_).size() > 0) {
        edit_->deleteTrack(te::getAudioTracks(*edit_).getFirst());
    }

    if (auto* t = edit_->tempoSequence.getTempo(0)) {
        t->setBpm(clampVal(tempo, 40.0, 240.0));
    }

    meta_ = SessionMeta{};
    meta_.id = genId("sess");
    meta_.name = name;
    meta_.keyRoot = ((keyRoot % 12) + 12) % 12;
    meta_.keyScale = keyScale;
    meta_.loopEnabled = true;
    meta_.loopStartBeat = 0.0;
    meta_.loopEndBeat = 16.0;
    meta_.minLengthBeats = 32.0;

    diffEngine_.clear();
    undoStack_.clear();
    redoStack_.clear();
    // Revisions stay monotonic across session replacement so that a stale
    // expectedRevision can never match a different session.
    ++revision_;
    savedRevision_ = revision_;
    ++audioRevision_;
    notifyChange();

    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::loadTemplate(const std::string& templateName) {
    struct RestoreFlag {
        bool& flag;
        bool previous;
        explicit RestoreFlag(bool& f) : flag(f), previous(f) { flag = true; }
        ~RestoreFlag() { flag = previous; }
    };
    {
        RestoreFlag building(restoring_);
        auto out = buildTemplate(templateName);
        if (!out.value("ok", false)) return out;
    }
    savedRevision_ = revision_;
    notifyChange();
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::buildTemplate(const std::string& templateName) {
    if (templateName == "empty") {
        newSession("Blank Studio Session", 100.0, 0, "minor");
        return {{"ok", true}, {"session", getSessionState()}};
    }

    if (templateName == "house_groove") {
        newSession("Midnight House Sketch", 124.0, 9, "minor"); // A minor
        meta_.loopEndBeat = 16.0;
        meta_.markers = {
            {genId("mk"), "Intro Groove", 0.0, "#22d3ee"},
            {genId("mk"), "Main Loop", 8.0, "#f59e0b"}
        };

        auto drumRes = addTrack("House Drums", "drums", "drum_kit_house", "#f43f5e", "system");
        std::string drumId = drumRes["track"]["id"];
        json drumNotes = json::array();
        for (int bar = 0; bar < 4; ++bar) {
            double b = bar * 4.0;
            for (int k = 0; k < 4; ++k) {
                drumNotes.push_back({{"pitch", 36}, {"startBeat", b + k}, {"lengthBeats", 0.25}, {"velocity", 118}});
                drumNotes.push_back({{"pitch", 46}, {"startBeat", b + k + 0.5}, {"lengthBeats", 0.28}, {"velocity", 90}});
            }
            drumNotes.push_back({{"pitch", 39}, {"startBeat", b + 1.0}, {"lengthBeats", 0.25}, {"velocity", 104}});
            drumNotes.push_back({{"pitch", 39}, {"startBeat", b + 3.0}, {"lengthBeats", 0.25}, {"velocity", 108}});
        }
        addMidiClip(drumId, "4-on-Floor Beat", 0.0, 16.0, drumNotes, "system");

        auto chordRes = addTrack("Deep Chords", "midi", "rhodes", "#a855f7", "system");
        std::string chordId = chordRes["track"]["id"];
        json chordNotes = json::array();
        // Am9 -> Fmaj7 -> Dm9 -> Em7 stabs
        std::vector<std::vector<int>> prog = {
            {57, 60, 64, 67, 71},
            {53, 57, 60, 64},
            {50, 53, 57, 60, 64},
            {52, 55, 59, 62}
        };
        double offsets[] = {0.0, 0.75, 1.5, 2.5, 3.25};
        for (int bar = 0; bar < 4; ++bar) {
            for (double off : offsets) {
                for (int p : prog[bar]) {
                    chordNotes.push_back({{"pitch", p}, {"startBeat", bar * 4.0 + off}, {"lengthBeats", 0.42}, {"velocity", 88}});
                }
            }
        }
        addMidiClip(chordId, "House Stabs", 0.0, 16.0, chordNotes, "system");
        addPlugin(chordId, "reverb", "system");

        auto bassRes = addTrack("Rolling Bass", "midi", "synth_bass", "#22d3ee", "system");
        std::string bassId = bassRes["track"]["id"];
        int roots[] = {33, 29, 38, 40};
        json bassNotes = json::array();
        for (int bar = 0; bar < 4; ++bar) {
            double b = bar * 4.0;
            int r = roots[bar];
            bassNotes.push_back({{"pitch", r}, {"startBeat", b + 0.0}, {"lengthBeats", 0.4}, {"velocity", 108}});
            bassNotes.push_back({{"pitch", r}, {"startBeat", b + 0.75}, {"lengthBeats", 0.4}, {"velocity", 96}});
            bassNotes.push_back({{"pitch", r + 12}, {"startBeat", b + 1.5}, {"lengthBeats", 0.42}, {"velocity", 98}});
            bassNotes.push_back({{"pitch", r}, {"startBeat", b + 2.0}, {"lengthBeats", 0.4}, {"velocity", 104}});
            bassNotes.push_back({{"pitch", r + 7}, {"startBeat", b + 2.75}, {"lengthBeats", 0.4}, {"velocity", 94}});
            bassNotes.push_back({{"pitch", r + 12}, {"startBeat", b + 3.5}, {"lengthBeats", 0.4}, {"velocity", 96}});
        }
        addMidiClip(bassId, "Deep Sub Roll", 0.0, 16.0, bassNotes, "system");

        diffEngine_.clear();
        undoStack_.clear();
        redoStack_.clear();
        ++revision_;
        ++audioRevision_;
        return {{"ok", true}, {"session", getSessionState()}};
    }

    // Default: "lofi_sketch" — Warm D minor lo-fi neo-soul starter with Drums, Rhodes, Sub Bass & Vinyl Audio Texture!
    newSession("Late Night Lo-Fi (D Minor)", 88.0, 2, "minor");
    meta_.loopEndBeat = 16.0;
    meta_.markers = {
        {genId("mk"), "A Section (Chords)", 0.0, "#f59e0b"},
        {genId("mk"), "B Variation", 8.0, "#22d3ee"},
        {genId("mk"), "Drop / Open", 16.0, "#a855f7"}
    };

    // 1. Swung Lo-Fi Drums
    auto drumRes = addTrack("Dusty Drums", "drums", "drum_kit_lofi", "#f43f5e", "system");
    std::string drumId = drumRes["track"]["id"];
    json drumNotes = json::array();
    for (int bar = 0; bar < 4; ++bar) {
        double b = bar * 4.0;
        drumNotes.push_back({{"pitch", 36}, {"startBeat", b + 0.0}, {"lengthBeats", 0.3}, {"velocity", 114}});
        drumNotes.push_back({{"pitch", 36}, {"startBeat", b + (bar % 2 == 0 ? 1.78 : 0.78)}, {"lengthBeats", 0.3}, {"velocity", 96}});
        drumNotes.push_back({{"pitch", 36}, {"startBeat", b + 2.5}, {"lengthBeats", 0.3}, {"velocity", 104}});
        drumNotes.push_back({{"pitch", 38}, {"startBeat", b + 1.02}, {"lengthBeats", 0.25}, {"velocity", 102}});
        drumNotes.push_back({{"pitch", 38}, {"startBeat", b + 3.02}, {"lengthBeats", 0.25}, {"velocity", 106}});
        drumNotes.push_back({{"pitch", 37}, {"startBeat", b + 2.78}, {"lengthBeats", 0.15}, {"velocity", 58}});
        for (int h = 0; h < 8; ++h) {
            bool off = (h % 2 == 1);
            double pos = b + h * 0.5 + (off ? 0.045 : 0.0);
            int p = (bar == 3 && h == 7) ? 46 : 42;
            drumNotes.push_back({{"pitch", p}, {"startBeat", pos}, {"lengthBeats", p == 46 ? 0.35 : 0.18}, {"velocity", off ? 62 : 84}});
        }
    }
    addMidiClip(drumId, "Boom-Bap Groove", 0.0, 16.0, drumNotes, "system");
    updateTrack(drumId, {{"volumeDb", -1.5}}, "system");

    // 2. Rhodes Electric Piano (Dm9 -> Gm9 -> Bbmaj7 -> A7sus4)
    auto keysRes = addTrack("Warm Rhodes", "midi", "rhodes", "#f59e0b", "system");
    std::string keysId = keysRes["track"]["id"];
    json keyNotes = json::array();
    std::vector<std::vector<int>> chords = {
        {50, 57, 60, 64, 65}, // Dm9
        {55, 58, 62, 65, 69}, // Gm9
        {46, 53, 57, 60, 62}, // Bbmaj9
        {45, 52, 55, 60, 64}  // Am7/A9
    };
    for (int bar = 0; bar < 4; ++bar) {
        double b = bar * 4.0;
        const auto& ch = chords[bar];
        for (size_t i = 0; i < ch.size(); ++i) {
            double roll = i * 0.032;
            keyNotes.push_back({
                {"pitch", ch[i]},
                {"startBeat", b + roll},
                {"lengthBeats", 3.6 - roll},
                {"velocity", 78 + static_cast<int>(i) * 4}
            });
        }
        if (bar % 2 == 1) {
            for (size_t i = 1; i < ch.size(); ++i) {
                keyNotes.push_back({
                    {"pitch", ch[i]},
                    {"startBeat", b + 2.5 + i * 0.02},
                    {"lengthBeats", 1.1},
                    {"velocity", 64}
                });
            }
        }
    }
    addMidiClip(keysId, "Dm9 Neo-Soul Chords", 0.0, 16.0, keyNotes, "system");
    addPlugin(keysId, "reverb", "system");
    updateTrack(keysId, {{"volumeDb", -2.5}}, "system");

    // 3. Warm Sub Bass
    auto bassRes = addTrack("Sub Bass", "midi", "sub_bass", "#22d3ee", "system");
    std::string bassId = bassRes["track"]["id"];
    int bassRoots[] = {38, 43, 34, 33};
    json bassNotes = json::array();
    for (int bar = 0; bar < 4; ++bar) {
        double b = bar * 4.0;
        int r = bassRoots[bar];
        bassNotes.push_back({{"pitch", r}, {"startBeat", b + 0.0}, {"lengthBeats", 1.3}, {"velocity", 104}});
        bassNotes.push_back({{"pitch", r + 7}, {"startBeat", b + 1.5}, {"lengthBeats", 0.8}, {"velocity", 88}});
        bassNotes.push_back({{"pitch", r}, {"startBeat", b + 2.5}, {"lengthBeats", 0.9}, {"velocity", 98}});
        bassNotes.push_back({{"pitch", r + 12}, {"startBeat", b + 3.5}, {"lengthBeats", 0.4}, {"velocity", 84}});
    }
    addMidiClip(bassId, "Warm Root Bass", 0.0, 16.0, bassNotes, "system");
    updateTrack(bassId, {{"volumeDb", -2.0}}, "system");

    // 4. Real Audio Track with Vinyl Atmosphere texture clip!
    auto texRes = addTrack("Vinyl Atmosphere", "audio", "none", "#10b981", "system");
    std::string texId = texRes["track"]["id"];
    generateAudioClip(texId, "vinyl_texture", 0.0, 4, "system");
    updateTrack(texId, {{"volumeDb", -9.0}}, "system");

    // Clear initial setup transactions so history starts clean
    diffEngine_.clear();
    undoStack_.clear();
    redoStack_.clear();
    ++revision_;
    ++audioRevision_;
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::saveSessionToFile(const std::string& filePath) {
    juce::File target = filePath.empty()
        ? sessionsDir_.getChildFile(juce::File::createLegalFileName(juce::String(meta_.name)) + ".tracktionedit")
        : juce::File(filePath);
    target.getParentDirectory().createDirectory();

    edit_->flushState();
    // Relative media references point beside the old edit file; make them absolute so
    // saving elsewhere (Save As) never leaves the new file pointing at missing media.
    if (target.getParentDirectory() != currentEditFile_.getParentDirectory()) {
        absolutizeSources(edit_->state, currentEditFile_.getParentDirectory());
    }
    // Embed Amartrack metadata cleanly inside the Edit ValueTree so .tracktionedit is self-contained
    edit_->state.setProperty("amartrackMeta", juce::String(meta_.toJson().dump()), nullptr);

    bool ok = te::EditFileOperations(*edit_).saveAs(target, true);
    if (ok) {
        currentEditFile_ = target;
        savedRevision_ = revision_;
        autosave();
    }
    return {
        {"ok", ok},
        {"filePath", target.getFullPathName().toStdString()},
        {"session", getSessionState()}
    };
}

json StudioEngine::loadSessionFromFile(const std::string& filePath) {
    juce::File f(filePath);
    if (!f.existsAsFile()) {
        return {{"ok", false}, {"error", "File not found: " + filePath}};
    }

    auto loaded = te::loadEditFromFile(*engine_, f, kStudioEditRole);
    if (!loaded) {
        return {{"ok", false}, {"error", "Failed to parse .tracktionedit file"}};
    }

    if (edit_) edit_->getTransport().stop(false, false);
    edit_ = std::move(loaded);
    currentEditFile_ = f;

    if (edit_->state.hasProperty("amartrackMeta")) {
        try {
            meta_ = SessionMeta::fromJson(json::parse(edit_->state.getProperty("amartrackMeta").toString().toStdString()));
        } catch (...) {
            meta_.name = f.getFileNameWithoutExtension().toStdString();
        }
    } else {
        meta_.name = f.getFileNameWithoutExtension().toStdString();
    }

    diffEngine_.clear();
    undoStack_.clear();
    redoStack_.clear();
    ++revision_;
    savedRevision_ = revision_;
    ++audioRevision_;
    notifyChange();
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::listSavedSessions() const {
    json arr = json::array();
    auto files = sessionsDir_.findChildFiles(juce::File::findFiles, false, "*.tracktionedit");
    for (const auto& f : files) {
        arr.push_back({
            {"name", f.getFileNameWithoutExtension().toStdString()},
            {"filePath", f.getFullPathName().toStdString()},
            {"sizeBytes", f.getSize()},
            {"modifiedAt", f.getLastModificationTime().toISO8601(true).toStdString()}
        });
    }
    return {{"ok", true}, {"sessions", arr}};
}

// =============================================================================
// Transport & Global Controls
// =============================================================================

json StudioEngine::setTempo(double bpm, const std::string& actor) {
    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    bpm = clampVal(bpm, 40.0, 240.0);
    if (auto* t = edit_->tempoSequence.getTempo(0)) {
        t->set(te::BeatPosition::fromBeats(0.0), bpm, 0.0f, true);
    }

    finalizeMutation(actor, "Set tempo to " + std::to_string(static_cast<int>(std::round(bpm))) + " BPM",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::setTimeSignature(int numerator, int denominator, const std::string& actor) {
    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    numerator = std::clamp(numerator, 2, 12);
    if (denominator != 2 && denominator != 4 && denominator != 8 && denominator != 16) denominator = 4;
    if (auto* ts = edit_->tempoSequence.getTimeSig(0)) {
        ts->numerator = numerator;
        ts->denominator = denominator;
    }

    finalizeMutation(actor, "Set time signature to " + std::to_string(numerator) + "/" + std::to_string(denominator),
                     beforeState, beforeXml, beforeMeta, false);
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::setKey(int keyRoot, const std::string& keyScale, const std::string& actor) {
    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    meta_.keyRoot = ((keyRoot % 12) + 12) % 12;
    meta_.keyScale = keyScale;

    finalizeMutation(actor, "Set key signature", beforeState, beforeXml, beforeMeta, false);
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::setLoop(bool enabled, double startBeat, double endBeat) {
    meta_.loopEnabled = enabled;
    meta_.loopStartBeat = std::max(0.0, startBeat);
    meta_.loopEndBeat = std::max(meta_.loopStartBeat + 1.0, endBeat);
    auto& transport = edit_->getTransport();
    transport.looping = enabled;
    transport.setLoopRange({
        edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(meta_.loopStartBeat)),
        edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(meta_.loopEndBeat))
    });
    notifyChange();
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::setPlayhead(double beat) {
    meta_.playheadBeat = std::max(0.0, beat);
    edit_->getTransport().setPosition(edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(meta_.playheadBeat)));
    return {{"ok", true}, {"playheadBeat", meta_.playheadBeat}};
}

json StudioEngine::setMasterMix(double volumeDb, double pan, const std::string& actor) {
    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    if (auto vp = edit_->getMasterVolumePlugin()) {
        vp->setSliderPos(te::decibelsToVolumeFaderPosition(static_cast<float>(clampVal(volumeDb, -60.0, 6.0))));
        vp->setPan(static_cast<float>(clampVal(pan, -1.0, 1.0)));
    }
    finalizeMutation(actor, "Adjust master bus", beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

// =============================================================================
// Tracks
// =============================================================================

json StudioEngine::addTrack(const std::string& name, const std::string& type,
                            const std::string& instrumentPreset, const std::string& color,
                            const std::string& actor) {
    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    auto existingTracks = te::getAudioTracks(*edit_);
    int newIdx = existingTracks.size();
    auto track = edit_->insertNewAudioTrack(te::TrackInsertPoint::getEndOfTracks(*edit_), nullptr);
    if (!track) {
        return {{"ok", false}, {"error", "Failed to create Tracktion AudioTrack"}};
    }

    std::string tid = ensureTrackId(*track);
    track->setName(juce::String(name.empty() ? ("Track " + std::to_string(newIdx + 1)) : name));
    std::string effType = type.empty() ? "midi" : type;
    std::string effColor = color.empty() ? defaultTrackColor(newIdx) : color;
    std::string effPreset = instrumentPreset;
    if (effPreset.empty()) {
        if (effType == "drums") effPreset = "drum_kit_lofi";
        else if (effType == "midi") effPreset = "rhodes";
        else effPreset = "none";
    }

    track->state.setProperty(kAmarType, juce::String(effType), nullptr);
    track->state.setProperty(kAmarColor, juce::String(effColor), nullptr);
    track->state.setProperty(kAmarPreset, juce::String(effPreset), nullptr);
    track->state.setProperty(kAmarArmed, false, nullptr);

    if (effType == "bus") {
        std::set<int> used;
        for (auto* t : te::getAudioTracks(*edit_)) if (t != track.get() && busNumberOf(*t) >= 0) used.insert(busNumberOf(*t));
        int bus = 0;
        while (used.count(bus)) ++bus;
        if (bus >= 32) {
            edit_->deleteTrack(track.get());
            return {{"ok", false}, {"code", "invalid_argument"}, {"error", "All 32 buses are in use"}};
        }
        auto plugin = edit_->getPluginCache().createNewPlugin(te::AuxReturnPlugin::xmlTypeName, {});
        if (auto* ret = dynamic_cast<te::AuxReturnPlugin*>(plugin.get())) {
            ret->busNumber = bus;
            track->pluginList.insertPlugin(plugin, 0, nullptr);
            edit_->setAuxBusName(bus, track->getName());
        }
    }

    // Attach real Tracktion Engine instrument plugin
    if (effType == "drums" || effPreset.rfind("drum_kit", 0) == 0) {
        auto plugin = edit_->getPluginCache().createNewPlugin(te::SamplerPlugin::xmlTypeName, {});
        if (plugin) {
            track->pluginList.insertPlugin(plugin, 0, nullptr);
            ensurePluginId(*plugin);
            if (auto* sampler = dynamic_cast<te::SamplerPlugin*>(plugin.get())) {
                SynthPresets::loadDrumKitIntoSampler(*sampler, drumKitDir_, effPreset);
            }
        }
    } else if (effType == "midi" && effPreset != "none") {
        auto plugin = edit_->getPluginCache().createNewPlugin(te::FourOscPlugin::xmlTypeName, {});
        if (plugin) {
            track->pluginList.insertPlugin(plugin, 0, nullptr);
            ensurePluginId(*plugin);
            if (auto* synth = dynamic_cast<te::FourOscPlugin*>(plugin.get())) {
                SynthPresets::applyFourOscPreset(*synth, effPreset);
            }
        }
    }

    if (actor != "system") {
        finalizeMutation(actor, "Add track \"" + track->getName().toStdString() + "\"",
                         beforeState, beforeXml, beforeMeta, true);
    }

    return {
        {"ok", true},
        {"track", serializeTrack(*track, newIdx)},
        {"session", getSessionState()}
    };
}

json StudioEngine::updateTrack(const std::string& trackId, const json& patch,
                               const std::string& actor) {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    bool audioChanged = false;
    if (patch.contains("name") && patch["name"].is_string()) {
        track->setName(juce::String(patch["name"].get<std::string>()));
    }
    if (patch.contains("color") && patch["color"].is_string()) {
        track->state.setProperty(kAmarColor, juce::String(patch["color"].get<std::string>()), nullptr);
    }
    if (patch.contains("mute") && patch["mute"].is_boolean()) {
        track->setMute(patch["mute"].get<bool>());
        audioChanged = true;
    }
    if (patch.contains("solo") && patch["solo"].is_boolean()) {
        track->setSolo(patch["solo"].get<bool>());
        audioChanged = true;
    }
    if (patch.contains("armed") && patch["armed"].is_boolean()) {
        track->state.setProperty(kAmarArmed, patch["armed"].get<bool>(), nullptr);
    }
    if (auto* vp = track->getVolumePlugin()) {
        if (patch.contains("volumeDb") && patch["volumeDb"].is_number()) {
            float db = static_cast<float>(clampVal(patch["volumeDb"].get<double>(), -60.0, 6.0));
            vp->setSliderPos(te::decibelsToVolumeFaderPosition(db));
            audioChanged = true;
        }
        if (patch.contains("pan") && patch["pan"].is_number()) {
            vp->setPan(static_cast<float>(clampVal(patch["pan"].get<double>(), -1.0, 1.0)));
            audioChanged = true;
        }
    }
    if (patch.contains("instrumentPreset") && patch["instrumentPreset"].is_string()) {
        std::string newPreset = patch["instrumentPreset"].get<std::string>();
        track->state.setProperty(kAmarPreset, juce::String(newPreset), nullptr);
        audioChanged = true;

        bool applied = false;
        for (auto* p : track->pluginList.getPlugins()) {
            if (auto* synth = dynamic_cast<te::FourOscPlugin*>(p)) {
                if (newPreset.rfind("drum_kit", 0) != 0) {
                    SynthPresets::applyFourOscPreset(*synth, newPreset);
                    applied = true;
                    break;
                }
            } else if (auto* sampler = dynamic_cast<te::SamplerPlugin*>(p)) {
                if (newPreset.rfind("drum_kit", 0) == 0) {
                    SynthPresets::loadDrumKitIntoSampler(*sampler, drumKitDir_, newPreset);
                    applied = true;
                    break;
                }
            }
        }
        if (!applied && newPreset != "none") {
            // Remove existing synth/sampler and insert matching one
            for (auto* p : track->pluginList.getPlugins()) {
                if (p->isSynth()) p->deleteFromParent();
            }
            if (newPreset.rfind("drum_kit", 0) == 0) {
                auto plugin = edit_->getPluginCache().createNewPlugin(te::SamplerPlugin::xmlTypeName, {});
                if (plugin) {
                    track->pluginList.insertPlugin(plugin, 0, nullptr);
                    ensurePluginId(*plugin);
                    SynthPresets::loadDrumKitIntoSampler(*static_cast<te::SamplerPlugin*>(plugin.get()), drumKitDir_, newPreset);
                }
            } else {
                auto plugin = edit_->getPluginCache().createNewPlugin(te::FourOscPlugin::xmlTypeName, {});
                if (plugin) {
                    track->pluginList.insertPlugin(plugin, 0, nullptr);
                    ensurePluginId(*plugin);
                    SynthPresets::applyFourOscPreset(*static_cast<te::FourOscPlugin*>(plugin.get()), newPreset);
                }
            }
        }
    }

    if (actor != "system") {
        finalizeMutation(actor, "Update track \"" + track->getName().toStdString() + "\"",
                         beforeState, beforeXml, beforeMeta, audioChanged);
    }

    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::deleteTrack(const std::string& trackId, const std::string& actor) {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();
    std::string tname = track->getName().toStdString();

    int bus = busNumberOf(*track);
    if (bus >= 0) {
        // Sends feeding a deleted bus would point at nothing: remove them too.
        for (auto* t : te::getAudioTracks(*edit_)) {
            for (auto* p : t->pluginList.getPlugins()) {
                if (auto* s = dynamic_cast<te::AuxSendPlugin*>(p); s && s->getBusNumber() == bus) p->deleteFromParent();
            }
        }
    }
    edit_->deleteTrack(track);
    finalizeMutation(actor, "Delete track \"" + tname + "\"", beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

// =============================================================================
// Clips (MIDI & Audio)
// =============================================================================

json StudioEngine::addMidiClip(const std::string& trackId, const std::string& name,
                               double startBeat, double lengthBeats,
                               const json& notes, const std::string& actor) {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    startBeat = std::max(0.0, startBeat);
    lengthBeats = std::max(0.25, lengthBeats);

    auto startTime = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(startBeat));
    auto endTime = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(startBeat + lengthBeats));

    auto clip = track->insertMIDIClip(juce::String(name.empty() ? "MIDI Clip" : name),
                                      {startTime, endTime}, nullptr);
    if (!clip) {
        return {{"ok", false}, {"error", "Failed to create MidiClip"}};
    }

    ensureClipId(*clip);
    clip->state.setProperty(kAmarColor, track->state.getProperty(kAmarColor, "#f59e0b"), nullptr);

    if (notes.is_array()) {
        auto& seq = clip->getSequence();
        for (const auto& n : notes) {
            int pitch = std::clamp(n.value("pitch", 60), 0, 127);
            double nb = std::max(0.0, n.value("startBeat", 0.0));
            double nl = std::max(0.05, n.value("lengthBeats", 0.5));
            int vel = std::clamp(n.value("velocity", 96), 1, 127);
            auto* added = seq.addNote(pitch,
                                      te::BeatPosition::fromBeats(nb),
                                      te::BeatDuration::fromBeats(nl),
                                      vel, 0, nullptr);
            if (added) {
                if (n.contains("id") && n["id"].is_string() && !n["id"].get<std::string>().empty()) {
                    added->state.setProperty(kAmarId, juce::String(n["id"].get<std::string>()), nullptr);
                } else {
                    ensureNoteId(*added);
                }
            }
        }
    }

    if (actor != "system") {
        finalizeMutation(actor, "Add MIDI clip \"" + clip->getName().toStdString() + "\"",
                         beforeState, beforeXml, beforeMeta, true);
    }

    return {
        {"ok", true},
        {"clip", serializeClip(*clip, trackId)},
        {"session", getSessionState()}
    };
}

json StudioEngine::addAudioClip(const std::string& trackId, const std::string& name,
                                const std::string& sourceFilePath, double startBeat,
                                double lengthBeats, const std::string& actor, const json& region) {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};

    juce::File srcFile(sourceFilePath);
    if (!srcFile.existsAsFile()) {
        return {{"ok", false}, {"error", "Audio file not found: " + sourceFilePath}};
    }

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    te::AudioFile audioFile(*engine_, srcFile);
    double srcDurationSec = audioFile.getLength();
    if (srcDurationSec <= 0.01) srcDurationSec = 2.0;

    startBeat = std::max(0.0, startBeat);
    auto startTime = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(startBeat));
    te::TimePosition endTime;
    if (lengthBeats > 0.0) {
        endTime = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(startBeat + lengthBeats));
    } else {
        endTime = startTime + te::TimeDuration::fromSeconds(srcDurationSec);
    }

    te::ClipPosition clipPos{{startTime, endTime}, te::TimeDuration::fromSeconds(0.0)};
    auto clip = track->insertWaveClip(juce::String(name.empty() ? srcFile.getFileNameWithoutExtension().toStdString() : name),
                                      srcFile, clipPos, false);
    if (!clip) {
        return {{"ok", false}, {"error", "Failed to create WaveAudioClip"}};
    }

    ensureClipId(*clip);
    clip->state.setProperty(kAmarColor, track->state.getProperty(kAmarColor, "#10b981"), nullptr);

    // Region fields apply atomically: no intermediate wrong region is ever committed.
    if (region.is_object() && !region.empty()) {
        json regionPatch = region;
        if (lengthBeats > 0.0) regionPatch["lengthBeats"] = lengthBeats;
        else if (!regionPatch.contains("sourceEndSeconds")) {
            double start = regionPatch.value("sourceStartSeconds", regionPatch.value("offsetSeconds", 0.0));
            regionPatch["sourceEndSeconds"] = srcDurationSec;
            if (start >= srcDurationSec) regionPatch.erase("sourceEndSeconds");
        }
        auto error = applyClipPatch(*clip, regionPatch);
        if (!error.empty()) {
            clip = nullptr;  // release the ref-counted clip before its edit is replaced
            restoreFromSnapshot(beforeXml, beforeMeta);
            return {{"ok", false}, {"code", "invalid_argument"}, {"error", error}};
        }
    }

    if (actor != "system") {
        finalizeMutation(actor, "Add audio clip \"" + clip->getName().toStdString() + "\"",
                         beforeState, beforeXml, beforeMeta, true);
    }

    return {
        {"ok", true},
        {"clip", serializeClip(*clip, trackId)},
        {"session", getSessionState()}
    };
}

json StudioEngine::generateAudioClip(const std::string& trackId, const std::string& style,
                                     double startBeat, int bars, const std::string& actor) {
    double bpm = edit_->tempoSequence.getTempo(0)->getBpm();
    bars = std::clamp(bars, 1, 16);
    juce::File wav = DrumKitGenerator::generateDemoAudioClip(audioDir_, style, bpm, bars);
    std::string clipName = style == "vinyl_texture" ? "Vinyl Texture"
                         : style == "synth_riser"   ? "Synth Riser"
                         : "Ambient Stem";
    return addAudioClip(trackId, clipName, wav.getFullPathName().toStdString(),
                        startBeat, bars * 4.0, actor);
}

std::string StudioEngine::applyClipPatch(te::Clip& clipRef, const json& patch) {
    auto* clip = &clipRef;
    if (patch.contains("name") && patch["name"].is_string()) {
        clip->setName(juce::String(patch["name"].get<std::string>()));
    }
    if (patch.contains("muted") && patch["muted"].is_boolean()) {
        clip->setMuted(patch["muted"].get<bool>());
    }
    auto* waveClip = dynamic_cast<te::WaveAudioClip*>(clip);
    double secPerBeat = 60.0 / std::max(40.0, edit_->tempoSequence.getTempo(0)->getBpm());

    if (patch.contains("tune")) {
        if (!waveClip) return "tune applies to audio clips";
        if (patch["tune"].is_boolean() && !patch["tune"].get<bool>()) {
            auto error = untuneClip(*waveClip);
            if (!error.empty()) return error;
        } else if (patch["tune"].is_object() || (patch["tune"].is_boolean() && patch["tune"].get<bool>())) {
            json report;
            auto error = tuneClip(*waveClip, patch["tune"].is_object() ? patch["tune"] : json::object(), report);
            if (!error.empty()) return error;
        } else {
            return "tune must be an options object, true, or false";
        }
    }
    // Reverse first: it swaps the source and remaps the offset, so later fields apply to the new source.
    if (waveClip && patch.contains("reverse") && patch["reverse"].is_boolean() && clip->state.hasProperty("amarTunedFrom")
        && patch["reverse"].get<bool>()) {
        return "Remove tuning ({\"tune\": false}) before reversing the clip";
    }
    if (waveClip && patch.contains("reverse") && patch["reverse"].is_boolean()) {
        bool want = patch["reverse"].get<bool>();
        bool is = clip->state.hasProperty(kAmarReversedFrom);
        if (want != is) {
            auto current = waveClip->getOriginalFile();
            double duration = te::AudioFile(*engine_, current).getLength();
            double regionLen = (clip->getPosition().getLength().inSeconds()) * waveClip->getSpeedRatio();
            double offset = clip->getPosition().getOffset().inSeconds();
            juce::File target;
            if (want) {
                std::string error;
                target = reversedAsset(current, error);
                if (!error.empty()) return error;
                clip->state.setProperty(kAmarReversedFrom, current.getFullPathName(), nullptr);
            } else {
                target = juce::File(clip->state.getProperty(kAmarReversedFrom).toString());
                if (!target.existsAsFile()) return "Original source of reversed clip is missing: " + target.getFullPathName().toStdString();
                clip->state.removeProperty(kAmarReversedFrom, nullptr);
            }
            clip->getSourceFileReference().setToDirectFileReference(target, false);
            waveClip->setOffset(te::TimeDuration::fromSeconds(std::max(0.0, duration - offset - regionLen)));
            // Fades keep their musical meaning at the clip edges, so they swap ends.
            auto fi = waveClip->getFadeIn(), fo = waveClip->getFadeOut();
            waveClip->setFadeIn(fo);
            waveClip->setFadeOut(fi);
        }
    }

    double sourceDuration = waveClip ? te::AudioFile(*engine_, waveClip->getOriginalFile()).getLength() : 0.0;
    double newOffset = -1.0;
    if (waveClip) {
        if (patch.contains("offsetSeconds")) newOffset = patch["offsetSeconds"].get<double>();
        if (patch.contains("sourceStartSeconds")) newOffset = patch["sourceStartSeconds"].get<double>();
        if (newOffset >= 0.0 && sourceDuration > 0.0 && newOffset >= sourceDuration) {
            return "offsetSeconds " + juce::String(newOffset).toStdString() + " is beyond the source length ("
                 + juce::String(sourceDuration, 3).toStdString() + " s)";
        }
        if (newOffset < 0.0 && (patch.contains("offsetSeconds") || patch.contains("sourceStartSeconds"))) {
            return "offsetSeconds must be nonnegative";
        }
        if (patch.contains("speedRatio") && patch["speedRatio"].is_number()) {
            waveClip->setSpeedRatio(clampVal(patch["speedRatio"].get<double>(), 0.25, 4.0));
        }
    }

    bool positionChange = patch.contains("startBeat") || patch.contains("lengthBeats");
    if (waveClip && patch.contains("sourceEndSeconds") && !patch.contains("lengthBeats")) {
        double start = newOffset >= 0.0 ? newOffset : clip->getPosition().getOffset().inSeconds();
        double end = patch["sourceEndSeconds"].get<double>();
        if (!(end > start)) return "sourceEndSeconds must be after the source start";
        if (sourceDuration > 0.0 && end > sourceDuration + 1e-6) {
            return "sourceEndSeconds is beyond the source length (" + juce::String(sourceDuration, 3).toStdString() + " s)";
        }
        auto clipStart = clip->getPosition().getStart();
        if (patch.contains("startBeat")) {
            clipStart = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(std::max(0.0, patch["startBeat"].get<double>())));
            clip->setStart(clipStart, false, true);
        }
        clip->setEnd(clipStart + te::TimeDuration::fromSeconds((end - start) / waveClip->getSpeedRatio()), true);
        positionChange = false;
    }
    if (positionChange) {
        auto pos = clip->getPosition();
        double curStart = edit_->tempoSequence.toBeats(pos.getStart()).inBeats();
        double curLen = edit_->tempoSequence.toBeats(pos.getEnd()).inBeats() - curStart;
        double newStart = std::max(0.0, patch.value("startBeat", curStart));
        double newLen = std::max(0.25, patch.value("lengthBeats", curLen));

        auto tStart = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(newStart));
        auto tEnd = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(newStart + newLen));
        clip->setStart(tStart, false, true);
        clip->setEnd(tEnd, true);
    }

    if (waveClip) {
        if (newOffset >= 0.0) waveClip->setOffset(te::TimeDuration::fromSeconds(newOffset));
        if (patch.contains("gainDb") && patch["gainDb"].is_number()) {
            waveClip->setGainDB(static_cast<float>(clampVal(patch["gainDb"].get<double>(), -48.0, 12.0)));
        }
        if (patch.contains("fadeInBeats") && patch["fadeInBeats"].is_number()) {
            waveClip->setFadeIn(te::TimeDuration::fromSeconds(std::max(0.0, patch["fadeInBeats"].get<double>() * secPerBeat)));
        }
        if (patch.contains("fadeOutBeats") && patch["fadeOutBeats"].is_number()) {
            waveClip->setFadeOut(te::TimeDuration::fromSeconds(std::max(0.0, patch["fadeOutBeats"].get<double>() * secPerBeat)));
        }
        if (patch.contains("pitchSemitones") && patch["pitchSemitones"].is_number()) {
            waveClip->setPitchChange(static_cast<float>(clampVal(patch["pitchSemitones"].get<double>(), -24.0, 24.0)));
        }
    }
    return "";
}

juce::File StudioEngine::reversedAsset(const juce::File& source, std::string& error) {
    // Fresh asset beside the other imported audio; the source file is never modified.
    auto target = audioDir_.getChildFile("reversed").getChildFile(
        source.getFileNameWithoutExtension() + "-" + juce::String::toHexString(source.getFullPathName().hashCode64())
        + "-rev.wav");
    if (target.existsAsFile() && target.getLastModificationTime() >= source.getLastModificationTime()) return target;
    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(source));
    if (!reader || reader->lengthInSamples <= 0) { error = "Cannot read audio: " + source.getFullPathName().toStdString(); return {}; }
    if (reader->lengthInSamples > 48000LL * 60 * 30) { error = "Source too long to reverse (over 30 minutes)"; return {}; }
    juce::AudioBuffer<float> buffer(static_cast<int>(reader->numChannels), static_cast<int>(reader->lengthInSamples));
    reader->read(&buffer, 0, buffer.getNumSamples(), 0, true, true);
    buffer.reverse(0, buffer.getNumSamples());
    target.getParentDirectory().createDirectory();
    auto temporary = target.getSiblingFile(target.getFileName() + ".tmp");
    temporary.deleteFile();
    {
        juce::WavAudioFormat wav;
        auto stream = std::unique_ptr<juce::FileOutputStream>(temporary.createOutputStream());
        std::unique_ptr<juce::AudioFormatWriter> writer;
        if (stream && stream->openedOk()) {
            writer.reset(wav.createWriterFor(stream.get(), reader->sampleRate, static_cast<unsigned int>(reader->numChannels),
                                             std::max(16, static_cast<int>(reader->bitsPerSample)), {}, 0));
        }
        if (!writer) { error = "Cannot write reversed asset"; return {}; }
        stream.release();
        writer->writeFromAudioSampleBuffer(buffer, 0, buffer.getNumSamples());
    }
    if (!temporary.moveFileTo(target)) { error = "Cannot store reversed asset"; return {}; }
    return target;
}

json StudioEngine::updateClip(const std::string& clipId, const json& patch,
                              const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* clip = findClipById(clipId, &track);
    if (!clip || !track) return {{"ok", false}, {"error", "Clip not found: " + clipId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    auto error = applyClipPatch(*clip, patch);
    if (!error.empty()) {
        restoreFromSnapshot(beforeXml, beforeMeta);  // all-or-nothing
        return {{"ok", false}, {"code", "invalid_argument"}, {"error", error}};
    }

    finalizeMutation(actor, "Edit clip \"" + clip->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"clip", serializeClip(*clip, ensureTrackId(*track))}, {"session", getSessionState()}};
}

json StudioEngine::splitClip(const std::string& clipId, double splitBeat,
                             const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* clip = findClipById(clipId, &track);
    if (!clip || !track) return {{"ok", false}, {"error", "Clip not found: " + clipId}};

    double startBeat = edit_->tempoSequence.toBeats(clip->getPosition().getStart()).inBeats();
    double endBeat = edit_->tempoSequence.toBeats(clip->getPosition().getEnd()).inBeats();
    if (splitBeat <= startBeat + 0.05 || splitBeat >= endBeat - 0.05) {
        return {{"ok", false}, {"error", "Split beat must lie strictly inside the clip range"}};
    }

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    auto splitTime = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(splitBeat));
    auto* rightClip = track->splitClip(*clip, splitTime);
    if (!rightClip) {
        return {{"ok", false}, {"error", "Tracktion splitClip failed"}};
    }

    // Assign fresh amarId to the newly created right-hand clip & its notes
    rightClip->state.setProperty(kAmarId, juce::String(genId("clp")), nullptr);
    if (auto* mc = dynamic_cast<te::MidiClip*>(rightClip)) {
        for (auto* n : mc->getSequence().getNotes()) {
            n->state.setProperty(kAmarId, juce::String(genId("nt")), nullptr);
        }
    }

    finalizeMutation(actor, "Split clip \"" + clip->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {
        {"ok", true},
        {"rightClip", serializeClip(*rightClip, ensureTrackId(*track))},
        {"session", getSessionState()}
    };
}

json StudioEngine::duplicateClip(const std::string& clipId, double targetStartBeat,
                                 const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* clip = findClipById(clipId, &track);
    if (!clip || !track) return {{"ok", false}, {"error", "Clip not found: " + clipId}};

    double endBeat = edit_->tempoSequence.toBeats(clip->getPosition().getEnd()).inBeats();
    double destStart = (targetStartBeat >= 0.0) ? targetStartBeat : endBeat;

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    // Copy the complete clip state (source region, offset, gain, fades, pitch, speed,
    // mute, MIDI content offset and notes), then give it fresh Amartrack IDs.
    auto copy = te::duplicateClip(*clip);
    if (!copy) return {{"ok", false}, {"error", "Tracktion duplicateClip failed"}};
    copy->state.setProperty(kAmarId, juce::String(genId("clp")), nullptr);
    if (auto* mc = dynamic_cast<te::MidiClip*>(copy.get())) {
        for (auto* n : mc->getSequence().getNotes()) n->state.setProperty(kAmarId, juce::String(genId("nt")), nullptr);
    }
    copy->setName(clip->getName() + " (Copy)");
    copy->setStart(edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(std::max(0.0, destStart))), false, true);

    finalizeMutation(actor, "Duplicate clip \"" + clip->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"clip", serializeClip(*copy, ensureTrackId(*track))}, {"session", getSessionState()}};
}

json StudioEngine::deleteClip(const std::string& clipId, const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* clip = findClipById(clipId, &track);
    if (!clip || !track) return {{"ok", false}, {"error", "Clip not found: " + clipId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();
    std::string cname = clip->getName().toStdString();

    clip->removeFromParent();
    finalizeMutation(actor, "Delete clip \"" + cname + "\"", beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

// =============================================================================
// MIDI Note Operations
// =============================================================================

json StudioEngine::addNotes(const std::string& clipId, const json& notesArray,
                            const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* clip = findClipById(clipId, &track);
    auto* mc = dynamic_cast<te::MidiClip*>(clip);
    if (!mc) return {{"ok", false}, {"error", "MIDI clip not found: " + clipId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    auto& seq = mc->getSequence();
    json createdIds = json::array();
    if (notesArray.is_array()) {
        for (const auto& n : notesArray) {
            int pitch = std::clamp(n.value("pitch", 60), 0, 127);
            double nb = std::max(0.0, n.value("startBeat", 0.0));
            double nl = std::max(0.05, n.value("lengthBeats", 0.5));
            int vel = std::clamp(n.value("velocity", 96), 1, 127);
            if (auto* added = seq.addNote(pitch, te::BeatPosition::fromBeats(nb),
                                          te::BeatDuration::fromBeats(nl), vel, 0, nullptr)) {
                createdIds.push_back(ensureNoteId(*added));
            }
        }
    }

    finalizeMutation(actor, "Add " + std::to_string(createdIds.size()) + " notes to \"" + mc->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"noteIds", createdIds}, {"session", getSessionState()}};
}

json StudioEngine::updateNote(const std::string& clipId, const std::string& noteId,
                              const json& patch, const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* mc = dynamic_cast<te::MidiClip*>(findClipById(clipId, &track));
    if (!mc) return {{"ok", false}, {"error", "MIDI clip not found: " + clipId}};

    te::MidiNote* target = nullptr;
    for (auto* n : mc->getSequence().getNotes()) {
        if (ensureNoteId(*n) == noteId) {
            target = n;
            break;
        }
    }
    if (!target) return {{"ok", false}, {"error", "Note not found: " + noteId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    if (patch.contains("pitch") && patch["pitch"].is_number()) {
        target->setNoteNumber(std::clamp(patch["pitch"].get<int>(), 0, 127), nullptr);
    }
    if (patch.contains("velocity") && patch["velocity"].is_number()) {
        target->setVelocity(std::clamp(patch["velocity"].get<int>(), 1, 127), nullptr);
    }
    if (patch.contains("startBeat") || patch.contains("lengthBeats")) {
        double sb = std::max(0.0, patch.value("startBeat", target->getStartBeat().inBeats()));
        double lb = std::max(0.05, patch.value("lengthBeats", target->getLengthBeats().inBeats()));
        target->setStartAndLength(te::BeatPosition::fromBeats(sb), te::BeatDuration::fromBeats(lb), nullptr);
    }

    finalizeMutation(actor, "Edit MIDI note in \"" + mc->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::deleteNotes(const std::string& clipId, const std::vector<std::string>& noteIds,
                               const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* mc = dynamic_cast<te::MidiClip*>(findClipById(clipId, &track));
    if (!mc) return {{"ok", false}, {"error", "MIDI clip not found: " + clipId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    std::unordered_set<std::string> toRemove(noteIds.begin(), noteIds.end());
    auto& seq = mc->getSequence();
    std::vector<te::MidiNote*> matches;
    for (auto* n : seq.getNotes()) {
        if (toRemove.count(ensureNoteId(*n))) matches.push_back(n);
    }
    for (auto* n : matches) {
        seq.removeNote(*n, nullptr);
    }

    finalizeMutation(actor, "Remove " + std::to_string(matches.size()) + " notes",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"removedCount", matches.size()}, {"session", getSessionState()}};
}

json StudioEngine::replaceClipNotes(const std::string& clipId, const json& notesArray,
                                    const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* mc = dynamic_cast<te::MidiClip*>(findClipById(clipId, &track));
    if (!mc) return {{"ok", false}, {"error", "MIDI clip not found: " + clipId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    auto& seq = mc->getSequence();
    seq.removeAllNotes(nullptr);
    if (notesArray.is_array()) {
        for (const auto& n : notesArray) {
            int pitch = std::clamp(n.value("pitch", 60), 0, 127);
            double nb = std::max(0.0, n.value("startBeat", 0.0));
            double nl = std::max(0.05, n.value("lengthBeats", 0.5));
            int vel = std::clamp(n.value("velocity", 96), 1, 127);
            if (auto* added = seq.addNote(pitch, te::BeatPosition::fromBeats(nb),
                                          te::BeatDuration::fromBeats(nl), vel, 0, nullptr)) {
                ensureNoteId(*added);
            }
        }
    }

    finalizeMutation(actor, "Rewrite notes in \"" + mc->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::quantizeClip(const std::string& clipId, double gridBeats, double strength,
                                const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* mc = dynamic_cast<te::MidiClip*>(findClipById(clipId, &track));
    if (!mc) return {{"ok", false}, {"error", "MIDI clip not found: " + clipId}};

    gridBeats = clampVal(gridBeats, 0.0625, 4.0);
    strength = clampVal(strength, 0.0, 1.0);

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    for (auto* n : mc->getSequence().getNotes()) {
        double sb = n->getStartBeat().inBeats();
        double snapped = std::round(sb / gridBeats) * gridBeats;
        double nextBeat = std::max(0.0, sb + (snapped - sb) * strength);
        n->setStartAndLength(te::BeatPosition::fromBeats(nextBeat), n->getLengthBeats(), nullptr);
    }

    finalizeMutation(actor, "Quantize \"" + mc->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::humanizeClip(const std::string& clipId, double timingBeats, int velocityRange,
                                const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* mc = dynamic_cast<te::MidiClip*>(findClipById(clipId, &track));
    if (!mc) return {{"ok", false}, {"error", "MIDI clip not found: " + clipId}};

    timingBeats = clampVal(timingBeats, 0.0, 0.12);
    velocityRange = std::clamp(velocityRange, 0, 35);

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    std::mt19937 rng(static_cast<unsigned int>(revision_ * 2654435761u));
    std::uniform_real_distribution<double> tDist(-timingBeats, timingBeats);
    std::uniform_int_distribution<int> vDist(-velocityRange, velocityRange);

    for (auto* n : mc->getSequence().getNotes()) {
        double nextStart = std::max(0.0, n->getStartBeat().inBeats() + tDist(rng));
        int nextVel = std::clamp(n->getVelocity() + vDist(rng), 20, 127);
        n->setStartAndLength(te::BeatPosition::fromBeats(nextStart), n->getLengthBeats(), nullptr);
        n->setVelocity(nextVel, nullptr);
    }

    finalizeMutation(actor, "Humanize \"" + mc->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::transposeClip(const std::string& clipId, int semitones,
                                 const std::string& actor) {
    te::AudioTrack* track = nullptr;
    auto* mc = dynamic_cast<te::MidiClip*>(findClipById(clipId, &track));
    if (!mc) return {{"ok", false}, {"error", "MIDI clip not found: " + clipId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    for (auto* n : mc->getSequence().getNotes()) {
        int nextPitch = std::clamp(n->getNoteNumber() + semitones, 0, 127);
        n->setNoteNumber(nextPitch, nullptr);
    }

    std::string sign = semitones >= 0 ? "+" : "";
    finalizeMutation(actor, "Transpose \"" + mc->getName().toStdString() + "\" (" + sign + std::to_string(semitones) + " st)",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

// =============================================================================
// Plugins & FX
// =============================================================================

// =============================================================================
// Vocal effects: generated impulse responses and a one-call vocal chain
// =============================================================================

juce::File StudioEngine::generatedImpulse(const std::string& name, std::string& error) const {
    struct Shape { double seconds, predelayMs, darkness, density; };
    static const std::map<std::string, Shape> shapes = {
        {"room", {0.7, 8.0, 0.45, 1.0}},
        {"plate", {1.8, 2.0, 0.15, 1.6}},
        {"hall", {2.8, 24.0, 0.6, 0.8}},
    };
    auto it = shapes.find(name);
    if (it == shapes.end()) { error = "Unknown impulse \"" + name + "\". Use room, plate, hall, or an absolute WAV path."; return {}; }
    auto file = workspaceDir_.getChildFile("assets/impulses").getChildFile(name + ".wav");
    if (file.existsAsFile()) return file;

    // Exponentially decaying stereo noise, low-passed more as it decays: a simple,
    // deterministic synthetic reverb tail (same file every time for a given name).
    const double sr = 44100.0;
    const auto& sh = it->second;
    int n = static_cast<int>(sr * (sh.seconds + sh.predelayMs / 1000.0));
    juce::AudioBuffer<float> buf(2, n);
    buf.clear();
    juce::Random rng(static_cast<juce::int64>(std::hash<std::string>{}(name)));
    int pre = static_cast<int>(sr * sh.predelayMs / 1000.0);
    double decayPerSample = std::log(1000.0) / (sh.seconds * sr);  // -60 dB over `seconds`
    for (int ch = 0; ch < 2; ++ch) {
        float lp = 0.0f;
        auto* d = buf.getWritePointer(ch);
        for (int i = pre; i < n; ++i) {
            double t = static_cast<double>(i - pre);
            double env = std::exp(-decayPerSample * t);
            float noise = (rng.nextFloat() * 2.0f - 1.0f) * static_cast<float>(sh.density);
            float coeff = static_cast<float>(std::min(0.98, sh.darkness * (0.5 + t / (sh.seconds * sr))));
            lp = lp * coeff + noise * (1.0f - coeff);
            d[i] = static_cast<float>(lp * env);
        }
    }
    file.getParentDirectory().createDirectory();
    juce::WavAudioFormat wav;
    auto stream = std::unique_ptr<juce::FileOutputStream>(file.createOutputStream());
    std::unique_ptr<juce::AudioFormatWriter> writer;
    if (stream && stream->openedOk()) writer.reset(wav.createWriterFor(stream.get(), sr, 2, 24, {}, 0));
    if (!writer) { error = "Cannot write impulse " + file.getFullPathName().toStdString(); return {}; }
    stream.release();
    writer->writeFromAudioSampleBuffer(buf, 0, n);
    return file;
}

std::string StudioEngine::loadImpulse(te::ImpulseResponsePlugin& ir, const std::string& nameOrPath) {
    juce::File file;
    std::string error;
    if (juce::File::isAbsolutePath(nameOrPath)) {
        file = juce::File(nameOrPath);
        if (!file.existsAsFile()) return "Impulse file not found: " + nameOrPath;
    } else {
        file = generatedImpulse(nameOrPath, error);
        if (!error.empty()) return error;
    }
    if (!ir.loadImpulseResponse(file)) return "Could not load impulse response: " + file.getFullPathName().toStdString();
    ir.name = juce::File::isAbsolutePath(nameOrPath) ? file.getFileNameWithoutExtension() : juce::String(nameOrPath);
    return "";
}

json StudioEngine::addVocalChain(te::AudioTrack& track) {
    // A conventional starting chain: clean the low end, level, shape, then space.
    auto set = [](te::Plugin& p, const char* id, float value) {
        if (auto param = p.getAutomatableParameterByID(id)) {
            auto r = param->getValueRange();
            param->setParameter(juce::jlimit(r.getStart(), r.getEnd(), value), juce::dontSendNotification);
        }
    };
    json added = json::array();
    auto add = [&](const std::string& type) -> te::Plugin* {
        auto p = SynthPresets::addEffectPlugin(track, type);
        if (!p) return nullptr;
        ensurePluginId(*p);
        return p.get();
    };
    auto* hp = add("highpass");
    auto* comp = add("compressor");
    auto* eq = add("eq");
    auto* deess = add("deesser");
    auto* verb = add("impulse_response");
    if (!hp || !comp || !eq || !deess || !verb) return {{"ok", false}, {"error", "Could not create the vocal chain"}};

    set(*hp, "frequency", 90.0f);
    set(*comp, "threshold", juce::Decibels::decibelsToGain(-18.0f));
    set(*comp, "ratio", 1.0f - 1.0f / 3.0f);  // 3:1
    set(*comp, "attack", 8.0f);
    set(*comp, "release", 120.0f);
    set(*comp, "output gain", 4.0f);
    set(*eq, "Low-pass freq", 250.0f);   // low shelf: a little less mud
    set(*eq, "Low-pass gain", -2.5f);
    set(*eq, "Mid freq 1", 3200.0f);     // presence
    set(*eq, "Mid gain 1", 2.5f);
    set(*eq, "High-pass freq", 11000.0f); // high shelf: air
    set(*eq, "High-pass gain", 2.0f);
    auto error = loadImpulse(*static_cast<te::ImpulseResponsePlugin*>(verb), "plate");
    if (!error.empty()) return {{"ok", false}, {"error", error}};
    set(*verb, "mix", 0.18f);

    for (auto* p : {hp, comp, eq, deess, verb}) added.push_back(serializePlugin(*p));
    return {{"ok", true}, {"plugins", added},
            {"note", "highpass 90 Hz → compressor 3:1 at -18 dB → EQ (−2.5 dB @250 Hz, +2.5 dB @3.2 kHz, +2 dB air) → "
                     "de-esser (6.5 kHz, -28 dB, up to 8 dB) → plate reverb 18% mix. Tune with updatePlugin."}};
}

// =============================================================================
// Pitch and sibilance analysis
// =============================================================================

json StudioEngine::analyzeAudio(const std::string& trackId, const std::string& clipId, double startBeat, double endBeat) {
    juce::AudioBuffer<float> audio;
    double sr = 44100.0;
    BeatMap beats;
    json source;
    juce::AudioFormatManager fm;
    fm.registerBasicFormats();

    if (!clipId.empty()) {
        te::AudioTrack* track = nullptr;
        auto* clip = findClipById(clipId, &track);
        if (!clip) return {{"ok", false}, {"error", "Clip not found: " + clipId}};
        auto* wave = dynamic_cast<te::WaveAudioClip*>(clip);
        if (!wave) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "Pitch analysis needs an audio clip; MIDI notes are already exact"}};
        auto pos = clip->getPosition();
        double speed = wave->getSpeedRatio();
        double clipStart = pos.getStart().inSeconds(), clipEnd = pos.getEnd().inSeconds();
        // Restrict to the requested beat range (timeline seconds), then map to source seconds.
        double t0 = clipStart, t1 = clipEnd;
        if (startBeat > 0) t0 = std::max(t0, edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(startBeat)).inSeconds());
        if (endBeat > 0) t1 = std::min(t1, edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(endBeat)).inSeconds());
        if (t1 <= t0) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "The range does not overlap the clip"}};
        std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(wave->getOriginalFile()));
        if (!reader) return {{"ok", false}, {"error", "Cannot read clip audio"}};
        sr = reader->sampleRate;
        double srcStart = pos.getOffset().inSeconds() + (t0 - clipStart) * speed;
        auto first = static_cast<juce::int64>(srcStart * sr);
        int len = static_cast<int>(std::min<juce::int64>(static_cast<juce::int64>((t1 - t0) * speed * sr),
                                                         reader->lengthInSamples - first));
        if (len <= 0) return {{"ok", false}, {"error", "Clip region is empty"}};
        audio.setSize(static_cast<int>(std::min(2u, reader->numChannels)), len);
        reader->read(&audio, 0, len, first, true, true);
        auto* tempo = &edit_->tempoSequence;
        beats.toBeat = [tempo, t0, speed](double t) { return tempo->toBeats(te::TimePosition::fromSeconds(t0 + t / speed)).inBeats(); };
        source = {{"kind", "clip"}, {"clipId", clipId}, {"trackId", ensureTrackId(*track)},
                  {"sourceFile", wave->getOriginalFile().getFullPathName().toStdString()},
                  {"note", "Analysed from the clip's source audio, before effects and clip pitch changes"}};
    } else {
        if (trackId.empty()) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "Give a clipId or a trackId"}};
        juce::File out;
        auto rendered = renderRange(startBeat, endBeat, {trackId}, out);
        if (!rendered.value("ok", false)) return rendered;
        std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(out));
        if (!reader) return {{"ok", false}, {"error", "Cannot read rendered audio"}};
        sr = reader->sampleRate;
        audio.setSize(static_cast<int>(std::min(2u, reader->numChannels)), static_cast<int>(reader->lengthInSamples));
        reader->read(&audio, 0, audio.getNumSamples(), 0, true, true);
        reader.reset();
        if (rendered.value("temporary", false)) out.deleteFile();
        double startSec = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(std::max(0.0, startBeat))).inSeconds();
        auto* tempo = &edit_->tempoSequence;
        beats.toBeat = [tempo, startSec](double t) { return tempo->toBeats(te::TimePosition::fromSeconds(startSec + t)).inBeats(); };
        source = {{"kind", "track"}, {"trackId", trackId}, {"note", "Analysed from the rendered track, after its effects"}};
    }

    if (audio.getNumSamples() > static_cast<int>(sr * 600)) {
        return {{"ok", false}, {"code", "invalid_argument"}, {"error", "Analyse at most 10 minutes at a time"}};
    }
    auto frames = trackPitch(audio, sr);
    return {{"ok", true}, {"source", source},
            {"pitch", pitchReport(frames, beats, meta_.keyRoot, meta_.keyScale)},
            {"sibilance", sibilanceReport(audio, sr, beats)}};
}

json StudioEngine::addPlugin(const std::string& trackId, const std::string& pluginType,
                             const std::string& actor) {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    if (pluginType == "vocal_chain") {
        auto chain = addVocalChain(*track);
        if (!chain.value("ok", false)) return chain;
        if (actor != "system") {
            finalizeMutation(actor, "Add vocal chain to \"" + track->getName().toStdString() + "\"",
                             beforeState, beforeXml, beforeMeta, true);
        }
        chain["session"] = getSessionState();
        return chain;
    }

    auto plugin = SynthPresets::addEffectPlugin(*track, pluginType);
    if (!plugin) {
        return {{"ok", false}, {"code", "invalid_argument"},
                {"error", "Unsupported plugin type: " + pluginType + ". Use eq, compressor, reverb, delay, chorus, phaser, "
                          "lowpass, highpass, pitchshift, impulse_response, deesser, or vocal_chain."}};
    }
    ensurePluginId(*plugin);
    if (auto* ir = dynamic_cast<te::ImpulseResponsePlugin*>(plugin.get())) {
        auto error = loadImpulse(*ir, "room");
        if (!error.empty()) return {{"ok", false}, {"error", error}};
    }

    if (actor != "system") {
        finalizeMutation(actor, "Add " + plugin->getName().toStdString() + " to \"" + track->getName().toStdString() + "\"",
                         beforeState, beforeXml, beforeMeta, true);
    }
    return {{"ok", true}, {"plugin", serializePlugin(*plugin)}, {"session", getSessionState()}};
}

json StudioEngine::updatePlugin(const std::string& trackId, const std::string& pluginId,
                                const json& patch, const std::string& actor) {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};
    auto* plugin = findPluginById(*track, pluginId);
    if (!plugin) return {{"ok", false}, {"error", "Plugin not found: " + pluginId}};

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    if (patch.contains("enabled") && patch["enabled"].is_boolean()) {
        plugin->setEnabled(patch["enabled"].get<bool>());
    }
    if (patch.contains("mode")) {
        auto* lp = dynamic_cast<te::LowPassPlugin*>(plugin);
        auto mode = patch["mode"].get<std::string>();
        if (!lp || (mode != "lowpass" && mode != "highpass")) {
            return {{"ok", false}, {"code", "invalid_argument"},
                    {"error", "mode applies to lowpass/highpass filters and must be lowpass or highpass"}};
        }
        lp->mode = juce::String(mode);
    }
    if (patch.contains("levelDb") || patch.contains("preFader")) {
        auto* send = dynamic_cast<te::AuxSendPlugin*>(plugin);
        if (!send) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "levelDb and preFader apply to sends"}};
        if (patch.contains("levelDb")) send->setGainDb(static_cast<float>(clampVal(patch["levelDb"].get<double>(), -60.0, 6.0)));
        if (patch.contains("preFader")) {
            te::Plugin::Ptr keep(plugin);
            plugin->removeFromParent();
            track->pluginList.insertPlugin(keep, sendInsertIndex(*track, patch["preFader"].get<bool>()), nullptr);
        }
    }
    if (patch.contains("impulseResponse")) {
        auto* ir = dynamic_cast<te::ImpulseResponsePlugin*>(plugin);
        if (!ir) return {{"ok", false}, {"code", "invalid_argument"}, {"error", "impulseResponse applies to impulse_response plugins"}};
        auto error = loadImpulse(*ir, patch["impulseResponse"].get<std::string>());
        if (!error.empty()) return {{"ok", false}, {"code", "invalid_argument"}, {"error", error}};
    }
    if (patch.contains("parameters") && patch["parameters"].is_object()) {
        for (auto& [paramKey, valJson] : patch["parameters"].items()) {
            te::AutomatableParameter* target = nullptr;
            for (auto* p : plugin->getAutomatableParameters()) {
                if (p && (p->paramID.toStdString() == paramKey || p->getParameterName().toStdString() == paramKey)) { target = p; break; }
            }
            if (!target || !valJson.is_number()) {
                std::string ids;
                for (auto* p : plugin->getAutomatableParameters()) if (p) ids += (ids.empty() ? "" : ", ") + p->paramID.toStdString();
                return {{"ok", false}, {"code", "invalid_argument"},
                        {"error", (target ? "Parameter \"" + paramKey + "\" needs a number" : "Unknown parameter \"" + paramKey + "\"")
                                  + " on " + plugin->getName().toStdString() + ". Parameters: " + ids}};
            }
            auto range = target->getValueRange();
            target->setParameter(juce::jlimit(range.getStart(), range.getEnd(), valJson.get<float>()), juce::dontSendNotification);
        }
    }

    finalizeMutation(actor, "Update " + plugin->getName().toStdString() + " on \"" + track->getName().toStdString() + "\"",
                     beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"plugin", serializePlugin(*plugin)}, {"session", getSessionState()}};
}

json StudioEngine::removePlugin(const std::string& trackId, const std::string& pluginId,
                                const std::string& actor) {
    auto* track = findTrackById(trackId);
    if (!track) return {{"ok", false}, {"error", "Track not found: " + trackId}};
    auto* plugin = findPluginById(*track, pluginId);
    if (!plugin) return {{"ok", false}, {"error", "Plugin not found: " + pluginId}};
    if (plugin->isSynth()) {
        return {{"ok", false}, {"error", "Change instrument preset on the track instead of removing the instrument slot"}};
    }

    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();
    std::string pname = plugin->getName().toStdString();

    plugin->deleteFromParent();
    finalizeMutation(actor, "Remove " + pname, beforeState, beforeXml, beforeMeta, true);
    return {{"ok", true}, {"session", getSessionState()}};
}

// =============================================================================
// Markers
// =============================================================================

json StudioEngine::addMarker(const std::string& name, double beat, const std::string& color,
                             const std::string& actor) {
    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    SessionMeta::MarkerItem m;
    m.id = genId("mk");
    m.name = name.empty() ? "Section" : name;
    m.beat = std::max(0.0, beat);
    m.color = color.empty() ? "#f59e0b" : color;
    meta_.markers.push_back(m);
    std::sort(meta_.markers.begin(), meta_.markers.end(),
              [](const auto& a, const auto& b) { return a.beat < b.beat; });

    finalizeMutation(actor, "Add marker \"" + m.name + "\"", beforeState, beforeXml, beforeMeta, false);
    return {{"ok", true}, {"session", getSessionState()}};
}

json StudioEngine::deleteMarker(const std::string& markerId, const std::string& actor) {
    auto beforeState = getSessionState();
    auto beforeXml = exportEditXml();
    auto beforeMeta = meta_.toJson();

    auto it = std::remove_if(meta_.markers.begin(), meta_.markers.end(),
                             [&](const auto& m) { return m.id == markerId; });
    if (it == meta_.markers.end()) {
        return {{"ok", false}, {"error", "Marker not found"}};
    }
    meta_.markers.erase(it, meta_.markers.end());
    finalizeMutation(actor, "Remove marker", beforeState, beforeXml, beforeMeta, false);
    return {{"ok", true}, {"session", getSessionState()}};
}

// =============================================================================
// Genuine Tracktion Engine Audio Rendering & Waveform Extraction
// =============================================================================

void StudioEngine::writeSilentWav(const juce::File& destFile, double durationSec) const {
    const double sr = 44100.0;
    const int numSamples = std::max(4410, static_cast<int>(sr * std::max(0.5, durationSec)));
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();

    destFile.getParentDirectory().createDirectory();
    if (destFile.existsAsFile()) destFile.deleteFile();
    juce::WavAudioFormat wavFormat;
    auto stream = std::unique_ptr<juce::FileOutputStream>(destFile.createOutputStream());
    if (stream && stream->openedOk()) {
        if (auto writer = std::unique_ptr<juce::AudioFormatWriter>(
                wavFormat.createWriterFor(stream.get(), sr, 2, 16, {}, 0))) {
            stream.release();
            writer->writeFromAudioSampleBuffer(buf, 0, numSamples);
        }
    }
}

std::string StudioEngine::renderEditRangeToFile(const juce::File& destFile, double startBeat, double endBeat,
                                                const std::vector<std::string>& onlyTrackIds) {
    if (!edit_) return "No session is open";
    destFile.getParentDirectory().createDirectory();
    if (destFile.existsAsFile()) destFile.deleteFile();

    const double sessionLength = computeSessionLengthBeats();
    double startB = std::max(0.0, startBeat);
    double endB = (endBeat >= 0.0) ? endBeat : sessionLength;
    if (!(endB > startB)) {
        return "Render range is empty: startBeat " + juce::String(startB).toStdString()
             + " must be before endBeat " + juce::String(endB).toStdString()
             + " (session length " + juce::String(sessionLength).toStdString() + " beats)";
    }
    auto startTime = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(startB));
    auto endTime = edit_->tempoSequence.toTime(te::BeatPosition::fromBeats(endB));
    double durationSec = (endTime - startTime).inSeconds();

    auto allTracks = te::getAllTracks(*edit_);
    juce::BigInteger tracksToDo;
    if (onlyTrackIds.empty()) {
        bool anySolo = false;
        for (int i = 0; i < allTracks.size(); ++i) {
            if (auto* at = dynamic_cast<te::AudioTrack*>(allTracks[i])) {
                if (at->isSolo(false)) { anySolo = true; break; }
            }
        }
        // Honour Tracktion solo semantics when rendering the whole mix.
        for (int i = 0; i < allTracks.size(); ++i) {
            if (auto* at = dynamic_cast<te::AudioTrack*>(allTracks[i])) {
                if (anySolo ? at->isSolo(false) : !at->isMuted(false)) tracksToDo.setBit(i);
            }
        }
    } else {
        std::unordered_set<std::string> wanted(onlyTrackIds.begin(), onlyTrackIds.end());
        std::unordered_set<std::string> found;
        for (int i = 0; i < allTracks.size(); ++i) {
            if (auto* at = dynamic_cast<te::AudioTrack*>(allTracks[i])) {
                auto id = ensureTrackId(*at);
                if (wanted.count(id)) {
                    tracksToDo.setBit(i);
                    found.insert(id);
                }
            }
        }
        for (const auto& id : onlyTrackIds) {
            if (!found.count(id)) return "Track not found: " + id;
        }
    }

    if (tracksToDo.isZero()) {
        // Intentional silence: every track is muted, or the session has no tracks.
        writeSilentWav(destFile, durationSec);
        return destFile.existsAsFile() ? "" : "Failed to write silent WAV";
    }

    te::Renderer::Parameters params(*edit_);
    params.destFile = destFile;
    params.audioFormat = engine_->getAudioFileFormatManager().getWavFormat();
    params.bitDepth = 16;
    params.sampleRateForAudio = 44100.0;
    params.blockSizeForAudio = 512;
    params.time = {startTime, endTime};
    params.tracksToDo = tracksToDo;
    params.usePlugins = true;
    params.useMasterPlugins = true;
    params.canRenderInMono = false;
    params.checkNodesForAudio = false;

    auto rendered = te::Renderer::renderToFile("Rendering Amartrack Mix", params);
    if (!rendered.existsAsFile() || rendered.getSize() < 100) {
        destFile.deleteFile();
        // Never substitute silence for a failed render: the caller must see the failure.
        return "Tracktion render failed for beats " + juce::String(startB).toStdString()
             + "–" + juce::String(endB).toStdString();
    }
    return "";
}

juce::File StudioEngine::renderCurrentMix(double startBeat, double endBeat,
                                          const std::vector<std::string>& onlyTrackIds) {
    juce::File out;
    renderRange(startBeat, endBeat, onlyTrackIds, out);
    return out;
}

json StudioEngine::renderRange(double startBeat, double endBeat, const std::vector<std::string>& onlyTrackIds,
                               juce::File& outFile) {
    bool isFullDefaultMix = (startBeat <= 0.001 && endBeat < 0.0 && onlyTrackIds.empty());
    if (isFullDefaultMix && cachedMixAudioRevision_ == audioRevision_ && cachedMixFile_.existsAsFile()) {
        outFile = cachedMixFile_;
        return {{"ok", true}, {"cached", true}};
    }

    // Each custom render gets its own file so concurrent requests never read
    // each other's output; callers delete these after sending them.
    outFile = isFullDefaultMix
        ? renderCacheDir_.getChildFile("mix_rev_" + std::to_string(audioRevision_) + ".wav")
        : renderCacheDir_.getChildFile("range_" + std::to_string(audioRevision_) + "_" + genId("r") + ".wav");

    auto error = renderEditRangeToFile(outFile, startBeat, endBeat, onlyTrackIds);
    if (!error.empty()) {
        outFile = juce::File();
        return {{"ok", false}, {"code", "render_failed"}, {"error", error}};
    }
    if (isFullDefaultMix) {
        cachedMixFile_ = outFile;
        cachedMixAudioRevision_ = audioRevision_;
    }
    return {{"ok", true}, {"cached", false}, {"temporary", !isFullDefaultMix}};
}

json StudioEngine::computeAuditionRange(const json& before, const json& after) const {
    double songEnd = std::max(before.value("lengthBeats", 0.0), after.value("lengthBeats", 0.0));
    int num = after.value("timeSigNumerator", 4), den = after.value("timeSigDenominator", 4);
    double beatsPerBar = std::max(1.0, num * 4.0 / std::max(1, den));
    json whole = {{"scope", "song"}, {"startBeat", 0.0}, {"endBeat", songEnd}, {"songEndBeat", songEnd}};

    if (before.value("tempo", 0.0) != after.value("tempo", 0.0)
        || before.value("timeSigNumerator", 4) != num || before.value("timeSigDenominator", 4) != den
        || before.value("masterVolumeDb", 0.0) != after.value("masterVolumeDb", 0.0)
        || before.value("masterPan", 0.0) != after.value("masterPan", 0.0)) {
        whole["reason"] = "Tempo, meter or master changed";
        return whole;
    }

    std::map<std::string, json> bTracks, aTracks;
    for (const auto& t : before.value("tracks", json::array())) bTracks[t.value("id", "")] = t;
    for (const auto& t : after.value("tracks", json::array())) aTracks[t.value("id", "")] = t;
    std::set<std::string> ids;
    for (const auto& [k, _] : bTracks) ids.insert(k);
    for (const auto& [k, _] : aTracks) ids.insert(k);

    double lo = 1e18, hi = -1e18;
    auto extend = [&](const json& clip) {
        double start = clip.value("startBeat", 0.0);
        lo = std::min(lo, start);
        hi = std::max(hi, start + clip.value("lengthBeats", 0.0));
    };
    for (const auto& id : ids) {
        bool inB = bTracks.count(id), inA = aTracks.count(id);
        if (inB != inA) {
            // An added or removed track only changes the song where it has clips.
            for (const auto& c : (inA ? aTracks[id] : bTracks[id]).value("clips", json::array())) extend(c);
            continue;
        }
        auto bt = bTracks[id], at = aTracks[id];
        for (const char* key : {"volumeDb", "pan", "mute", "solo", "instrumentPreset", "plugins", "automation"}) {
            if (bt.value(key, json()) != at.value(key, json())) {
                whole["reason"] = std::string("Track-wide change (") + key + ") on " + at.value("name", id);
                return whole;
            }
        }
        std::map<std::string, json> bClips, aClips;
        for (const auto& c : bt.value("clips", json::array())) bClips[c.value("id", "")] = c;
        for (const auto& c : at.value("clips", json::array())) aClips[c.value("id", "")] = c;
        for (const auto& [cid, c] : bClips) {
            if (!aClips.count(cid)) { extend(c); continue; }
            const auto& after = aClips[cid];
            if (after == c) continue;
            // Only the notes of a MIDI clip changed: the passage is just the changed notes.
            json bRest = c, aRest = after;
            bRest.erase("notes");
            aRest.erase("notes");
            if (c.value("type", "") == "midi" && bRest == aRest) {
                double clipStart = c.value("startBeat", 0.0), clipEnd = clipStart + c.value("lengthBeats", 0.0);
                double offset = c.value("contentOffsetBeats", 0.0);
                std::map<std::string, json> bn, an;
                for (const auto& n : c.value("notes", json::array())) bn[n.value("id", "")] = n;
                for (const auto& n : after.value("notes", json::array())) an[n.value("id", "")] = n;
                auto extendNote = [&](const json& n) {
                    double ns = clipStart + n.value("startBeat", 0.0) - offset;
                    double ne = ns + n.value("lengthBeats", 0.0);
                    ns = std::max(ns, clipStart);
                    ne = std::min(ne, clipEnd);
                    if (ne > ns) { lo = std::min(lo, ns); hi = std::max(hi, ne); }
                };
                for (const auto& [nid, n] : bn) if (!an.count(nid) || an[nid] != n) extendNote(n);
                for (const auto& [nid, n] : an) if (!bn.count(nid) || bn[nid] != n) extendNote(n);
                continue;
            }
            extend(c);
            extend(after);
        }
        for (const auto& [cid, c] : aClips) if (!bClips.count(cid)) extend(c);
    }
    if (hi < lo) {
        return {{"scope", "none"}, {"startBeat", 0.0}, {"endBeat", 0.0}, {"songEndBeat", songEnd},
                {"reason", "No audible change"}};
    }
    // One bar of lead-in, one bar plus a tail bar after (reverb/delay ring-out), on bar lines.
    double start = std::max(0.0, std::floor(lo / beatsPerBar) * beatsPerBar - beatsPerBar);
    double end = std::ceil(hi / beatsPerBar) * beatsPerBar + 2.0 * beatsPerBar;
    end = std::min(end, std::ceil(songEnd / beatsPerBar) * beatsPerBar + beatsPerBar);
    if (end - start >= songEnd * 0.8) {
        whole["reason"] = "Changes span most of the song";
        return whole;
    }
    return {{"scope", "passage"}, {"startBeat", start}, {"endBeat", end}, {"songEndBeat", songEnd},
            {"changedStartBeat", lo}, {"changedEndBeat", hi}};
}

std::string StudioEngine::renderSnapshotRange(const std::string& xml, double startBeat, double endBeat,
                                              const juce::File& outFile) {
    if (xml.empty()) return "Transaction has no stored snapshot to render";
    auto parsed = juce::XmlDocument::parse(juce::String(xml));
    if (!parsed) return "Transaction snapshot is not valid XML";
    auto tree = juce::ValueTree::fromXml(*parsed);
    if (!tree.isValid()) return "Transaction snapshot is not a valid edit";
    auto tempEdit = te::loadEditFromState(*engine_, tree, kStudioEditRole);
    if (!tempEdit) return "Failed to load transaction snapshot";

    for (auto* track : te::getAudioTracks(*tempEdit)) {
        for (auto* p : track->pluginList.getPlugins()) {
            if (auto* sampler = dynamic_cast<te::SamplerPlugin*>(p)) {
                if (sampler->getNumSounds() == 0) {
                    std::string preset = track->state.getProperty(kAmarPreset, "drum_kit_lofi").toString().toStdString();
                    SynthPresets::loadDrumKitIntoSampler(*sampler, drumKitDir_, preset);
                }
            }
        }
    }

    // Render the snapshot through the same path as the live edit.
    auto live = std::move(edit_);
    edit_ = std::move(tempEdit);
    auto error = renderEditRangeToFile(outFile, startBeat, endBeat);
    edit_ = std::move(live);
    return error;
}

juce::File StudioEngine::getTransactionAudio(const std::string& txId, bool beforeVersion) {
    std::string error;
    return getTransactionAudio(txId, beforeVersion, error);
}

juce::File StudioEngine::getTransactionAudio(const std::string& txId, bool beforeVersion, std::string& error,
                                             const std::string& scope) {
    const auto* tx = diffEngine_.findTransaction(txId);
    if (!tx) { error = "Transaction not found: " + txId; return {}; }

    if (scope == "passage") {
        if (tx->audition.is_null() || tx->audition.value("scope", "") == "none") {
            error = "Transaction " + txId + " has no audition passage";
            return {};
        }
        juce::File f(beforeVersion ? tx->beforePassagePath : tx->afterPassagePath);
        if (f.existsAsFile()) return f;
        auto out = renderCacheDir_.getChildFile((beforeVersion ? "before_passage_" : "after_passage_") + txId + ".wav");
        error = renderSnapshotRange(beforeVersion ? tx->beforeEditXml : tx->afterEditXml,
                                    tx->audition["startBeat"], tx->audition["endBeat"], out);
        return error.empty() ? out : juce::File();
    }

    std::string path = beforeVersion ? tx->beforeAudioPath : tx->afterAudioPath;
    if (!path.empty()) {
        juce::File f(path);
        if (f.existsAsFile()) return f;
    }
    // Full song, rendered on demand from the stored snapshot. Both versions cover the
    // same beat range (to the longer version's end) so they align in song time.
    double songEnd = tx->audition.is_object() ? tx->audition.value("songEndBeat", 0.0) : 0.0;
    juce::File outFile = renderCacheDir_.getChildFile((beforeVersion ? "before_" : "after_") + txId + ".wav");
    error = renderSnapshotRange(beforeVersion ? tx->beforeEditXml : tx->afterEditXml, 0.0,
                                songEnd > 0.0 ? songEnd : -1.0, outFile);
    if (!error.empty()) return {};
    if (beforeVersion) diffEngine_.setBeforeAudioPath(txId, outFile.getFullPathName().toStdString());
    else diffEngine_.setAfterAudioPath(txId, outFile.getFullPathName().toStdString());
    return outFile;
}

juce::File StudioEngine::renderPreviewNote(const std::string& trackId, int midiPitch, int velocity) {
    auto* track = findTrackById(trackId);
    std::string preset = track ? track->state.getProperty(kAmarPreset, "rhodes").toString().toStdString() : "rhodes";
    std::string ttype = track ? track->state.getProperty(kAmarType, "midi").toString().toStdString() : "midi";

    juce::File outFile = renderCacheDir_.getChildFile("preview_" + preset + "_" + std::to_string(midiPitch) + ".wav");
    if (outFile.existsAsFile() && outFile.getSize() > 200) {
        return outFile;
    }

    // Create tiny ephemeral Tracktion Edit to render the exact instrument sound for this pitch!
    auto tempEdit = te::createEmptyEdit(*engine_, renderCacheDir_.getChildFile("preview_tmp.tracktionedit"));
    while (te::getAudioTracks(*tempEdit).size() > 0) {
        tempEdit->deleteTrack(te::getAudioTracks(*tempEdit).getFirst());
    }
    auto t = tempEdit->insertNewAudioTrack(te::TrackInsertPoint::getEndOfTracks(*tempEdit), nullptr);
    if (ttype == "drums" || preset.rfind("drum_kit", 0) == 0) {
        auto p = tempEdit->getPluginCache().createNewPlugin(te::SamplerPlugin::xmlTypeName, {});
        t->pluginList.insertPlugin(p, 0, nullptr);
        SynthPresets::loadDrumKitIntoSampler(*static_cast<te::SamplerPlugin*>(p.get()), drumKitDir_, preset);
    } else {
        auto p = tempEdit->getPluginCache().createNewPlugin(te::FourOscPlugin::xmlTypeName, {});
        t->pluginList.insertPlugin(p, 0, nullptr);
        SynthPresets::applyFourOscPreset(*static_cast<te::FourOscPlugin*>(p.get()), preset);
    }

    auto clip = t->insertMIDIClip("Preview", {te::TimePosition::fromSeconds(0.0), te::TimePosition::fromSeconds(0.9)}, nullptr);
    clip->getSequence().addNote(std::clamp(midiPitch, 0, 127),
                                te::BeatPosition::fromBeats(0.02),
                                te::BeatDuration::fromBeats(0.9),
                                std::clamp(velocity, 1, 127), 0, nullptr);

    juce::BigInteger bits;
    auto all = te::getAllTracks(*tempEdit);
    for (int i = 0; i < all.size(); ++i) {
        if (dynamic_cast<te::AudioTrack*>(all[i])) bits.setBit(i);
    }

    te::Renderer::Parameters params(*tempEdit);
    params.destFile = outFile;
    params.audioFormat = engine_->getAudioFileFormatManager().getWavFormat();
    params.sampleRateForAudio = 44100.0;
    params.bitDepth = 16;
    params.time = {te::TimePosition::fromSeconds(0.0), te::TimePosition::fromSeconds(0.85)};
    params.tracksToDo = bits;
    params.usePlugins = true;
    params.canRenderInMono = false;
    params.checkNodesForAudio = false;

    te::Renderer::renderToFile("Note Preview", params);
    if (!outFile.existsAsFile() || outFile.getSize() < 100) {
        writeSilentWav(outFile, 0.5);
    }
    return outFile;
}

juce::File StudioEngine::exportMasterWav(const std::string& fileName) {
    std::string safeName = fileName.empty()
        ? juce::File::createLegalFileName(juce::String(meta_.name)).toStdString() + ".wav"
        : fileName;
    if (safeName.size() < 4 || safeName.substr(safeName.size() - 4) != ".wav") {
        safeName += ".wav";
    }
    juce::File outFile = workspaceDir_.getChildFile("exports").getChildFile(safeName);
    renderEditRangeToFile(outFile, 0.0, computeSessionLengthBeats());
    return outFile;
}

std::vector<float> StudioEngine::cachedPeaks(const juce::File& file, double startSeconds, double lengthSeconds,
                                             int numBuckets) const {
    auto key = file.getFullPathName().toStdString() + "|" + std::to_string(file.getLastModificationTime().toMilliseconds())
             + "|" + std::to_string(std::lround(startSeconds * 1000)) + "|" + std::to_string(std::lround(lengthSeconds * 1000))
             + "|" + std::to_string(numBuckets);
    if (auto it = peakCache_.find(key); it != peakCache_.end()) return it->second;
    if (peakCache_.size() > 512) peakCache_.clear();
    return peakCache_[key] = extractWaveformPeaks(file, numBuckets, startSeconds, lengthSeconds);
}

std::vector<float> StudioEngine::extractWaveformPeaks(const juce::File& wavFile, int numBuckets,
                                                      double startSeconds, double lengthSeconds) {
    std::vector<float> peaks(static_cast<size_t>(std::max(1, numBuckets)), 0.0f);
    if (!wavFile.existsAsFile()) return peaks;

    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(wavFile));
    if (!reader || reader->lengthInSamples <= 0) return peaks;

    const int64_t firstSample = std::clamp<int64_t>(static_cast<int64_t>(std::max(0.0, startSeconds) * reader->sampleRate),
                                                    0, reader->lengthInSamples);
    const int64_t available = reader->lengthInSamples - firstSample;
    const int64_t totalSamples = lengthSeconds > 0.0
        ? std::min<int64_t>(available, static_cast<int64_t>(lengthSeconds * reader->sampleRate))
        : available;
    if (totalSamples <= 0) return peaks;
    const int64_t bucketSize = std::max<int64_t>(1, totalSamples / numBuckets);
    const int chCount = std::min(2, static_cast<int>(reader->numChannels));
    juce::AudioBuffer<float> chunk(chCount, static_cast<int>(std::min<int64_t>(bucketSize, 65536)));

    for (int b = 0; b < numBuckets; ++b) {
        int64_t startSample = static_cast<int64_t>(b) * bucketSize;
        if (startSample >= totalSamples) break;
        int toRead = static_cast<int>(std::min<int64_t>({bucketSize, totalSamples - startSample, static_cast<int64_t>(chunk.getNumSamples())}));
        if (toRead <= 0) break;
        reader->read(&chunk, 0, toRead, firstSample + startSample, true, chCount > 1);
        float maxAmp = 0.0f;
        for (int c = 0; c < chCount; ++c) {
            maxAmp = std::max(maxAmp, chunk.getMagnitude(c, 0, toRead));
        }
        peaks[static_cast<size_t>(b)] = std::min(1.0f, maxAmp);
    }
    return peaks;
}

} // namespace amartrack

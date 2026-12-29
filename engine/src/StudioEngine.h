#pragma once

#include <JuceHeader.h>
#include <json.hpp>
#include "DiffEngine.h"

#include <atomic>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace te = tracktion;

namespace amartrack {

using json = nlohmann::json;

struct UndoSnapshot {
    std::string editXml;
    json meta;
    int revision = 0;
};

struct SessionMeta {
    std::string id;
    std::string name = "Untitled Session";
    int keyRoot = 2;             // D
    std::string keyScale = "minor";
    double playheadBeat = 0.0;
    bool loopEnabled = true;
    double loopStartBeat = 0.0;
    double loopEndBeat = 16.0;
    double minLengthBeats = 32.0;
    struct MarkerItem {
        std::string id;
        std::string name;
        double beat = 0.0;
        std::string color = "#f59e0b";
    };
    std::vector<MarkerItem> markers;

    json toJson() const;
    static SessionMeta fromJson(const json& j);
};

class StudioEngine {
public:
    explicit StudioEngine(const juce::File& workspaceDir);
    ~StudioEngine();

    // Event callback invoked whenever session state changes (for SSE broadcast)
    void setOnChangeCallback(std::function<void(const json&)> cb) { onChange_ = std::move(cb); }

    // Session lifecycle
    json getSessionState() const;
    json getHistory() const { return diffEngine_.historyJson(); }
    json newSession(const std::string& name = "Untitled Session", double tempo = 92.0,
                    int keyRoot = 2, const std::string& keyScale = "minor");
    json loadTemplate(const std::string& templateName);
    json saveSessionToFile(const std::string& filePath = "");
    json loadSessionFromFile(const std::string& filePath);
    json listSavedSessions() const;

    // Session-replacement guard. Refuses while a transaction is active, or when the
    // open session has unsaved changes and force is false. When replacement goes
    // ahead with unsaved changes, the current session is copied to sessions/.recovery
    // first and its path is written to backupPath. Returns null when allowed.
    json guardReplace(bool force, std::string& backupPath);
    bool isDirty() const { return revision_ != savedRevision_; }
    json statusJson() const;

    // Write access control. guard may contain "transactionToken" (string) and
    // "expectedRevision" (int). Returns null if the write may proceed, otherwise an
    // error object with a machine-readable "code".
    json checkWrite(const json& guard) const;
    bool checkTransactionOwner(const json& guard, bool force, json& error) const;

    // Crash safety: the working session is mirrored to workspace/autosave after
    // every change and restored on startup instead of loading a template.
    bool restoreAutosave();
    void autosave();

    // Transport & global settings
    json setTempo(double bpm, const std::string& actor = "musician");
    json setTimeSignature(int numerator, int denominator, const std::string& actor = "musician");
    json setKey(int keyRoot, const std::string& keyScale, const std::string& actor = "musician");
    json setLoop(bool enabled, double startBeat, double endBeat);
    json setPlayhead(double beat);
    json setMasterMix(double volumeDb, double pan, const std::string& actor = "musician");

    // Tracks
    json addTrack(const std::string& name, const std::string& type,
                  const std::string& instrumentPreset, const std::string& color,
                  const std::string& actor = "musician");
    json updateTrack(const std::string& trackId, const json& patch,
                     const std::string& actor = "musician");
    json deleteTrack(const std::string& trackId, const std::string& actor = "musician");

    // Clips
    json addMidiClip(const std::string& trackId, const std::string& name,
                     double startBeat, double lengthBeats,
                     const json& notes = json::array(),
                     const std::string& actor = "musician");
    json addAudioClip(const std::string& trackId, const std::string& name,
                      const std::string& sourceFilePath, double startBeat,
                      double lengthBeats = -1.0, const std::string& actor = "musician",
                      const json& region = json::object());
    json generateAudioClip(const std::string& trackId, const std::string& style,
                           double startBeat, int bars, const std::string& actor = "musician");
    json updateClip(const std::string& clipId, const json& patch,
                    const std::string& actor = "musician");
    json splitClip(const std::string& clipId, double splitBeat,
                   const std::string& actor = "musician");
    json duplicateClip(const std::string& clipId, double targetStartBeat = -1.0,
                       const std::string& actor = "musician");
    json deleteClip(const std::string& clipId, const std::string& actor = "musician");

    // MIDI Note editing & transforms
    json addNotes(const std::string& clipId, const json& notesArray,
                  const std::string& actor = "musician");
    json updateNote(const std::string& clipId, const std::string& noteId,
                    const json& patch, const std::string& actor = "musician");
    json deleteNotes(const std::string& clipId, const std::vector<std::string>& noteIds,
                     const std::string& actor = "musician");
    json replaceClipNotes(const std::string& clipId, const json& notesArray,
                          const std::string& actor = "musician");
    json quantizeClip(const std::string& clipId, double gridBeats, double strength,
                      const std::string& actor = "musician");
    json humanizeClip(const std::string& clipId, double timingBeats, int velocityRange,
                      const std::string& actor = "musician");
    json transposeClip(const std::string& clipId, int semitones,
                       const std::string& actor = "musician");

    // Automation. Targets: "volume" (dB), "pan" (-1..1), "plugin/<pluginId>/<paramId>"
    // (the parameter's own range). Points are {beat, value, curve -1..1}; setAutomation
    // replaces the lane (an empty array clears it).
    json getAutomation(const std::string& trackId) const;
    json setAutomation(const std::string& trackId, const std::string& target, const json& points,
                       const std::string& actor = "musician");

    // Bounce: render a range (optionally some tracks) to a new WAV asset in
    // assets/audio/bounces with a provenance sidecar; optionally place it on a track.
    json bounce(double startBeat, double endBeat, const std::vector<std::string>& trackIds,
                const std::string& name, const std::string& targetTrackId, double placeAtBeat,
                const std::string& actor = "musician");
    // Collect: copy the edit and every referenced media file into a relocatable
    // bundle with relative paths and a manifest; verifies the result; optional zip.
    json collectProject(const std::string& directory, bool zip);

    // Buses: addTrack(type "bus") creates a return track on the next free aux bus.
    // addSend puts an aux send on a track (post-fader by default) feeding that bus.
    json addSend(const std::string& trackId, const std::string& busTrackId, double levelDb, bool preFader,
                 const std::string& actor = "musician");

    // Pitch (YIN) and sibilance read-out for a clip's source region (clipId) or a
    // rendered track range (trackId). Beats in the result are absolute arrangement beats.
    json analyzeAudio(const std::string& trackId, const std::string& clipId, double startBeat, double endBeat);

    // Plugins & FX
    json addPlugin(const std::string& trackId, const std::string& pluginType,
                   const std::string& actor = "musician");
    json updatePlugin(const std::string& trackId, const std::string& pluginId,
                      const json& patch, const std::string& actor = "musician");
    json removePlugin(const std::string& trackId, const std::string& pluginId,
                      const std::string& actor = "musician");

    // Arrangement Markers
    json addMarker(const std::string& name, double beat, const std::string& color = "#f59e0b",
                   const std::string& actor = "musician");
    json deleteMarker(const std::string& markerId, const std::string& actor = "musician");

    // Grouped Agent / Studio Transactions & Review
    json beginTransaction(const std::string& actor, const std::string& title,
                          const std::string& prompt = "");
    json commitTransaction();
    json abortTransaction();
    json acceptTransaction(const std::string& txId);
    // Selective revert (SelectiveRevert.cpp): undoes only this transaction's changes,
    // keeping later work. Refuses with code revert_conflict (and a conflict list) if
    // anything it changed was edited afterwards. Commits as a new "Revert:" transaction.
    json revertTransaction(const std::string& txId, const std::string& actor = "musician");

    // Undo / Redo
    json undo();
    json redo();

    // Audio Rendering (via genuine Tracktion Engine Renderer!)
    juce::File renderCurrentMix(double startBeat = 0.0, double endBeat = -1.0,
                                const std::vector<std::string>& onlyTrackIds = {});
    juce::File getTransactionAudio(const std::string& txId, bool beforeVersion);
    juce::File renderPreviewNote(const std::string& trackId, int midiPitch, int velocity = 100);
    juce::File exportMasterWav(const std::string& fileName = "");
    juce::File getAudioStorageDir() const { return audioDir_; }

    // Utility
    static std::vector<float> extractWaveformPeaks(const juce::File& wavFile, int numBuckets = 256,
                                                   double startSeconds = 0.0, double lengthSeconds = -1.0);

    // Runs a mutation, captures its result, and restores the session exactly.
    json dryRun(const std::function<json()>& mutation);

private:
    json buildTemplate(const std::string& templateName);
    int busNumberOf(te::AudioTrack& track) const;
    te::AudioTrack* busTrackFor(int bus) const;
    int sendInsertIndex(te::AudioTrack& track, bool preFader) const;
    juce::File generatedImpulse(const std::string& name, std::string& error) const;
    std::string loadImpulse(te::ImpulseResponsePlugin& ir, const std::string& nameOrPath);
    json addVocalChain(te::AudioTrack& track);
    json computeAuditionRange(const json& before, const json& after) const;
    std::string renderSnapshotRange(const std::string& xml, double startBeat, double endBeat, const juce::File& outFile);
    struct AutomationTarget {
        std::string id, name, unit;
        double min = 0.0, max = 1.0;
        te::AutomatableParameter* param = nullptr;
        bool faderDb = false;  // raw value is a fader position; user value is dB
    };
    std::vector<AutomationTarget> automationTargets(te::AudioTrack& track) const;
    double automationToUser(const AutomationTarget& t, float raw) const;
    float automationFromUser(const AutomationTarget& t, double value) const;
    json serializeAutomation(te::AudioTrack& track, bool includeEmpty) const;
    // Applies clip fields (shared by updateClip and region import). Returns an error or "".
    std::string applyClipPatch(te::Clip& clip, const json& patch);
    // Tuning.cpp: offline pitch correction to a new asset, and its undo.
    std::string tuneClip(te::WaveAudioClip& clip, const json& options, json& report);
    std::string untuneClip(te::WaveAudioClip& clip);
    juce::File reversedAsset(const juce::File& source, std::string& error);
    std::vector<float> cachedPeaks(const juce::File& file, double startSeconds, double lengthSeconds, int numBuckets) const;
    mutable std::map<std::string, std::vector<float>> peakCache_;
    std::string exportEditXml() const;
    bool restoreFromSnapshot(const std::string& editXml, const json& metaJson);
    void pushUndoPoint(const std::string& editXml, const json& metaJson, int rev);
    void finalizeMutation(const std::string& actor, const std::string& title,
                          const json& beforeState, const std::string& beforeXml,
                          const json& beforeMeta, bool audioChanged = true);
    void notifyChange();

    te::AudioTrack* findTrackById(const std::string& trackId) const;
    te::Clip* findClipById(const std::string& clipId, te::AudioTrack** outTrack = nullptr) const;
    te::Plugin* findPluginById(te::AudioTrack& track, const std::string& pluginId) const;

    std::string ensureTrackId(te::AudioTrack& track) const;
    std::string ensureClipId(te::Clip& clip) const;
    std::string ensureNoteId(te::MidiNote& note) const;
    std::string ensurePluginId(te::Plugin& plugin) const;

    double computeSessionLengthBeats() const;
    json serializeTrack(te::AudioTrack& track, int index) const;
    json serializeClip(te::Clip& clip, const std::string& trackId) const;
    json serializePlugin(te::Plugin& plugin) const;

    // Returns an empty string on success, otherwise a human-readable render error.
    std::string renderEditRangeToFile(const juce::File& destFile, double startBeat, double endBeat,
                                      const std::vector<std::string>& onlyTrackIds = {});
public:
    // Ranged/per-track render for listening. Returns {ok, file} or {ok:false, error}.
    // Custom renders use unique files; the caller may delete them after use.
    json renderRange(double startBeat, double endBeat, const std::vector<std::string>& onlyTrackIds,
                     juce::File& outFile);
    // scope "song" (default): full song, rendered on demand. "passage": the bars the
    // transaction changed, described by the transaction's audition object.
    juce::File getTransactionAudio(const std::string& txId, bool beforeVersion, std::string& error,
                                   const std::string& scope = "song");
private:
    void writeSilentWav(const juce::File& destFile, double durationSec) const;

    juce::File workspaceDir_;
    juce::File sessionsDir_;
    juce::File drumKitDir_;
    juce::File audioDir_;
    juce::File renderCacheDir_;

    std::unique_ptr<te::Engine> engine_;
    std::unique_ptr<te::Edit> edit_;
    SessionMeta meta_;
    juce::File currentEditFile_;

    int revision_ = 1;
    int savedRevision_ = 1;
    juce::File autosaveFile_;
    bool restoring_ = false;
    std::string activeTxToken_;
    std::string activeTxId_;
    std::string activeTxTitle_;
    std::string activeTxActor_;
    int audioRevision_ = 1;
    int cachedMixAudioRevision_ = -1;
    juce::File cachedMixFile_;

    DiffEngine diffEngine_;
    std::vector<UndoSnapshot> undoStack_;
    std::vector<UndoSnapshot> redoStack_;

    mutable std::atomic<int> idSeq_{1};
    std::string genId(const std::string& prefix) const;

    std::function<void(const json&)> onChange_;
};

} // namespace amartrack

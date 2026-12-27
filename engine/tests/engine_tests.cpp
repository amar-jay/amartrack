#include <JuceHeader.h>
#include "StudioEngine.h"

#include <cmath>
#include <iostream>
#include <stdexcept>
#include <string>

#define EXPECT(cond, msg)                                                              \
    do {                                                                               \
        if (!(cond)) {                                                                 \
            std::cerr << "FAIL [" << __LINE__ << "]: " << (msg) << std::endl;          \
            return 1;                                                                  \
        }                                                                              \
    } while (0)

int runAmartrackEngineTests() {
    juce::ScopedJuceInitialiser_GUI juceInit;

    juce::File tmpDir = juce::File::getSpecialLocation(juce::File::tempDirectory)
                            .getChildFile("amartrack_engine_test_" + std::to_string(juce::Time::currentTimeMillis()));
    tmpDir.createDirectory();

    std::cout << "[Test] Initializing Tracktion StudioEngine in " << tmpDir.getFullPathName() << std::endl;
    amartrack::StudioEngine studio(tmpDir);

    // 1. Default Lo-Fi template should have 4 tracks (Drums, Rhodes, Bass, Vinyl Audio)
    auto s0 = studio.getSessionState();
    EXPECT(s0["tracks"].size() == 4, "Default lofi_sketch should have 4 tracks");
    EXPECT(std::fabs(s0["tempo"].get<double>() - 88.0) < 0.1, "Default tempo should be 88 BPM");
    std::cout << "  PASS: Default template loaded with 4 tracks @ 88 BPM" << std::endl;

    // 2. Render full mix through Tracktion Engine Renderer and verify non-silent stereo WAV!
    auto mixWav = studio.renderCurrentMix();
    EXPECT(mixWav.existsAsFile(), "Mix WAV file must exist");
    EXPECT(mixWav.getSize() > 50000, "Mix WAV file should have substantial audio data");
    auto peaks = amartrack::StudioEngine::extractWaveformPeaks(mixWav, 64);
    float maxPeak = 0.0f;
    for (float p : peaks) maxPeak = std::max(maxPeak, p);
    EXPECT(maxPeak > 0.05f, "Rendered Tracktion Engine mix must produce audible non-silent audio!");
    std::cout << "  PASS: Tracktion Engine rendered real stereo WAV (" << mixWav.getSize()
              << " bytes, peak=" << maxPeak << ")" << std::endl;

    // 3. Test Agent Transaction + Semantic Diff + MIDI Editing + A/B Audition + Revert!
    auto txBegin = studio.beginTransaction("agent", "Add Synth Lead Melody", "Add a bright lead melody");
    EXPECT(txBegin["ok"].get<bool>(), "beginTransaction should succeed");
    auto nestedBegin = studio.beginTransaction("agent", "Overlapping edit", "");
    EXPECT(!nestedBegin["ok"].get<bool>(), "Overlapping begin must not commit the active transaction");

    auto leadTrackRes = studio.addTrack("Lead Synth", "midi", "pluck_lead", "#a855f7", "agent");
    EXPECT(leadTrackRes["ok"].get<bool>(), "addTrack should succeed");
    std::string leadTrackId = leadTrackRes["track"]["id"];

    nlohmann::json leadNotes = nlohmann::json::array({
        {{"pitch", 69}, {"startBeat", 0.0}, {"lengthBeats", 0.75}, {"velocity", 96}},
        {{"pitch", 72}, {"startBeat", 1.0}, {"lengthBeats", 0.75}, {"velocity", 92}},
        {{"pitch", 74}, {"startBeat", 2.0}, {"lengthBeats", 1.5}, {"velocity", 104}}
    });
    auto clipRes = studio.addMidiClip(leadTrackId, "Hook Melody", 0.0, 8.0, leadNotes, "agent");
    EXPECT(clipRes["ok"].get<bool>(), "addMidiClip should succeed");
    std::string clipId = clipRes["clip"]["id"];

    auto fxRes = studio.addPlugin(leadTrackId, "delay", "agent");
    EXPECT(fxRes["ok"].get<bool>(), "addPlugin delay should succeed");

    auto txCommit = studio.commitTransaction();
    EXPECT(txCommit["ok"].get<bool>(), "commitTransaction should succeed");
    auto tx = txCommit["transaction"];
    std::string txId = tx["id"];
    EXPECT(tx["status"] == "pending_review", "Agent transaction should await review");
    EXPECT(tx["diff"]["tracksAdded"].size() == 1, "Diff should report 1 added track");
    EXPECT(tx["diff"]["clipsAdded"].size() == 1, "Diff should report 1 added clip");
    EXPECT(tx["hasBeforeAudio"].get<bool>() && tx["hasAfterAudio"].get<bool>(),
           "Transaction should cache both Before and After WAVs for A/B audition");
    std::cout << "  PASS: Agent transaction recorded semantic diff (" << tx["summary"] << ") & A/B audio" << std::endl;

    // 4. Test MIDI Transforms (Transpose + Quantize + Humanize + Split)
    auto trRes = studio.transposeClip(clipId, 2, "musician");
    EXPECT(trRes["ok"].get<bool>(), "transposeClip should succeed");
    auto spRes = studio.splitClip(clipId, 4.0, "musician");
    EXPECT(spRes["ok"].get<bool>(), "splitClip should succeed");

    // 5. Historical snapshot revert must preserve subsequent musician changes.
    auto stateBeforeRejectedRevert = studio.getSessionState();
    auto staleRevert = studio.revertTransaction(txId);
    EXPECT(!staleRevert["ok"].get<bool>(), "Historical snapshot revert must be rejected");
    EXPECT(studio.getSessionState() == stateBeforeRejectedRevert, "Rejected revert must preserve session");

    // A fresh transaction can still be reverted immediately.
    EXPECT(studio.beginTransaction("agent", "Temporary rename", "")["ok"].get<bool>(), "Fresh begin succeeds");
    EXPECT(studio.updateTrack(leadTrackId, {{"name", "Temporary name"}}, "agent")["ok"].get<bool>(), "Rename succeeds");
    txId = studio.commitTransaction()["transaction"]["id"];
    auto revRes = studio.revertTransaction(txId);
    EXPECT(revRes["ok"].get<bool>(), "revertTransaction should succeed");
    EXPECT(studio.getSessionState()["tracks"].size() == 5, "Reverting rename preserves later musical edits");
    std::cout << "  PASS: Stale revert rejected; latest transaction reverted without losing later edits" << std::endl;

    // 6. Test Undo & Redo
    auto undoRes = studio.undo();
    EXPECT(undoRes["ok"].get<bool>(), "undo should succeed");
    EXPECT(studio.getSessionState()["tracks"].size() == 5, "Undoing revert should restore 5 tracks");
    auto redoRes = studio.redo();
    EXPECT(redoRes["ok"].get<bool>(), "redo should succeed");
    EXPECT(studio.getSessionState()["tracks"].size() == 5, "Redo preserves 5 tracks");
    std::cout << "  PASS: Undo/Redo stack verified" << std::endl;

    // 7. Test .tracktionedit Save & Reload
    auto saveRes = studio.saveSessionToFile();
    EXPECT(saveRes["ok"].get<bool>(), "saveSessionToFile should succeed");
    std::string savedPath = saveRes["filePath"];
    EXPECT(juce::File(savedPath).existsAsFile(), ".tracktionedit file must exist on disk");

    studio.newSession("Temp", 120.0, 0, "major");
    EXPECT(studio.getSessionState()["tracks"].size() == 0, "newSession should start empty");

    auto loadRes = studio.loadSessionFromFile(savedPath);
    EXPECT(loadRes["ok"].get<bool>(), "loadSessionFromFile should succeed");
    EXPECT(studio.getSessionState()["tracks"].size() == 5, "Reloaded .tracktionedit should restore 5 tracks");
    std::cout << "  PASS: Native .tracktionedit save & reload verified" << std::endl;

    // 8. Test Note Preview render
    std::string firstTrackId = studio.getSessionState()["tracks"][1]["id"];
    auto prevWav = studio.renderPreviewNote(firstTrackId, 62, 100);
    EXPECT(prevWav.existsAsFile() && prevWav.getSize() > 5000, "Preview note WAV should render");
    std::cout << "  PASS: Note preview synthesis verified" << std::endl;

    tmpDir.deleteRecursively();
    std::cout << "ALL AMARTRACK TRACKTION ENGINE TESTS PASSED!" << std::endl;
    return 0;
}

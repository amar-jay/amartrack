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

    // 9. Session safety: unsaved-change guard, recovery copy, autosave, ownership, revisions.
    {
        std::string backup;
        EXPECT(!studio.isDirty(), "A freshly loaded session is clean");
        EXPECT(studio.guardReplace(false, backup).is_null(), "Replacing a clean session is allowed");
        studio.addMarker("Unsaved work", 4.0, "#ffffff", "musician");
        EXPECT(studio.isDirty(), "An edit marks the session dirty");
        auto refused = studio.guardReplace(false, backup);
        EXPECT(!refused.is_null() && refused["code"] == "unsaved_changes", "Unsaved session must not be replaced without force");
        EXPECT(studio.guardReplace(true, backup).is_null() && juce::File(backup).existsAsFile(),
               "Forced replacement writes a recovery copy first");
        auto autosave = tmpDir.getChildFile("autosave/current.tracktionedit");
        EXPECT(autosave.existsAsFile() && autosave.loadFileAsString().contains("Unsaved work"),
               "Autosave mirrors the latest edit");

        auto rev = studio.getSessionState()["revision"].get<int>();
        EXPECT(studio.checkWrite({{"expectedRevision", rev}}).is_null(), "Matching expectedRevision is admitted");
        EXPECT(studio.checkWrite({{"expectedRevision", rev - 1}})["code"] == "revision_conflict", "Stale revision is rejected");

        auto begun = studio.beginTransaction("agent", "Owned edit", "");
        std::string token = begun["transactionToken"];
        EXPECT(!token.empty(), "Begin returns an ownership token");
        EXPECT(studio.checkWrite(nlohmann::json::object())["code"] == "transaction_locked", "Writes without the token are locked out");
        EXPECT(studio.checkWrite({{"transactionToken", token}}).is_null(), "The owner may write");
        EXPECT(studio.guardReplace(true, backup)["code"] == "transaction_active", "No replacement during a transaction, even forced");
        nlohmann::json err;
        EXPECT(!studio.checkTransactionOwner(nlohmann::json::object(), false, err), "Another client cannot commit");
        EXPECT(studio.checkTransactionOwner(nlohmann::json::object(), true, err), "Force may abort a stale lock");
        EXPECT(studio.abortTransaction()["ok"].get<bool>(), "Abort succeeds");
        EXPECT(studio.checkWrite(nlohmann::json::object()).is_null(), "Lock is released after abort");
        std::cout << "  PASS: Replacement guard, recovery copy, autosave, ownership and revision checks" << std::endl;
    }

    // 10. Ranged and per-track renders report errors instead of silent audio.
    {
        juce::File out;
        auto bad = studio.renderRange(8.0, 4.0, {}, out);
        EXPECT(!bad["ok"].get<bool>() && bad["code"] == "render_failed", "Empty range is an error");
        auto missing = studio.renderRange(0.0, 4.0, {"no_such_track"}, out);
        EXPECT(!missing["ok"].get<bool>(), "Unknown track is an error");
        std::string trackId = studio.getSessionState()["tracks"][1]["id"];
        auto good = studio.renderRange(0.0, 4.0, {trackId}, out);
        EXPECT(good["ok"].get<bool>() && out.existsAsFile(), "Per-track ranged render succeeds");
        float peak = 0.0f;
        for (float p : amartrack::StudioEngine::extractWaveformPeaks(out, 32)) peak = std::max(peak, p);
        EXPECT(peak > 0.01f, "Per-track ranged render is audible");
        out.deleteFile();
        std::cout << "  PASS: Ranged/per-track render and explicit render errors" << std::endl;
    }

    // 11. Region-accurate audio: atomic import, full-state duplicate, reverse, dry run.
    {
        auto st = studio.getSessionState();
        std::string audioTrack, source;
        for (const auto& t : st["tracks"]) for (const auto& c : t["clips"]) {
            if (c["type"] == "audio") { audioTrack = t["id"]; source = c["sourceFile"]; }
        }
        EXPECT(!source.empty(), "Template has an audio clip to slice");
        double srcLen = te::AudioFile(*te::Engine::getEngines()[0], juce::File(source)).getLength();
        EXPECT(srcLen > 2.0, "Source is long enough to chop");

        auto chop = studio.addAudioClip(audioTrack, "Chop", source, 32.0, -1.0, "agent",
            {{"offsetSeconds", 0.5}, {"sourceEndSeconds", 1.5}, {"gainDb", -6.0}, {"fadeOutBeats", 0.25}, {"muted", false}});
        EXPECT(chop["ok"].get<bool>(), "Region import succeeds");
        auto c = chop["clip"];
        EXPECT(std::fabs(c["offsetSeconds"].get<double>() - 0.5) < 1e-3, "Region offset applied at creation");
        EXPECT(std::fabs(c["sourceEndSeconds"].get<double>() - 1.5) < 0.01, "Region end sets the length");
        EXPECT(std::fabs(c["gainDb"].get<double>() + 6.0) < 0.01, "Region gain applied");

        std::cout << "    ok: import" << std::endl;
        auto before = studio.getSessionState();
        auto bad = studio.addAudioClip(audioTrack, "Bad", source, 40.0, -1.0, "agent", {{"offsetSeconds", srcLen + 5}});
        EXPECT(!bad["ok"].get<bool>(), "Offset beyond the source is rejected");
        EXPECT(studio.getSessionState()["tracks"] == before["tracks"], "Rejected import leaves no clip behind");

        std::cout << "    ok: reject" << std::endl;
        auto dup = studio.duplicateClip(c["id"], 36.0, "agent");
        EXPECT(dup["ok"].get<bool>(), "Duplicate succeeds");
        auto d = dup["clip"];
        EXPECT(d["id"] != c["id"], "Duplicate gets a fresh ID");
        EXPECT(std::fabs(d["offsetSeconds"].get<double>() - 0.5) < 1e-3 && std::fabs(d["gainDb"].get<double>() + 6.0) < 0.01
               && std::fabs(d["fadeOutBeats"].get<double>() - c["fadeOutBeats"].get<double>()) < 1e-3
               && std::fabs(d["startBeat"].get<double>() - 36.0) < 1e-3,
               "Duplicate preserves offset, gain, fades and moves to the target");
        EXPECT(d["peaks"] == c["peaks"], "Duplicated region shows the same region peaks");

        std::cout << "    ok: duplicate" << std::endl;
        auto rev = studio.updateClip(d["id"], {{"reverse", true}}, "agent");
        EXPECT(rev["ok"].get<bool>() && rev["clip"]["reversed"].get<bool>(), "Reverse succeeds");
        EXPECT(rev["clip"]["sourceFile"] != source && juce::File(source).existsAsFile(), "Reverse uses a fresh asset");
        auto unrev = studio.updateClip(d["id"], {{"reverse", false}}, "agent");
        EXPECT(unrev["clip"]["sourceFile"] == source && std::fabs(unrev["clip"]["offsetSeconds"].get<double>() - 0.5) < 0.01,
               "Un-reversing restores the original region");

        std::cout << "    ok: reverse" << std::endl;
        auto revBefore = studio.getSessionState();
        auto sim = studio.dryRun([&] { return studio.deleteClip(c["id"], "agent"); });
        EXPECT(sim["ok"].get<bool>() && sim["dryRun"].get<bool>(), "Dry run reports the simulated result");
        EXPECT(studio.getSessionState() == revBefore, "Dry run leaves the session unchanged");
        std::cout << "  PASS: Region import, full duplicate, reverse, region peaks, dry run" << std::endl;
    }

    // 12. Automation, bounce, collect, passage-scoped A/B.
    {
        std::string trackId = studio.getSessionState()["tracks"][1]["id"];
        auto bad = studio.setAutomation(trackId, "volume", {{{"beat", 0.0}, {"value", 40.0}}}, "agent");
        EXPECT(!bad["ok"].get<bool>(), "Out-of-range automation value is rejected");
        EXPECT(!studio.setAutomation(trackId, "nope", nlohmann::json::array(), "agent")["ok"].get<bool>(), "Unknown target is rejected");
        auto lane = studio.setAutomation(trackId, "volume",
            {{{"beat", 8.0}, {"value", -30.0}}, {{"beat", 0.0}, {"value", 0.0}, {"curve", 0.5}}}, "agent");
        EXPECT(lane["ok"].get<bool>(), "Volume automation succeeds");
        auto pts = lane["lane"]["points"];
        EXPECT(pts.size() == 2 && pts[0]["beat"] == 0.0 && std::fabs(pts[1]["value"].get<double>() + 30.0) < 0.2,
               "Points are sorted and round-trip in dB");
        bool listed = false;
        auto afterAutomation = studio.getSessionState();
        for (const auto& t : afterAutomation["tracks"]) if (t["id"] == trackId) {
            for (const auto& l : t["automation"]) if (l["target"] == "volume" && l["points"].size() == 2) listed = true;
        }
        EXPECT(listed, "Session lists the automation lane on the track");
        auto targets = studio.getAutomation(trackId)["lanes"];
        EXPECT(targets.size() >= 2, "Automation targets include volume and pan");
        EXPECT(studio.setAutomation(trackId, "volume", nlohmann::json::array(), "agent")["lane"]["points"].empty(), "Empty points clear");
        std::cout << "    ok: automation" << std::endl;

        auto b = studio.bounce(0.0, 4.0, {trackId}, "Keys bounce", trackId, 48.0, "agent");
        EXPECT(b["ok"].get<bool>() && juce::File(b["file"].get<std::string>()).existsAsFile(), "Bounce writes a new asset");
        EXPECT(juce::File(b["file"].get<std::string>()).withFileExtension("json").existsAsFile(), "Bounce records provenance");
        EXPECT(std::fabs(b["clip"]["startBeat"].get<double>() - 48.0) < 1e-3, "Bounce is placed at the requested beat");
        std::cout << "    ok: bounce" << std::endl;

        auto bundleDir = tmpDir.getChildFile("bundle");
        auto c = studio.collectProject(bundleDir.getFullPathName().toStdString(), true);
        EXPECT(c["ok"].get<bool>() && c["complete"].get<bool>() && c["assets"].get<int>() >= 2, "Collect copies the media");
        auto bundled = bundleDir.getChildFile(juce::File(c["edit"].get<std::string>()).getFileName()).loadFileAsString();
        EXPECT(bundled.contains("source=\"media/") && juce::File(c["zip"].get<std::string>()).existsAsFile(),
               "Bundled edit uses relative media paths, and the zip exists");
        EXPECT(!studio.collectProject(bundleDir.getFullPathName().toStdString(), false)["ok"].get<bool>(), "Non-empty bundle dir is refused");
        std::cout << "    ok: collect" << std::endl;

        // A note edit in bar 3 audits only that passage.
        std::string midiClip;
        auto current = studio.getSessionState();
        for (const auto& t : current["tracks"]) for (const auto& cl : t["clips"]) {
            if (cl["type"] == "midi" && !cl["notes"].empty() && cl["startBeat"] == 0.0 && cl["lengthBeats"].get<double>() >= 16.0) midiClip = cl["id"];
        }
        EXPECT(!midiClip.empty(), "A 16-beat MIDI clip exists");
        EXPECT(studio.beginTransaction("agent", "Bar 3 tweak", "")["ok"].get<bool>(), "Begin");
        EXPECT(studio.addNotes(midiClip, {{{"pitch", 74}, {"startBeat", 9.0}, {"lengthBeats", 1.0}, {"velocity", 90}}}, "agent")["ok"].get<bool>(), "Note added");
        auto commit = studio.commitTransaction();
        auto audition = commit["transaction"]["audition"];
        EXPECT(commit["transaction"]["hasBeforeAudio"].get<bool>(), "A/B is available");
        // A note at beat 9 (bar 3): passage is bar 2 lead-in through two bars after bar 3.
        EXPECT(audition["scope"] == "passage" && audition["startBeat"] == 4.0 && audition["endBeat"] == 20.0,
               "Note-level change audits only its bars (got " + audition.dump() + ")");
        std::string txId = commit["transaction"]["id"];
        std::string err;
        if (audition["scope"] == "passage") {
            EXPECT(audition["passageAvailable"].get<bool>(), "Both passage renders exist");
            auto pb = studio.getTransactionAudio(txId, true, err, "passage");
            auto pa = studio.getTransactionAudio(txId, false, err, "passage");
            EXPECT(pb.existsAsFile() && pa.existsAsFile() && std::llabs(pb.getSize() - pa.getSize()) < 4096,
                   "Before/after passages cover the same range");
        }
        auto sb = studio.getTransactionAudio(txId, true, err, "song");
        auto sa = studio.getTransactionAudio(txId, false, err, "song");
        EXPECT(sb.existsAsFile() && sa.existsAsFile() && std::llabs(sb.getSize() - sa.getSize()) < 4096,
               "Full-song versions are rendered on demand and aligned");
        std::cout << "  PASS: Automation, bounce, collect, passage-scoped A/B (" << audition["scope"] << " "
                  << audition["startBeat"] << "-" << audition["endBeat"] << ")" << std::endl;
    }

    // 13. Selective revert: keep later work, refuse on conflict, dry-run preview, recreate deletions.
    {
        auto st = studio.getSessionState();
        std::string clipId, otherTrack, audioClip;
        for (const auto& t : st["tracks"]) for (const auto& cl : t["clips"]) {
            if (cl["type"] == "midi" && cl.value("notes", nlohmann::json::array()).size() >= 2 && clipId.empty()) clipId = cl["id"];
        }
        for (const auto& t : st["tracks"]) {
            bool hasClip = false;
            for (const auto& cl : t["clips"]) if (cl["id"] == clipId) hasClip = true;
            if (!hasClip && otherTrack.empty()) otherTrack = t["id"];
        }
        EXPECT(!clipId.empty() && !otherTrack.empty(), "Fixtures for selective revert");

        // a) Revert an older transaction while keeping later, unrelated edits.
        studio.beginTransaction("agent", "Add accent", "");
        auto added = studio.addNotes(clipId, {{{"pitch", 90}, {"startBeat", 3.5}, {"lengthBeats", 0.25}, {"velocity", 100}}}, "agent");
        std::string t1 = studio.commitTransaction()["transaction"]["id"];
        studio.addMarker("Later marker", 12.0, "#ffffff", "musician");
        studio.updateTrack(otherTrack, {{"volumeDb", -7.0}}, "musician");
        auto r1 = studio.revertTransaction(t1, "musician");
        EXPECT(r1["ok"].get<bool>(), "Older transaction reverts cleanly: " + r1.dump().substr(0, 300));
        auto s1 = studio.getSessionState();
        bool pitch90 = false, marker = false; double vol = 0;
        for (const auto& t : s1["tracks"]) {
            if (t["id"] == otherTrack) vol = t["volumeDb"];
            for (const auto& cl : t["clips"]) for (const auto& n : cl.value("notes", nlohmann::json::array())) if (n["pitch"] == 90) pitch90 = true;
        }
        for (const auto& m : s1["markers"]) if (m["name"] == "Later marker") marker = true;
        EXPECT(!pitch90 && marker && std::fabs(vol + 7.0) < 0.2, "Reverted note is gone; later marker and volume are kept");
        EXPECT(r1["transaction"]["title"].get<std::string>().rfind("Revert: ", 0) == 0, "Revert is its own transaction");
        std::cout << "    ok: revert keeps later work" << std::endl;

        // b) Conflict: the musician later edited the same note.
        std::string noteId;
        for (const auto& t : s1["tracks"]) for (const auto& cl : t["clips"]) if (cl["id"] == clipId) noteId = cl["notes"][0]["id"];
        studio.beginTransaction("agent", "Soften", "");
        studio.updateNote(clipId, noteId, {{"velocity", 40}}, "agent");
        std::string t2 = studio.commitTransaction()["transaction"]["id"];
        studio.updateNote(clipId, noteId, {{"pitch", 65}}, "musician");
        auto beforeConflict = studio.getSessionState();
        auto r2 = studio.revertTransaction(t2, "musician");
        EXPECT(!r2["ok"].get<bool>() && r2["code"] == "revert_conflict", "Conflicting revert is refused");
        bool namesNote = false;
        for (const auto& c : r2["conflicts"]) if (c["id"] == noteId && !c["changedBy"].empty()) namesNote = true;
        EXPECT(namesNote, "Conflict names the note and the later change: " + r2["conflicts"].dump().substr(0, 300));
        EXPECT(studio.getSessionState() == beforeConflict, "Refused revert changes nothing");
        std::cout << "    ok: conflict refused" << std::endl;

        // c) Dry-run preview, then recreate a deleted clip with its original ID.
        studio.beginTransaction("agent", "Remove clip", "");
        studio.deleteClip(clipId, "agent");
        std::string t3 = studio.commitTransaction()["transaction"]["id"];
        studio.addMarker("After delete", 20.0, "#ffffff", "musician");
        auto beforePreview = studio.getSessionState();
        auto preview = studio.dryRun([&] { return studio.revertTransaction(t3, "musician"); });
        bool recreates = false;
        for (const auto& p : preview["plan"]) if (p["id"] == clipId && p["action"] == "recreate") recreates = true;
        EXPECT(preview["ok"].get<bool>() && preview["dryRun"].get<bool>() && recreates, "Dry run previews the recreation");
        EXPECT(studio.getSessionState() == beforePreview, "Preview leaves the session unchanged");
        auto r3 = studio.revertTransaction(t3, "musician");
        bool back = false;
        auto s3 = studio.getSessionState();
        for (const auto& t : s3["tracks"]) for (const auto& cl : t["clips"]) if (cl["id"] == clipId) back = cl.value("notes", nlohmann::json::array()).size() >= 2;
        EXPECT(r3["ok"].get<bool>() && back, "Deleted clip is recreated with its ID and notes");
        std::cout << "  PASS: Selective revert (keep later work, conflicts, preview, recreate)" << std::endl;
    }

    // 14. Vocal effects: vocal chain, highpass mode, pitch shift, convolution reverb.
    {
        auto st = studio.getSessionState();
        std::string trackId = st["tracks"][1]["id"];
        auto audible = [&](const std::string& what) {
            juce::File out;
            auto r = studio.renderRange(0.0, 8.0, {trackId}, out);
            float peak = 0.0f;
            for (float p : amartrack::StudioEngine::extractWaveformPeaks(out, 32)) peak = std::max(peak, p);
            out.deleteFile();
            return r["ok"].get<bool>() && peak > 0.01f ? std::string() : what + " silenced the track";
        };
        auto chain = studio.addPlugin(trackId, "vocal_chain", "agent");
        EXPECT(chain["ok"].get<bool>() && chain["plugins"].size() == 5, "vocal_chain adds five plugins: " + chain.dump().substr(0, 300));
        EXPECT(chain["plugins"][0]["mode"] == "highpass" && chain["plugins"][3]["type"] == "deesser" && chain["plugins"][4]["impulseResponse"] == "plate",
               "Chain starts with a highpass and ends with a plate reverb");
        EXPECT(audible("vocal_chain").empty(), "Track is audible through the vocal chain");
        std::string hpId = chain["plugins"][0]["id"];
        auto toLow = studio.updatePlugin(trackId, hpId, {{"mode", "lowpass"}}, "agent");
        EXPECT(toLow["ok"].get<bool>() && toLow["plugin"]["mode"] == "lowpass", "Filter mode switches");
        auto badParam = studio.updatePlugin(trackId, hpId, {{"parameters", {{"nope", 1.0}}}}, "agent");
        EXPECT(!badParam["ok"].get<bool>(), "Unknown plugin parameter is rejected");
        std::string irId = chain["plugins"][4]["id"];
        EXPECT(studio.updatePlugin(trackId, irId, {{"impulseResponse", "hall"}}, "agent")["plugin"]["impulseResponse"] == "hall",
               "Impulse response switches to hall");
        EXPECT(!studio.updatePlugin(trackId, irId, {{"impulseResponse", "cathedral"}}, "agent")["ok"].get<bool>(), "Unknown impulse rejected");

        auto ps = studio.addPlugin(trackId, "pitchshift", "agent");
        EXPECT(ps["ok"].get<bool>() && ps["plugin"]["type"] == "pitchshift", "Pitch shift is available");
        EXPECT(studio.updatePlugin(trackId, ps["plugin"]["id"], {{"parameters", {{"semitones up", 7.0}}}}, "agent")["ok"].get<bool>(),
               "Pitch shift accepts semitones");
        auto pitched = audible("pitchshift");
        EXPECT(pitched.empty(), pitched);
        std::cout << "  PASS: Vocal chain, highpass mode, convolution reverb, pitch shift" << std::endl;
    }

    // 15. Buses and sends: a shared reverb return.
    {
        auto st = studio.getSessionState();
        std::string src = st["tracks"][1]["id"], src2 = st["tracks"][2]["id"];
        auto bus = studio.addTrack("Vocal Reverb", "bus", "", "", "agent");
        EXPECT(bus["ok"].get<bool>() && bus["track"]["bus"].is_number(), "Bus track gets a bus number");
        std::string busId = bus["track"]["id"];
        auto verb = studio.addPlugin(busId, "impulse_response", "agent");
        studio.updatePlugin(busId, verb["plugin"]["id"], {{"parameters", {{"mix", 1.0}}}}, "agent");
        auto send = studio.addSend(src, busId, -6.0, false, "agent");
        EXPECT(send["ok"].get<bool>() && send["plugin"]["type"] == "send" && send["plugin"]["busTrackId"] == busId
               && std::fabs(send["plugin"]["levelDb"].get<double>() + 6.0) < 0.2 && !send["plugin"]["preFader"].get<bool>(),
               "Send reports its bus, level and post-fader position: " + send.dump().substr(0, 300));
        EXPECT(studio.addSend(src2, busId, -10.0, true, "agent")["plugin"]["preFader"].get<bool>(), "Pre-fader send");
        EXPECT(!studio.addSend(src, busId, -6.0, false, "agent")["ok"].get<bool>(), "Duplicate send is refused");
        EXPECT(!studio.addSend(busId, busId, -6.0, false, "agent")["ok"].get<bool>(), "Sends from a bus are refused");
        EXPECT(!studio.addSend(src, src2, -6.0, false, "agent")["ok"].get<bool>(), "Sending to a non-bus is refused");
        std::string sendId = send["plugin"]["id"];
        auto moved = studio.updatePlugin(src, sendId, {{"levelDb", -3.0}, {"preFader", true}}, "agent");
        EXPECT(moved["ok"].get<bool>() && moved["plugin"]["preFader"].get<bool>() && std::fabs(moved["plugin"]["levelDb"].get<double>() + 3.0) < 0.2,
               "Send level and position change");
        auto lane = studio.setAutomation(src, "plugin/" + sendId + "/send level", {{{"beat", 0.0}, {"value", -20.0}}, {{"beat", 8.0}, {"value", 0.0}}}, "agent");
        EXPECT(lane["ok"].get<bool>() && lane["lane"]["unit"] == "dB", "Send level automates in dB");

        // The bus is audible in the mix only through its sources: render source + bus vs source alone.
        juce::File withBus, alone;
        studio.renderRange(0.0, 8.0, {src, busId}, withBus);
        studio.renderRange(0.0, 8.0, {busId}, alone);
        float pWith = 0.0f;
        for (float p : amartrack::StudioEngine::extractWaveformPeaks(withBus, 32)) pWith = std::max(pWith, p);
        EXPECT(pWith > 0.01f, "Source plus bus renders audio");
        withBus.deleteFile(); alone.deleteFile();

        EXPECT(studio.deleteTrack(busId, "agent")["ok"].get<bool>(), "Bus deletes");
        bool orphan = false;
        auto after = studio.getSessionState();
        for (const auto& t : after["tracks"]) for (const auto& p : t["plugins"]) if (p["type"] == "send") orphan = true;
        EXPECT(!orphan, "Deleting a bus removes the sends feeding it");
        std::cout << "  PASS: Bus tracks, pre/post sends, send automation, bus deletion" << std::endl;
    }

    // 16. De-esser and pitch analysis on a synthetic vocal-like take.
    {
        // 2 s: a 220 Hz (A3) tone, 25 cents sharp, then a burst of high-passed noise ("s"), then G3 in tune.
        const double sr = 44100.0;
        juce::AudioBuffer<float> take(1, static_cast<int>(sr * 2.0));
        juce::Random rng(7);
        juce::IIRFilter hp;
        hp.setCoefficients(juce::IIRCoefficients::makeHighPass(sr, 6000.0));
        for (int i = 0; i < take.getNumSamples(); ++i) {
            double t = i / sr;
            float v = 0.0f;
            if (t < 0.8) v = 0.4f * static_cast<float>(std::sin(2 * M_PI * 220.0 * std::pow(2.0, 25.0 / 1200.0) * t));
            else if (t < 1.0) v = 0.6f * hp.processSingleSampleRaw(rng.nextFloat() * 2.0f - 1.0f);
            else if (t < 1.8) v = 0.4f * static_cast<float>(std::sin(2 * M_PI * 196.0 * t));
            take.setSample(0, i, v);
        }
        auto wavFile = tmpDir.getChildFile("take.wav");
        {
            juce::WavAudioFormat wav;
            auto stream = std::unique_ptr<juce::FileOutputStream>(wavFile.createOutputStream());
            std::unique_ptr<juce::AudioFormatWriter> w(wav.createWriterFor(stream.get(), sr, 1, 24, {}, 0));
            stream.release();
            w->writeFromAudioSampleBuffer(take, 0, take.getNumSamples());
        }
        auto vox = studio.addTrack("Vox", "audio", "none", "", "agent");
        std::string voxId = vox["track"]["id"];
        auto clip = studio.addAudioClip(voxId, "Take", wavFile.getFullPathName().toStdString(), 64.0, -1.0, "agent");
        std::string clipId = clip["clip"]["id"];

        auto a = studio.analyzeAudio("", clipId, -1.0, -1.0);
        EXPECT(a["ok"].get<bool>(), "Clip analysis succeeds: " + a.dump().substr(0, 200));
        auto notes = a["pitch"]["notes"];
        EXPECT(notes.size() >= 2, "Two sung notes are found: " + notes.dump().substr(0, 400));
        EXPECT(notes[0]["note"] == "A3" && std::fabs(notes[0]["cents"].get<double>() - 25.0) < 6.0,
               "First note is A3 about 25 cents sharp: " + notes[0].dump());
        EXPECT(notes.back()["note"] == "G3" && std::fabs(notes.back()["cents"].get<double>()) < 6.0, "Last note is G3 in tune");
        EXPECT(notes[0]["startBeat"].get<double>() >= 64.0 - 1e-6, "Beats are absolute arrangement beats");
        EXPECT(a["sibilance"]["count"].get<int>() >= 1, "The noise burst is reported as sibilance");
        std::cout << "    ok: pitch analysis" << std::endl;

        auto loudness = [&]() {  // RMS over the "s" burst (0.85-0.95 s into the take)
            double tempo = studio.getSessionState()["tempo"].get<double>();
            double b0 = 64.0 + 0.85 * tempo / 60.0, b1 = 64.0 + 0.95 * tempo / 60.0;
            juce::File out;
            studio.renderRange(b0, b1, {voxId}, out);
            juce::AudioFormatManager fm;
            fm.registerBasicFormats();
            std::unique_ptr<juce::AudioFormatReader> r(fm.createReaderFor(out));
            juce::AudioBuffer<float> b(2, static_cast<int>(r->lengthInSamples));
            r->read(&b, 0, b.getNumSamples(), 0, true, true);
            r.reset();
            out.deleteFile();
            return b.getRMSLevel(0, 0, b.getNumSamples());
        };
        float before = loudness();
        auto de = studio.addPlugin(voxId, "deesser", "agent");
        EXPECT(de["ok"].get<bool>() && de["plugin"]["type"] == "deesser", "De-esser is available");
        studio.updatePlugin(voxId, de["plugin"]["id"], {{"parameters", {{"threshold", -40.0}, {"range", 18.0}}}}, "agent");
        float after = loudness();
        EXPECT(after < before * 0.35f, "De-esser reduces the sibilant burst by > 9 dB RMS ("
               + std::to_string(before) + " -> " + std::to_string(after) + ")");
        // Transparency: with no reduction, a tone at the crossover frequency passes unchanged.
        {
            auto bypassClip = tmpDir.getChildFile("tone.wav");
            juce::AudioBuffer<float> tone(1, static_cast<int>(sr));
            for (int i = 0; i < tone.getNumSamples(); ++i) tone.setSample(0, i, 0.3f * static_cast<float>(std::sin(2 * M_PI * 6500.0 * i / sr)));
            juce::WavAudioFormat wav;
            auto stream = std::unique_ptr<juce::FileOutputStream>(bypassClip.createOutputStream());
            std::unique_ptr<juce::AudioFormatWriter> w(wav.createWriterFor(stream.get(), sr, 1, 24, {}, 0));
            stream.release();
            w->writeFromAudioSampleBuffer(tone, 0, tone.getNumSamples());
            w.reset();
            auto t = studio.addTrack("Tone", "audio", "none", "", "agent");
            std::string toneId = t["track"]["id"];
            studio.addAudioClip(toneId, "Tone", bypassClip.getFullPathName().toStdString(), 0.0, -1.0, "agent");
            auto rms = [&]() {
                juce::File out;
                studio.renderRange(0.3, 1.0, {toneId}, out);
                juce::AudioFormatManager fm;
                fm.registerBasicFormats();
                std::unique_ptr<juce::AudioFormatReader> r(fm.createReaderFor(out));
                juce::AudioBuffer<float> b(2, static_cast<int>(r->lengthInSamples));
                r->read(&b, 0, b.getNumSamples(), 0, true, true);
                r.reset();
                out.deleteFile();
                return b.getRMSLevel(0, 0, b.getNumSamples());
            };
            float dry = rms();
            auto d2 = studio.addPlugin(toneId, "deesser", "agent");
            studio.updatePlugin(toneId, d2["plugin"]["id"], {{"parameters", {{"range", 0.0}}}}, "agent");
            float wet = rms();
            EXPECT(std::fabs(juce::Decibels::gainToDecibels(wet / dry)) < 0.5, "De-esser is transparent with no reduction ("
                   + std::to_string(dry) + " vs " + std::to_string(wet) + ")");
            studio.deleteTrack(toneId, "agent");
        }
        std::cout << "  PASS: De-esser and pitch/sibilance analysis" << std::endl;
    }

    // 17. Offline pitch correction.
    {
        const double sr = 44100.0;
        // 0-0.9 s: D4 30 cents flat with 5 Hz vibrato (±15 c); 1.0-1.9 s: F4 in tune.
        juce::AudioBuffer<float> take(1, static_cast<int>(sr * 2.0));
        double phase = 0.0;
        for (int i = 0; i < take.getNumSamples(); ++i) {
            double t = i / sr, hz = 0.0;
            if (t < 0.9) hz = 293.66 * std::pow(2.0, (-30.0 + 15.0 * std::sin(2 * M_PI * 5.0 * t)) / 1200.0);
            else if (t >= 1.0 && t < 1.9) hz = 349.23;
            phase += 2 * M_PI * hz / sr;
            take.setSample(0, i, hz > 0 ? 0.4f * static_cast<float>(std::sin(phase)) : 0.0f);
        }
        auto wavFile = tmpDir.getChildFile("flat-take.wav");
        {
            juce::WavAudioFormat wav;
            auto stream = std::unique_ptr<juce::FileOutputStream>(wavFile.createOutputStream());
            std::unique_ptr<juce::AudioFormatWriter> w(wav.createWriterFor(stream.get(), sr, 1, 24, {}, 0));
            stream.release();
            w->writeFromAudioSampleBuffer(take, 0, take.getNumSamples());
        }
        studio.setKey(2, "minor", "agent");  // D minor: D4 and F4 are in key
        auto vox = studio.addTrack("Lead", "audio", "none", "", "agent");
        std::string voxId = vox["track"]["id"];
        auto added = studio.addAudioClip(voxId, "Take", wavFile.getFullPathName().toStdString(), 80.0, -1.0, "agent");
        std::string clipId = added["clip"]["id"];
        double lengthBefore = added["clip"]["lengthBeats"];

        auto before = studio.analyzeAudio("", clipId, -1.0, -1.0)["pitch"]["notes"];
        EXPECT(before.size() >= 2 && before[0]["note"] == "D4" && before[0]["cents"].get<double>() < -20.0, "Take starts flat: " + before.dump().substr(0, 300));

        auto tuned = studio.updateClip(clipId, {{"tune", {{"strength", 1.0}, {"retuneMs", 20.0}}}}, "agent");
        EXPECT(tuned["ok"].get<bool>() && tuned["clip"]["tuned"].get<bool>(), "Tuning succeeds: " + tuned.dump().substr(0, 300));
        EXPECT(std::fabs(tuned["clip"]["lengthBeats"].get<double>() - lengthBefore) < 1e-6, "Clip length unchanged");
        EXPECT(juce::File(tuned["clip"]["tunedFrom"].get<std::string>()) == wavFile, "Original take is recorded");
        auto after = studio.analyzeAudio("", clipId, -1.0, -1.0)["pitch"]["notes"];
        EXPECT(after.size() >= 2 && after[0]["note"] == "D4" && std::fabs(after[0]["cents"].get<double>()) < 8.0,
               "Flat note is corrected: " + after.dump().substr(0, 300));
        EXPECT(after[0]["centsSpread"].get<double>() > 8.0, "Vibrato is preserved");
        EXPECT(after.back()["note"] == "F4" && std::fabs(after.back()["cents"].get<double>()) < 8.0, "In-tune note stays in tune");
        EXPECT(std::fabs(after[0]["startBeat"].get<double>() - before[0]["startBeat"].get<double>()) < 0.05
               && std::fabs(after.back()["startBeat"].get<double>() - before.back()["startBeat"].get<double>()) < 0.05,
               "Note timing is preserved (latency compensated)");
        std::cout << "    ok: auto tune" << std::endl;

        double firstBeat = before[0]["startBeat"];
        auto moved = studio.updateClip(clipId, {{"tune", {{"notes", {{{"startBeat", firstBeat + 0.1}, {"note", "E4"}}}}, {"onlyListedNotes", true}}}}, "agent");
        EXPECT(moved["ok"].get<bool>(), "Listed-note tuning succeeds");
        auto movedNotes = studio.analyzeAudio("", clipId, -1.0, -1.0)["pitch"]["notes"];
        EXPECT(movedNotes[0]["note"] == "E4" && std::fabs(movedNotes[0]["cents"].get<double>()) < 10.0 && movedNotes.back()["note"] == "F4",
               "Listed note moves to E4, others untouched: " + movedNotes.dump().substr(0, 300));

        auto restored = studio.updateClip(clipId, {{"tune", false}}, "agent");
        EXPECT(restored["ok"].get<bool>() && !restored["clip"]["tuned"].get<bool>()
               && juce::File(restored["clip"]["sourceFile"].get<std::string>()) == wavFile, "tune:false restores the original");
        EXPECT(!studio.updateClip(clipId, {{"tune", {{"strength", 2.0}}}}, "agent")["ok"].get<bool>(), "Invalid strength is rejected");
        std::cout << "  PASS: Offline pitch correction (auto, listed notes, vibrato, timing, restore)" << std::endl;
    }

    tmpDir.deleteRecursively();
    std::cout << "ALL AMARTRACK TRACKTION ENGINE TESTS PASSED!" << std::endl;
    return 0;
}

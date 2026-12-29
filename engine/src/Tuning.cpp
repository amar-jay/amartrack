// Offline pitch correction for audio clips (updateClip {"tune": {...}}).
//
// The clip's source is analysed with the same YIN tracker as the pitch read-out, a
// correction curve (semitones over time) is built toward the target notes, and the
// clip's region is pitch-shifted block by block with SoundTouch. The result is a new,
// full-length asset (only the region changes, so offsets stay valid); the original is
// never modified and {"tune": false} restores it.

#include "StudioEngine.h"
#include "PitchAnalysis.h"

#include <cmath>

namespace amartrack {

namespace {
const juce::Identifier kTunedFrom("amarTunedFrom");
const juce::Identifier kTuneReport("amarTune");
const juce::Identifier kReversedFrom("amarReversedFrom");

double hzToMidi(double hz) { return 69.0 + 12.0 * std::log2(hz / 440.0); }

int parseNote(const json& v) {
    if (v.is_number()) return static_cast<int>(std::lround(v.get<double>()));
    if (!v.is_string()) return -1;
    static const char* names[] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
    auto s = v.get<std::string>();
    for (int pc = 11; pc >= 0; --pc) {  // longest match first ("C#" before "C")
        std::string n = names[pc];
        if (s.rfind(n, 0) == 0) {
            try { return pc + 12 * (std::stoi(s.substr(n.size())) + 1); } catch (...) { return -1; }
        }
    }
    return -1;
}

std::string noteName(int midi) {
    static const char* names[] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
    return std::string(names[((midi % 12) + 12) % 12]) + std::to_string(midi / 12 - 1);
}

// Shifts `in` by a per-block semitone curve; output is sample-aligned with the input.
juce::AudioBuffer<float> shiftWithCurve(const juce::AudioBuffer<float>& in, double sr,
                                        const std::function<float(int)>& semitonesAtSample, std::string& error) {
    const int channels = in.getNumChannels(), n = in.getNumSamples(), block = 512;
    auto run = [&](const juce::AudioBuffer<float>& src, const std::function<float(int)>& curve, juce::AudioBuffer<float>& dst) {
        te::TimeStretcher ts;
        ts.initialise(sr, block, channels, te::TimeStretcher::soundtouchBetter, {}, false);
        if (!ts.isInitialised()) return false;
        std::vector<float> out;
        std::vector<std::vector<float>> outCh(static_cast<size_t>(channels));
        juce::AudioBuffer<float> tmp(channels, block * 4);
        int pos = 0;
        const int total = src.getNumSamples();
        while (pos < total) {
            ts.setSpeedAndPitch(1.0f, curve(pos));
            int need = std::min(ts.getFramesNeeded(), total - pos);
            std::vector<const float*> inPtr(static_cast<size_t>(channels));
            for (int c = 0; c < channels; ++c) inPtr[static_cast<size_t>(c)] = src.getReadPointer(c, pos);
            int written = ts.processData(inPtr.data(), need, tmp.getArrayOfWritePointers());
            for (int c = 0; c < channels; ++c) outCh[static_cast<size_t>(c)].insert(outCh[static_cast<size_t>(c)].end(), tmp.getReadPointer(c), tmp.getReadPointer(c) + written);
            pos += std::max(need, 1);
        }
        for (int guard = 0; guard < 64; ++guard) {
            int written = ts.flush(tmp.getArrayOfWritePointers());
            if (written <= 0) break;
            for (int c = 0; c < channels; ++c) outCh[static_cast<size_t>(c)].insert(outCh[static_cast<size_t>(c)].end(), tmp.getReadPointer(c), tmp.getReadPointer(c) + written);
        }
        dst.setSize(channels, static_cast<int>(outCh[0].size()));
        for (int c = 0; c < channels; ++c) std::copy(outCh[static_cast<size_t>(c)].begin(), outCh[static_cast<size_t>(c)].end(), dst.getWritePointer(c));
        return true;
    };

    // Measure the stretcher's latency with an impulse (pitch 0), then trim it.
    juce::AudioBuffer<float> impulse(channels, static_cast<int>(sr)), response;
    impulse.clear();
    for (int c = 0; c < channels; ++c) impulse.setSample(c, 1000, 1.0f);
    if (!run(impulse, [](int) { return 0.0f; }, response)) { error = "SoundTouch time-stretcher is unavailable"; return {}; }
    int peakAt = 0;
    float peak = 0.0f;
    for (int i = 0; i < response.getNumSamples(); ++i) if (std::abs(response.getSample(0, i)) > peak) { peak = std::abs(response.getSample(0, i)); peakAt = i; }
    int latency = std::max(0, peakAt - 1000);

    // Pad the input by the latency so the tail is not lost, process, then trim.
    juce::AudioBuffer<float> padded(channels, n + latency + block), shifted;
    padded.clear();
    for (int c = 0; c < channels; ++c) padded.copyFrom(c, 0, in, c, 0, n);
    run(padded, semitonesAtSample, shifted);
    juce::AudioBuffer<float> out(channels, n);
    out.clear();
    for (int c = 0; c < channels; ++c) {
        int avail = std::max(0, std::min(n, shifted.getNumSamples() - latency));
        if (avail > 0) out.copyFrom(c, 0, shifted, c, latency, avail);
    }
    return out;
}
} // namespace

std::string StudioEngine::tuneClip(te::WaveAudioClip& clip, const json& options, json& report) {
    if (clip.state.hasProperty(kReversedFrom)) return "Un-reverse the clip before tuning it";
    double strength = options.value("strength", 1.0);
    double retuneMs = options.value("retuneMs", 40.0);
    bool preserveVibrato = options.value("preserveVibrato", true);
    std::string scale = options.value("scale", std::string("key"));
    if (strength < 0.0 || strength > 1.0) return "strength must be between 0 and 1";
    if (retuneMs < 0.0 || retuneMs > 1000.0) return "retuneMs must be between 0 and 1000";
    if (scale != "key" && scale != "chromatic") return "scale must be key or chromatic";
    std::string keyScale = scale == "chromatic" ? "chromatic" : meta_.keyScale;

    // Always start from the original take.
    juce::File original = clip.state.hasProperty(kTunedFrom) ? juce::File(clip.state.getProperty(kTunedFrom).toString())
                                                             : clip.getOriginalFile();
    if (!original.existsAsFile()) return "Original audio is missing: " + original.getFullPathName().toStdString();

    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(original));
    if (!reader) return "Cannot read " + original.getFullPathName().toStdString();
    const double sr = reader->sampleRate;
    if (reader->lengthInSamples > static_cast<juce::int64>(sr * 1800)) return "Source is too long to tune (over 30 minutes)";
    juce::AudioBuffer<float> source(static_cast<int>(std::min(2u, reader->numChannels)), static_cast<int>(reader->lengthInSamples));
    reader->read(&source, 0, source.getNumSamples(), 0, true, true);
    const int bitDepth = std::max(16, static_cast<int>(reader->bitsPerSample));
    reader.reset();

    // The clip's region in source samples (with a little context either side).
    auto pos = clip.getPosition();
    double speed = clip.getSpeedRatio();
    int regionStart = std::max(0, static_cast<int>((pos.getOffset().inSeconds() - 0.25) * sr));
    int regionEnd = std::min(source.getNumSamples(),
                             static_cast<int>((pos.getOffset().inSeconds() + pos.getLength().inSeconds() * speed + 0.25) * sr));
    if (regionEnd - regionStart < static_cast<int>(sr * 0.1)) return "Clip region is too short to tune";
    juce::AudioBuffer<float> region(source.getNumChannels(), regionEnd - regionStart);
    for (int c = 0; c < source.getNumChannels(); ++c) region.copyFrom(c, 0, source, c, regionStart, region.getNumSamples());

    auto frames = trackPitch(region, sr);
    if (frames.size() < 2) return "No pitched audio found in the clip";
    const double hop = frames[1].time - frames[0].time;
    auto* tempo = &edit_->tempoSequence;
    double clipStart = pos.getStart().inSeconds(), offset = pos.getOffset().inSeconds();
    auto beatAt = [&](double regionSeconds) {
        double sourceSeconds = regionStart / sr + regionSeconds;
        return tempo->toBeats(te::TimePosition::fromSeconds(clipStart + (sourceSeconds - offset) / speed)).inBeats();
    };

    // Per-note overrides from options.notes: [{startBeat, endBeat?, note|midi}].
    struct Override { double start, end; int midi; };
    std::vector<Override> overrides;
    for (const auto& o : options.value("notes", json::array())) {
        int midi = parseNote(o.contains("note") ? o["note"] : o.value("midi", json()));
        if (midi < 0 || !o.contains("startBeat")) return "Each notes[] entry needs startBeat and note (e.g. \"A3\") or midi";
        overrides.push_back({o["startBeat"].get<double>(), o.value("endBeat", o["startBeat"].get<double>() + 1e-3), midi});
    }
    bool onlyOverrides = options.value("onlyListedNotes", false);

    // Segment voiced frames into notes (same rule as the read-out) and choose targets.
    std::vector<double> target(frames.size(), NAN);   // semitone correction per frame
    json corrections = json::array();
    size_t i = 0;
    while (i < frames.size()) {
        if (frames[i].hz <= 0) { ++i; continue; }
        size_t j = i;
        std::vector<double> midis;
        auto med = [&]() { auto v = midis; std::sort(v.begin(), v.end()); return v[v.size() / 2]; };
        while (j < frames.size() && frames[j].hz > 0) {
            double m = hzToMidi(frames[j].hz);
            if (!midis.empty() && std::abs(m - med()) > 0.6) break;
            midis.push_back(m);
            ++j;
        }
        double m0 = med();
        double b0 = beatAt(frames[i].time), b1 = beatAt(frames[j - 1].time + hop);
        int targetMidi = -1;
        for (const auto& o : overrides) if (o.start < b1 && b0 < o.end + 1e-3) targetMidi = o.midi;
        bool overridden = targetMidi >= 0;
        if (!overridden && !onlyOverrides && (j - i) * hop >= 0.06) {
            targetMidi = static_cast<int>(nearestScaleMidi(m0, meta_.keyRoot, keyScale));
        }
        if (targetMidi >= 0) {
            double shift = (targetMidi - m0) * strength;
            if (!overridden) shift = std::clamp(shift, -1.0, 1.0);
            for (size_t k = i; k < j; ++k) {
                double perFrame = preserveVibrato ? shift : (targetMidi - hzToMidi(frames[k].hz)) * strength;
                target[k] = std::clamp(perFrame, -12.0, 12.0);
            }
            corrections.push_back({{"startBeat", std::round(b0 * 1000) / 1000}, {"endBeat", std::round(b1 * 1000) / 1000},
                                   {"from", noteName(static_cast<int>(std::lround(m0)))},
                                   {"fromCents", std::round((m0 - std::lround(m0)) * 1000) / 10},
                                   {"to", noteName(targetMidi)}, {"shiftCents", std::round(shift * 1000) / 10},
                                   {"listed", overridden}});
        }
        i = j;
    }

    // Smooth the curve (retune speed) and ease to zero where unvoiced.
    std::vector<float> curve(frames.size(), 0.0f);
    double coeff = retuneMs <= 0.0 ? 0.0 : std::exp(-hop * 1000.0 / retuneMs);
    double easeCoeff = std::exp(-hop * 1000.0 / 30.0);
    double state = 0.0;
    for (size_t k = 0; k < frames.size(); ++k) {
        bool voiced = !std::isnan(target[k]);
        double goal = voiced ? target[k] : 0.0;
        double c = voiced ? coeff : easeCoeff;
        state = c * state + (1.0 - c) * goal;
        curve[k] = static_cast<float>(state);
    }
    double firstFrameTime = frames[0].time;
    auto semitonesAt = [&](int sample) {
        double t = sample / sr;
        int idx = static_cast<int>(std::lround((t - firstFrameTime) / hop));
        idx = std::clamp(idx, 0, static_cast<int>(curve.size()) - 1);
        return curve[static_cast<size_t>(idx)];
    };

    std::string error;
    auto shifted = shiftWithCurve(region, sr, semitonesAt, error);
    if (!error.empty()) return error;

    // Splice the tuned region into a copy of the full source, with 10 ms crossfades.
    juce::AudioBuffer<float> result(source);
    const int fade = static_cast<int>(sr * 0.01);
    for (int c = 0; c < result.getNumChannels(); ++c) {
        for (int s = 0; s < region.getNumSamples(); ++s) {
            float w = 1.0f;
            if (s < fade) w = static_cast<float>(s) / fade;
            else if (s > region.getNumSamples() - fade) w = static_cast<float>(region.getNumSamples() - s) / fade;
            float orig = result.getSample(c, regionStart + s);
            result.setSample(c, regionStart + s, orig * (1.0f - w) + shifted.getSample(c, s) * w);
        }
    }

    auto dir = audioDir_.getChildFile("tuned");
    dir.createDirectory();
    auto file = dir.getChildFile(original.getFileNameWithoutExtension() + "-" + juce::String(genId("tune")) + ".wav");
    {
        juce::WavAudioFormat wav;
        auto stream = std::unique_ptr<juce::FileOutputStream>(file.createOutputStream());
        std::unique_ptr<juce::AudioFormatWriter> writer;
        if (stream && stream->openedOk()) writer.reset(wav.createWriterFor(stream.get(), sr, static_cast<unsigned int>(result.getNumChannels()), bitDepth, {}, 0));
        if (!writer) return "Cannot write the tuned asset";
        stream.release();
        writer->writeFromAudioSampleBuffer(result, 0, result.getNumSamples());
    }

    json settings = {{"scale", scale}, {"key", keyScale}, {"strength", strength}, {"retuneMs", retuneMs},
                     {"preserveVibrato", preserveVibrato}, {"notes", options.value("notes", json::array())},
                     {"onlyListedNotes", onlyOverrides}};
    report = {{"settings", settings}, {"corrections", corrections}, {"file", file.getFullPathName().toStdString()},
              {"original", original.getFullPathName().toStdString()}};
    file.withFileExtension("json").replaceWithText(report.dump(2));

    clip.state.setProperty(kTunedFrom, original.getFullPathName(), nullptr);
    clip.state.setProperty(kTuneReport, juce::String(json{{"settings", settings}, {"corrections", corrections}}.dump()), nullptr);
    clip.getSourceFileReference().setToDirectFileReference(file, false);
    return "";
}

std::string StudioEngine::untuneClip(te::WaveAudioClip& clip) {
    if (!clip.state.hasProperty(kTunedFrom)) return "";
    juce::File original(clip.state.getProperty(kTunedFrom).toString());
    if (!original.existsAsFile()) return "Original audio is missing: " + original.getFullPathName().toStdString();
    clip.getSourceFileReference().setToDirectFileReference(original, false);
    clip.state.removeProperty(kTunedFrom, nullptr);
    clip.state.removeProperty(kTuneReport, nullptr);
    return "";
}

} // namespace amartrack

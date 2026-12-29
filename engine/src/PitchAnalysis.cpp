#include "PitchAnalysis.h"

#include <algorithm>
#include <cmath>

namespace amartrack {

namespace {
const char* kNames[] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};

std::string noteName(int midi) {
    return std::string(kNames[((midi % 12) + 12) % 12]) + std::to_string(midi / 12 - 1);
}

double hzToMidi(double hz) { return 69.0 + 12.0 * std::log2(hz / 440.0); }

const std::vector<int>& scaleSteps(const std::string& scale) {
    static const std::vector<int> major = {0, 2, 4, 5, 7, 9, 11};
    static const std::vector<int> minor = {0, 2, 3, 5, 7, 8, 10};
    static const std::vector<int> chromatic = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
    if (scale == "major") return major;
    if (scale == "minor") return minor;
    return chromatic;
}

double median(std::vector<double> v) {
    if (v.empty()) return 0.0;
    std::sort(v.begin(), v.end());
    size_t m = v.size() / 2;
    return v.size() % 2 ? v[m] : 0.5 * (v[m - 1] + v[m]);
}

double round3(double x) { return std::round(x * 1000.0) / 1000.0; }
double round1(double x) { return std::round(x * 10.0) / 10.0; }
} // namespace

double nearestScaleMidi(double midi, int keyRoot, const std::string& keyScale) {
    const auto& steps = scaleSteps(keyScale);
    double best = std::round(midi), bestDist = 1e9;
    int base = static_cast<int>(std::floor(midi)) - 12;
    for (int n = base; n <= base + 24; ++n) {
        int pc = ((n - keyRoot) % 12 + 12) % 12;
        if (std::find(steps.begin(), steps.end(), pc) == steps.end()) continue;
        double d = std::abs(midi - n);
        if (d < bestDist) { bestDist = d; best = n; }
    }
    return best;
}

std::vector<PitchFrame> trackPitch(const juce::AudioBuffer<float>& audio, double sr, double hopSeconds,
                                   double fmin, double fmax) {
    std::vector<PitchFrame> frames;
    const int n = audio.getNumSamples();
    if (n <= 0 || sr <= 0) return frames;
    std::vector<float> full(static_cast<size_t>(n), 0.0f);
    for (int c = 0; c < audio.getNumChannels(); ++c) {
        auto* d = audio.getReadPointer(c);
        for (int i = 0; i < n; ++i) full[static_cast<size_t>(i)] += d[i] / static_cast<float>(audio.getNumChannels());
    }
    // Halve the rate above 32 kHz (pair average as a gentle low-pass): 4x less work, ample for voice.
    std::vector<float> mono;
    double rateScale = 1.0;
    if (sr > 32000.0) {
        mono.resize(full.size() / 2);
        for (size_t i = 0; i < mono.size(); ++i) mono[i] = 0.5f * (full[2 * i] + full[2 * i + 1]);
        sr /= 2.0;
        rateScale = 2.0;
    } else {
        mono = std::move(full);
    }
    const int nm = static_cast<int>(mono.size());
    const int maxLag = static_cast<int>(sr / fmin), minLag = std::max(2, static_cast<int>(sr / fmax));
    const int window = maxLag;            // integration window W
    const int hop = std::max(1, static_cast<int>(sr * hopSeconds));
    std::vector<double> diff(static_cast<size_t>(maxLag + 1)), cmnd(static_cast<size_t>(maxLag + 1));

    for (int start = 0; start + window + maxLag < nm; start += hop) {
        const float* x = mono.data() + start;
        double energy = 0.0;
        for (int i = 0; i < window; ++i) energy += x[i] * x[i];
        PitchFrame f;
        f.time = (start + window / 2.0) / sr;
        f.levelDb = 10.0 * std::log10(std::max(1e-12, energy / window));
        if (f.levelDb < -50.0) { frames.push_back(f); continue; }   // silence gate

        for (int tau = 1; tau <= maxLag; ++tau) {
            double s = 0.0;
            for (int i = 0; i < window; ++i) { double d = x[i] - x[i + tau]; s += d * d; }
            diff[static_cast<size_t>(tau)] = s;
        }
        double running = 0.0;
        cmnd[0] = 1.0;
        for (int tau = 1; tau <= maxLag; ++tau) {
            running += diff[static_cast<size_t>(tau)];
            cmnd[static_cast<size_t>(tau)] = running > 0 ? diff[static_cast<size_t>(tau)] * tau / running : 1.0;
        }
        int best = -1;
        for (int tau = minLag; tau <= maxLag; ++tau) {
            if (cmnd[static_cast<size_t>(tau)] < 0.15) {
                while (tau + 1 <= maxLag && cmnd[static_cast<size_t>(tau + 1)] < cmnd[static_cast<size_t>(tau)]) ++tau;
                best = tau;
                break;
            }
        }
        if (best < 0) {  // no dip under threshold: take the global minimum if it's reasonably periodic
            best = minLag;
            for (int tau = minLag; tau <= maxLag; ++tau) if (cmnd[static_cast<size_t>(tau)] < cmnd[static_cast<size_t>(best)]) best = tau;
            if (cmnd[static_cast<size_t>(best)] > 0.35) { frames.push_back(f); continue; }
        }
        // Parabolic interpolation for sub-sample period.
        double period = best;
        if (best > minLag && best < maxLag) {
            double a = cmnd[static_cast<size_t>(best - 1)], b = cmnd[static_cast<size_t>(best)], c = cmnd[static_cast<size_t>(best + 1)];
            double den = a - 2 * b + c;
            if (std::abs(den) > 1e-12) period = best + 0.5 * (a - c) / den;
        }
        f.hz = sr / period;
        f.clarity = std::clamp(1.0 - cmnd[static_cast<size_t>(best)], 0.0, 1.0);
        frames.push_back(f);
    }
    return frames;
}

json pitchReport(const std::vector<PitchFrame>& frames, const BeatMap& beats, int keyRoot, const std::string& keyScale) {
    json notes = json::array();
    std::vector<double> allCents, allScaleCents;
    double voiced = 0.0, hop = frames.size() > 1 ? frames[1].time - frames[0].time : 0.01;

    // Segment: consecutive voiced frames within 0.6 semitone of the running segment median.
    size_t i = 0;
    while (i < frames.size()) {
        if (frames[i].hz <= 0) { ++i; continue; }
        size_t j = i;
        std::vector<double> midis;
        while (j < frames.size() && frames[j].hz > 0) {
            double m = hzToMidi(frames[j].hz);
            if (!midis.empty() && std::abs(m - median(midis)) > 0.6) break;
            midis.push_back(m);
            ++j;
        }
        double dur = (j - i) * hop;
        voiced += dur;
        if (dur >= 0.06) {
            double med = median(midis);
            int midi = static_cast<int>(std::round(med));
            std::vector<double> cents;
            for (double m : midis) cents.push_back((m - midi) * 100.0);
            auto sorted = cents;
            std::sort(sorted.begin(), sorted.end());
            double spread = sorted[sorted.size() * 3 / 4] - sorted[sorted.size() / 4];
            double target = nearestScaleMidi(med, keyRoot, keyScale);
            double t0 = frames[i].time, t1 = frames[j - 1].time + hop;
            notes.push_back({
                {"startBeat", round3(beats.toBeat(t0))}, {"endBeat", round3(beats.toBeat(t1))},
                {"startSeconds", round3(t0)}, {"endSeconds", round3(t1)},
                {"midi", midi}, {"note", noteName(midi)},
                {"cents", round1(median(cents))}, {"centsSpread", round1(spread)},
                {"inKey", std::abs(target - midi) < 0.5}, {"keyNote", noteName(static_cast<int>(target))},
                {"centsFromKeyNote", round1((med - target) * 100.0)}
            });
            for (double c : cents) allCents.push_back(std::abs(c));
            allScaleCents.push_back(std::abs((med - target) * 100.0));
        }
        i = j;
    }

    json contour = json::array();
    double step = 0.05, next = 0.0;
    for (const auto& f : frames) {
        if (f.time < next) continue;
        next = f.time + step;
        contour.push_back({round3(beats.toBeat(f.time)), f.hz > 0 ? json(round3(hzToMidi(f.hz))) : json(nullptr)});
        if (contour.size() >= 600) break;
    }

    int within20 = 0;
    for (double c : allCents) if (c <= 20.0) ++within20;
    int outOfKey = 0;
    for (const auto& n : notes) if (!n["inKey"].get<bool>()) ++outOfKey;
    return {
        {"summary", {
            {"voicedSeconds", round3(voiced)},
            {"notes", notes.size()},
            {"medianAbsCents", round1(median(allCents))},
            {"framesWithin20CentsPct", allCents.empty() ? 0.0 : round1(100.0 * within20 / allCents.size())},
            {"medianAbsCentsFromKey", round1(median(allScaleCents))},
            {"notesOutOfKey", outOfKey},
            {"key", std::string(kNames[((keyRoot % 12) + 12) % 12]) + " " + keyScale}}},
        {"notes", notes},
        {"contour", contour},
        {"contourFormat", "[beat, midi (fractional) or null when unvoiced], every 50 ms"}
    };
}

json sibilanceReport(const juce::AudioBuffer<float>& audio, double sr, const BeatMap& beats) {
    json events = json::array();
    const int n = audio.getNumSamples();
    if (n <= 0) return {{"events", events}};
    juce::IIRFilter hp;
    hp.setCoefficients(juce::IIRCoefficients::makeHighPass(sr, 5000.0));
    const int win = static_cast<int>(sr * 0.02);
    double sumAll = 0, sumHigh = 0;
    int count = 0;
    bool inEvent = false;
    double evStart = 0, evPeak = -120;
    for (int i = 0; i < n; ++i) {
        float x = 0;
        for (int c = 0; c < audio.getNumChannels(); ++c) x += audio.getSample(c, i) / static_cast<float>(audio.getNumChannels());
        float h = hp.processSingleSampleRaw(x);
        sumAll += x * x;
        sumHigh += h * h;
        if (++count < win) continue;
        double levelDb = 10 * std::log10(std::max(1e-12, sumAll / count));
        double ratioDb = 10 * std::log10(std::max(1e-12, sumHigh / std::max(1e-12, sumAll)));
        double highDb = 10 * std::log10(std::max(1e-12, sumHigh / count));
        bool sibilant = levelDb > -40.0 && ratioDb > -4.0;
        double t = (i + 1) / sr;
        if (sibilant && !inEvent) { inEvent = true; evStart = t - win / sr; evPeak = highDb; }
        else if (sibilant) evPeak = std::max(evPeak, highDb);
        else if (inEvent) {
            inEvent = false;
            if (t - evStart >= 0.03) {
                events.push_back({{"startBeat", round3(beats.toBeat(evStart))}, {"endBeat", round3(beats.toBeat(t))},
                                  {"peakHighBandDb", round1(evPeak)}});
            }
        }
        sumAll = sumHigh = 0;
        count = 0;
    }
    double worst = -120;
    for (const auto& e : events) worst = std::max(worst, e["peakHighBandDb"].get<double>());
    return {{"events", events}, {"count", events.size()}, {"loudestHighBandDb", events.empty() ? json(nullptr) : json(worst)},
            {"definition", "20 ms windows above -40 dB where energy above 5 kHz is within 4 dB of the total"}};
}

} // namespace amartrack

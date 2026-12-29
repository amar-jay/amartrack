#pragma once
// Monophonic pitch tracking (YIN) and a musical read-out for an agent that listens.

#include <JuceHeader.h>
#include <json.hpp>
#include <vector>

namespace amartrack {

using json = nlohmann::json;

struct PitchFrame {
    double time = 0.0;     // seconds from the start of the analysed audio
    double hz = 0.0;       // 0 when unvoiced
    double clarity = 0.0;  // 1 - YIN aperiodicity (0..1)
    double levelDb = -120.0;
};

// Mixes to mono and tracks pitch every hopSeconds. fmin/fmax bound the search (Hz).
std::vector<PitchFrame> trackPitch(const juce::AudioBuffer<float>& audio, double sampleRate,
                                   double hopSeconds = 0.01, double fmin = 70.0, double fmax = 1000.0);

struct BeatMap {
    // Converts seconds-from-start of the analysed audio to absolute arrangement beats.
    std::function<double(double)> toBeat;
};

// Note segments, contour and summary relative to the key (keyRoot 0=C, keyScale major|minor|chromatic).
json pitchReport(const std::vector<PitchFrame>& frames, const BeatMap& beats, int keyRoot, const std::string& keyScale);

// Sibilance events: windows where energy above 5 kHz dominates a loud signal.
json sibilanceReport(const juce::AudioBuffer<float>& audio, double sampleRate, const BeatMap& beats);

// Nearest MIDI note allowed by the key (chromatic when keyScale is "chromatic").
double nearestScaleMidi(double midi, int keyRoot, const std::string& keyScale);

} // namespace amartrack

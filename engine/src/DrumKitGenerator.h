#pragma once

#include <JuceHeader.h>
#include <string>
#include <vector>

namespace amartrack {

struct DrumSampleSpec {
    int midiNote;
    std::string name;
    std::string fileName;
    float gainDb = 0.0f;
};

class DrumKitGenerator {
public:
    /**
     * Generates a complete studio drum kit (Kick, Snare, Clap, Closed/Open Hat,
     * Toms, Rim, Crash, Ride, Perc) as 44.1kHz stereo WAV files inside outputDir.
     * Skips generation for files that already exist unless force=true.
     */
    static std::vector<DrumSampleSpec> ensureDrumKit(const juce::File& outputDir,
                                                     const std::string& kitStyle = "lofi",
                                                     bool force = false);

    /**
     * Generates a musical demo audio loop WAV (e.g., vinyl_texture, warm_ambient_loop,
     * synth_riser) so musicians and agents can also edit real audio clips immediately.
     */
    static juce::File generateDemoAudioClip(const juce::File& outputDir,
                                            const std::string& style,
                                            double bpm = 90.0,
                                            int bars = 4);

private:
    static bool writeWav(const juce::File& file,
                         const juce::AudioBuffer<float>& buffer,
                         double sampleRate = 44100.0);

    static juce::AudioBuffer<float> synthKick(double sr, const std::string& style);
    static juce::AudioBuffer<float> synthSnare(double sr, const std::string& style);
    static juce::AudioBuffer<float> synthClap(double sr);
    static juce::AudioBuffer<float> synthHiHat(double sr, bool open);
    static juce::AudioBuffer<float> synthTom(double sr, float startFreq, float endFreq);
    static juce::AudioBuffer<float> synthRim(double sr);
    static juce::AudioBuffer<float> synthCymbal(double sr, bool crash);
    static juce::AudioBuffer<float> synthPerc(double sr);
};

} // namespace amartrack

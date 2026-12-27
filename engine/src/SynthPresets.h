#pragma once

#include <JuceHeader.h>
#include <string>

namespace te = tracktion;

namespace amartrack {

class SynthPresets {
public:
    /**
     * Applies a curated musical preset to a Tracktion FourOscPlugin.
     * Supported presets: "rhodes", "warm_pad", "sub_bass", "synth_bass",
     * "pluck_lead", "fm_bell", "acid_lead", "piano_keys".
     */
    static void applyFourOscPreset(te::FourOscPlugin& synth, const std::string& presetName);

    /**
     * Loads a procedural drum kit into a Tracktion SamplerPlugin.
     * Supported kits: "drum_kit_lofi", "drum_kit_808", "drum_kit_house".
     */
    static void loadDrumKitIntoSampler(te::SamplerPlugin& sampler,
                                       const juce::File& drumKitRootDir,
                                       const std::string& presetName);

    /**
     * Adds an FX plugin to an AudioTrack by friendly type name:
     * "equaliser", "compressor", "reverb", "delay", "chorus", "lowpass", "phaser".
     */
    static te::Plugin::Ptr addEffectPlugin(te::AudioTrack& track, const std::string& pluginType);
};

} // namespace amartrack

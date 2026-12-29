#pragma once
// Split-band de-esser: a high-passed side-chain drives gain reduction on the
// high band only, so sibilance is tamed without dulling the rest of the voice.

#include <JuceHeader.h>

namespace amartrack {

namespace te = tracktion;

class DeEsserPlugin : public te::Plugin {
public:
    explicit DeEsserPlugin(te::PluginCreationInfo);
    ~DeEsserPlugin() override;

    static const char* getPluginName() { return "De-esser"; }
    static const char* xmlTypeName;

    juce::String getName() const override { return "De-esser"; }
    juce::String getPluginType() override { return xmlTypeName; }
    juce::String getShortName(int) override { return "DeEss"; }
    juce::String getSelectableDescription() override { return "De-esser"; }

    void initialise(const te::PluginInitialisationInfo&) override;
    void deinitialise() override {}
    void reset() override;
    int getNumOutputChannelsGivenInputs(int numInputChannels) override { return juce::jmin(numInputChannels, 2); }
    void applyToBuffer(const te::PluginRenderContext&) override;

    juce::CachedValue<float> frequencyValue, thresholdValue, rangeValue;
    te::AutomatableParameter::Ptr frequency, threshold, range;

private:
    void updateFilters();
    // Linkwitz-Riley 4th-order crossover: two cascaded Butterworth stages per band and
    // channel. LP + HP sums to an all-pass (flat), so only the high band is reduced.
    juce::IIRFilter lowA[2], lowB[2], highA[2], highB[2];
    float currentFreq = 0.0f;
    float envelope = 0.0f;
    float gain = 1.0f;
};

} // namespace amartrack

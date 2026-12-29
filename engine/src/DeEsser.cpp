#include "DeEsser.h"

#include <cmath>

namespace amartrack {

const char* DeEsserPlugin::xmlTypeName = "amartrackDeEsser";

DeEsserPlugin::DeEsserPlugin(te::PluginCreationInfo info) : te::Plugin(info) {
    auto um = getUndoManager();
    frequencyValue.referTo(state, juce::Identifier("frequency"), um, 6500.0f);
    thresholdValue.referTo(state, juce::Identifier("thresholdDb"), um, -28.0f);
    rangeValue.referTo(state, juce::Identifier("rangeDb"), um, 8.0f);

    frequency = addParam("frequency", "Frequency", {3000.0f, 12000.0f},
                         [](float v) { return juce::String(juce::roundToInt(v)) + " Hz"; },
                         [](const juce::String& s) { return s.getFloatValue(); });
    threshold = addParam("threshold", "Threshold", {-60.0f, 0.0f},
                         [](float v) { return juce::String(v, 1) + " dB"; },
                         [](const juce::String& s) { return s.getFloatValue(); });
    range = addParam("range", "Max reduction", {0.0f, 24.0f},
                     [](float v) { return juce::String(v, 1) + " dB"; },
                     [](const juce::String& s) { return s.getFloatValue(); });
    frequency->attachToCurrentValue(frequencyValue);
    threshold->attachToCurrentValue(thresholdValue);
    range->attachToCurrentValue(rangeValue);
}

DeEsserPlugin::~DeEsserPlugin() {
    notifyListenersOfDeletion();
    frequency->detachFromCurrentValue();
    threshold->detachFromCurrentValue();
    range->detachFromCurrentValue();
}

void DeEsserPlugin::updateFilters() {
    float f = frequency->getCurrentValue();
    if (f == currentFreq) return;
    currentFreq = f;
    double fc = juce::jlimit(1000.0, sampleRate * 0.45, (double) f);
    auto hp = juce::IIRCoefficients::makeHighPass(sampleRate, fc, 0.70710678);
    auto lp = juce::IIRCoefficients::makeLowPass(sampleRate, fc, 0.70710678);
    for (int c = 0; c < 2; ++c) {
        highA[c].setCoefficients(hp); highB[c].setCoefficients(hp);
        lowA[c].setCoefficients(lp);  lowB[c].setCoefficients(lp);
    }
}

void DeEsserPlugin::initialise(const te::PluginInitialisationInfo& info) {
    sampleRate = info.sampleRate;
    reset();
}

void DeEsserPlugin::reset() {
    for (int c = 0; c < 2; ++c) { lowA[c].reset(); lowB[c].reset(); highA[c].reset(); highB[c].reset(); }
    currentFreq = 0.0f;
    envelope = 0.0f;
    gain = 1.0f;
    if (sampleRate > 0) updateFilters();
}

void DeEsserPlugin::applyToBuffer(const te::PluginRenderContext& fc) {
    if (fc.destBuffer == nullptr) return;
    updateFilters();
    auto& buf = *fc.destBuffer;
    const int numCh = std::min(2, buf.getNumChannels());
    const int start = fc.bufferStartSample, n = fc.bufferNumSamples;
    if (numCh == 0 || n <= 0) return;

    const float thresholdDb = threshold->getCurrentValue();
    const float rangeDb = range->getCurrentValue();
    const float attack = std::exp(-1.0f / (0.0008f * (float) sampleRate));   // ~0.8 ms
    const float release = std::exp(-1.0f / (0.060f * (float) sampleRate));   // ~60 ms
    const float gainSmooth = std::exp(-1.0f / (0.002f * (float) sampleRate));
    const float ratio = 4.0f;

    float* ch[2] = {buf.getWritePointer(0, start), numCh > 1 ? buf.getWritePointer(1, start) : nullptr};
    for (int i = 0; i < n; ++i) {
        float high[2] = {0.0f, 0.0f}, low[2] = {0.0f, 0.0f};
        float level = 0.0f;
        for (int c = 0; c < numCh; ++c) {
            high[c] = highB[c].processSingleSampleRaw(highA[c].processSingleSampleRaw(ch[c][i]));
            low[c] = lowB[c].processSingleSampleRaw(lowA[c].processSingleSampleRaw(ch[c][i]));
            level = std::max(level, std::abs(high[c]));
        }
        envelope = level > envelope ? attack * envelope + (1.0f - attack) * level
                                    : release * envelope + (1.0f - release) * level;
        float envDb = juce::Decibels::gainToDecibels(envelope, -120.0f);
        float reductionDb = std::min(rangeDb, std::max(0.0f, envDb - thresholdDb) * (1.0f - 1.0f / ratio));
        float target = juce::Decibels::decibelsToGain(-reductionDb);
        gain = gainSmooth * gain + (1.0f - gainSmooth) * target;
        // LR4 low and high bands are in phase, so their plain sum is flat (all-pass).
        for (int c = 0; c < numCh; ++c) ch[c][i] = low[c] + high[c] * gain;
    }
}

} // namespace amartrack

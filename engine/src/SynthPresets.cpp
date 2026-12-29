#include "SynthPresets.h"
#include "DrumKitGenerator.h"
#include "DeEsser.h"

namespace amartrack {

void SynthPresets::applyFourOscPreset(te::FourOscPlugin& synth, const std::string& presetName) {
    // Reset all 4 oscillators cleanly first
    for (int i = 0; i < synth.oscParams.size(); ++i) {
        auto* osc = synth.oscParams[i];
        osc->waveShapeValue = 0; // none
        osc->levelValue = 0.0f;
        osc->tuneValue = 0.0f;
        osc->fineTuneValue = 0.0f;
        osc->voicesValue = 1;
        osc->detuneValue = 0.0f;
        osc->spreadValue = 0.0f;
        osc->panValue = 0.0f;
        osc->pulseWidthValue = 0.5f;
    }

    synth.voiceModeValue = 2; // poly
    synth.voicesValue = 16;
    synth.masterLevelValue = -3.0f;
    synth.distortionOnValue = false;
    synth.reverbOnValue = false;
    synth.delayOnValue = false;
    synth.chorusOnValue = false;

    // WaveShape enum in FourOsc: 0=none, 1=sine, 2=triangle, 3=sawUp, 4=sawDown, 5=square, 6=noise
    if (presetName == "sub_bass") {
        synth.voiceModeValue = 0; // mono
        synth.oscParams[0]->waveShapeValue = 1; // sine
        synth.oscParams[0]->levelValue = 0.0f;
        synth.oscParams[1]->waveShapeValue = 2; // triangle harmonic
        synth.oscParams[1]->levelValue = -8.0f;
        synth.oscParams[1]->tuneValue = 12.0f;

        synth.ampAttackValue = 0.008f;
        synth.ampDecayValue = 0.25f;
        synth.ampSustainValue = 0.85f;
        synth.ampReleaseValue = 0.14f;

        synth.filterTypeValue = 1; // LP
        synth.filterFreqValue = 62.0f; // MIDI note freq (~300Hz)
        synth.filterResonanceValue = 0.15f;
        synth.filterAmountValue = 0.25f;
        synth.filterAttackValue = 0.005f;
        synth.filterDecayValue = 0.18f;
        synth.filterSustainValue = 0.3f;
        synth.filterReleaseValue = 0.12f;
        synth.masterLevelValue = -1.5f;
    } else if (presetName == "synth_bass") {
        synth.voiceModeValue = 0; // mono
        synth.oscParams[0]->waveShapeValue = 3; // sawUp
        synth.oscParams[0]->levelValue = -1.0f;
        synth.oscParams[0]->voicesValue = 2;
        synth.oscParams[0]->detuneValue = 0.12f;
        synth.oscParams[1]->waveShapeValue = 5; // square sub
        synth.oscParams[1]->tuneValue = -12.0f;
        synth.oscParams[1]->levelValue = -6.0f;

        synth.ampAttackValue = 0.005f;
        synth.ampDecayValue = 0.22f;
        synth.ampSustainValue = 0.72f;
        synth.ampReleaseValue = 0.10f;

        synth.filterTypeValue = 1;
        synth.filterFreqValue = 58.0f;
        synth.filterResonanceValue = 0.35f;
        synth.filterAmountValue = 0.52f;
        synth.filterAttackValue = 0.004f;
        synth.filterDecayValue = 0.18f;
        synth.filterSustainValue = 0.22f;
        synth.filterReleaseValue = 0.10f;
        synth.masterLevelValue = -2.5f;
    } else if (presetName == "warm_pad") {
        synth.oscParams[0]->waveShapeValue = 3; // sawUp
        synth.oscParams[0]->levelValue = -4.0f;
        synth.oscParams[0]->voicesValue = 3;
        synth.oscParams[0]->detuneValue = 0.24f;
        synth.oscParams[0]->spreadValue = 0.75f;
        synth.oscParams[1]->waveShapeValue = 2; // triangle
        synth.oscParams[1]->levelValue = -5.0f;
        synth.oscParams[1]->tuneValue = 12.0f;

        synth.ampAttackValue = 0.35f;
        synth.ampDecayValue = 0.8f;
        synth.ampSustainValue = 0.82f;
        synth.ampReleaseValue = 0.95f;

        synth.filterTypeValue = 1;
        synth.filterFreqValue = 74.0f;
        synth.filterResonanceValue = 0.18f;
        synth.filterAmountValue = 0.20f;
        synth.chorusOnValue = true;
        synth.chorusMixValue = 0.32f;
        synth.reverbOnValue = true;
        synth.reverbMixValue = 0.28f;
        synth.reverbSizeValue = 0.72f;
        synth.masterLevelValue = -5.0f;
    } else if (presetName == "pluck_lead" || presetName == "acid_lead") {
        synth.oscParams[0]->waveShapeValue = 3; // saw
        synth.oscParams[0]->levelValue = -2.0f;
        synth.oscParams[0]->voicesValue = 2;
        synth.oscParams[0]->detuneValue = 0.14f;
        synth.oscParams[0]->spreadValue = 0.45f;
        synth.oscParams[1]->waveShapeValue = 5; // square
        synth.oscParams[1]->levelValue = -6.0f;
        synth.oscParams[1]->pulseWidthValue = 0.38f;

        synth.ampAttackValue = 0.006f;
        synth.ampDecayValue = 0.32f;
        synth.ampSustainValue = (presetName == "acid_lead") ? 0.65f : 0.42f;
        synth.ampReleaseValue = 0.24f;

        synth.filterTypeValue = 1;
        synth.filterFreqValue = (presetName == "acid_lead") ? 68.0f : 78.0f;
        synth.filterResonanceValue = (presetName == "acid_lead") ? 0.52f : 0.24f;
        synth.filterAmountValue = 0.48f;
        synth.filterAttackValue = 0.004f;
        synth.filterDecayValue = 0.24f;
        synth.filterSustainValue = 0.25f;
        synth.delayOnValue = true;
        synth.delayMixValue = 0.20f;
        synth.delayFeedbackValue = 0.32f;
        synth.masterLevelValue = -4.0f;
    } else if (presetName == "fm_bell") {
        synth.oscParams[0]->waveShapeValue = 1; // sine
        synth.oscParams[0]->levelValue = -2.0f;
        synth.oscParams[1]->waveShapeValue = 2; // triangle
        synth.oscParams[1]->tuneValue = 12.0f;
        synth.oscParams[1]->levelValue = -7.0f;
        synth.oscParams[2]->waveShapeValue = 1; // crystalline overtone
        synth.oscParams[2]->tuneValue = 24.0f;
        synth.oscParams[2]->levelValue = -14.0f;

        synth.ampAttackValue = 0.005f;
        synth.ampDecayValue = 0.55f;
        synth.ampSustainValue = 0.22f;
        synth.ampReleaseValue = 0.72f;

        synth.filterTypeValue = 1;
        synth.filterFreqValue = 98.0f;
        synth.filterResonanceValue = 0.1f;
        synth.reverbOnValue = true;
        synth.reverbMixValue = 0.26f;
        synth.masterLevelValue = -4.5f;
    } else if (presetName == "piano_keys") {
        synth.oscParams[0]->waveShapeValue = 2; // triangle
        synth.oscParams[0]->levelValue = -1.5f;
        synth.oscParams[1]->waveShapeValue = 3; // gentle saw body
        synth.oscParams[1]->levelValue = -9.0f;
        synth.oscParams[2]->waveShapeValue = 1; // sine octave
        synth.oscParams[2]->tuneValue = 12.0f;
        synth.oscParams[2]->levelValue = -11.0f;

        synth.ampAttackValue = 0.006f;
        synth.ampDecayValue = 0.65f;
        synth.ampSustainValue = 0.38f;
        synth.ampReleaseValue = 0.35f;

        synth.filterTypeValue = 1;
        synth.filterFreqValue = 84.0f;
        synth.filterResonanceValue = 0.12f;
        synth.filterAmountValue = 0.35f;
        synth.filterDecayValue = 0.25f;
        synth.masterLevelValue = -3.5f;
    } else {
        // Default: "rhodes" — warm electric piano
        synth.oscParams[0]->waveShapeValue = 1; // sine fundamental
        synth.oscParams[0]->levelValue = -1.0f;
        synth.oscParams[1]->waveShapeValue = 2; // warm triangle
        synth.oscParams[1]->levelValue = -5.5f;
        synth.oscParams[1]->detuneValue = 0.06f;
        synth.oscParams[1]->voicesValue = 2;
        synth.oscParams[1]->spreadValue = 0.35f;
        synth.oscParams[2]->waveShapeValue = 1; // soft tine harmonic
        synth.oscParams[2]->tuneValue = 19.0f;  // octave + 5th
        synth.oscParams[2]->levelValue = -18.0f;

        synth.ampAttackValue = 0.008f;
        synth.ampDecayValue = 0.85f;
        synth.ampSustainValue = 0.48f;
        synth.ampReleaseValue = 0.42f;

        synth.filterTypeValue = 1;
        synth.filterFreqValue = 82.0f;
        synth.filterResonanceValue = 0.10f;
        synth.filterAmountValue = 0.22f;
        synth.filterAttackValue = 0.005f;
        synth.filterDecayValue = 0.35f;
        synth.filterSustainValue = 0.35f;
        synth.chorusOnValue = true;
        synth.chorusMixValue = 0.22f;
        synth.chorusDepthValue = 0.25f;
        synth.masterLevelValue = -3.5f;
    }
}

void SynthPresets::loadDrumKitIntoSampler(te::SamplerPlugin& sampler,
                                          const juce::File& drumKitRootDir,
                                          const std::string& presetName) {
    // Clear any existing sounds
    while (sampler.getNumSounds() > 0) {
        sampler.removeSound(sampler.getNumSounds() - 1);
    }

    std::string style = "lofi";
    if (presetName.find("808") != std::string::npos || presetName.find("trap") != std::string::npos) {
        style = "808";
    } else if (presetName.find("house") != std::string::npos || presetName.find("edm") != std::string::npos) {
        style = "house";
    }

    auto specs = DrumKitGenerator::ensureDrumKit(drumKitRootDir, style);
    for (const auto& spec : specs) {
        juce::File wavFile(spec.fileName);
        if (!wavFile.existsAsFile()) continue;

        auto err = sampler.addSound(wavFile.getFullPathName(), spec.name, 0.0, 0.0, spec.gainDb);
        if (err.isEmpty()) {
            int idx = sampler.getNumSounds() - 1;
            sampler.setSoundParams(idx, spec.midiNote, spec.midiNote, spec.midiNote);
            sampler.setSoundOpenEnded(idx, true); // One-shot drum hits ring out naturally
            sampler.setSoundGains(idx, spec.gainDb, 0.0f);
        }
    }
}

te::Plugin::Ptr SynthPresets::addEffectPlugin(te::AudioTrack& track, const std::string& pluginType) {
    auto& edit = track.edit;
    juce::String xmlType;

    if (pluginType == "equaliser" || pluginType == "eq") {
        xmlType = te::EqualiserPlugin::xmlTypeName;
    } else if (pluginType == "compressor" || pluginType == "comp") {
        xmlType = te::CompressorPlugin::xmlTypeName;
    } else if (pluginType == "reverb") {
        xmlType = te::ReverbPlugin::xmlTypeName;
    } else if (pluginType == "delay") {
        xmlType = te::DelayPlugin::xmlTypeName;
    } else if (pluginType == "chorus") {
        xmlType = te::ChorusPlugin::xmlTypeName;
    } else if (pluginType == "lowpass" || pluginType == "filter") {
        xmlType = te::LowPassPlugin::xmlTypeName;
    } else if (pluginType == "phaser") {
        xmlType = te::PhaserPlugin::xmlTypeName;
    } else if (pluginType == "highpass") {
        xmlType = te::LowPassPlugin::xmlTypeName;
    } else if (pluginType == "pitchshift" || pluginType == "pitch_shift") {
        xmlType = te::PitchShiftPlugin::xmlTypeName;
    } else if (pluginType == "impulse_response" || pluginType == "convolution") {
        xmlType = te::ImpulseResponsePlugin::xmlTypeName;
    } else if (pluginType == "deesser" || pluginType == "de_esser") {
        xmlType = amartrack::DeEsserPlugin::xmlTypeName;
    } else {
        return nullptr;
    }

    auto plugin = edit.getPluginCache().createNewPlugin(xmlType, {});
    if (!plugin) return nullptr;
    if (pluginType == "highpass") {
        if (auto* lp = dynamic_cast<te::LowPassPlugin*>(plugin.get())) {
            lp->mode = "highpass";
            lp->frequency->setParameter(100.0f, juce::dontSendNotification);
        }
    }
    if (auto* ps = dynamic_cast<te::PitchShiftPlugin*>(plugin.get())) {
        // SoundTouch is the time-stretcher compiled into this build.
        ps->mode = static_cast<int>(te::TimeStretcher::soundtouchBetter);
    }

    // Insert before the track's volume/level-meter plugins so FX are pre-fader
    int insertIdx = 0;
    auto existing = track.pluginList.getPlugins();
    for (int i = 0; i < existing.size(); ++i) {
        auto* p = existing[i].get();
        if (dynamic_cast<te::VolumeAndPanPlugin*>(p) != nullptr ||
            dynamic_cast<te::LevelMeterPlugin*>(p) != nullptr) {
            break;
        }
        insertIdx = i + 1;
    }

    track.pluginList.insertPlugin(plugin, insertIdx, nullptr);

    // Musical defaults
    if (auto* rev = dynamic_cast<te::ReverbPlugin*>(plugin.get())) {
        rev->setWet(0.24f);
        rev->setDry(0.88f);
        rev->setRoomSize(0.62f);
        rev->setDamp(0.45f);
    } else if (auto* del = dynamic_cast<te::DelayPlugin*>(plugin.get())) {
        del->lengthMs = 375;
        del->feedbackValue = -6.0f;
        del->mixValue = 0.22f;
    } else if (auto* ch = dynamic_cast<te::ChorusPlugin*>(plugin.get())) {
        ch->mixProportion = 0.28f;
        ch->depthMs = 4.0f;
        ch->speedHz = 0.8f;
    }

    return plugin;
}

} // namespace amartrack

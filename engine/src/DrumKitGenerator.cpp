#include "DrumKitGenerator.h"
#include <cmath>
#include <random>

namespace amartrack {

namespace {
constexpr double kTwoPi = 6.283185307179586476925286766559;

float softClip(float x) {
    return std::tanh(x);
}

// Simple deterministic PRNG for reproducible crisp noise transients
float nextNoise(std::mt19937& rng) {
    static std::uniform_real_distribution<float> dist(-1.0f, 1.0f);
    return dist(rng);
}
} // namespace

bool DrumKitGenerator::writeWav(const juce::File& file,
                                const juce::AudioBuffer<float>& buffer,
                                double sampleRate) {
    file.getParentDirectory().createDirectory();
    if (file.existsAsFile()) {
        file.deleteFile();
    }

    juce::WavAudioFormat wavFormat;
    auto stream = std::unique_ptr<juce::FileOutputStream>(file.createOutputStream());
    if (!stream || !stream->openedOk()) {
        return false;
    }

    auto writer = std::unique_ptr<juce::AudioFormatWriter>(
        wavFormat.createWriterFor(stream.get(), sampleRate,
                                  static_cast<unsigned int>(buffer.getNumChannels()),
                                  16, {}, 0));
    if (!writer) {
        return false;
    }
    stream.release(); // writer owns stream
    return writer->writeFromAudioSampleBuffer(buffer, 0, buffer.getNumSamples());
}

juce::AudioBuffer<float> DrumKitGenerator::synthKick(double sr, const std::string& style) {
    const int numSamples = static_cast<int>(sr * (style == "808" ? 0.65 : 0.42));
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();

    const double baseFreq = (style == "808") ? 46.0 : (style == "house" ? 54.0 : 50.0);
    const double peakFreq = (style == "house") ? 175.0 : 150.0;
    const double pitchDecay = (style == "808") ? 0.045 : 0.032;
    const double ampDecay = (style == "808") ? 0.28 : 0.13;

    double phase = 0.0;
    std::mt19937 rng(3601);

    for (int i = 0; i < numSamples; ++i) {
        double t = static_cast<double>(i) / sr;
        double freq = baseFreq + (peakFreq - baseFreq) * std::exp(-t / pitchDecay);
        phase += kTwoPi * freq / sr;

        double ampEnv = std::exp(-t / ampDecay);
        // Smooth 1.5ms fade-in to avoid DC click while keeping punch
        double attack = std::min(1.0, t / 0.0015);
        double body = std::sin(phase) * ampEnv * attack;

        // Short transient click for beater punch
        double click = std::sin(kTwoPi * 1600.0 * t) * std::exp(-t / 0.004) * 0.35
                     + nextNoise(rng) * std::exp(-t / 0.003) * 0.18;

        float sample = softClip(static_cast<float>((body * 1.15 + click) * 0.92));
        buf.setSample(0, i, sample);
        buf.setSample(1, i, sample);
    }
    return buf;
}

juce::AudioBuffer<float> DrumKitGenerator::synthSnare(double sr, const std::string& style) {
    const int numSamples = static_cast<int>(sr * 0.32);
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();

    std::mt19937 rng(3802);
    double phase1 = 0.0, phase2 = 0.0;
    float lp = 0.0f, hpPrev = 0.0f, hpOut = 0.0f;

    const double toneFreq = (style == "lofi") ? 175.0 : 195.0;
    const double noiseDecay = (style == "lofi") ? 0.085 : 0.11;

    for (int i = 0; i < numSamples; ++i) {
        double t = static_cast<double>(i) / sr;
        double f = toneFreq + 90.0 * std::exp(-t / 0.015);
        phase1 += kTwoPi * f / sr;
        phase2 += kTwoPi * (f * 1.52) / sr;

        double body = (std::sin(phase1) * 0.7 + std::sin(phase2) * 0.3) * std::exp(-t / 0.055);

        float n = nextNoise(rng);
        // High-pass then warm low-pass for crisp snare wires
        hpOut = 0.88f * (hpOut + n - hpPrev);
        hpPrev = n;
        float lpAlpha = (style == "lofi") ? 0.35f : 0.62f;
        lp += lpAlpha * (hpOut - lp);

        double wires = lp * std::exp(-t / noiseDecay) * 0.78;
        float sample = softClip(static_cast<float>((body * 0.82 + wires) * 0.9));
        buf.setSample(0, i, sample);
        buf.setSample(1, i, sample * 0.98f);
    }
    return buf;
}

juce::AudioBuffer<float> DrumKitGenerator::synthClap(double sr) {
    const int numSamples = static_cast<int>(sr * 0.28);
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();

    std::mt19937 rng(3903);
    float bp1 = 0.0f, bp2 = 0.0f;

    for (int i = 0; i < numSamples; ++i) {
        double t = static_cast<double>(i) / sr;
        // 3 micro-flams followed by diffused tail
        double env = 0.0;
        if (t < 0.010) env = std::exp(-t / 0.004);
        else if (t < 0.020) env = std::exp(-(t - 0.010) / 0.004) * 0.9;
        else if (t < 0.030) env = std::exp(-(t - 0.020) / 0.004) * 0.85;
        else env = std::exp(-(t - 0.030) / 0.075) * 0.72;

        float nL = nextNoise(rng);
        float nR = nextNoise(rng);
        bp1 += 0.32f * (nL - bp1);
        bp2 += 0.32f * (nR - bp2);

        float sL = softClip(static_cast<float>((nL - bp1 * 0.6f) * env * 0.88));
        float sR = softClip(static_cast<float>((nR - bp2 * 0.6f) * env * 0.88));
        buf.setSample(0, i, sL);
        buf.setSample(1, i, sR);
    }
    return buf;
}

juce::AudioBuffer<float> DrumKitGenerator::synthHiHat(double sr, bool open) {
    const double dur = open ? 0.38 : 0.095;
    const int numSamples = static_cast<int>(sr * dur);
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();

    std::mt19937 rng(open ? 4604 : 4205);
    // Classic 808-style 6 inharmonic metallic partials
    constexpr double freqs[6] = {205.3, 369.6, 304.4, 522.7, 540.0, 800.0};
    double phases[6] = {0, 0, 0, 0, 0, 0};
    float hpPrev = 0.0f, hpOut = 0.0f;

    const double decay = open ? 0.14 : 0.028;

    for (int i = 0; i < numSamples; ++i) {
        double t = static_cast<double>(i) / sr;
        double metal = 0.0;
        for (int k = 0; k < 6; ++k) {
            phases[k] += kTwoPi * freqs[k] * 4.5 / sr;
            metal += (std::sin(phases[k]) >= 0.0 ? 1.0 : -1.0) * (1.0 / 6.0);
        }
        float raw = static_cast<float>(metal * 0.55 + nextNoise(rng) * 0.45);
        // Steep high-pass filter
        hpOut = 0.72f * (hpOut + raw - hpPrev);
        hpPrev = raw;

        double env = std::exp(-t / decay) * std::min(1.0, t / 0.001);
        float sample = static_cast<float>(hpOut * env * 0.62);
        buf.setSample(0, i, sample);
        buf.setSample(1, i, sample * 0.96f);
    }
    return buf;
}

juce::AudioBuffer<float> DrumKitGenerator::synthTom(double sr, float startFreq, float endFreq) {
    const int numSamples = static_cast<int>(sr * 0.38);
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();
    double phase = 0.0;

    for (int i = 0; i < numSamples; ++i) {
        double t = static_cast<double>(i) / sr;
        double f = endFreq + (startFreq - endFreq) * std::exp(-t / 0.06);
        phase += kTwoPi * f / sr;
        double env = std::exp(-t / 0.11) * std::min(1.0, t / 0.002);
        float sample = softClip(static_cast<float>((std::sin(phase) + 0.18 * std::sin(phase * 2.0)) * env * 0.85));
        buf.setSample(0, i, sample);
        buf.setSample(1, i, sample);
    }
    return buf;
}

juce::AudioBuffer<float> DrumKitGenerator::synthRim(double sr) {
    const int numSamples = static_cast<int>(sr * 0.06);
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();
    std::mt19937 rng(3706);

    for (int i = 0; i < numSamples; ++i) {
        double t = static_cast<double>(i) / sr;
        double tone = std::sin(kTwoPi * 480.0 * t) * 0.5 + std::sin(kTwoPi * 1720.0 * t) * 0.45;
        double env = std::exp(-t / 0.011);
        float s = softClip(static_cast<float>((tone + nextNoise(rng) * 0.25) * env * 0.78));
        buf.setSample(0, i, s);
        buf.setSample(1, i, s);
    }
    return buf;
}

juce::AudioBuffer<float> DrumKitGenerator::synthCymbal(double sr, bool crash) {
    const double dur = crash ? 1.45 : 0.85;
    const int numSamples = static_cast<int>(sr * dur);
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();

    std::mt19937 rng(crash ? 4907 : 5108);
    constexpr double freqs[6] = {296.0, 412.5, 587.3, 831.2, 1174.0, 1661.0};
    double phases[6] = {};
    float hpPrevL = 0.0f, hpOutL = 0.0f;
    float hpPrevR = 0.0f, hpOutR = 0.0f;

    const double decay = crash ? 0.52 : 0.28;

    for (int i = 0; i < numSamples; ++i) {
        double t = static_cast<double>(i) / sr;
        double shimmer = 0.0;
        for (int k = 0; k < 6; ++k) {
            phases[k] += kTwoPi * freqs[k] * 3.1 / sr;
            shimmer += std::sin(phases[k]) / 6.0;
        }
        float nL = nextNoise(rng) * 0.65f + static_cast<float>(shimmer) * 0.35f;
        float nR = nextNoise(rng) * 0.65f + static_cast<float>(shimmer) * 0.35f;

        hpOutL = 0.78f * (hpOutL + nL - hpPrevL);
        hpPrevL = nL;
        hpOutR = 0.78f * (hpOutR + nR - hpPrevR);
        hpPrevR = nR;

        double env = std::exp(-t / decay) * std::min(1.0, t / 0.004);
        buf.setSample(0, i, static_cast<float>(hpOutL * env * 0.52));
        buf.setSample(1, i, static_cast<float>(hpOutR * env * 0.52));
    }
    return buf;
}

juce::AudioBuffer<float> DrumKitGenerator::synthPerc(double sr) {
    const int numSamples = static_cast<int>(sr * 0.18);
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();
    for (int i = 0; i < numSamples; ++i) {
        double t = static_cast<double>(i) / sr;
        double s = (std::sin(kTwoPi * 560.0 * t) + 0.7 * std::sin(kTwoPi * 845.0 * t)) * std::exp(-t / 0.045);
        float v = softClip(static_cast<float>(s * 0.55));
        buf.setSample(0, i, v);
        buf.setSample(1, i, v);
    }
    return buf;
}

std::vector<DrumSampleSpec> DrumKitGenerator::ensureDrumKit(const juce::File& outputDir,
                                                            const std::string& kitStyle,
                                                            bool force) {
    const double sr = 44100.0;
    juce::File kitDir = outputDir.getChildFile(kitStyle);
    kitDir.createDirectory();

    std::vector<DrumSampleSpec> specs = {
        {36, "Kick",       "kick.wav",       1.5f},
        {37, "Rim",        "rim.wav",       -1.5f},
        {38, "Snare",      "snare.wav",      0.5f},
        {39, "Clap",       "clap.wav",       0.0f},
        {42, "Closed Hat", "closed_hat.wav", -2.0f},
        {45, "Low Tom",    "low_tom.wav",   -0.5f},
        {46, "Open Hat",   "open_hat.wav",  -2.0f},
        {47, "Mid Tom",    "mid_tom.wav",   -0.5f},
        {49, "Crash",      "crash.wav",     -4.0f},
        {50, "High Tom",   "high_tom.wav",  -0.5f},
        {51, "Ride",       "ride.wav",      -3.5f},
        {56, "Perc",       "perc.wav",      -2.0f},
    };

    auto gen = [&](const std::string& fileName, auto&& fn) {
        auto f = kitDir.getChildFile(fileName);
        if (force || !f.existsAsFile() || f.getSize() < 100) {
            writeWav(f, fn(), sr);
        }
    };

    gen("kick.wav",       [&] { return synthKick(sr, kitStyle); });
    gen("rim.wav",        [&] { return synthRim(sr); });
    gen("snare.wav",      [&] { return synthSnare(sr, kitStyle); });
    gen("clap.wav",       [&] { return synthClap(sr); });
    gen("closed_hat.wav", [&] { return synthHiHat(sr, false); });
    gen("open_hat.wav",   [&] { return synthHiHat(sr, true); });
    gen("low_tom.wav",    [&] { return synthTom(sr, 120.0f, 68.0f); });
    gen("mid_tom.wav",    [&] { return synthTom(sr, 165.0f, 98.0f); });
    gen("high_tom.wav",   [&] { return synthTom(sr, 220.0f, 132.0f); });
    gen("crash.wav",      [&] { return synthCymbal(sr, true); });
    gen("ride.wav",       [&] { return synthCymbal(sr, false); });
    gen("perc.wav",       [&] { return synthPerc(sr); });

    for (auto& s : specs) {
        s.fileName = kitDir.getChildFile(s.fileName).getFullPathName().toStdString();
    }
    return specs;
}

juce::File DrumKitGenerator::generateDemoAudioClip(const juce::File& outputDir,
                                                   const std::string& style,
                                                   double bpm,
                                                   int bars) {
    const double sr = 44100.0;
    const double seconds = (bars * 4.0) * (60.0 / std::max(40.0, bpm));
    const int numSamples = static_cast<int>(sr * seconds);
    juce::AudioBuffer<float> buf(2, numSamples);
    buf.clear();

    std::mt19937 rng(7741);

    if (style == "vinyl_texture") {
        // Warm subtle lo-fi vinyl hiss + occasional gentle crackle pops
        float lpL = 0.0f, lpR = 0.0f;
        for (int i = 0; i < numSamples; ++i) {
            float nL = nextNoise(rng) * 0.028f;
            float nR = nextNoise(rng) * 0.028f;
            lpL += 0.15f * (nL - lpL);
            lpR += 0.15f * (nR - lpR);
            float pop = 0.0f;
            if ((rng() % 22000) == 0) {
                pop = (nextNoise(rng) > 0 ? 1.0f : -1.0f) * 0.16f;
            }
            buf.setSample(0, i, lpL + pop);
            buf.setSample(1, i, lpR + pop * 0.7f);
        }
    } else if (style == "synth_riser") {
        // Sweeping stereo filtered riser
        double phase = 0.0;
        float lp = 0.0f;
        for (int i = 0; i < numSamples; ++i) {
            double progress = static_cast<double>(i) / std::max(1, numSamples - 1);
            double freq = 110.0 * std::pow(2.0, progress * 3.0);
            phase += kTwoPi * freq / sr;
            float saw = static_cast<float>(std::fmod(phase / kTwoPi, 1.0) * 2.0 - 1.0);
            float n = nextNoise(rng) * 0.35f;
            float cutoff = static_cast<float>(0.03 + 0.55 * progress * progress);
            lp += cutoff * ((saw * 0.5f + n) - lp);
            float env = static_cast<float>(std::pow(progress, 1.4) * (1.0 - std::max(0.0, (progress - 0.96) / 0.04)));
            buf.setSample(0, i, lp * env * 0.55f);
            buf.setSample(1, i, lp * env * 0.52f);
        }
    } else {
        // Warm stereo ambient drone chord stem (Dm9 texture)
        const double freqs[4] = {146.83, 220.0, 261.63, 329.63};
        double phasesL[4] = {}, phasesR[4] = {};
        for (int i = 0; i < numSamples; ++i) {
            double t = static_cast<double>(i) / sr;
            double progress = static_cast<double>(i) / std::max(1, numSamples - 1);
            double fadeIn = std::min(1.0, t / 0.6);
            double fadeOut = std::min(1.0, (seconds - t) / 0.6);
            double swell = 0.75 + 0.25 * std::sin(kTwoPi * 0.25 * t);
            double l = 0.0, r = 0.0;
            for (int k = 0; k < 4; ++k) {
                phasesL[k] += kTwoPi * (freqs[k] * (1.0 - 0.0018 * k)) / sr;
                phasesR[k] += kTwoPi * (freqs[k] * (1.0 + 0.0018 * k)) / sr;
                l += (std::sin(phasesL[k]) + 0.2 * std::sin(phasesL[k] * 2.0)) * 0.16;
                r += (std::sin(phasesR[k]) + 0.2 * std::sin(phasesR[k] * 2.0)) * 0.16;
            }
            double env = fadeIn * fadeOut * swell * (0.85 + 0.15 * progress);
            buf.setSample(0, i, static_cast<float>(l * env));
            buf.setSample(1, i, static_cast<float>(r * env));
        }
    }

    auto outFile = outputDir.getChildFile(style + "_" + std::to_string(static_cast<int>(bpm)) + "bpm.wav");
    writeWav(outFile, buf, sr);
    return outFile;
}

} // namespace amartrack

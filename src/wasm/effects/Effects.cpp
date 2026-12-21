// Filters, dynamics, EQ, echo, distortion and reverb (one channel, in place).
#include "../include/dsp.h"
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <algorithm>

static const float PI = 3.14159265358979323846f;
static inline float clamp1(float v) { return v < -1.0f ? -1.0f : (v > 1.0f ? 1.0f : v); }

// One-pole low-pass.
WDSP_EXPORT void wdsp_low_pass(float* data, int32_t n, float cutoff, float sampleRate) {
    if (n <= 0 || cutoff <= 0.0f) return;
    float rc = 1.0f / (cutoff * 2.0f * PI);
    float dt = 1.0f / sampleRate;
    float alpha = dt / (rc + dt);
    float y = data[0];
    for (int32_t i = 1; i < n; i++) {
        y = y + alpha * (data[i] - y);
        data[i] = y;
    }
}

// One-pole high-pass.
WDSP_EXPORT void wdsp_high_pass(float* data, int32_t n, float cutoff, float sampleRate) {
    if (n <= 0 || cutoff <= 0.0f) return;
    float rc = 1.0f / (cutoff * 2.0f * PI);
    float dt = 1.0f / sampleRate;
    float alpha = rc / (rc + dt);
    float prevIn = data[0];
    float y = data[0];
    for (int32_t i = 1; i < n; i++) {
        float x = data[i];
        y = alpha * (y + x - prevIn);
        prevIn = x;
        data[i] = y;
    }
}

// Feed-forward compressor with an attack/release envelope follower.
WDSP_EXPORT void wdsp_compress(float* data, int32_t n, float threshold, float ratio,
                               float attack, float release, float sampleRate) {
    if (ratio < 1.0f) ratio = 1.0f;
    float env = 0.0f;
    float attackCoef = std::exp(-1.0f / (sampleRate * std::max(attack, 1e-5f)));
    float releaseCoef = std::exp(-1.0f / (sampleRate * std::max(release, 1e-5f)));
    for (int32_t i = 0; i < n; i++) {
        float level = std::fabs(data[i]);
        env = level > env ? attackCoef * env + (1.0f - attackCoef) * level
                          : releaseCoef * env + (1.0f - releaseCoef) * level;
        float gain = 1.0f;
        if (env > threshold && env > 0.0f) {
            float excess = env - threshold;
            gain = (threshold + excess / ratio) / env;
        }
        data[i] *= gain;
    }
}

// 10-band peaking EQ (RBJ biquads). gainsDb holds 10 values for
// 31, 62, 125, 250, 500, 1k, 2k, 4k, 8k, 16k Hz.
WDSP_EXPORT void wdsp_equalizer(float* data, int32_t n, const float* gainsDb, float sampleRate) {
    static const float freqs[10] = {31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000};
    for (int b = 0; b < 10; b++) {
        float db = gainsDb[b];
        float f = freqs[b];
        if (std::fabs(db) < 0.1f || f >= sampleRate * 0.5f) continue;
        float A = std::pow(10.0f, db / 40.0f);
        float w0 = 2.0f * PI * f / sampleRate;
        float alpha = std::sin(w0) / (2.0f * 1.0f /* Q */);
        float cosw = std::cos(w0);
        float a0 = 1.0f + alpha / A;
        float b0 = (1.0f + alpha * A) / a0;
        float b1 = (-2.0f * cosw) / a0;
        float b2 = (1.0f - alpha * A) / a0;
        float a1 = (-2.0f * cosw) / a0;
        float a2 = (1.0f - alpha / A) / a0;
        float x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        for (int32_t i = 0; i < n; i++) {
            float x = data[i];
            float y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = x; y2 = y1; y1 = y;
            data[i] = y;
        }
    }
    for (int32_t i = 0; i < n; i++) data[i] = clamp1(data[i]);
}

// Feedback echo.
WDSP_EXPORT void wdsp_delay(float* data, int32_t n, float delayTime, float feedback,
                            float mix, float sampleRate) {
    int32_t d = static_cast<int32_t>(delayTime * sampleRate);
    if (d <= 0 || d >= n) return;
    float* line = static_cast<float*>(std::calloc(d, sizeof(float)));
    if (!line) return;
    int32_t idx = 0;
    for (int32_t i = 0; i < n; i++) {
        float dry = data[i];
        float delayed = line[idx];
        line[idx] = dry + delayed * feedback;
        idx = (idx + 1) % d;
        data[i] = clamp1(dry * (1.0f - mix) + (dry + delayed) * mix);
    }
    std::free(line);
}

// Soft clipping distortion.
WDSP_EXPORT void wdsp_distortion(float* data, int32_t n, float amount) {
    float norm = std::tanh(std::max(amount, 0.01f));
    for (int32_t i = 0; i < n; i++) data[i] = std::tanh(data[i] * amount) / norm;
}

// Freeverb-style reverb: 8 damped combs into 4 allpasses.
WDSP_EXPORT void wdsp_reverb(float* data, int32_t n, float roomSize, float damping,
                             float wetLevel, float dryLevel, float sampleRate) {
    static const int combBase[8] = {1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617};
    static const int allpassBase[4] = {556, 441, 341, 225};
    float scale = sampleRate / 44100.0f;
    float feedback = 0.7f + 0.28f * std::fmin(std::fmax(roomSize, 0.0f), 1.0f);
    float damp = std::fmin(std::fmax(damping, 0.0f), 1.0f) * 0.4f;

    float* combs[8]; int combLen[8]; int combIdx[8] = {0}; float combLp[8] = {0};
    float* aps[4]; int apLen[4]; int apIdx[4] = {0};
    for (int c = 0; c < 8; c++) {
        combLen[c] = std::max(1, static_cast<int>(combBase[c] * scale));
        combs[c] = static_cast<float*>(std::calloc(combLen[c], sizeof(float)));
    }
    for (int a = 0; a < 4; a++) {
        apLen[a] = std::max(1, static_cast<int>(allpassBase[a] * scale));
        aps[a] = static_cast<float*>(std::calloc(apLen[a], sizeof(float)));
    }

    float peak = 0.0f;
    for (int32_t i = 0; i < n; i++) {
        float in = data[i] * 0.015f;
        float out = 0.0f;
        for (int c = 0; c < 8; c++) {
            float y = combs[c][combIdx[c]];
            combLp[c] = y * (1.0f - damp) + combLp[c] * damp;
            combs[c][combIdx[c]] = in + combLp[c] * feedback;
            combIdx[c] = (combIdx[c] + 1) % combLen[c];
            out += y;
        }
        for (int a = 0; a < 4; a++) {
            float buf = aps[a][apIdx[a]];
            float y = buf - out;
            aps[a][apIdx[a]] = out + buf * 0.5f;
            apIdx[a] = (apIdx[a] + 1) % apLen[a];
            out = y;
        }
        float v = data[i] * dryLevel + out * wetLevel * 3.0f;
        data[i] = v;
        peak = std::fmax(peak, std::fabs(v));
    }
    if (peak > 0.99f) {
        float k = 0.99f / peak;
        for (int32_t i = 0; i < n; i++) data[i] *= k;
    }
    for (int c = 0; c < 8; c++) std::free(combs[c]);
    for (int a = 0; a < 4; a++) std::free(aps[a]);
}

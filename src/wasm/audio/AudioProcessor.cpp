// Gain, fade and reorder processors (one channel, in place).
#include "../include/dsp.h"
#include <cmath>
#include <cstdlib>
#include <algorithm>

WDSP_EXPORT float* wdsp_alloc(int32_t samples) {
    return static_cast<float*>(std::malloc(sizeof(float) * (samples > 0 ? samples : 1)));
}

WDSP_EXPORT void wdsp_free(float* ptr) { std::free(ptr); }

static inline float clamp1(float v) { return v < -1.0f ? -1.0f : (v > 1.0f ? 1.0f : v); }

WDSP_EXPORT void wdsp_amplify(float* data, int32_t n, float factor) {
    for (int32_t i = 0; i < n; i++) data[i] = clamp1(data[i] * factor);
}

WDSP_EXPORT float wdsp_peak(const float* data, int32_t n) {
    float peak = 0.0f;
    for (int32_t i = 0; i < n; i++) peak = std::max(peak, std::fabs(data[i]));
    return peak;
}

WDSP_EXPORT void wdsp_normalize(float* data, int32_t n, float targetPeak) {
    float peak = wdsp_peak(data, n);
    if (peak < 0.0001f) return;
    wdsp_amplify(data, n, targetPeak / peak);
}

// Normalize several channels by their shared peak so stereo balance is kept.
WDSP_EXPORT void wdsp_scale(float* data, int32_t n, float factor) {
    for (int32_t i = 0; i < n; i++) data[i] *= factor;
}

WDSP_EXPORT void wdsp_fade_in(float* data, int32_t n, int32_t fadeSamples) {
    int32_t len = std::min(std::max(fadeSamples, 0), n);
    for (int32_t i = 0; i < len; i++) data[i] *= static_cast<float>(i) / static_cast<float>(len);
}

WDSP_EXPORT void wdsp_fade_out(float* data, int32_t n, int32_t fadeSamples) {
    int32_t len = std::min(std::max(fadeSamples, 0), n);
    int32_t start = n - len;
    for (int32_t i = 0; i < len; i++) data[start + i] *= 1.0f - static_cast<float>(i) / static_cast<float>(len);
}

WDSP_EXPORT void wdsp_reverse(float* data, int32_t n) {
    std::reverse(data, data + n);
}

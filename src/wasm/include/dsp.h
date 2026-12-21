// Plain C ABI for the webacity DSP module.
// Every function works in place on a float buffer that lives in the module's
// linear memory (allocate with wdsp_alloc, copy samples in, call, copy out).
#pragma once
#include <cstdint>

#define WDSP_EXPORT extern "C" __attribute__((used, visibility("default")))

WDSP_EXPORT float* wdsp_alloc(int32_t samples);
WDSP_EXPORT void wdsp_free(float* ptr);

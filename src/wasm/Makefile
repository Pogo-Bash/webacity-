# Builds the webacity DSP module: one standalone .wasm with a plain C ABI,
# loaded directly by src/workers/effectsWorker.js (no Emscripten JS glue).
# Requires an activated Emscripten SDK (source emsdk_env.sh).

EMCC = emcc
OUT = ../../public/wasm/webacity-dsp.wasm
SRC = audio/AudioProcessor.cpp effects/Effects.cpp

EXPORTS = _wdsp_alloc,_wdsp_free,_wdsp_amplify,_wdsp_peak,_wdsp_normalize,_wdsp_scale,_wdsp_fade_in,_wdsp_fade_out,_wdsp_reverse,_wdsp_low_pass,_wdsp_high_pass,_wdsp_compress,_wdsp_equalizer,_wdsp_delay,_wdsp_distortion,_wdsp_reverb

EMFLAGS = -O3 -std=c++17 -fno-exceptions -fno-rtti \
	--no-entry -s STANDALONE_WASM=1 \
	-s ALLOW_MEMORY_GROWTH=1 -s INITIAL_MEMORY=16MB \
	-s EXPORTED_FUNCTIONS=$(EXPORTS)

all: $(OUT)

$(OUT): $(SRC) include/dsp.h
	$(EMCC) $(EMFLAGS) $(SRC) -o $(OUT)

clean:
	rm -f $(OUT)

.PHONY: all clean

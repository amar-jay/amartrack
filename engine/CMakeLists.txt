set(ENGINE_SOURCES
    src/DrumKitGenerator.cpp
    src/SynthPresets.cpp
    src/DiffEngine.cpp
    src/Schema.cpp
    src/StudioEngine.cpp
    src/SelectiveRevert.cpp
    src/DeEsser.cpp
    src/PitchAnalysis.cpp
    src/Tuning.cpp
    src/ApiServer.cpp
)

set(ENGINE_HEADERS
    src/DrumKitGenerator.h
    src/SynthPresets.h
    src/DiffEngine.h
    src/StudioEngine.h
    src/ApiServer.h
)

# Shared compile definitions for Tracktion Engine + JUCE console apps
set(AMARTRACK_COMPILE_DEFS
    JUCE_USE_CURL=0
    JUCE_WEB_BROWSER=0
    JUCE_MODAL_LOOPS_PERMITTED=1
    JUCE_STRICT_REFCOUNTEDPOINTER=1
    JUCE_DISPLAY_SPLASH_SCREEN=0
    JUCE_REPORT_JUCE_APP_USAGE=0
    JUCE_ALSA=${AMARTRACK_USE_ALSA}
    JUCE_JACK=${AMARTRACK_USE_JACK}
    JUCE_PLUGINHOST_LADSPA=0
    JUCE_PLUGINHOST_VST3=0
    JUCE_PLUGINHOST_AU=0
    TRACKTION_ENABLE_TIMESTRETCH_SOUNDTOUCH=1
    TRACKTION_LOG_DEVICES=0
)

# Main server executable
juce_add_console_app(amartrack-engine
    PRODUCT_NAME "amartrack-engine"
)
juce_generate_juce_header(amartrack-engine)

target_sources(amartrack-engine PRIVATE
    src/main.cpp
    tests/engine_tests.cpp
    ${ENGINE_SOURCES}
    ${ENGINE_HEADERS}
)

target_include_directories(amartrack-engine PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/src"
    "${CMAKE_SOURCE_DIR}/third_party/include"
)

target_compile_features(amartrack-engine PRIVATE cxx_std_20)
target_compile_definitions(amartrack-engine PRIVATE ${AMARTRACK_COMPILE_DEFS})

target_link_libraries(amartrack-engine PRIVATE
    tracktion::tracktion_core
    tracktion::tracktion_engine
    tracktion::tracktion_graph
    juce::juce_audio_devices
    juce::juce_cryptography
    juce::juce_audio_processors
    juce::juce_audio_utils
)

if(UNIX AND NOT APPLE)
    target_link_libraries(amartrack-engine PRIVATE pthread atomic)
endif()

if(CMAKE_CXX_COMPILER_ID MATCHES "GNU")
    target_compile_options(amartrack-engine PRIVATE -Wno-unknown-pragmas -Wno-unused-parameter)
    if(CMAKE_CXX_COMPILER_VERSION VERSION_GREATER_EQUAL 15)
        target_compile_options(amartrack-engine PRIVATE -Wno-template-body)
    endif()
endif()

add_test(NAME amartrack_engine_tests COMMAND amartrack-engine --test)

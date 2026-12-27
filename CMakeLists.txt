cmake_minimum_required(VERSION 3.20)
project(amartrack VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

# Detect Linux ALSA/JACK availability so the engine compiles cleanly everywhere
set(AMARTRACK_USE_ALSA 0)
set(AMARTRACK_USE_JACK 0)
if(UNIX AND NOT APPLE)
    find_package(PkgConfig QUIET)
    if(PkgConfig_FOUND)
        pkg_check_modules(ALSA QUIET alsa)
        if(ALSA_FOUND)
            set(AMARTRACK_USE_ALSA 1)
            message(STATUS "Amartrack: ALSA headers found -> enabling JUCE_ALSA=1")
        else()
            message(STATUS "Amartrack: ALSA dev headers not found -> building with JUCE_ALSA=0 (Tracktion offline/WebAudio render + optional native output)")
        endif()
        pkg_check_modules(JACK QUIET jack)
        if(JACK_FOUND)
            set(AMARTRACK_USE_JACK 1)
            message(STATUS "Amartrack: JACK headers found -> enabling JUCE_JACK=1")
        endif()
    endif()
endif()

# Add JUCE & Tracktion Engine from third_party/tracktion_engine
set(TRACKTION_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party/tracktion_engine")
if(NOT EXISTS "${TRACKTION_DIR}/modules/juce/CMakeLists.txt")
    message(FATAL_ERROR "Tracktion Engine / JUCE not found in third_party/tracktion_engine. Run: bash scripts/fetch_deps.sh")
endif()

add_subdirectory("${TRACKTION_DIR}/modules/juce" "${CMAKE_BINARY_DIR}/cmake_build_juce" EXCLUDE_FROM_ALL)
add_subdirectory("${TRACKTION_DIR}/modules" "${CMAKE_BINARY_DIR}/cmake_build_tracktion" EXCLUDE_FROM_ALL)

enable_testing()
add_subdirectory(engine)

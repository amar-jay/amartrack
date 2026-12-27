#include <JuceHeader.h>
#include "StudioEngine.h"
#include "ApiServer.h"

#include <atomic>
#include <csignal>
#include <iostream>
#include <string>

namespace {
std::atomic<bool> gShouldQuit{false};

void handleSignal(int) {
    gShouldQuit = true;
    if (auto* mm = juce::MessageManager::getInstanceWithoutCreating()) {
        mm->stopDispatchLoop();
    }
}
} // namespace

int runAmartrackEngineTests();

int main(int argc, char* argv[]) {
    std::string host = "127.0.0.1";
    int port = 48080;
    std::string workspacePath = ".amartrack";

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--test") {
            return runAmartrackEngineTests();
        } else if (arg == "--port" && i + 1 < argc) {
            port = std::stoi(argv[++i]);
        } else if (arg == "--host" && i + 1 < argc) {
            host = argv[++i];
        } else if (arg == "--workspace" && i + 1 < argc) {
            workspacePath = argv[++i];
        }
    }

    juce::ScopedJuceInitialiser_GUI juceInit;
    std::signal(SIGINT, handleSignal);
    std::signal(SIGTERM, handleSignal);

    juce::File workspaceDir = juce::File::getCurrentWorkingDirectory().getChildFile(workspacePath);
    amartrack::StudioEngine engine(workspaceDir);

    amartrack::ApiServer server(engine, [](std::function<void()> task) {
        juce::MessageManager::callAsync(std::move(task));
    });

    server.start(host, port);

    auto* mm = juce::MessageManager::getInstance();
    while (!gShouldQuit.load()) {
        mm->runDispatchLoopUntil(50);
    }

    std::cout << "[amartrack-engine] Shutting down cleanly..." << std::endl;
    server.stop();
    return 0;
}

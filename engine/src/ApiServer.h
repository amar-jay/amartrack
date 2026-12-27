#pragma once

#include "StudioEngine.h"
#include <httplib.h>
#include <atomic>
#include <condition_variable>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace amartrack {

class ApiServer {
public:
    using Dispatcher = std::function<void(std::function<void()>)>;

    ApiServer(StudioEngine& engine, Dispatcher dispatchToEngineThread);
    ~ApiServer();

    bool start(const std::string& host, int port);
    void stop();
    void broadcastEvent(const std::string& eventName, const json& payload);

private:
    void registerRoutes();

    template <typename Fn>
    auto runOnEngine(Fn&& fn) -> decltype(fn());

    static void sendJson(httplib::Response& res, const json& body, int status = 200);
    static void sendWavFile(httplib::Response& res, const juce::File& file,
                            const std::string& downloadName = "");
    static json parseBody(const httplib::Request& req);

    StudioEngine& engine_;
    Dispatcher dispatch_;
    std::unique_ptr<httplib::Server> server_;
    std::thread serverThread_;
    std::atomic<bool> running_{false};

    // SSE subscribers
    struct SseClient {
        std::mutex mtx;
        std::condition_variable cv;
        std::vector<std::string> queue;
        bool closed = false;
    };
    std::mutex sseMtx_;
    std::vector<std::shared_ptr<SseClient>> sseClients_;
};

} // namespace amartrack

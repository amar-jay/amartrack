#include "ApiServer.h"

#include <fstream>
#include <future>
#include <iostream>
#include <sstream>

namespace amartrack {

ApiServer::ApiServer(StudioEngine& engine, Dispatcher dispatchToEngineThread)
    : engine_(engine),
      dispatch_(std::move(dispatchToEngineThread)),
      server_(std::make_unique<httplib::Server>()) {
    engine_.setOnChangeCallback([this](const json& sessionState) {
        broadcastEvent("session_updated", sessionState);
    });
    registerRoutes();
}

ApiServer::~ApiServer() {
    stop();
}

template <typename Fn>
auto ApiServer::runOnEngine(Fn&& fn) -> decltype(fn()) {
    using Ret = decltype(fn());
    auto prom = std::make_shared<std::promise<Ret>>();
    auto fut = prom->get_future();
    dispatch_([prom, f = std::forward<Fn>(fn)]() mutable {
        try {
            if constexpr (std::is_void_v<Ret>) {
                f();
                prom->set_value();
            } else {
                prom->set_value(f());
            }
        } catch (...) {
            prom->set_exception(std::current_exception());
        }
    });
    return fut.get();
}

void ApiServer::sendJson(httplib::Response& res, const json& body, int status) {
    res.status = status;
    res.set_header("Access-Control-Allow-Origin", "*");
    res.set_content(body.dump(), "application/json");
}

void ApiServer::sendWavFile(httplib::Response& res, const juce::File& file,
                            const std::string& downloadName) {
    res.set_header("Access-Control-Allow-Origin", "*");
    if (!file.existsAsFile()) {
        sendJson(res, {{"ok", false}, {"error", "Rendered audio file not available"}}, 404);
        return;
    }
    std::ifstream ifs(file.getFullPathName().toStdString(), std::ios::binary);
    if (!ifs) {
        sendJson(res, {{"ok", false}, {"error", "Failed to read WAV file"}}, 500);
        return;
    }
    std::ostringstream ss;
    ss << ifs.rdbuf();
    if (!downloadName.empty()) {
        res.set_header("Content-Disposition", "attachment; filename=\"" + downloadName + "\"");
    }
    res.set_header("Cache-Control", "no-store");
    res.set_content(ss.str(), "audio/wav");
}

json ApiServer::parseBody(const httplib::Request& req) {
    if (req.body.empty()) return json::object();
    try {
        return json::parse(req.body);
    } catch (...) {
        return json::object();
    }
}

void ApiServer::broadcastEvent(const std::string& eventName, const json& payload) {
    std::string frame = "event: " + eventName + "\ndata: " + payload.dump() + "\n\n";
    std::lock_guard<std::mutex> lock(sseMtx_);
    for (auto it = sseClients_.begin(); it != sseClients_.end();) {
        auto client = *it;
        std::lock_guard<std::mutex> clock(client->mtx);
        if (client->closed) {
            it = sseClients_.erase(it);
        } else {
            client->queue.push_back(frame);
            client->cv.notify_one();
            ++it;
        }
    }
}

void ApiServer::registerRoutes() {
    server_->Options(R"(.*)", [](const httplib::Request&, httplib::Response& res) {
        res.set_header("Access-Control-Allow-Origin", "*");
        res.set_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        res.set_header("Access-Control-Allow-Headers", "Content-Type, Authorization");
        res.status = 204;
    });

    server_->Get("/api/health", [this](const httplib::Request&, httplib::Response& res) {
        sendJson(res, {{"ok", true}, {"engine", "Tracktion Engine v3.2.0"}, {"status", "ready"}});
    });

    // SSE live event stream
    server_->Get("/api/events", [this](const httplib::Request&, httplib::Response& res) {
        res.set_header("Access-Control-Allow-Origin", "*");
        res.set_header("Cache-Control", "no-cache");
        res.set_header("Connection", "keep-alive");

        auto client = std::make_shared<SseClient>();
        {
            std::lock_guard<std::mutex> lock(sseMtx_);
            sseClients_.push_back(client);
        }

        res.set_chunked_content_provider(
            "text/event-stream",
            [client](size_t, httplib::DataSink& sink) {
                std::unique_lock<std::mutex> lock(client->mtx);
                client->cv.wait_for(lock, std::chrono::seconds(15), [&] {
                    return !client->queue.empty() || client->closed;
                });
                if (client->closed) return false;
                if (client->queue.empty()) {
                    const std::string ping = ": ping\n\n";
                    return sink.write(ping.data(), ping.size());
                }
                auto items = std::move(client->queue);
                client->queue.clear();
                lock.unlock();
                for (const auto& msg : items) {
                    if (!sink.write(msg.data(), msg.size())) {
                        std::lock_guard<std::mutex> cl(client->mtx);
                        client->closed = true;
                        return false;
                    }
                }
                return true;
            },
            [client](bool) {
                std::lock_guard<std::mutex> lock(client->mtx);
                client->closed = true;
                client->cv.notify_all();
            });
    });

    // Session State & History
    server_->Get("/api/session", [this](const httplib::Request&, httplib::Response& res) {
        auto out = runOnEngine([this] {
            return json{{"ok", true}, {"session", engine_.getSessionState()}, {"history", engine_.getHistory()}};
        });
        sendJson(res, out);
    });

    server_->Get("/api/history", [this](const httplib::Request&, httplib::Response& res) {
        auto out = runOnEngine([this] { return json{{"ok", true}, {"history", engine_.getHistory()}}; });
        sendJson(res, out);
    });

    server_->Post("/api/session/new", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        auto out = runOnEngine([this, b] {
            return engine_.newSession(b.value("name", "Untitled Session"),
                                      b.value("tempo", 92.0),
                                      b.value("keyRoot", 2),
                                      b.value("keyScale", "minor"));
        });
        sendJson(res, out);
    });

    server_->Post("/api/session/template", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        auto out = runOnEngine([this, b] { return engine_.loadTemplate(b.value("template", "lofi_sketch")); });
        sendJson(res, out);
    });

    server_->Post("/api/session/save", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        auto out = runOnEngine([this, b] { return engine_.saveSessionToFile(b.value("filePath", "")); });
        sendJson(res, out);
    });

    server_->Post("/api/session/load", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        auto out = runOnEngine([this, b] { return engine_.loadSessionFromFile(b.value("filePath", "")); });
        sendJson(res, out);
    });

    server_->Get("/api/sessions", [this](const httplib::Request&, httplib::Response& res) {
        auto out = runOnEngine([this] { return engine_.listSavedSessions(); });
        sendJson(res, out);
    });

    // Global Transport / Tempo / Key / Master
    server_->Patch("/api/session", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        std::string actor = b.value("actor", "musician");
        auto out = runOnEngine([this, b, actor] {
            json last = {{"ok", true}, {"session", engine_.getSessionState()}};
            if (b.contains("tempo")) last = engine_.setTempo(b["tempo"].get<double>(), actor);
            if (b.contains("timeSigNumerator") || b.contains("timeSigDenominator")) {
                auto st = engine_.getSessionState();
                last = engine_.setTimeSignature(
                    b.value("timeSigNumerator", st.value("timeSigNumerator", 4)),
                    b.value("timeSigDenominator", st.value("timeSigDenominator", 4)),
                    actor);
            }
            if (b.contains("keyRoot") || b.contains("keyScale")) {
                auto st = engine_.getSessionState();
                last = engine_.setKey(
                    b.value("keyRoot", st.value("keyRoot", 2)),
                    b.value("keyScale", st.value("keyScale", "minor")),
                    actor);
            }
            if (b.contains("loopEnabled") || b.contains("loopStartBeat") || b.contains("loopEndBeat")) {
                auto st = engine_.getSessionState();
                last = engine_.setLoop(
                    b.value("loopEnabled", st.value("loopEnabled", true)),
                    b.value("loopStartBeat", st.value("loopStartBeat", 0.0)),
                    b.value("loopEndBeat", st.value("loopEndBeat", 16.0)));
            }
            if (b.contains("playheadBeat")) {
                engine_.setPlayhead(b["playheadBeat"].get<double>());
                last = {{"ok", true}, {"session", engine_.getSessionState()}};
            }
            if (b.contains("masterVolumeDb") || b.contains("masterPan")) {
                auto st = engine_.getSessionState();
                last = engine_.setMasterMix(
                    b.value("masterVolumeDb", st.value("masterVolumeDb", 0.0)),
                    b.value("masterPan", st.value("masterPan", 0.0)),
                    actor);
            }
            return last;
        });
        sendJson(res, out);
    });

    // Undo / Redo
    server_->Post("/api/undo", [this](const httplib::Request&, httplib::Response& res) {
        sendJson(res, runOnEngine([this] { return engine_.undo(); }));
    });
    server_->Post("/api/redo", [this](const httplib::Request&, httplib::Response& res) {
        sendJson(res, runOnEngine([this] { return engine_.redo(); }));
    });

    // Transactions & Diff Review
    server_->Post("/api/transactions/begin", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        auto out = runOnEngine([this, b] {
            return engine_.beginTransaction(b.value("actor", "agent"),
                                            b.value("title", "Agent Edit"),
                                            b.value("prompt", ""));
        });
        sendJson(res, out);
    });
    server_->Post("/api/transactions/commit", [this](const httplib::Request&, httplib::Response& res) {
        sendJson(res, runOnEngine([this] { return engine_.commitTransaction(); }));
    });
    server_->Post("/api/transactions/abort", [this](const httplib::Request&, httplib::Response& res) {
        sendJson(res, runOnEngine([this] { return engine_.abortTransaction(); }));
    });
    server_->Post(R"(/api/transactions/([^/]+)/accept)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string txId = req.matches[1];
        sendJson(res, runOnEngine([this, txId] { return engine_.acceptTransaction(txId); }));
    });
    server_->Post(R"(/api/transactions/([^/]+)/revert)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string txId = req.matches[1];
        sendJson(res, runOnEngine([this, txId] { return engine_.revertTransaction(txId); }));
    });

    // Tracks
    server_->Post("/api/tracks", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        auto out = runOnEngine([this, b] {
            return engine_.addTrack(b.value("name", ""),
                                    b.value("type", "midi"),
                                    b.value("instrumentPreset", ""),
                                    b.value("color", ""),
                                    b.value("actor", "musician"));
        });
        sendJson(res, out);
    });
    server_->Patch(R"(/api/tracks/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        auto out = runOnEngine([this, tid, b] {
            return engine_.updateTrack(tid, b, b.value("actor", "musician"));
        });
        sendJson(res, out);
    });
    server_->Delete(R"(/api/tracks/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        std::string actor = req.has_param("actor") ? req.get_param_value("actor") : "musician";
        sendJson(res, runOnEngine([this, tid, actor] { return engine_.deleteTrack(tid, actor); }));
    });

    // Clips
    server_->Post(R"(/api/tracks/([^/]+)/clips/midi)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        auto out = runOnEngine([this, tid, b] {
            return engine_.addMidiClip(tid,
                                       b.value("name", "MIDI Clip"),
                                       b.value("startBeat", 0.0),
                                       b.value("lengthBeats", 8.0),
                                       b.contains("notes") ? b["notes"] : json::array(),
                                       b.value("actor", "musician"));
        });
        sendJson(res, out);
    });

    server_->Post(R"(/api/tracks/([^/]+)/clips/audio)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        auto out = runOnEngine([this, tid, b] {
            if (b.contains("generateStyle") && b["generateStyle"].is_string()) {
                return engine_.generateAudioClip(tid,
                                                 b["generateStyle"].get<std::string>(),
                                                 b.value("startBeat", 0.0),
                                                 b.value("bars", 4),
                                                 b.value("actor", "musician"));
            }
            return engine_.addAudioClip(tid,
                                        b.value("name", "Audio Clip"),
                                        b.value("sourceFile", ""),
                                        b.value("startBeat", 0.0),
                                        b.value("lengthBeats", -1.0),
                                        b.value("actor", "musician"));
        });
        sendJson(res, out);
    });

    server_->Patch(R"(/api/clips/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, b] {
            return engine_.updateClip(cid, b, b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/split)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, b] {
            return engine_.splitClip(cid, b.value("splitBeat", 0.0), b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/duplicate)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, b] {
            return engine_.duplicateClip(cid, b.value("targetStartBeat", -1.0), b.value("actor", "musician"));
        }));
    });
    server_->Delete(R"(/api/clips/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        std::string actor = req.has_param("actor") ? req.get_param_value("actor") : "musician";
        sendJson(res, runOnEngine([this, cid, actor] { return engine_.deleteClip(cid, actor); }));
    });

    // MIDI Notes & Transforms
    server_->Post(R"(/api/clips/([^/]+)/notes)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, b] {
            return engine_.addNotes(cid, b.contains("notes") ? b["notes"] : json::array(),
                                    b.value("actor", "musician"));
        }));
    });
    server_->Put(R"(/api/clips/([^/]+)/notes)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, b] {
            return engine_.replaceClipNotes(cid, b.contains("notes") ? b["notes"] : json::array(),
                                            b.value("actor", "musician"));
        }));
    });
    server_->Patch(R"(/api/clips/([^/]+)/notes/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        std::string nid = req.matches[2];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, nid, b] {
            return engine_.updateNote(cid, nid, b, b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/notes/delete)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        std::vector<std::string> ids;
        if (b.contains("noteIds") && b["noteIds"].is_array()) {
            for (const auto& id : b["noteIds"]) ids.push_back(id.get<std::string>());
        }
        sendJson(res, runOnEngine([this, cid, ids, b] {
            return engine_.deleteNotes(cid, ids, b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/quantize)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, b] {
            return engine_.quantizeClip(cid, b.value("gridBeats", 0.25), b.value("strength", 1.0),
                                        b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/humanize)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, b] {
            return engine_.humanizeClip(cid, b.value("timingBeats", 0.03), b.value("velocityRange", 12),
                                        b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/transpose)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, cid, b] {
            return engine_.transposeClip(cid, b.value("semitones", 0), b.value("actor", "musician"));
        }));
    });

    // Plugins
    server_->Post(R"(/api/tracks/([^/]+)/plugins)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, tid, b] {
            return engine_.addPlugin(tid, b.value("type", "reverb"), b.value("actor", "musician"));
        }));
    });
    server_->Patch(R"(/api/tracks/([^/]+)/plugins/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        std::string pid = req.matches[2];
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, tid, pid, b] {
            return engine_.updatePlugin(tid, pid, b, b.value("actor", "musician"));
        }));
    });
    server_->Delete(R"(/api/tracks/([^/]+)/plugins/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        std::string pid = req.matches[2];
        std::string actor = req.has_param("actor") ? req.get_param_value("actor") : "musician";
        sendJson(res, runOnEngine([this, tid, pid, actor] { return engine_.removePlugin(tid, pid, actor); }));
    });

    // Markers
    server_->Post("/api/markers", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        sendJson(res, runOnEngine([this, b] {
            return engine_.addMarker(b.value("name", "Section"), b.value("beat", 0.0),
                                     b.value("color", "#f59e0b"), b.value("actor", "musician"));
        }));
    });
    server_->Delete(R"(/api/markers/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string mid = req.matches[1];
        std::string actor = req.has_param("actor") ? req.get_param_value("actor") : "musician";
        sendJson(res, runOnEngine([this, mid, actor] { return engine_.deleteMarker(mid, actor); }));
    });

    // Audio Rendering, A/B Audition, Note Preview & Master WAV Export
    server_->Get("/api/audio/mix", [this](const httplib::Request& req, httplib::Response& res) {
        double startBeat = req.has_param("startBeat") ? std::stod(req.get_param_value("startBeat")) : 0.0;
        double endBeat = req.has_param("endBeat") ? std::stod(req.get_param_value("endBeat")) : -1.0;
        std::vector<std::string> trackIds;
        if (req.has_param("trackId")) {
            trackIds.push_back(req.get_param_value("trackId"));
        }
        auto wav = runOnEngine([this, startBeat, endBeat, trackIds] {
            return engine_.renderCurrentMix(startBeat, endBeat, trackIds);
        });
        sendWavFile(res, wav);
    });

    server_->Get(R"(/api/audio/transactions/([^/]+)/(before|after))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string txId = req.matches[1];
        bool isBefore = (req.matches[2] == "before");
        auto wav = runOnEngine([this, txId, isBefore] {
            return engine_.getTransactionAudio(txId, isBefore);
        });
        sendWavFile(res, wav);
    });

    server_->Get("/api/audio/preview-note", [this](const httplib::Request& req, httplib::Response& res) {
        std::string trackId = req.has_param("trackId") ? req.get_param_value("trackId") : "";
        int pitch = req.has_param("pitch") ? std::stoi(req.get_param_value("pitch")) : 60;
        int vel = req.has_param("velocity") ? std::stoi(req.get_param_value("velocity")) : 100;
        auto wav = runOnEngine([this, trackId, pitch, vel] {
            return engine_.renderPreviewNote(trackId, pitch, vel);
        });
        sendWavFile(res, wav);
    });

    server_->Get("/api/audio/export", [this](const httplib::Request& req, httplib::Response& res) {
        std::string fname = req.has_param("name") ? req.get_param_value("name") : "";
        auto wav = runOnEngine([this, fname] { return engine_.exportMasterWav(fname); });
        sendWavFile(res, wav, wav.getFileName().toStdString());
    });
}

bool ApiServer::start(const std::string& host, int port) {
    if (running_.exchange(true)) return true;
    serverThread_ = std::thread([this, host, port] {
        std::cout << "[amartrack-engine] Tracktion Engine API listening on http://"
                  << host << ":" << port << std::endl;
        server_->listen(host, port);
        running_ = false;
    });
    return true;
}

void ApiServer::stop() {
    if (!running_.exchange(false)) return;
    {
        std::lock_guard<std::mutex> lock(sseMtx_);
        for (auto& c : sseClients_) {
            std::lock_guard<std::mutex> cl(c->mtx);
            c->closed = true;
            c->cv.notify_all();
        }
        sseClients_.clear();
    }
    if (server_) server_->stop();
    if (serverThread_.joinable()) serverThread_.join();
}

} // namespace amartrack

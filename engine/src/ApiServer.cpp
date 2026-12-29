#include "ApiServer.h"
#include "Schema.h"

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
        throw InvalidRequest("Request body is not valid JSON");
    }
}

void ApiServer::sendResult(httplib::Response& res, const json& body) {
    int status = 200;
    auto code = body.is_object() ? body.value("code", std::string()) : std::string();
    if (code == "transaction_locked" || code == "revision_conflict" || code == "unsaved_changes" || code == "revert_conflict"
        || code == "transaction_active") status = 409;
    else if (code == "render_failed" || code == "backup_failed") status = 500;
    else if (code == "invalid_json" || code == "invalid_argument") status = 400;
    sendJson(res, body, status);
}

json ApiServer::writeGuard(const httplib::Request& req, const json& body) {
    json guard = json::object();
    if (req.has_header("X-Amartrack-Transaction")) guard["transactionToken"] = req.get_header_value("X-Amartrack-Transaction");
    else if (req.has_param("transactionToken")) guard["transactionToken"] = req.get_param_value("transactionToken");
    else if (body.is_object() && body.contains("transactionToken")) guard["transactionToken"] = body["transactionToken"];

    std::string expected;
    if (req.has_header("X-Amartrack-Expected-Revision")) expected = req.get_header_value("X-Amartrack-Expected-Revision");
    else if (req.has_param("expectedRevision")) expected = req.get_param_value("expectedRevision");
    if (!expected.empty()) {
        try { guard["expectedRevision"] = std::stoi(expected); } catch (...) { guard["expectedRevision"] = expected; }
    } else if (body.is_object() && body.contains("expectedRevision")) {
        guard["expectedRevision"] = body["expectedRevision"];
    }
    if (req.has_header("X-Amartrack-Dry-Run") || req.get_param_value("dryRun") == "true"
        || (body.is_object() && body.value("dryRun", false))) guard["dryRun"] = true;
    return guard;
}

template <typename Fn>
json ApiServer::guardedWrite(const json& guard, Fn&& fn) {
    return runOnEngine([this, guard, f = std::forward<Fn>(fn)]() mutable -> json {
        if (auto denied = engine_.checkWrite(guard); !denied.is_null()) return denied;
        if (guard.value("dryRun", false)) return engine_.dryRun([&f] { return json(f()); });
        return f();
    });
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
    // Every failure is JSON: invalid input is a 400 with code invalid_argument.
    server_->set_exception_handler([](const httplib::Request&, httplib::Response& res, std::exception_ptr ep) {
        try {
            std::rethrow_exception(ep);
        } catch (const InvalidRequest& e) {
            sendJson(res, {{"ok", false}, {"code", "invalid_argument"}, {"error", e.what()}}, 400);
        } catch (const nlohmann::json::exception& e) {
            sendJson(res, {{"ok", false}, {"code", "invalid_argument"}, {"error", std::string("Invalid field value: ") + e.what()}}, 400);
        } catch (const std::exception& e) {
            sendJson(res, {{"ok", false}, {"code", "internal_error"}, {"error", e.what()}}, 500);
        } catch (...) {
            sendJson(res, {{"ok", false}, {"code", "internal_error"}, {"error", "Unknown engine error"}}, 500);
        }
    });

    // Opt-in compact responses (?compact=1 or X-Amartrack-Compact: 1): drop the full
    // session and history from JSON results and report the revision instead.
    server_->set_post_routing_handler([](const httplib::Request& req, httplib::Response& res) {
        auto flag = req.has_param("compact") ? req.get_param_value("compact") : req.get_header_value("X-Amartrack-Compact");
        if (flag != "1" && flag != "true") return;
        if (res.get_header_value("Content-Type").rfind("application/json", 0) != 0) return;
        auto body = json::parse(res.body, nullptr, false);
        if (!body.is_object() || !body.contains("session") || req.path == "/api/session") return;
        if (body["session"].is_object()) body["revision"] = body["session"].value("revision", 0);
        body.erase("session");
        body.erase("history");
        res.set_content(body.dump(), "application/json");
        // httplib has already set Content-Length for the original body; replace it.
        res.headers.erase("Content-Length");
        res.set_header("Content-Length", std::to_string(res.body.size()));
    });

    server_->Get("/api/schema", [](const httplib::Request&, httplib::Response& res) {
        sendJson(res, {{"ok", true}, {"schemas", schemasJson()}});
    });

    server_->Options(R"(.*)", [](const httplib::Request&, httplib::Response& res) {
        res.set_header("Access-Control-Allow-Origin", "*");
        res.set_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        res.set_header("Access-Control-Allow-Headers", "Content-Type, Authorization");
        res.status = 204;
    });

    server_->Get("/api/health", [this](const httplib::Request&, httplib::Response& res) {
        auto status = runOnEngine([this] { return engine_.statusJson(); });
        sendJson(res, {{"ok", true}, {"engine", "Tracktion Engine v3.2.0"}, {"status", "ready"}, {"session", status}});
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
            return json{{"ok", true}, {"session", engine_.getSessionState()}, {"history", engine_.getHistory()},
                        {"status", engine_.statusJson()}};
        });
        sendJson(res, out);
    });

    server_->Get("/api/history", [this](const httplib::Request&, httplib::Response& res) {
        auto out = runOnEngine([this] { return json{{"ok", true}, {"history", engine_.getHistory()}}; });
        sendJson(res, out);
    });

    // Session replacement. Refused while a transaction is active or when the open
    // session has unsaved changes, unless the request carries "force": true. A forced
    // replacement of unsaved work first writes a recovery copy (returned as backupPath).
    auto replaceSession = [this](const httplib::Request& req, httplib::Response& res,
                                 std::function<json()> replace) {
        auto b = parseBody(req);
        auto guard = writeGuard(req, b);
        bool force = b.value("force", false) || req.get_param_value("force") == "true";
        auto out = runOnEngine([this, guard, force, replace]() -> json {
            if (auto denied = engine_.checkWrite(guard); !denied.is_null()) return denied;
            std::string backupPath;
            if (auto refused = engine_.guardReplace(force, backupPath); !refused.is_null()) return refused;
            auto result = replace();
            if (!backupPath.empty()) result["backupPath"] = backupPath;
            return result;
        });
        sendResult(res, out);
    };

    server_->Post("/api/session/new", [this, replaceSession](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("newSession", b);
        replaceSession(req, res, [this, b] {
            return engine_.newSession(b.value("name", "Untitled Session"),
                                      b.value("tempo", 92.0),
                                      b.value("keyRoot", 2),
                                      b.value("keyScale", "minor"));
        });
    });

    server_->Post("/api/session/template", [this, replaceSession](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("loadTemplate", b);
        replaceSession(req, res, [this, b] { return engine_.loadTemplate(b.value("template", "lofi_sketch")); });
    });

    server_->Post("/api/session/save", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("saveSession", b);
        auto out = runOnEngine([this, b] { return engine_.saveSessionToFile(b.value("filePath", "")); });
        sendResult(res, out);
    });

    server_->Post("/api/session/load", [this, replaceSession](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("loadSession", b);
        auto filePath = b.value("filePath", "");
        if (!juce::File(filePath).existsAsFile()) {
            // Check before guarding so a typo never triggers a forced replacement path.
            sendJson(res, {{"ok", false}, {"code", "not_found"}, {"error", "File not found: " + filePath}}, 404);
            return;
        }
        replaceSession(req, res, [this, filePath] { return engine_.loadSessionFromFile(filePath); });
    });

    server_->Get("/api/sessions", [this](const httplib::Request&, httplib::Response& res) {
        auto out = runOnEngine([this] { return engine_.listSavedSessions(); });
        sendJson(res, out);
    });

    // Session status: revision, unsaved changes, active transaction lock. Cheap.
    server_->Get("/api/session/status", [this](const httplib::Request&, httplib::Response& res) {
        sendJson(res, runOnEngine([this] { return json{{"ok", true}, {"status", engine_.statusJson()}}; }));
    });

    // Global Transport / Tempo / Key / Master
    server_->Patch("/api/session", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("updateSession", b);
        std::string actor = b.value("actor", "musician");
        // Playhead and loop changes are transport state, not edits: they are never locked.
        bool transportOnly = true;
        for (const auto& [key, _] : b.items()) {
            if (key != "playheadBeat" && key != "loopEnabled" && key != "loopStartBeat" && key != "loopEndBeat"
                && key != "actor" && key != "transactionToken" && key != "expectedRevision") {
                transportOnly = false;
            }
        }
        auto guard = transportOnly ? json::object() : writeGuard(req, b);
        auto out = guardedWrite(guard, [this, b, actor] {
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
        sendResult(res, out);
    });

    // Undo / Redo
    server_->Post("/api/undo", [this](const httplib::Request& req, httplib::Response& res) {
        sendResult(res, guardedWrite(writeGuard(req, parseBody(req)), [this] { return engine_.undo(); }));
    });
    server_->Post("/api/redo", [this](const httplib::Request& req, httplib::Response& res) {
        sendResult(res, guardedWrite(writeGuard(req, parseBody(req)), [this] { return engine_.redo(); }));
    });

    // Transactions & Diff Review
    server_->Post("/api/transactions/begin", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("beginTransaction", b);
        auto guard = writeGuard(req, b);
        guard.erase("transactionToken");  // a new transaction cannot present a token
        auto out = guardedWrite(guard, [this, b] {
            return engine_.beginTransaction(b.value("actor", "agent"),
                                            b.value("title", "Agent Edit"),
                                            b.value("prompt", ""));
        });
        sendResult(res, out);
    });
    server_->Post("/api/transactions/commit", [this](const httplib::Request& req, httplib::Response& res) {
        auto guard = writeGuard(req, parseBody(req));
        sendResult(res, runOnEngine([this, guard]() -> json {
            json error;
            if (!engine_.checkTransactionOwner(guard, false, error)) return error;
            return engine_.commitTransaction();
        }));
    });
    server_->Post("/api/transactions/abort", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        auto guard = writeGuard(req, b);
        bool force = b.value("force", false);
        sendResult(res, runOnEngine([this, guard, force]() -> json {
            json error;
            if (!engine_.checkTransactionOwner(guard, force, error)) return error;
            return engine_.abortTransaction();
        }));
    });
    server_->Post(R"(/api/transactions/([^/]+)/accept)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string txId = req.matches[1];
        sendResult(res, runOnEngine([this, txId] { return engine_.acceptTransaction(txId); }));
    });
    server_->Post(R"(/api/transactions/([^/]+)/revert)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string txId = req.matches[1];
        auto b = parseBody(req);
        validateRequest("revertTransaction", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, txId, b] {
            return engine_.revertTransaction(txId, b.value("actor", "musician"));
        }));
    });

    // Tracks
    server_->Post("/api/tracks", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("addTrack", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, b] {
            return engine_.addTrack(b.value("name", ""),
                                    b.value("type", "midi"),
                                    b.value("instrumentPreset", ""),
                                    b.value("color", ""),
                                    b.value("actor", "musician"));
        }));
    });
    server_->Patch(R"(/api/tracks/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("updateTrack", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, tid, b] {
            return engine_.updateTrack(tid, b, b.value("actor", "musician"));
        }));
    });
    server_->Delete(R"(/api/tracks/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        std::string actor = req.has_param("actor") ? req.get_param_value("actor") : "musician";
        sendResult(res, guardedWrite(writeGuard(req, json::object()), [this, tid, actor] { return engine_.deleteTrack(tid, actor); }));
    });

    // Clips
    server_->Post(R"(/api/tracks/([^/]+)/clips/midi)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("addMidiClip", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, tid, b] {
            return engine_.addMidiClip(tid,
                                       b.value("name", "MIDI Clip"),
                                       b.value("startBeat", 0.0),
                                       b.value("lengthBeats", 8.0),
                                       b.contains("notes") ? b["notes"] : json::array(),
                                       b.value("actor", "musician"));
        }));
    });

    server_->Post(R"(/api/tracks/([^/]+)/clips/audio)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("addAudioClip", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, tid, b] {
            if (b.contains("generateStyle") && b["generateStyle"].is_string()) {
                return engine_.generateAudioClip(tid,
                                                 b["generateStyle"].get<std::string>(),
                                                 b.value("startBeat", 0.0),
                                                 b.value("bars", 4),
                                                 b.value("actor", "musician"));
            }
            json region = json::object();
            for (const char* key : {"offsetSeconds", "sourceStartSeconds", "sourceEndSeconds", "gainDb", "fadeInBeats",
                                    "fadeOutBeats", "pitchSemitones", "speedRatio", "reverse", "muted", "tune"}) {
                if (b.contains(key)) region[key] = b[key];
            }
            return engine_.addAudioClip(tid,
                                        b.value("name", "Audio Clip"),
                                        b.value("sourceFile", ""),
                                        b.value("startBeat", 0.0),
                                        b.value("lengthBeats", -1.0),
                                        b.value("actor", "musician"),
                                        region);
        }));
    });

    server_->Patch(R"(/api/clips/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("updateClip", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, b] {
            return engine_.updateClip(cid, b, b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/split)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("splitClip", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, b] {
            return engine_.splitClip(cid, b.value("splitBeat", 0.0), b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/duplicate)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("duplicateClip", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, b] {
            return engine_.duplicateClip(cid, b.value("targetStartBeat", -1.0), b.value("actor", "musician"));
        }));
    });
    server_->Delete(R"(/api/clips/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        std::string actor = req.has_param("actor") ? req.get_param_value("actor") : "musician";
        sendResult(res, guardedWrite(writeGuard(req, json::object()), [this, cid, actor] { return engine_.deleteClip(cid, actor); }));
    });

    // MIDI Notes & Transforms
    server_->Post(R"(/api/clips/([^/]+)/notes)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("addNotes", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, b] {
            return engine_.addNotes(cid, b.contains("notes") ? b["notes"] : json::array(),
                                    b.value("actor", "musician"));
        }));
    });
    server_->Put(R"(/api/clips/([^/]+)/notes)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("replaceClipNotes", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, b] {
            return engine_.replaceClipNotes(cid, b.contains("notes") ? b["notes"] : json::array(),
                                            b.value("actor", "musician"));
        }));
    });
    server_->Patch(R"(/api/clips/([^/]+)/notes/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        std::string nid = req.matches[2];
        auto b = parseBody(req);
        validateRequest("updateNote", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, nid, b] {
            return engine_.updateNote(cid, nid, b, b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/notes/delete)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("deleteNotes", b);
        std::vector<std::string> ids;
        if (b.contains("noteIds") && b["noteIds"].is_array()) {
            for (const auto& id : b["noteIds"]) ids.push_back(id.get<std::string>());
        }
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, ids, b] {
            return engine_.deleteNotes(cid, ids, b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/quantize)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("quantizeClip", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, b] {
            return engine_.quantizeClip(cid, b.value("gridBeats", 0.25), b.value("strength", 1.0),
                                        b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/humanize)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("humanizeClip", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, b] {
            return engine_.humanizeClip(cid, b.value("timingBeats", 0.03), b.value("velocityRange", 12),
                                        b.value("actor", "musician"));
        }));
    });
    server_->Post(R"(/api/clips/([^/]+)/transpose)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string cid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("transposeClip", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, cid, b] {
            return engine_.transposeClip(cid, b.value("semitones", 0), b.value("actor", "musician"));
        }));
    });

    // Plugins
    server_->Post(R"(/api/tracks/([^/]+)/plugins)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("addPlugin", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, tid, b] {
            return engine_.addPlugin(tid, b.value("type", "reverb"), b.value("actor", "musician"));
        }));
    });
    server_->Patch(R"(/api/tracks/([^/]+)/plugins/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        std::string pid = req.matches[2];
        auto b = parseBody(req);
        validateRequest("updatePlugin", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, tid, pid, b] {
            return engine_.updatePlugin(tid, pid, b, b.value("actor", "musician"));
        }));
    });
    server_->Delete(R"(/api/tracks/([^/]+)/plugins/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        std::string pid = req.matches[2];
        std::string actor = req.has_param("actor") ? req.get_param_value("actor") : "musician";
        sendResult(res, guardedWrite(writeGuard(req, json::object()), [this, tid, pid, actor] { return engine_.removePlugin(tid, pid, actor); }));
    });

    // Markers
    server_->Post("/api/markers", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("addMarker", b);
        sendResult(res, guardedWrite(writeGuard(req, b), [this, b] {
            return engine_.addMarker(b.value("name", "Section"), b.value("beat", 0.0),
                                     b.value("color", "#f59e0b"), b.value("actor", "musician"));
        }));
    });
    server_->Delete(R"(/api/markers/([^/]+))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string mid = req.matches[1];
        std::string actor = req.has_param("actor") ? req.get_param_value("actor") : "musician";
        sendResult(res, guardedWrite(writeGuard(req, json::object()), [this, mid, actor] { return engine_.deleteMarker(mid, actor); }));
    });

    // Audio Rendering, A/B Audition, Note Preview & Master WAV Export
    // Pitch and sibilance analysis (read-only)
    server_->Get("/api/analysis/pitch", [this](const httplib::Request& req, httplib::Response& res) {
        auto num = [&](const char* key, double fallback) {
            if (!req.has_param(key)) return fallback;
            try { return std::stod(req.get_param_value(key)); } catch (...) { throw InvalidRequest(std::string(key) + " must be a number"); }
        };
        std::string trackId = req.get_param_value("trackId"), clipId = req.get_param_value("clipId");
        double startBeat = num("startBeat", 0.0), endBeat = num("endBeat", -1.0);
        sendResult(res, runOnEngine([this, trackId, clipId, startBeat, endBeat] {
            return engine_.analyzeAudio(trackId, clipId, startBeat, endBeat);
        }));
    });

    // Sends to bus tracks
    server_->Post(R"(/api/tracks/([^/]+)/sends)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("addSend", b);
        if (!b.contains("busTrackId")) throw InvalidRequest("addSend requires busTrackId");
        sendResult(res, guardedWrite(writeGuard(req, b), [this, tid, b] {
            return engine_.addSend(tid, b.value("busTrackId", ""), b.value("levelDb", -12.0), b.value("preFader", false),
                                   b.value("actor", "musician"));
        }));
    });

    // Automation
    server_->Get(R"(/api/tracks/([^/]+)/automation)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        sendResult(res, runOnEngine([this, tid] { return engine_.getAutomation(tid); }));
    });
    server_->Put(R"(/api/tracks/([^/]+)/automation)", [this](const httplib::Request& req, httplib::Response& res) {
        std::string tid = req.matches[1];
        auto b = parseBody(req);
        validateRequest("setAutomation", b);
        if (!b.contains("target")) throw InvalidRequest("setAutomation requires target");
        sendResult(res, guardedWrite(writeGuard(req, b), [this, tid, b] {
            return engine_.setAutomation(tid, b.value("target", ""), b.value("points", json::array()), b.value("actor", "musician"));
        }));
    });

    // Bounce a range to a new audio asset (optionally placed on a track)
    server_->Post("/api/audio/bounce", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("bounce", b);
        std::vector<std::string> trackIds;
        for (const auto& id : b.value("trackIds", json::array())) trackIds.push_back(id.get<std::string>());
        sendResult(res, guardedWrite(writeGuard(req, b), [this, b, trackIds] {
            return engine_.bounce(b.value("startBeat", 0.0), b.value("endBeat", -1.0), trackIds, b.value("name", ""),
                                  b.value("targetTrackId", ""), b.value("placeAtBeat", -1.0), b.value("actor", "musician"));
        }));
    });

    // Collect the session and its media into a portable bundle
    server_->Post("/api/session/collect", [this](const httplib::Request& req, httplib::Response& res) {
        auto b = parseBody(req);
        validateRequest("collectProject", b);
        sendResult(res, runOnEngine([this, b] { return engine_.collectProject(b.value("directory", ""), b.value("zip", false)); }));
    });

    // Ranged / per-track render. trackId may repeat or be comma-separated.
    // Failures return JSON errors (never a silent WAV).
    server_->Get("/api/audio/mix", [this](const httplib::Request& req, httplib::Response& res) {
        double startBeat = 0.0, endBeat = -1.0;
        try {
            if (req.has_param("startBeat")) startBeat = std::stod(req.get_param_value("startBeat"));
            if (req.has_param("endBeat")) endBeat = std::stod(req.get_param_value("endBeat"));
        } catch (...) {
            sendJson(res, {{"ok", false}, {"code", "invalid_argument"}, {"error", "startBeat and endBeat must be numbers"}}, 400);
            return;
        }
        std::vector<std::string> trackIds;
        for (size_t i = 0; i < req.get_param_value_count("trackId"); ++i) {
            std::stringstream parts(req.get_param_value("trackId", i));
            std::string id;
            while (std::getline(parts, id, ',')) if (!id.empty()) trackIds.push_back(id);
        }
        juce::File wav;
        auto out = runOnEngine([this, startBeat, endBeat, trackIds, &wav] {
            return engine_.renderRange(startBeat, endBeat, trackIds, wav);
        });
        if (!out.value("ok", false)) {
            sendResult(res, out);
            return;
        }
        sendWavFile(res, wav);
        if (out.value("temporary", false)) wav.deleteFile();
    });

    server_->Get(R"(/api/audio/transactions/([^/]+)/(before|after))", [this](const httplib::Request& req, httplib::Response& res) {
        std::string txId = req.matches[1];
        bool isBefore = (req.matches[2] == "before");
        std::string scope = req.has_param("scope") ? req.get_param_value("scope") : "song";
        if (scope != "song" && scope != "passage") {
            sendJson(res, {{"ok", false}, {"code", "invalid_argument"}, {"error", "scope must be song or passage"}}, 400);
            return;
        }
        std::string error;
        auto wav = runOnEngine([this, txId, isBefore, scope, &error] {
            return engine_.getTransactionAudio(txId, isBefore, error, scope);
        });
        if (!error.empty()) {
            sendJson(res, {{"ok", false}, {"code", "render_failed"}, {"error", error}},
                     (error.rfind("Transaction not found", 0) == 0 || error.find("no audition passage") != std::string::npos) ? 404 : 500);
            return;
        }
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

#pragma once

#include <json.hpp>
#include <optional>
#include <string>
#include <vector>

namespace amartrack {

using json = nlohmann::json;

struct StoredTransaction {
    std::string id;
    int revisionBefore = 0;
    int revisionAfter = 0;
    std::string actor;      // "musician" | "agent"
    std::string title;
    std::string prompt;
    std::string summary;
    std::string timestamp;
    std::string status;     // "pending_review" | "accepted" | "reverted"
    json diff;
    std::string beforeEditXml;
    std::string afterEditXml;
    json beforeMeta;
    json afterMeta;
    std::string beforeAudioPath;
    std::string afterAudioPath;
    // Passage-scoped A/B (grouped transactions). Null for single edits.
    json audition = nullptr;
    std::string beforePassagePath;
    std::string afterPassagePath;
};

struct ActiveTransaction {
    std::string id;
    int revisionBefore = 0;
    std::string actor;
    std::string title;
    std::string prompt;
    json beforeSnapshot;
    std::string beforeEditXml;
    json beforeMeta;
    std::string beforeAudioPath;
};

class DiffEngine {
public:
    /**
     * Computes a structured semantic diff between two serialized SessionState JSON objects.
     */
    static json computeDiff(const json& beforeState, const json& afterState);

    /**
     * Converts a StoredTransaction into its public JSON representation (omitting heavy XML).
     */
    static json toPublicJson(const StoredTransaction& tx);

    bool hasActiveTransaction() const { return active_.has_value(); }
    const std::optional<ActiveTransaction>& activeTransaction() const { return active_; }

    std::string beginTransaction(const std::string& actor,
                                 const std::string& title,
                                 const std::string& prompt,
                                 int revisionBefore,
                                 const json& beforeSnapshot,
                                 const std::string& beforeEditXml,
                                 const json& beforeMeta,
                                 const std::string& beforeAudioPath);

    std::optional<StoredTransaction> commitTransaction(int revisionAfter,
                                                       const json& afterSnapshot,
                                                       const std::string& afterEditXml,
                                                       const json& afterMeta,
                                                       const std::string& afterAudioPath);

    void abortTransaction() { active_.reset(); }

    /**
     * Records a single-step (non-grouped) transaction directly (e.g., musician UI edit).
     */
    StoredTransaction recordImmediate(const std::string& actor,
                                      const std::string& title,
                                      int revisionBefore,
                                      int revisionAfter,
                                      const json& beforeSnapshot,
                                      const json& afterSnapshot,
                                      const std::string& beforeEditXml,
                                      const std::string& afterEditXml,
                                      const json& beforeMeta,
                                      const json& afterMeta,
                                      const std::string& beforeAudioPath = "",
                                      const std::string& afterAudioPath = "");

    bool acceptTransaction(const std::string& txId);
    bool markReverted(const std::string& txId);
    void setAfterAudioPath(const std::string& txId, const std::string& path);
    void setBeforeAudioPath(const std::string& txId, const std::string& path);

    const StoredTransaction* findTransaction(const std::string& txId) const;
    StoredTransaction* findTransactionMutable(const std::string& txId);

    const std::vector<StoredTransaction>& history() const { return history_; }
    json historyJson() const;

    void clear();

private:
    static std::string nowIso8601();
    std::string nextId();

    int counter_ = 0;
    std::optional<ActiveTransaction> active_;
    std::vector<StoredTransaction> history_;
};

} // namespace amartrack

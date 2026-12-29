// Selective revert: undo one transaction's own changes while keeping later work.
//
// Works on the Tracktion edit state. Entities are nodes carrying an amarId (tracks,
// clips, notes, plugins) plus the session root. An entity's "own content" is its
// properties and its unidentified descendants (e.g. a clip's LOOPINFO, a track's
// volume plugin and automation), excluding identified descendants, which are
// entities of their own. For every entity the transaction changed, the three states
// before (B), after (A) and current (C) are compared:
//   - C equals A  -> restore B (recreate, delete or reset own content)
//   - otherwise   -> conflict; the whole revert is refused and nothing changes.

#include "StudioEngine.h"

#include <functional>
#include <map>
#include <set>

namespace amartrack {

namespace {

const juce::Identifier kId("amarId");
// Transport/view state is not part of the music and is never compared or restored.
const std::set<juce::String> kIgnoredTypes = {"TRANSPORT", "VIEWSTATE", "MARKERTRACK_VIEWSTATE"};
const std::set<juce::String> kIgnoredRootProps = {"amartrackMeta", "amartrackAutosave", "lastSignificantChange",
                                                  "appVersion", "modifiedBy", "creationTime"};

struct Entity {
    juce::ValueTree node;
    std::string parentId;  // nearest identified ancestor ("session" for root children)
    std::vector<std::pair<juce::String, int>> path;  // unidentified steps from parent to this node
    int indexInParent = 0;
    int depth = 0;
};

using Index = std::map<std::string, Entity>;

bool isIdentified(const juce::ValueTree& t) { return t.hasProperty(kId); }

void indexTree(const juce::ValueTree& node, const std::string& parentId,
               std::vector<std::pair<juce::String, int>> path, int depth, Index& out) {
    std::map<juce::String, int> seen;
    for (int i = 0; i < node.getNumChildren(); ++i) {
        auto child = node.getChild(i);
        if (kIgnoredTypes.count(child.getType().toString())) continue;
        if (isIdentified(child)) {
            auto id = child[kId].toString().toStdString();
            out[id] = {child, parentId, path, i, depth + 1};
            indexTree(child, id, {}, depth + 1, out);
        } else {
            auto type = child.getType().toString();
            auto step = path;
            step.emplace_back(type, seen[type]++);
            indexTree(child, parentId, step, depth, out);
        }
    }
}

Index buildIndex(const juce::ValueTree& root) {
    Index index;
    index["session"] = {root, "", {}, 0, 0};
    indexTree(root, "session", {}, 0, index);
    return index;
}

// Own content of an entity as a canonical string.
void ownKey(const juce::ValueTree& node, bool isRoot, juce::String& out) {
    out << "<" << node.getType().toString();
    std::vector<juce::String> props;
    for (int i = 0; i < node.getNumProperties(); ++i) {
        auto name = node.getPropertyName(i).toString();
        if (isRoot && kIgnoredRootProps.count(name)) continue;
        props.push_back(name + "=" + node.getProperty(node.getPropertyName(i)).toString());
    }
    std::sort(props.begin(), props.end());
    for (const auto& p : props) out << " " << p;
    out << ">";
    for (int i = 0; i < node.getNumChildren(); ++i) {
        auto child = node.getChild(i);
        if (isIdentified(child) || kIgnoredTypes.count(child.getType().toString())) continue;
        ownKey(child, false, out);
    }
    out << "</>";
}

juce::String ownKey(const Entity& e, bool isRoot) {
    juce::String s;
    ownKey(e.node, isRoot, s);
    return s;
}

bool attached(const juce::ValueTree& node, const juce::ValueTree& root) {
    return node == root || node.isAChildOf(root);
}

juce::ValueTree findById(const juce::ValueTree& root, const std::string& id) {
    if (id == "session") return root;
    for (int i = 0; i < root.getNumChildren(); ++i) {
        auto child = root.getChild(i);
        if (child[kId].toString().toStdString() == id) return child;
        auto found = findById(child, id);
        if (found.isValid()) return found;
    }
    return {};
}

juce::ValueTree stripIdentified(juce::ValueTree copy) {
    for (int i = copy.getNumChildren(); --i >= 0;) {
        auto child = copy.getChild(i);
        if (isIdentified(child)) copy.removeChild(i, nullptr);
        else stripIdentified(child);
    }
    return copy;
}

// Make c's own content equal to b's, leaving c's identified descendants in place.
void restoreOwn(juce::ValueTree c, const juce::ValueTree& b, bool isRoot) {
    for (int i = c.getNumProperties(); --i >= 0;) {
        auto name = c.getPropertyName(i);
        if (isRoot && kIgnoredRootProps.count(name.toString())) continue;
        if (!b.hasProperty(name)) c.removeProperty(name, nullptr);
    }
    for (int i = 0; i < b.getNumProperties(); ++i) {
        auto name = b.getPropertyName(i);
        if (isRoot && kIgnoredRootProps.count(name.toString())) continue;
        c.setProperty(name, b.getProperty(name), nullptr);
    }
    auto unidentified = [](const juce::ValueTree& t) {
        std::vector<juce::ValueTree> out;
        for (int i = 0; i < t.getNumChildren(); ++i) {
            auto child = t.getChild(i);
            if (!isIdentified(child) && !kIgnoredTypes.count(child.getType().toString())) out.push_back(child);
        }
        return out;
    };
    auto cU = unidentified(c), bU = unidentified(b);
    std::map<juce::String, std::vector<juce::ValueTree>> cByType;
    for (auto& t : cU) cByType[t.getType().toString()].push_back(t);
    std::map<juce::String, int> used;
    for (const auto& bChild : bU) {
        auto type = bChild.getType().toString();
        auto& list = cByType[type];
        int n = used[type]++;
        if (n < static_cast<int>(list.size())) restoreOwn(list[static_cast<size_t>(n)], bChild, false);
        else c.appendChild(stripIdentified(bChild.createCopy()), nullptr);
    }
    // Unidentified children only present now (and holding no entities) are removed.
    for (auto& [type, list] : cByType) {
        for (int n = used[type]; n < static_cast<int>(list.size()); ++n) {
            auto extra = list[static_cast<size_t>(n)];
            bool holdsEntities = false;
            std::function<void(const juce::ValueTree&)> scan = [&](const juce::ValueTree& t) {
                for (int i = 0; i < t.getNumChildren(); ++i) {
                    if (isIdentified(t.getChild(i))) holdsEntities = true;
                    else scan(t.getChild(i));
                }
            };
            scan(extra);
            if (!holdsEntities) c.removeChild(extra, nullptr);
        }
    }
}

juce::ValueTree navigate(juce::ValueTree parent, const std::vector<std::pair<juce::String, int>>& path,
                         const juce::ValueTree& bParent) {
    auto node = parent;
    auto bNode = bParent;
    for (const auto& [type, idx] : path) {
        int seen = 0;
        juce::ValueTree next, bNext;
        for (int i = 0; i < node.getNumChildren(); ++i) {
            if (node.getChild(i).getType().toString() == type && !isIdentified(node.getChild(i)) && seen++ == idx) {
                next = node.getChild(i);
                break;
            }
        }
        seen = 0;
        for (int i = 0; bNode.isValid() && i < bNode.getNumChildren(); ++i) {
            if (bNode.getChild(i).getType().toString() == type && !isIdentified(bNode.getChild(i)) && seen++ == idx) {
                bNext = bNode.getChild(i);
                break;
            }
        }
        if (!next.isValid()) {
            next = bNext.isValid() ? stripIdentified(bNext.createCopy()) : juce::ValueTree(juce::Identifier(type));
            node.appendChild(next, nullptr);
        }
        node = next;
        bNode = bNext;
    }
    return node;
}

std::string kindOf(const juce::ValueTree& node, const std::string& id) {
    if (id == "session") return "session";
    auto type = node.getType().toString();
    if (type == "NOTE") return "note";
    if (type.containsIgnoreCase("CLIP")) return "clip";
    if (type.containsIgnoreCase("TRACK")) return "track";
    if (type == "PLUGIN") return "plugin";
    return type.toLowerCase().toStdString();
}

json describe(const Entity* e, const std::string& id) {
    if (!e) return nullptr;
    json d = {{"kind", kindOf(e->node, id)}};
    auto& n = e->node;
    if (n.hasProperty("name")) d["name"] = n["name"].toString().toStdString();
    if (n.getType().toString() == "NOTE") {
        d["pitch"] = static_cast<int>(n["p"]);
        d["startBeat"] = static_cast<double>(n["b"]);
        d["lengthBeats"] = static_cast<double>(n["l"]);
        d["velocity"] = static_cast<int>(n["v"]);
    } else if (n.hasProperty("start")) {
        d["startSeconds"] = static_cast<double>(n["start"]);
        d["lengthSeconds"] = static_cast<double>(n["length"]);
    }
    return d;
}

bool overlaps(double a0, double a1, double b0, double b1) { return a0 < b1 && b0 < a1; }

} // namespace

json StudioEngine::revertTransaction(const std::string& txId, const std::string& actor) {
    if (diffEngine_.hasActiveTransaction()) {
        return {{"ok", false}, {"code", "transaction_active"}, {"error", "Cannot revert while a transaction is active"}};
    }
    const auto* txPtr = diffEngine_.findTransaction(txId);
    if (!txPtr) return {{"ok", false}, {"error", "Transaction not found"}};
    if (txPtr->status == "reverted") {
        return {{"ok", false}, {"code", "revert_conflict"}, {"error", "Transaction " + txId + " was already reverted"},
                {"conflicts", json::array()}};
    }
    auto tx = *txPtr;  // copy: history changes below

    auto parse = [](const std::string& xml) {
        auto doc = juce::XmlDocument::parse(juce::String(xml));
        return doc ? juce::ValueTree::fromXml(*doc) : juce::ValueTree();
    };
    auto bRoot = parse(tx.beforeEditXml), aRoot = parse(tx.afterEditXml);
    if (!bRoot.isValid() || !aRoot.isValid()) return {{"ok", false}, {"error", "Transaction snapshots are unavailable"}};
    auto cRoot = parse(exportEditXml());
    auto B = buildIndex(bRoot), A = buildIndex(aRoot), C = buildIndex(cRoot);

    std::set<std::string> ids;
    for (const auto& [k, _] : B) ids.insert(k);
    for (const auto& [k, _] : A) ids.insert(k);

    // Later transactions, for naming who touched a conflicting entity.
    std::vector<const StoredTransaction*> later;
    for (const auto& h : diffEngine_.history()) {
        if (h.revisionBefore >= tx.revisionAfter && h.id != tx.id && h.status != "reverted") later.push_back(&h);
    }
    auto touchedBy = [&](const std::string& id) {
        json out = json::array();
        for (const auto* h : later) {
            auto hb = buildIndex(parse(h->beforeEditXml)), ha = buildIndex(parse(h->afterEditXml));
            bool inB = hb.count(id), inA = ha.count(id);
            if (inB != inA || (inB && ownKey(hb[id], id == "session") != ownKey(ha[id], id == "session"))) {
                out.push_back({{"id", h->id}, {"title", h->title}, {"actor", h->actor}});
            }
        }
        return out;
    };

    json plan = json::array();
    json conflicts = json::array();
    std::vector<std::string> toDelete, toRecreate, toRestore;
    auto conflict = [&](const std::string& id, const std::string& reason) {
        const Entity* b = B.count(id) ? &B[id] : nullptr;
        const Entity* a = A.count(id) ? &A[id] : nullptr;
        const Entity* c = C.count(id) ? &C[id] : nullptr;
        conflicts.push_back({{"id", id}, {"kind", kindOf((a ? a : (b ? b : c))->node, id)}, {"reason", reason},
                             {"before", describe(b, id)}, {"after", describe(a, id)}, {"current", describe(c, id)},
                             {"changedBy", touchedBy(id)}});
    };

    for (const auto& id : ids) {
        bool inB = B.count(id), inA = A.count(id), inC = C.count(id);
        bool root = id == "session";
        if (inB && inA && ownKey(B[id], root) == ownKey(A[id], root)) continue;  // untouched by tx
        if (!inB && !inA) continue;

        // Rule 2: the entity must be exactly as the transaction left it.
        if (inA != inC) { conflict(id, inA ? "deleted after this transaction" : "recreated after this transaction"); continue; }
        if (inA && ownKey(C[id], root) != ownKey(A[id], root)) { conflict(id, "changed after this transaction"); continue; }

        if (!inB) {
            // Rule 4: nothing added later inside something this transaction created.
            bool laterInside = false;
            for (const auto& [cid, ce] : C) {
                if (A.count(cid)) continue;
                for (auto p = ce.parentId; !p.empty() && !laterInside; p = C.count(p) ? C[p].parentId : "") {
                    if (p == id) laterInside = true;
                }
            }
            if (laterInside) { conflict(id, "later edits were made inside it"); continue; }
            toDelete.push_back(id);
            plan.push_back({{"id", id}, {"action", "delete"}, {"entity", describe(&A[id], id)}});
        } else if (!inA) {
            if (B[id].parentId != "session" && !C.count(B[id].parentId) && !A.count(B[id].parentId)) {
                // Parent removed by this same transaction: recreated with it.
            } else if (B[id].parentId != "session" && !C.count(B[id].parentId)) {
                conflict(id, "its parent was deleted after this transaction");
                continue;
            }
            toRecreate.push_back(id);
            plan.push_back({{"id", id}, {"action", "recreate"}, {"entity", describe(&B[id], id)}});
        } else {
            toRestore.push_back(id);
            plan.push_back({{"id", id}, {"action", "restore"}, {"from", describe(&C[id], id)}, {"to", describe(&B[id], id)}});
        }
    }

    // Rule 3: time conflicts with material added later.
    auto addedLater = [&](const std::string& cid) { return C.count(cid) && !A.count(cid) && !B.count(cid); };
    std::set<std::string> restoredIds(toRecreate.begin(), toRecreate.end());
    restoredIds.insert(toRestore.begin(), toRestore.end());
    for (const auto& id : restoredIds) {
        const auto& b = B[id];
        auto kind = kindOf(b.node, id);
        for (const auto& [cid, ce] : C) {
            if (!addedLater(cid) || ce.parentId != b.parentId || kindOf(ce.node, cid) != kind) continue;
            if (kind == "clip") {
                double s0 = b.node["start"], l0 = b.node["length"], s1 = ce.node["start"], l1 = ce.node["length"];
                if (overlaps(s0, s0 + l0, s1, s1 + l1)) { conflict(id, "would overlap clip " + cid + " added later"); break; }
            } else if (kind == "note") {
                if (static_cast<int>(b.node["p"]) != static_cast<int>(ce.node["p"])) continue;
                double s0 = b.node["b"], l0 = b.node["l"], s1 = ce.node["b"], l1 = ce.node["l"];
                if (overlaps(s0, s0 + l0, s1, s1 + l1)) { conflict(id, "would overlap note " + cid + " added later"); break; }
            }
        }
    }
    // Tempo or meter changed by this transaction with later transactions on top.
    {
        auto tempo = [](const juce::ValueTree& root) {
            auto t = root.getChildWithName("TEMPOSEQUENCE");
            return t.isValid() ? t.toXmlString() : juce::String();
        };
        if (tempo(bRoot) != tempo(aRoot) && tx.revisionAfter != revision_) {
            conflict("session", "this transaction changed tempo or meter and later edits depend on its timing");
        }
    }

    // Session metadata (markers, name, key) three-way.
    json bMeta = tx.beforeMeta, aMeta = tx.afterMeta, cMeta = meta_.toJson(), merged = cMeta;
    for (const char* field : {"name", "keyRoot", "keyScale", "minLengthBeats"}) {
        if (bMeta.value(field, json()) == aMeta.value(field, json())) continue;
        if (cMeta.value(field, json()) != aMeta.value(field, json())) {
            conflicts.push_back({{"id", std::string("meta.") + field}, {"kind", "session"}, {"reason", "changed after this transaction"},
                                 {"before", bMeta.value(field, json())}, {"after", aMeta.value(field, json())},
                                 {"current", cMeta.value(field, json())}, {"changedBy", json::array()}});
            continue;
        }
        merged[field] = bMeta[field];
        plan.push_back({{"id", std::string("meta.") + field}, {"action", "restore"}, {"to", bMeta[field]}});
    }
    {
        auto byId = [](const json& m) {
            std::map<std::string, json> out;
            for (const auto& mk : m.value("markers", json::array())) out[mk.value("id", "")] = mk;
            return out;
        };
        auto bm = byId(bMeta), am = byId(aMeta), cm = byId(cMeta);
        std::set<std::string> mids;
        for (const auto& [k, _] : bm) mids.insert(k);
        for (const auto& [k, _] : am) mids.insert(k);
        for (const auto& mid : mids) {
            json bv = bm.count(mid) ? bm[mid] : json(nullptr), av = am.count(mid) ? am[mid] : json(nullptr);
            json cv = cm.count(mid) ? cm[mid] : json(nullptr);
            if (bv == av) continue;
            if (cv != av) {
                conflicts.push_back({{"id", mid}, {"kind", "marker"}, {"reason", "changed after this transaction"},
                                     {"before", bv}, {"after", av}, {"current", cv}, {"changedBy", json::array()}});
                continue;
            }
            if (bv.is_null()) cm.erase(mid); else cm[mid] = bv;
            plan.push_back({{"id", mid}, {"action", bv.is_null() ? "delete" : (av.is_null() ? "recreate" : "restore")},
                            {"entity", bv.is_null() ? av : bv}});
        }
        json markers = json::array();
        for (const auto& [_, mk] : cm) markers.push_back(mk);
        std::sort(markers.begin(), markers.end(), [](const json& x, const json& y) { return x.value("beat", 0.0) < y.value("beat", 0.0); });
        merged["markers"] = markers;
    }

    if (!conflicts.empty()) {
        return {{"ok", false}, {"code", "revert_conflict"},
                {"error", "Cannot revert " + txId + " (\"" + tx.title + "\"): " + std::to_string(conflicts.size())
                          + " of its changes were edited afterwards. Nothing was changed."},
                {"conflicts", conflicts}, {"plan", plan}};
    }

    // Apply to a copy of the current state: deletions, then recreations top-down, then restores.
    auto result = cRoot.createCopy();
    for (const auto& id : toDelete) {
        auto node = findById(result, id);
        if (node.isValid() && node.getParent().isValid()) node.getParent().removeChild(node, nullptr);
    }
    std::sort(toRecreate.begin(), toRecreate.end(), [&](const std::string& x, const std::string& y) { return B[x].depth < B[y].depth; });
    for (const auto& id : toRecreate) {
        if (findById(result, id).isValid()) continue;  // recreated with its parent
        const auto& b = B[id];
        auto parent = findById(result, b.parentId);
        if (!parent.isValid()) continue;
        auto bParent = b.parentId == "session" ? bRoot : B[b.parentId].node;
        auto container = navigate(parent, b.path, bParent);
        auto copy = b.node.createCopy();
        // Identified descendants that exist elsewhere now are left where they are.
        std::function<void(juce::ValueTree)> prune = [&](juce::ValueTree t) {
            for (int i = t.getNumChildren(); --i >= 0;) {
                auto child = t.getChild(i);
                if (isIdentified(child) && findById(result, child[kId].toString().toStdString()).isValid()) t.removeChild(i, nullptr);
                else prune(child);
            }
        };
        prune(copy);
        container.addChild(copy, std::min(b.indexInParent, container.getNumChildren()), nullptr);
    }
    for (const auto& id : toRestore) {
        auto node = findById(result, id);
        if (node.isValid()) restoreOwn(node, B[id].node, id == "session");
    }

    json mergedMeta = merged;
    if (plan.empty()) {
        diffEngine_.markReverted(txId);
        notifyChange();
        return {{"ok", true}, {"revertedId", txId}, {"plan", plan}, {"transaction", nullptr},
                {"session", getSessionState()}, {"history", diffEngine_.historyJson()}};
    }

    // Commit as its own reviewable transaction (with passage A/B), then mark the original reverted.
    // Reload the current state first so before/after are both serialized from a loaded
    // edit; otherwise live-only plugin state can make the A/B scope look song-wide.
    restoreFromSnapshot(exportEditXml(), meta_.toJson());
    auto begun = beginTransaction(actor, "Revert: " + tx.title, "Selective revert of " + txId);
    if (!begun.value("ok", false)) return begun;
    if (!restoreFromSnapshot(result.toXmlString().toStdString(), mergedMeta)) {
        abortTransaction();
        return {{"ok", false}, {"error", "Failed to load the reverted state"}};
    }
    auto committed = commitTransaction();
    diffEngine_.markReverted(txId);
    notifyChange();
    return {{"ok", true}, {"revertedId", txId}, {"plan", plan}, {"transaction", committed["transaction"]},
            {"session", getSessionState()}, {"history", diffEngine_.historyJson()}};
}

} // namespace amartrack

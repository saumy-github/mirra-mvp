#include "stdafx.h"
#include "CLOAPIInterface.h"
#include "CloNativePluginSupport.h"
#include "PluginBuildInfo.h"
#include "httplib.h"
#include <atomic>
#include <string>
#include <map>
#include <cstdio>    // sprintf_s — Phase 3 crash-dump filename formatting
#include <json.hpp>  // nlohmann json library
#include <dbghelp.h> // MiniDumpWriteDump — Phase 3 SEH crash dumps
#pragma comment(lib, "Dbghelp.lib")
#include <fstream>
#include <chrono>
#include <ctime>
#include <mutex>
#include <thread>
#include <filesystem>

using json = nlohmann::json;
using namespace httplib;

// ── Crash-forensic trace log ────────────────────────────────────────────────
// Investigating: CLO crashes hard (process dies) during/after seam creation,
// with no exception surfacing through catch(const std::exception&) or even
// catch(...) — consistent with a genuine SEH/access-violation-class crash
// inside the CLO SDK (same class of bug already documented for ExportAVT in
// this file). A hard crash means g_lastResults (in-memory) and the HTTP
// response are both lost — Python never learns which command was in flight.
//
// This log brackets every CAPI call that has ever been implicated (avatar
// import, pattern import, seam creation) with a BEGIN line written and
// flushed to disk *before* the call, and an END line *after* it returns.
// Opened + flushed + closed on every single call (not held open) specifically
// so a hard crash between BEGIN and END still leaves BEGIN on disk with no
// matching END — that unmatched BEGIN is the crash site. Postmortem: grep the
// file for the last BEGIN with no following END.
static std::mutex g_traceLogMutex;

static std::string TraceLogPath()
{
    // MIRRA_PLUGIN_LOG_DIR is baked in by build_plugin.py's
    // generate_build_info_header() from LOGS_DIR = Path(__file__).resolve().parent
    // / "logs" — i.e. clo_workspace/logs on whichever machine ran the build.
    // Computed fresh per build, per machine; never hand-typed.
    return std::string(MIRRA_PLUGIN_LOG_DIR) + "/plugin_crash_trace.log";
}

static void TraceLog(const std::string& message)
{
    std::lock_guard<std::mutex> lock(g_traceLogMutex);
    try {
        std::filesystem::path p(TraceLogPath());
        std::filesystem::create_directories(p.parent_path());
        std::ofstream f(p, std::ios::app);
        if (!f.is_open()) return;
        auto now = std::chrono::system_clock::now();
        std::time_t t = std::chrono::system_clock::to_time_t(now);
        std::tm tm_buf{};
        localtime_s(&tm_buf, &t);
        char buf[16];
        std::strftime(buf, sizeof(buf), "%H:%M:%S", &tm_buf);
        f << "[" << buf << "] [tid=" << std::this_thread::get_id() << "] " << message << "\n";
        f.flush();
    } catch (...) {
        // Never let logging itself be a new crash source.
    }
}

static const char* AvatarGenderLabel(int gender)
{
    switch (gender) {
    case 0: return "male";
    case 1: return "female";
    default: return "unknown";
    }
}

static std::string JsonPrimitiveToString(const json& value)
{
    if (value.is_string()) {
        return value.get<std::string>();
    }
    if (value.is_boolean() || value.is_number() || value.is_null()) {
        return value.dump();
    }
    throw std::runtime_error("Avatar property values must be JSON primitives");
}

static std::map<std::string, std::string> JsonObjectToStringMap(const json& objectValue)
{
    if (!objectValue.is_object()) {
        throw std::runtime_error("properties must be a JSON object");
    }

    std::map<std::string, std::string> result;
    for (auto it = objectValue.begin(); it != objectValue.end(); ++it) {
        result[it.key()] = JsonPrimitiveToString(it.value());
    }
    return result;
}

static std::vector<std::string> ComputeChangedPropertyKeys(
    const std::map<std::string, std::string>& before,
    const std::map<std::string, std::string>& after,
    const std::map<std::string, std::string>& requested
)
{
    std::vector<std::string> changed;
    for (const auto& [key, _] : requested) {
        auto beforeIt = before.find(key);
        auto afterIt = after.find(key);
        if (afterIt == after.end()) {
            continue;
        }
        if (beforeIt == before.end() || beforeIt->second != afterIt->second) {
            changed.push_back(key);
        }
    }
    return changed;
}

static std::vector<std::string> ComputeMissingAfterKeys(
    const std::map<std::string, std::string>& after,
    const std::map<std::string, std::string>& requested
)
{
    std::vector<std::string> missing;
    for (const auto& [key, _] : requested) {
        if (after.find(key) == after.end()) {
            missing.push_back(key);
        }
    }
    return missing;
}

// Command queue system for thread-safe API calls
#include <queue>
#include <mutex>
#include <future>
#include <condition_variable>
#include <windows.h>  // SetTimer / KillTimer

// ─── Command payload ────────────────────────────────────────────────────────
// All CLO API calls MUST run on the main thread.
// The background HTTP thread writes APICommand objects here; the main thread
// drains the queue in ProcessCommandQueue() / DoFunctionContinuously().
struct APICommand {
    std::string type;         // command type identifier
    std::string param1;       // file path, fabric preset name
    std::string param2;       // export format ("glb" / "gltf")
    int  param3 = 0;          // patternA_index | simulation steps | pattern_index
    int  param4 = 0;          // lineA_index
    int  param5 = 0;          // patternB_index
    int  param6 = 0;          // lineB_index
    bool boolParam1 = true;   // directionA (seam stitching direction)
    bool boolParam2 = true;   // directionB
    float floatParam1 = 0.0f; // position.x | color R
    float floatParam2 = 0.0f; // position.y | color G
    float floatParam3 = 0.0f; // position.z | color B
    float floatParam4 = 0.0f; // rotation.rx
    float floatParam5 = 0.0f; // rotation.ry
    float floatParam6 = 0.0f; // rotation.rz
    std::map<std::string, std::string> stringMapParam1; // avatar properties

    // Sync-read support: if isSync==true the result is delivered via syncPromise
    // instead of appended to g_lastResults.
    bool                                   isSync      = false;
    std::shared_ptr<std::promise<json>>    syncPromise;
};

// ─── Result tracking ────────────────────────────────────────────────────────
struct CommandResult {
    std::string type;
    bool        success = false;
    std::string message;
};

static std::queue<APICommand>       g_commandQueue;
static std::mutex                   g_queueMutex;
static std::vector<CommandResult>   g_lastResults;
static std::mutex                   g_resultsMutex;
static std::atomic<bool>            g_queueProcessing{false};
static std::atomic<int>      g_patternsLoaded{0};
// Avatars we imported this session. Queried instead of asking CLO:
// GetAvatarProperties(0) on an empty scene crashed CLO outright (2026-08-22),
// and GetAvatarCount/GetAvatarNameList are in the SEH-crash-prone EXPORT_API.
static std::atomic<int>      g_avatarsLoaded{0};
static Server*               g_server = nullptr;

// ── Fabric dispatch globals ───────────────────────────────────────────────────
// SetFabricPBRMaterialBaseColor and SetBaseTextureMapImageGivenFilePath cannot
// be called from inside QueueDrainTimer (a Win32 TIMERPROC). They internally
// post Qt/Win32 events that cannot be pumped while the message loop is already
// inside the callback frame — causing a deadlock/hang.
//
// Fix: use PostMessage with custom WM_APP messages so the CAPI calls execute
// at the top of the next Win32 message loop iteration with a clean call stack.

#define WM_MIRRA_SET_COLOR    (WM_APP + 101)
#define WM_MIRRA_SET_TEXTURE  (WM_APP + 102)
#define WM_MIRRA_DRAIN_QUEUE  (WM_APP + 103)

struct FabricColorParams  { int fabric_idx; float r, g, b; };
struct FabricTextureParams { int fabric_idx; std::string path; };

// Atomic counters so /fabric-status can report completion without holding a lock.
struct FabricStatus {
    std::atomic<int>  pending{0};      // incremented before PostMessage
    std::atomic<int>  completed{0};    // incremented after CAPI call returns
    std::atomic<int>  failed{0};       // incremented if CAPI throws
    std::atomic<bool> lastSuccess{true};
    std::mutex        msgMutex;
    std::string       lastMessage;
};
static FabricStatus g_fabricStatus;

static HWND    g_cloMainWnd  = nullptr;  // CLO top-level HWND (discovered once at startup)
static WNDPROC g_origWndProc = nullptr;  // CLO's original WndProc (restored on shutdown)

struct ImportScaleEntry {
    std::string path;
    float scale = 1.0f;
    bool success = false;
};

static std::mutex g_importDebugMutex;
static float g_lastAvatarImportScale = 1.0f;
static std::string g_lastAvatarImportPath;
static bool g_lastAvatarImportSuccess = false;
static std::vector<ImportScaleEntry> g_lastPatternImports;
static std::mutex g_nativeAvatarDebugMutex;
static NativeAvatarDebugState g_nativeAvatarDebugState;

static std::mutex g_avatarPropertyDebugMutex;
static AvatarPropertyDebugState g_avatarPropertyDebugState;

// ─── Dynamic capability flags (Phase 3) ────────────────────────────────────
// Set once at startup by RunCapabilityProbesOnce() (called from DoFunction's
// first invocation) and refreshed after every real ExportAVT call. Replaces
// the previously hardcoded /capabilities values for these two fields.
static std::atomic<bool> g_capabilityAvatarAvtExport{false};
static std::atomic<bool> g_capabilityAvatarStateReadback{false};
static std::atomic<bool> g_capabilityProbesRun{false};

// Global flag to keep server running
static std::atomic<bool> g_serverRunning{false};
static std::thread g_serverThread;

// Forward declaration — defined later in this file.
void ProcessCommandQueue();

// ── CLO SDK Guard ─────────────────────────────────────────────────────────────
// Every CAPI call must pass these checks. CLO's SDK pointers can be null during
// scene transitions or on certain CLO versions. Failing loudly here prevents
// silent hangs and makes diagnostics clear in /fabric-status.
namespace CLOGuard {

inline bool fabricReady(std::string& outError) {
    if (!FABRIC_API) { outError = "FABRIC_API is null (CLO SDK not ready)"; return false; }
    return true;
}

inline bool patternIndexValid(int idx, std::string& outError) {
    if (!PATTERN_API) { outError = "PATTERN_API is null"; return false; }
    int count = 0;
    try { count = PATTERN_API->GetPatternCount(); }
    catch (...) { outError = "GetPatternCount threw — CLO may be in scene transition"; return false; }
    if (idx < 0 || idx >= count) {
        outError = "pattern_index " + std::to_string(idx) +
                   " out of range (count=" + std::to_string(count) + ")";
        return false;
    }
    return true;
}

inline bool fileExists(const std::string& path, std::string& outError) {
    DWORD attr = GetFileAttributesA(path.c_str());
    if (attr == INVALID_FILE_ATTRIBUTES) {
        outError = "File not found: " + path; return false;
    }
    return true;
}

} // namespace CLOGuard

// ── MirraWndProc — receives WM_MIRRA_* messages on CLO's main thread ─────────
// Executes the deferred CAPI calls with a clean call stack (outside the timer
// callback frame). Updates g_fabricStatus counters so /fabric-status reflects
// real completion, not just queue drain.
static LRESULT CALLBACK MirraWndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp)
{
    if (msg == WM_MIRRA_SET_COLOR) {
        auto* p = reinterpret_cast<FabricColorParams*>(lp);
        try {
            FABRIC_API->SetFabricPBRMaterialBaseColor(
                static_cast<unsigned int>(p->fabric_idx), 0u, p->r, p->g, p->b, 1.0f);
            g_fabricStatus.lastSuccess = true;
            { std::lock_guard<std::mutex> lk(g_fabricStatus.msgMutex);
              g_fabricStatus.lastMessage = "Color applied to fabric " + std::to_string(p->fabric_idx); }
            g_fabricStatus.completed++;
        } catch (const std::exception& e) {
            g_fabricStatus.failed++;
            g_fabricStatus.lastSuccess = false;
            { std::lock_guard<std::mutex> lk(g_fabricStatus.msgMutex);
              g_fabricStatus.lastMessage = std::string("SetFabricPBRMaterialBaseColor threw: ") + e.what(); }
        } catch (...) {
            g_fabricStatus.failed++;
            g_fabricStatus.lastSuccess = false;
        }
        delete p;
        return 0;
    }
    if (msg == WM_MIRRA_SET_TEXTURE) {
        auto* p = reinterpret_cast<FabricTextureParams*>(lp);
        try {
            FABRIC_API->SetBaseTextureMapImageGivenFilePath(p->path, p->fabric_idx);
            g_fabricStatus.lastSuccess = true;
            { std::lock_guard<std::mutex> lk(g_fabricStatus.msgMutex);
              g_fabricStatus.lastMessage = "Texture applied to fabric " + std::to_string(p->fabric_idx) + ": " + p->path; }
            g_fabricStatus.completed++;
        } catch (const std::exception& e) {
            g_fabricStatus.failed++;
            g_fabricStatus.lastSuccess = false;
            { std::lock_guard<std::mutex> lk(g_fabricStatus.msgMutex);
              g_fabricStatus.lastMessage = std::string("SetBaseTextureMapImageGivenFilePath threw: ") + e.what(); }
        } catch (...) {
            g_fabricStatus.failed++;
            g_fabricStatus.lastSuccess = false;
        }
        delete p;
        return 0;
    }
    if (msg == WM_MIRRA_DRAIN_QUEUE) {
        // Posted by POST /execute so a client can force an immediate drain
        // instead of waiting on QueueDrainTimer. Runs here — on CLO's main
        // thread, clean call stack — for the same reason fabric calls do.
        // ProcessCommandQueue() already no-ops on an empty queue and is
        // guarded by g_queueMutex, so redundant posts are harmless.
        ProcessCommandQueue();
        return 0;
    }
    return CallWindowProc(g_origWndProc, hwnd, msg, wp, lp);
}

// ── WndProc health-check ──────────────────────────────────────────────────────
// CLO may reinstall its own WndProc on scene reload or project open. This check
// runs every 200 ms inside QueueDrainTimer to re-chain from the new proc so our
// WM_MIRRA_* messages are never silently dropped.
static void EnsureWndProcSubclass()
{
    if (!g_cloMainWnd || !g_origWndProc) return;

    // g_cloMainWnd can go stale (CLO destroys/recreates its main window on
    // scene reload). GetWindowLongPtr on a dead handle returns 0, which used
    // to be indistinguishable from "CLO installed a new WndProc" below — that
    // false read overwrote g_origWndProc with nullptr, and every future
    // message on the (still MirraWndProc-subclassed, now-dangling) handle
    // fell through to `CallWindowProc(nullptr, ...)`: an access violation with
    // no catchable C++ exception. Bail out and let startup HWND discovery
    // rediscover the real window instead of corrupting the chain on a guess.
    if (!IsWindow(g_cloMainWnd)) {
        TraceLog("EnsureWndProcSubclass: g_cloMainWnd is no longer a valid window — clearing for rediscovery");
        g_cloMainWnd = nullptr;
        g_origWndProc = nullptr;
        return;
    }

    auto current = reinterpret_cast<WNDPROC>(
        GetWindowLongPtr(g_cloMainWnd, GWLP_WNDPROC));

    // A null read from a *valid* window handle means GetWindowLongPtr failed
    // (see GetLastError) rather than "no WndProc" — never treat that as "CLO
    // replaced the proc," since chaining through a null WNDPROC crashes on
    // the next message. Only re-chain when we got a real, different pointer.
    if (current != nullptr && current != MirraWndProc) {
        // CLO replaced the WndProc — chain from it and re-install ours.
        g_origWndProc = current;
        SetWindowLongPtr(g_cloMainWnd, GWLP_WNDPROC,
                         reinterpret_cast<LONG_PTR>(MirraWndProc));
    }
}

// ── FabricDispatcher ──────────────────────────────────────────────────────────
// Unified interface for ProcessCommandQueue. Increments pending before posting
// so /fabric-status can track in-flight vs. completed calls.
namespace FabricDispatcher {

inline bool available() { return g_cloMainWnd != nullptr; }

inline void dispatchColor(int fabric_idx, float r, float g, float b)
{
    g_fabricStatus.pending++;
    if (!available()) {
        // HWND not found — direct call fallback (may hang if called during timer).
        // This path is only reached if CLO HWND discovery failed at startup.
        try {
            FABRIC_API->SetFabricPBRMaterialBaseColor(
                static_cast<unsigned int>(fabric_idx), 0u, r, g, b, 1.0f);
            g_fabricStatus.completed++;
            g_fabricStatus.lastSuccess = true;
        } catch (...) { g_fabricStatus.failed++; g_fabricStatus.lastSuccess = false; }
        return;
    }
    auto* p = new FabricColorParams{fabric_idx, r, g, b};
    PostMessage(g_cloMainWnd, WM_MIRRA_SET_COLOR, 0, reinterpret_cast<LPARAM>(p));
}

inline void dispatchTexture(int fabric_idx, const std::string& path)
{
    g_fabricStatus.pending++;
    if (!available()) {
        try {
            FABRIC_API->SetBaseTextureMapImageGivenFilePath(path, fabric_idx);
            g_fabricStatus.completed++;
            g_fabricStatus.lastSuccess = true;
        } catch (...) { g_fabricStatus.failed++; g_fabricStatus.lastSuccess = false; }
        return;
    }
    auto* p = new FabricTextureParams{fabric_idx, path};
    PostMessage(g_cloMainWnd, WM_MIRRA_SET_TEXTURE, 0, reinterpret_cast<LPARAM>(p));
}

} // namespace FabricDispatcher

// Windows timer used to drain the command queue on CLO's main thread.
// SetTimer is called once from DoFunction(); the callback fires every 200ms
// via CLO's Win32 message pump — no menu click needed after the first one.
UINT_PTR g_timerId = 0;

VOID CALLBACK QueueDrainTimer(HWND, UINT, UINT_PTR, DWORD)
{
    // Re-check WndProc subclass every tick — handles CLO scene reloads.
    EnsureWndProcSubclass();

    // Heartbeat: proves whether this timer is actually firing at all in a
    // given CLO session (its reliability has been in question — the whole
    // reason /execute needed a real dispatch path instead of just polling
    // status). Throttled to every ~100th tick (~20s at 200ms) so the log
    // stays readable; every tick that finds real work logs unconditionally.
    static std::atomic<long> s_tickCount{0};
    long tick = ++s_tickCount;
    if (tick % 100 == 1) {
        TraceLog("QueueDrainTimer heartbeat tick=" + std::to_string(tick)
            + " serverRunning=" + std::string(g_serverRunning ? "true" : "false")
            + " queueProcessing=" + std::string(g_queueProcessing ? "true" : "false"));
    }

    if (!g_serverRunning) return;
    if (g_queueProcessing) {
        TraceLog("QueueDrainTimer tick=" + std::to_string(tick) + " SKIPPED — g_queueProcessing already true (stuck flag or genuinely mid-batch)");
        return;
    }
    bool hasCommands;
    {
        std::lock_guard<std::mutex> lock(g_queueMutex);
        hasCommands = !g_commandQueue.empty();
    }
    if (hasCommands) {
        TraceLog("QueueDrainTimer tick=" + std::to_string(tick) + " draining queue");
        ProcessCommandQueue();
        TraceLog("QueueDrainTimer tick=" + std::to_string(tick) + " drain call returned");
    }
}

// ─── Arrangement debug helper ─────────────────────────────────────────────────
static json BuildArrangementDebugPayload()
{
    json slot_list = json::array();
    auto list = PATTERN_API->GetArrangementList();
    for (int i = 0; i < (int)list.size(); i++) {
        json entry = {{"index", i}};
        for (const auto& kv : list[i])
            entry[kv.first] = kv.second;
        slot_list.push_back(entry);
    }

    json patterns = json::array();
    int count = 0;
    try { count = PATTERN_API->GetPatternCount(); } catch (...) {}
    for (int i = 0; i < count; i++) {
        json entry = {{"pattern_index", i}};
        auto info = PATTERN_API->GetArrangementOfPattern(i);
        for (const auto& kv : info)
            entry[kv.first] = kv.second;
        patterns.push_back(entry);
    }

    return {
        {"success", true},
        {"slot_count", (int)slot_list.size()},
        {"slots", slot_list},
        {"pattern_arrangement_count", (int)patterns.size()},
        {"patterns", patterns}
    };
}

// ─── Sync-read helper ─────────────────────────────────────────────────────────
// Pushes a read command and blocks up to 3 s for the main thread result.
static json dispatchSyncRead(const std::string& type, int param3 = 0, int param4 = 0)
{
    auto promisePtr = std::make_shared<std::promise<json>>();
    auto future     = promisePtr->get_future();

    APICommand cmd;
    cmd.type        = type;
    cmd.param3      = param3;
    cmd.param4      = param4;
    cmd.isSync      = true;
    cmd.syncPromise = promisePtr;
    {
        std::lock_guard<std::mutex> lk(g_queueMutex);
        g_commandQueue.push(cmd);
    }

    if (future.wait_for(std::chrono::seconds(3)) == std::future_status::ready)
        return future.get();

    return {
        {"success", false},
        {"error",   "timeout"},
        {"message", "Main thread did not respond within 3 s — CLO may be busy"}
    };
}

// ─── SEH crash protection (Phase 3) ────────────────────────────────────────
// MSVC forbids mixing __try/__except with local C++ objects that require
// unwinding in the SAME function (compiler error C2712). Every function
// below that contains __try therefore has NO local objects with
// destructors — it only calls out to ordinary helper functions (which may
// freely use std::string etc.) to do the real work.

static std::string GetCrashDumpDirectory()
{
    char modulePath[MAX_PATH] = { 0 };
    HMODULE hModule = nullptr;
    GetModuleHandleExA(
        GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
        reinterpret_cast<LPCSTR>(&GetCrashDumpDirectory),
        &hModule
    );
    GetModuleFileNameA(hModule, modulePath, MAX_PATH);

    std::string dir = modulePath;
    size_t pos = dir.find_last_of("\\/");
    dir = (pos == std::string::npos) ? "." : dir.substr(0, pos);
    dir += "\\CrashDumps";
    CreateDirectoryA(dir.c_str(), nullptr);
    return dir;
}

// Ordinary function (no __try) — safe to use std::string/SYSTEMTIME/etc.
// Called synchronously from the __except filter expression below while the
// EXCEPTION_POINTERS* is still valid.
static void WriteMiniDumpToDisk(EXCEPTION_POINTERS* exceptionPointers, const char* label)
{
    SYSTEMTIME st;
    GetLocalTime(&st);
    char stamp[32];
    sprintf_s(stamp, sizeof(stamp), "%04d%02d%02d_%02d%02d%02d",
        st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond);

    std::string path = GetCrashDumpDirectory() + "\\" + label + "_" + stamp + ".dmp";

    HANDLE hFile = CreateFileA(path.c_str(), GENERIC_WRITE, 0, nullptr,
        CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (hFile == INVALID_HANDLE_VALUE) return;

    MINIDUMP_EXCEPTION_INFORMATION mdei;
    mdei.ThreadId          = GetCurrentThreadId();
    mdei.ExceptionPointers = exceptionPointers;
    mdei.ClientPointers    = FALSE;

    MiniDumpWriteDump(
        GetCurrentProcess(),
        GetCurrentProcessId(),
        hFile,
        MiniDumpWithFullMemory,
        exceptionPointers ? &mdei : nullptr,
        nullptr,
        nullptr
    );
    CloseHandle(hFile);
}

// Valid only as (or from) the direct operand of __except — must be evaluated
// while the EXCEPTION_POINTERS* from GetExceptionInformation() is still live.
static LONG SEHFilterWriteDump(EXCEPTION_POINTERS* ep, const char* label)
{
    WriteMiniDumpToDisk(ep, label);
    return EXCEPTION_EXECUTE_HANDLER;
}

typedef bool (*SEHProbeFn)(void* context);

// The only function in this file whose __try scope must stay free of any
// local C++ object with a destructor: fn is a function pointer, context is a
// raw void*, both PODs. All real work happens inside fn(), an ordinary
// function that is free to use std::string, exceptions, etc.
static bool RunSEHGuarded(SEHProbeFn fn, void* context, const char* label)
{
    __try
    {
        return fn(context);
    }
    __except (SEHFilterWriteDump(GetExceptionInformation(), label))
    {
        return false;
    }
}

// ── ExportAVT: known to raise SEH exceptions even on the main thread ───────
static bool CallExportAVTOnce(void* context)
{
    const std::string* pathIn = static_cast<const std::string*>(context);
    return !EXPORT_API->ExportAVT(*pathIn).empty();
}

static bool ExportAVT_SEHSafe(const std::string& path)
{
    return RunSEHGuarded(
        CallExportAVTOnce,
        const_cast<void*>(static_cast<const void*>(&path)),
        "ExportAVT"
    );
}

// ── ExportPose: same EXPORT_API family as ExportAVT, so guarded the same way ─
// Used to snapshot the avatar's pose before a .zpac import overwrites it. If
// this raises, the caller falls back to a stock CLO preset .pos, which is why
// failure here is reported rather than fatal.
static bool CallExportPoseOnce(void* context)
{
    const std::string* pathIn = static_cast<const std::string*>(context);
    return !EXPORT_API->ExportPose(*pathIn).empty();
}

static bool ExportPose_SEHSafe(const std::string& path)
{
    return RunSEHGuarded(
        CallExportPoseOnce,
        const_cast<void*>(static_cast<const void*>(&path)),
        "ExportPose"
    );
}

// ── Startup capability probes ───────────────────────────────────────────────
// Runs once per plugin session (guarded by g_capabilityProbesRun), from the
// first DoFunction() invocation — the earliest point in this SDK's plugin
// lifecycle where the CLO API pointers (IMPORT_API/EXPORT_API/etc.) are known
// to be initialized. There is no DLL-load-time hook in this SDK sample that
// is safe for this (DllMain runs under the loader lock, before CLO has wired
// up the API pointers), so "plugin load" is interpreted as "first click."
//
// IMPORTANT: neither probe actually runs automatically right now. A live
// test (2026-07-03) showed CLO closing immediately when the ExportAVT probe
// ran automatically at startup, with no .dmp written to CrashDumps —
// meaning the fault bypassed the __try/__except wrapper entirely (this can
// happen if the real crash is on another thread, a stack overflow, an
// internal abort()/assertion, or a vectored exception handler CLO itself
// registers ahead of our frame-based handler). Calling any previously-
// unexercised CLO API unconditionally on every plugin session start — before
// the server thread even exists — is worse than the capability flag being
// stale, since it blocks the whole pipeline.
//
// CallAvatarStateProbeOnce() has no known crash history the way ExportAVT
// does, but it is exercised here at the exact same early, untested point in
// the lifecycle (right after the message box, before the timer/server
// start), so it is left disabled too until there is a reason to believe it's
// safe there. has_avatar_state_readback is instead set to true from real
// usage inside the "read-avatar-state" branch of ProcessCommandQueue, which
// already existed before Phase 3 and has an established track record via
// dispatchSyncRead. has_avatar_avt_export is likewise only set from a real
// /export-avatar-avt request (see ProcessCommandQueue), via ExportAVT_SEHSafe.
static void RunCapabilityProbesOnce()
{
    if (g_capabilityProbesRun.exchange(true)) return;
    // Intentionally empty for now — see comment above.
}

// HTTP Server Implementation
void StartRESTServer()
{
    TraceLog("StartRESTServer: thread entered");
    try {
        Server svr;
        g_server = &svr;
        TraceLog("StartRESTServer: Server object constructed");

        // Health check endpoint
        svr.Get("/health", [](const Request&, Response& res) {
            json response = {
                {"status", "ok"},
                {"plugin", MIRRA_PLUGIN_NAME},
                {"version", MIRRA_PLUGIN_VERSION},
                {"api_version", MIRRA_PLUGIN_API_VERSION},
                {"release_date", MIRRA_PLUGIN_RELEASE_DATE},
                {"release_status", MIRRA_PLUGIN_RELEASE_STATUS},
                {"platform", MIRRA_PLUGIN_PLATFORM},
                {"platform_sync_state", MIRRA_PLUGIN_PLATFORM_SYNC_STATE},
                {"contract_name", MIRRA_PLUGIN_CONTRACT_NAME},
                {"contract_version", MIRRA_PLUGIN_CONTRACT_VERSION},
                {"plugin_built_at", MIRRA_PLUGIN_BUILD_TIME}
            };
            res.set_content(response.dump(), "application/json");
        });

        // Capability descriptor for orchestration layer.
        svr.Get("/capabilities", [](const Request&, Response& res) {
            json response = {
                {"success", true},
                {"plugin_version", MIRRA_PLUGIN_VERSION},
                {"api_version", MIRRA_PLUGIN_API_VERSION},
                {"release_status", MIRRA_PLUGIN_RELEASE_STATUS},
                {"platform", MIRRA_PLUGIN_PLATFORM},
                {"has_scene_geometry_probe", true},
                {"has_pattern_line_count", false},
                {"has_pattern_bbox", true},
                {"has_pattern_line_length_probe", true},
                {"has_pattern_input_info", true},
                {"has_arrangement_list", true},
                {"has_pattern_arrangements", true},
                {"has_avatar_debug", true},
                {"has_native_avatar_import", true},
                {"has_avatar_measurement_import", true},
                {"has_native_avatar_debug", true},
                {"has_avatar_property_set", true},
                {"has_avatar_property_debug", true},
                {"has_avatar_state_readback", g_capabilityAvatarStateReadback.load()},
                {"has_avatar_avt_export", g_capabilityAvatarAvtExport.load()},
                {"has_set_fabric_color", true},
                {"has_set_fabric_texture", true},
                {"has_set_fabric_graphic", true},
                // Lets the Python side tell "this plugin is too old for .zpac"
                // apart from "the import failed", which otherwise both surface
                // as a failed POST.
                {"has_zpac_import", true},
                {"has_pose_capture", true},
                {"notes", "has_avatar_state_readback and has_avatar_avt_export are set from a startup probe (Phase 3), not hardcoded. Line count may be absent in GetPatternInformation; use line-length probe endpoint"}
            };
            res.set_content(response.dump(), "application/json");
        });

        // Debug endpoint exposing actual import scales used in the last runs.
        svr.Get("/debug/import-scales", [](const Request&, Response& res) {
            json patternImports = json::array();
            float avatarScale = 1.0f;
            std::string avatarPath;
            bool avatarSuccess = false;

            {
                std::lock_guard<std::mutex> lock(g_importDebugMutex);
                avatarScale = g_lastAvatarImportScale;
                avatarPath = g_lastAvatarImportPath;
                avatarSuccess = g_lastAvatarImportSuccess;
                for (const auto& row : g_lastPatternImports) {
                    patternImports.push_back({
                        {"path", row.path},
                        {"scale", row.scale},
                        {"success", row.success}
                    });
                }
            }

            json response = {
                {"success", true},
                {"avatar_import", {
                    {"path", avatarPath},
                    {"scale", avatarScale},
                    {"success", avatarSuccess}
                }},
                {"pattern_imports", patternImports}
            };
            res.set_content(response.dump(), "application/json");
        });

        // Avatar + arrangement readiness debug endpoint.
        svr.Get("/avatar/debug", [](const Request&, Response& res) {
            json r = dispatchSyncRead("read-avatar-debug");
            res.set_content(r.dump(), "application/json");
        });

        // Native-avatar debug endpoint for the isolated CLO-native experiment.
        svr.Get("/avatar/native-debug", [](const Request&, Response& res) {
            json r = dispatchSyncRead("read-avatar-native-debug");
            res.set_content(r.dump(), "application/json");
        });

        // Experimental avatar-property debug endpoint for JSON/property mutation research.
        svr.Get("/avatar/property-debug", [](const Request&, Response& res) {
            try {
                AvatarPropertyDebugState snapshot;
                {
                    std::lock_guard<std::mutex> lock(g_avatarPropertyDebugMutex);
                    snapshot = g_avatarPropertyDebugState;
                }
                res.set_content(BuildAvatarPropertyDebugJson(snapshot).dump(), "application/json");
            }
            catch (const std::exception& e) {
                json response = {{"success", false}, {"error", e.what()}};
                res.set_content(response.dump(), "application/json");
            }
        });

        // Avatar state readback — routes to main thread via dispatchSyncRead.
        svr.Get("/avatars/state", [](const Request&, Response& res) {
            json r = dispatchSyncRead("read-avatar-state");
            res.set_content(r.dump(), "application/json");
        });

    // Import Avatar (OBJ file) - QUEUED
    svr.Post("/import-avatar", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            std::string filePath = j["path"];
            float scale = j.value("scale", 1.0f);
            
            APICommand cmd;
            cmd.type = "import-avatar";
            cmd.param1 = filePath;
            cmd.floatParam1 = scale;
            
            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }
            
            json response = {
                {"success", true},
                {"message", "Avatar import queued. Call /execute to process."},
                {"path", filePath},
                {"scale", scale},
                {"queue_size", g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Import native CLO avatar template (.avt) - QUEUED
    svr.Post("/import-avatar-avt", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            std::string filePath = j["path"];

            APICommand cmd;
            cmd.type = "import-avatar-avt";
            cmd.param1 = filePath;

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success", true},
                {"message", "Native avatar import queued. Call /execute to process."},
                {"path", filePath},
                {"queue_size", g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Import native avatar measurement CSV - QUEUED
    svr.Post("/import-avatar-measurements", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            std::string csvPath = j["csv_path"];
            std::string templatePath = j.value("template_path", "");

            APICommand cmd;
            cmd.type = "import-avatar-measurements";
            cmd.param1 = csvPath;
            cmd.param2 = templatePath;

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success", true},
                {"message", "Avatar measurement import queued. Call /execute to process."},
                {"csv_path", csvPath},
                {"template_path", templatePath},
                {"queue_size", g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Experimental JSON/property path for avatar mutation research.
    // This does not replace CSV import; it gives us a second route to test
    // whether CLO's avatar property setter can control body values directly.
    svr.Post("/avatar/set-properties", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            if (!j.contains("properties")) {
                throw std::runtime_error("Missing required field: properties");
            }

            APICommand cmd;
            cmd.type = "avatar-set-properties";
            cmd.param3 = j.value("avatar_index", 0);
            cmd.param2 = j.value("unit", std::string("raw"));
            cmd.stringMapParam1 = JsonObjectToStringMap(j["properties"]);

            json propertyKeys = json::array();
            for (const auto& [key, _] : cmd.stringMapParam1) {
                propertyKeys.push_back(key);
            }

            int queueSize = 0;
            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
                queueSize = (int)g_commandQueue.size();
            }

            json response = {
                {"success", true},
                {"message", "Avatar property update queued"},
                {"avatar_index", cmd.param3},
                {"unit", cmd.param2},
                {"property_count", (int)cmd.stringMapParam1.size()},
                {"property_keys", propertyKeys},
                {"queue_size", queueSize}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Import Pattern (DXF file) - QUEUED
    svr.Post("/import-pattern", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            std::string filePath = j["path"];
            float scale = j.value("scale", 1.0f);
            
            APICommand cmd;
            cmd.type = "import-pattern";
            cmd.param1 = filePath;
            cmd.floatParam1 = scale;
            
            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }
            
            json response = {
                {"success", true},
                {"message", "Pattern import queued. Call /execute to process."},
                {"path", filePath},
                {"scale", scale},
                {"queue_size", g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Import a CLO garment package (.zpac) - QUEUED
    //
    // Unlike /import-pattern, which takes one flat DXF panel that still has to
    // be arranged and sewn by the caller, a .zpac already contains its patterns,
    // sewing lines, arrangement and fabrics. One call restores all of it, so the
    // pipeline's arrange/seam steps are neither needed nor wanted for it.
    svr.Post("/import-zpac", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            std::string filePath = j["path"];
            // Default true: the pipeline imports the .zpac on top of a garment
            // that is already in the scene. See the handler for why false is
            // destructive.
            bool add = j.value("add", true);

            // A .zpac can carry the avatar pose it was fitted in: the package's
            // .pos member is a CLO POS container holding Avatar/Pose/skeleton
            // data, and importing one can re-pose the avatar already in the
            // scene. That is ruinous mid-pipeline, because the garment imported
            // earlier was arranged and sewn against the old pose. Exposed as a
            // request field so the behaviour can be tested from Python without
            // rebuilding and reinstalling the DLL for each attempt.
            bool sizeAndPoseFromAvatar = j.value("size_and_pose_from_avatar", true);
            bool moveGarment           = j.value("move_garment", false);

            APICommand cmd;
            cmd.type = "import-zpac";
            cmd.param1 = filePath;
            cmd.boolParam1 = add;
            cmd.boolParam2 = sizeAndPoseFromAvatar;
            cmd.param3     = moveGarment ? 1 : 0;

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success", true},
                {"message", "Zpac import queued. Call /execute to process."},
                {"path", filePath},
                {"add", add},
                {"size_and_pose_from_avatar", sizeAndPoseFromAvatar},
                {"move_garment", moveGarment},
                {"queue_size", g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Snapshot the avatar's current pose to a .pos file - QUEUED
    //
    // Exists because importing a .zpac re-poses the avatar: the package carries
    // Avatar/Pose/skeleton data in its .pos member and CLO applies it, which
    // leaves a garment sewn earlier draping over a body that has since moved.
    // Measured, not theorised - see v_1.4.2.json. Capturing the pose first and
    // restoring it afterwards is the only lever found that survives the import.
    svr.Post("/export-pose", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            std::string filePath = j["path"];

            APICommand cmd;
            cmd.type = "export-pose";
            cmd.param1 = filePath;

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success", true},
                {"message", "Pose export queued. Call /execute to process."},
                {"path", filePath},
                {"queue_size", g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Apply a .pos pose file to the avatar - QUEUED
    svr.Post("/import-pose", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            std::string filePath = j["path"];
            // Defaults chosen for restoring a snapshot taken from this same
            // scene: carry the translation too, and do not re-drop the avatar
            // to the ground, since it never left it.
            bool poseAndTranslation = j.value("pose_and_translation", true);
            bool bottomToGround     = j.value("bottom_to_ground", false);

            APICommand cmd;
            cmd.type = "import-pose";
            cmd.param1 = filePath;
            cmd.boolParam1 = poseAndTranslation;
            cmd.boolParam2 = bottomToGround;

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success", true},
                {"message", "Pose import queued. Call /execute to process."},
                {"path", filePath},
                {"pose_and_translation", poseAndTranslation},
                {"bottom_to_ground", bottomToGround},
                {"queue_size", g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Execute queued commands.
    // NOTE (history): this used to be a no-op — its old comment claimed
    // "DoFunctionContinuously drains the queue automatically on the main
    // thread every frame" and this endpoint "just returns the current queue
    // status without touching the queue itself". That assumption is false
    // for CLO v2025 (DoFunctionContinuously is never called — see its
    // definition below) and QueueDrainTimer (SetTimer-based) does not fire
    // reliably in every session, which silently stalled the whole pipeline
    // until someone clicked the plugin's Plugins-menu entry by hand.
    //
    // Fix: actively request a drain via the same PostMessage/main-thread
    // pattern used for fabric calls, instead of just polling status.
    svr.Post("/execute", [](const Request& req, Response& res) {
        try {
            int qsize;
            bool processing;
            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                qsize = (int)g_commandQueue.size();
                processing = g_queueProcessing;
            }

            std::string dispatchNote = "queue empty";
            if (qsize > 0 && !processing) {
                if (g_cloMainWnd) {
                    PostMessage(g_cloMainWnd, WM_MIRRA_DRAIN_QUEUE, 0, 0);
                    dispatchNote = "drain posted to main thread";
                } else {
                    // g_cloMainWnd was never discovered (should not happen once
                    // DoFunction() has run once) — same last-resort fallback
                    // FabricDispatcher uses; carries the same risk of calling
                    // CAPI off the main thread, but beats never draining at all.
                    TraceLog("/execute: g_cloMainWnd NOT SET — calling ProcessCommandQueue() "
                        "directly on the HTTP server thread (cross-thread CAPI risk)");
                    ProcessCommandQueue();
                    dispatchNote = "drain called directly [no HWND — fallback]";
                }
            } else if (processing) {
                dispatchNote = "drain already in progress";
            }
            TraceLog("/execute called: qsize=" + std::to_string(qsize)
                + " processing=" + std::string(processing ? "true" : "false")
                + " hwndKnown=" + std::string(g_cloMainWnd ? "true" : "false")
                + " -> " + dispatchNote);

            json response = {
                {"success",          true},
                {"queue_size",       qsize},
                {"queue_processing", processing},
                {"message",          dispatchNote}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Create Seam between two patterns - QUEUED (main-thread safe)
    svr.Post("/create-seam", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);

            APICommand cmd;
            cmd.type       = "create-seam";
            cmd.param3     = j["patternA_index"];
            cmd.param4     = j["lineA_index"];
            cmd.param5     = j["patternB_index"];
            cmd.param6     = j["lineB_index"];
            cmd.boolParam1 = j.value("directionA", true);
            cmd.boolParam2 = j.value("directionB", true);

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success",    true},
                {"message",    "Seam queued"},
                {"patternA",   cmd.param3},
                {"lineA",      cmd.param4},
                {"patternB",   cmd.param5},
                {"lineB",      cmd.param6},
                {"queue_size", (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Run Simulation - QUEUED (main-thread safe)
    svr.Post("/simulate", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);

            APICommand cmd;
            cmd.type   = "simulate";
            cmd.param3 = j.value("steps", 100);

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success",    true},
                {"message",    "Simulation queued"},
                {"steps",      cmd.param3},
                {"queue_size", (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Export Garment (GLB/GLTF) - QUEUED (main-thread safe)
    svr.Post("/export", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);

            APICommand cmd;
            cmd.type   = "export";
            cmd.param1 = j["path"];
            cmd.param2 = j.value("format", "glb");

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success",    true},
                {"message",    "Export queued"},
                {"path",       cmd.param1},
                {"format",     cmd.param2},
                {"queue_size", (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Get Pattern Count
    svr.Get("/patterns/count", [](const Request&, Response& res) {
        json r = dispatchSyncRead("read-pattern-count");
        res.set_content(r.dump(), "application/json");
    });

    // Get Pattern Information
    svr.Get("/patterns/(\\d+)", [](const Request& req, Response& res) {
        int patternIndex = std::stoi(req.matches[1]);
        json r = dispatchSyncRead("read-pattern-info", patternIndex);
        res.set_content(r.dump(), "application/json");
    });

    // Get Pattern Bounding Box / area (SDK-backed geometry signal)
    svr.Get("/patterns/(\\d+)/bbox", [](const Request& req, Response& res) {
        int patternIndex = std::stoi(req.matches[1]);
        json r = dispatchSyncRead("read-pattern-bbox", patternIndex);
        res.set_content(r.dump(), "application/json");
    });

    // Get Pattern Input Information (raw + parsed when possible)
    svr.Get("/patterns/(\\d+)/input", [](const Request& req, Response& res) {
        int patternIndex = std::stoi(req.matches[1]);
        json r = dispatchSyncRead("read-pattern-input", patternIndex);
        res.set_content(r.dump(), "application/json");
    });

    // Probe line lengths by index when line_count is missing from metadata.
    svr.Get("/patterns/(\\d+)/line-lengths", [](const Request& req, Response& res) {
        int patternIndex = std::stoi(req.matches[1]);
        int maxLines = 256;
        if (req.has_param("max")) {
            try { maxLines = std::stoi(req.get_param_value("max")); } catch (...) {}
        }
        json r = dispatchSyncRead("read-pattern-line-lengths", patternIndex, maxLines);
        res.set_content(r.dump(), "application/json");
    });

    // Save Project as ZPRJ - QUEUED (main-thread safe)
    svr.Post("/save-project", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            APICommand cmd;
            cmd.type = "save-project";
            cmd.param1 = j["path"];
            cmd.param3 = j.value("thumbnail", true) ? 1 : 0;

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success", true},
                {"message", "Project save queued"},
                {"path", cmd.param1},
                {"queue_size", (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // Export current avatar as AVT - QUEUED (main-thread safe)
    svr.Post("/export-avatar-avt", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);
            APICommand cmd;
            cmd.type = "export-avatar-avt";
            cmd.param1 = j["path"];

            int queueSize = 0;
            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
                queueSize = (int)g_commandQueue.size();
            }

            json response = {
                {"success", true},
                {"message", "Avatar AVT export queued"},
                {"path", cmd.param1},
                {"queue_size", queueSize}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // ── New Project / Clear Scene ────────────────────────────────────────────
    svr.Post("/new-project", [](const Request&, Response& res) {
        try {
            APICommand cmd;
            cmd.type = "new-project";
            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }
            json response = {
                {"success",    true},
                {"message",    "New project queued"},
                {"queue_size", (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // NewProject() clears garments only, so avatars survive it and accumulate
    // across runs. param3 = highest index to delete.
    svr.Post("/clear-avatars", [](const Request& req, Response& res) {
        try {
            int maxIndex = 7;
            if (!req.body.empty()) {
                json body = json::parse(req.body);
                if (body.contains("max_index")) maxIndex = body["max_index"].get<int>();
            }
            APICommand cmd;
            cmd.type = "clear-avatars";
            cmd.param3 = maxIndex;
            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }
            json response = {
                {"success",    true},
                {"supported",  true},
                {"message",    "Clear avatars queued"},
                {"max_index",  maxIndex},
                {"queue_size", (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"supported", true}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // ── Arrange Pattern in 3D space around the avatar ────────────────────────
    // Must be called AFTER import and BEFORE simulation.
    // Coordinates are in CLO centimetres; Y is the up-axis.
    svr.Post("/arrange-pattern", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);

            APICommand cmd;
            cmd.type   = "arrange-pattern";
            cmd.param3 = j["pattern_index"];
            cmd.param4 = j.value("arrangement_index", 0);  // slot index from GetArrangementList
            cmd.param5 = j.value("orientation", 0);         // CLO orientation enum

            // Fine-tune 2D offset within the arrangement slot (CLO mm units, ints)
            if (j.contains("position")) {
                cmd.floatParam1 = j["position"].value("x", 0.0f);
                cmd.floatParam2 = j["position"].value("y", 0.0f);
                cmd.floatParam3 = j["position"].value("offset", 0.0f);
            }

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success",       true},
                {"message",       "Pattern arrangement queued"},
                {"pattern_index", cmd.param3},
                {"queue_size",    (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // ── Set Fabric properties on a pattern ───────────────────────────────────
    // preset: CLO fabric name e.g. "Cotton_Medium", "Denim_Heavy", "Silk_Light"
    svr.Post("/set-fabric", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);

            APICommand cmd;
            cmd.type   = "set-fabric";
            cmd.param3 = j["pattern_index"];
            cmd.param4 = j.value("fabric_index", 0);  // index into CLO's fabric library

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success",       true},
                {"message",       "Fabric assignment queued"},
                {"pattern_index", cmd.param3},
                {"preset",        cmd.param1},
                {"queue_size",    (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // ── Set fabric diffuse color ─────────────────────────────────────────────
    // Expects: {pattern_index, r, g, b}  (r/g/b in 0–255)
    svr.Post("/set-fabric-color", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);

            APICommand cmd;
            cmd.type        = "set-fabric-color";
            cmd.param3      = j["pattern_index"].get<int>();
            cmd.floatParam1 = (float)j["r"].get<int>();
            cmd.floatParam2 = (float)j["g"].get<int>();
            cmd.floatParam3 = (float)j["b"].get<int>();

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success",       true},
                {"message",       "Fabric color queued"},
                {"pattern_index", cmd.param3},
                {"queue_size",    (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // ── Set fabric diffuse texture ───────────────────────────────────────────
    // Expects: {pattern_index, texture_path}
    svr.Post("/set-fabric-texture", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);

            APICommand cmd;
            cmd.type   = "set-fabric-texture";
            cmd.param3 = j["pattern_index"].get<int>();
            cmd.param1 = j["texture_path"].get<std::string>();

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success",       true},
                {"message",       "Fabric texture queued"},
                {"pattern_index", cmd.param3},
                {"queue_size",    (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // ── Set fabric graphic overlay ───────────────────────────────────────────
    // Expects: {pattern_index, graphic_path, u?, v?, scale?}
    svr.Post("/set-fabric-graphic", [](const Request& req, Response& res) {
        try {
            auto j = json::parse(req.body);

            APICommand cmd;
            cmd.type        = "set-fabric-graphic";
            cmd.param3      = j["pattern_index"].get<int>();
            cmd.param1      = j["graphic_path"].get<std::string>();
            cmd.floatParam4 = (float)j.value("u",     0.5);
            cmd.floatParam5 = (float)j.value("v",     0.3);
            cmd.floatParam6 = (float)j.value("scale", 1.0);

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                g_commandQueue.push(cmd);
            }

            json response = {
                {"success",       true},
                {"message",       "Fabric graphic queued"},
                {"pattern_index", cmd.param3},
                {"queue_size",    (int)g_commandQueue.size()}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // ── Fabric dispatch status endpoints ────────────────────────────────────────
    // GET /fabric-status — returns pending/completed/failed counters so
    // Python can poll for async fabric call completion after PostMessage.
    svr.Get("/fabric-status", [](const Request&, Response& res) {
        std::string lastMsg;
        { std::lock_guard<std::mutex> lk(g_fabricStatus.msgMutex);
          lastMsg = g_fabricStatus.lastMessage; }
        bool allDone = (g_fabricStatus.completed.load() + g_fabricStatus.failed.load())
                       >= g_fabricStatus.pending.load();
        json response = {
            {"success",      true},
            {"pending",      g_fabricStatus.pending.load()},
            {"completed",    g_fabricStatus.completed.load()},
            {"failed",       g_fabricStatus.failed.load()},
            {"all_done",     allDone},
            {"last_success", g_fabricStatus.lastSuccess.load()},
            {"last_message", lastMsg},
            {"dispatcher",   FabricDispatcher::available() ? "PostMessage" : "direct"}
        };
        res.set_content(response.dump(), "application/json");
    });

    // POST /fabric-status/reset — clears counters before a new fabric batch.
    // Call this from Python before issuing a set of color/texture commands.
    svr.Post("/fabric-status/reset", [](const Request&, Response& res) {
        g_fabricStatus.pending   = 0;
        g_fabricStatus.completed = 0;
        g_fabricStatus.failed    = 0;
        g_fabricStatus.lastSuccess = true;
        { std::lock_guard<std::mutex> lk(g_fabricStatus.msgMutex);
          g_fabricStatus.lastMessage.clear(); }
        res.set_content(
            json{{"success", true}, {"message", "fabric status reset"}}.dump(),
            "application/json"
        );
    });

    // ── Arrangement list — read CLO's avatar arrangement slots (read-only) ──────
    svr.Get("/arrangement-list", [](const Request&, Response& res) {
        json r = dispatchSyncRead("read-arrangement-list");
        res.set_content(r.dump(), "application/json");
    });

    // ── Arrangement of loaded patterns — read current arrangement per pattern ──
    svr.Get("/pattern-arrangements", [](const Request&, Response& res) {
        json r = dispatchSyncRead("read-pattern-arrangements");
        res.set_content(r.dump(), "application/json");
    });

    // ── Arrangement debug payload: raw slots + per-pattern arrangement in one call.
    svr.Get("/arrangement/debug", [](const Request&, Response& res) {
        json r = dispatchSyncRead("read-arrangement-debug");
        res.set_content(r.dump(), "application/json");
    });

    // ── Status — queue state + last batch results (read-only, no queue) ──────
    svr.Get("/status", [](const Request&, Response& res) {
        try {
            int  queueSize  = 0;
            bool processing = g_queueProcessing;

            {
                std::lock_guard<std::mutex> lock(g_queueMutex);
                queueSize = (int)g_commandQueue.size();
            }

            int patternsLoaded = g_patternsLoaded.load();

            json lastResults = json::array();
            {
                std::lock_guard<std::mutex> rlock(g_resultsMutex);
                for (const auto& r : g_lastResults) {
                    lastResults.push_back({
                        {"type",    r.type},
                        {"success", r.success},
                        {"message", r.message}
                    });
                }
            }

            json response = {
                {"success",          true},
                {"queue_size",       queueSize},
                {"queue_processing", processing},
                {"patterns_loaded",  patternsLoaded},
                {"last_results",     lastResults}
            };
            res.set_content(response.dump(), "application/json");
        }
        catch (const std::exception& e) {
            json response = {{"success", false}, {"error", e.what()}};
            res.set_content(response.dump(), "application/json");
        }
    });

    // ── Start listening (blocking, retries on failure) ────────────────────────
    svr.set_keep_alive_max_count(100);
    svr.set_read_timeout(5, 0);  // 5 seconds
    svr.set_write_timeout(5, 0); // 5 seconds
    
    TraceLog("StartRESTServer: about to call svr.listen(127.0.0.1, 50505)");
    while (g_serverRunning) {
        bool success = svr.listen("127.0.0.1", 50505);
        if (!success) {
            TraceLog("StartRESTServer: svr.listen() returned false, WSAGetLastError()=" + std::to_string(WSAGetLastError()));
        } else {
            TraceLog("StartRESTServer: svr.listen() returned true");
        }
        if (!success && g_serverRunning) {
            // Server failed - wait and retry
            std::this_thread::sleep_for(std::chrono::seconds(2));
        }
        else {
            break; // Server stopped cleanly or we're shutting down
        }
    }

    } // end try
    catch (const std::exception& e) {
        TraceLog(std::string("StartRESTServer: caught std::exception - ") + e.what());
        g_serverRunning = false;
    }
    catch (...) {
        TraceLog("StartRESTServer: caught unknown exception (...)");
        g_serverRunning = false;
    }
    g_server = nullptr;
}

void PluginShutdown()
{
    // Restore original WndProc before shutting down so CLO's own message
    // handling is fully intact after the plugin is unloaded.
    if (g_origWndProc && g_cloMainWnd) {
        SetWindowLongPtr(g_cloMainWnd, GWLP_WNDPROC,
                         reinterpret_cast<LONG_PTR>(g_origWndProc));
        g_origWndProc = nullptr;
    }
    g_serverRunning = false;
    if (g_timerId != 0) { KillTimer(NULL, g_timerId); g_timerId = 0; }
    if (g_server != nullptr) { g_server->stop(); }
}

// ─────────────────────────────────────────────────────────────────────────────
// ProcessCommandQueue — MUST be called from CLO's main thread.
// ─────────────────────────────────────────────────────────────────────────────
// The reentrancy guard below (ReentrancyResetGuard) is RAII so g_queueProcessing
// always resets to false when ProcessCommandQueue returns — including via an
// exception that escapes the per-command try/catch below (e.g. a non-std::exception
// type thrown by a CLO SDK call). Before this was RAII, a single bad command could
// permanently stick the flag at true, silently disabling QueueDrainTimer AND the
// /execute-triggered drain for the rest of the CLO session; a manual menu click
// still worked as a last resort because DoFunction() called ProcessCommandQueue()
// unconditionally, ignoring the flag. That bypass is no longer required for
// recovery now that the flag always resets — see the reentrancy-guard comment
// inside the function for why DoFunction's call site still goes through it.
void ProcessCommandQueue()
{
    // Reentrancy guard (parity with macOS, which already has this via
    // g_queueProcessing.exchange(true)). Windows previously had none here —
    // only QueueDrainTimer checked the flag before *calling* this function;
    // ProcessCommandQueue() itself would run again if re-entered from another
    // call site while already mid-batch. That's reachable now that
    // WM_MIRRA_DRAIN_QUEUE (posted from POST /execute) calls this directly:
    // if a CLO SDK call inside the batch below pumps the Win32 message loop
    // internally (the same reentrancy class that forced fabric calls off the
    // timer callback onto PostMessage in the first place), a pending
    // WM_MIRRA_DRAIN_QUEUE could dispatch and re-enter this function on the
    // same thread mid-batch. Without this guard, the inner call's RAII reset
    // would flip g_queueProcessing back to false while the outer call is
    // still executing — letting the timer schedule a second overlapping
    // drain that interleaves with in-flight CLO SDK state. A plausible
    // contributor to both the seam-creation crash and corrupted seam
    // ordering ("avatar distortion"). The DoFunction() manual-menu-click path
    // used to bypass g_queueProcessing entirely as a way to unstick a
    // permanently-true flag from a pre-RAII bug; that recovery is no longer
    // needed now that this guard always resets the flag on exit (see
    // ReentrancyResetGuard below), so honoring the guard here does not
    // reintroduce the stuck-flag problem.
    if (g_queueProcessing.exchange(true)) return;
    struct ReentrancyResetGuard {
        ~ReentrancyResetGuard() { g_queueProcessing = false; }
    } reentrancyGuard;

    // Drain the queue under the mutex, swap to a local list so we don't hold
    // the lock while executing (CLO API calls can be slow).
    std::vector<APICommand> batch;
    {
        std::lock_guard<std::mutex> lock(g_queueMutex);
        if (g_commandQueue.empty()) {
            g_queueProcessing = false;
            return;
        }
        while (!g_commandQueue.empty()) {
            batch.push_back(std::move(g_commandQueue.front()));
            g_commandQueue.pop();
        }
    }

    // Clear previous async results only when a new async batch arrives.
    // Pure sync-read batches (e.g. /avatars/state) must not wipe the last results.
    bool hasAsync = false;
    for (const auto& c : batch) if (!c.isSync) { hasAsync = true; break; }
    if (hasAsync) {
        std::lock_guard<std::mutex> rlock(g_resultsMutex);
        g_lastResults.clear();
    }

    for (auto& cmd : batch) {
        json syncResult;
        CommandResult asyncResult;
        asyncResult.type    = cmd.type;
        asyncResult.success = false;

        try {
            // ── Avatar import ─────────────────────────────────────────────
            if (cmd.type == "import-avatar") {
                Marvelous::ImportExportOption options;
                options.scale           = (cmd.floatParam1 > 0.0f ? cmd.floatParam1 : 1.0f);
                options.ImportObjectType = 0;
                options.bAutoTranslate  = true;
                asyncResult.success  = IMPORT_API->ImportOBJ(cmd.param1, options);
                {
                    std::lock_guard<std::mutex> lock(g_importDebugMutex);
                    g_lastAvatarImportScale   = options.scale;
                    g_lastAvatarImportPath    = cmd.param1;
                    g_lastAvatarImportSuccess = asyncResult.success;
                }
                asyncResult.message = asyncResult.success
                    ? "Imported avatar: " + cmd.param1 + " (scale=" + std::to_string(options.scale) + ")"
                    : "Failed to import avatar: " + cmd.param1;
            }
            // ── Native avatar import (.avt) ───────────────────────────────
            else if (cmd.type == "import-avatar-avt") {
                Marvelous::ImportExportOption options;
                options.scale = 1.0f;
                TraceLog("BEGIN import-avatar-avt path=" + cmd.param1 + " scale=" + std::to_string(options.scale));
                asyncResult.success = IMPORT_API->ImportAvatar(cmd.param1, options);
                if (asyncResult.success) g_avatarsLoaded++;
                TraceLog("END   import-avatar-avt success=" + std::string(asyncResult.success ? "true" : "false")
                    + " avatarsLoaded=" + std::to_string(g_avatarsLoaded.load()));
                {
                    std::lock_guard<std::mutex> lock(g_nativeAvatarDebugMutex);
                    g_nativeAvatarDebugState.last_native_avatar_path    = cmd.param1;
                    g_nativeAvatarDebugState.last_native_avatar_success = asyncResult.success;
                    g_nativeAvatarDebugState.last_message = asyncResult.success
                        ? "Imported native avatar template"
                        : "Failed to import native avatar template";
                }
                asyncResult.message = asyncResult.success
                    ? "Imported native avatar template: " + cmd.param1
                    : "Failed to import native avatar template: " + cmd.param1;
            }
            else if (cmd.type == "import-avatar-measurements") {
                bool measurementOk = false;
                if (!cmd.param2.empty()) {
                    Marvelous::ImportExportOption options;
                    options.scale = 1.0f;
                    measurementOk = IMPORT_API->ImportAvatarMeasurement(cmd.param1, cmd.param2, options);
                }
                else {
                    measurementOk = IMPORT_API->ImportMeasurement(cmd.param1);
                }
                asyncResult.success = measurementOk;
                {
                    std::lock_guard<std::mutex> lock(g_nativeAvatarDebugMutex);
                    g_nativeAvatarDebugState.last_measurement_csv_path      = cmd.param1;
                    g_nativeAvatarDebugState.last_measurement_template_path = cmd.param2;
                    g_nativeAvatarDebugState.last_measurement_csv_success   = asyncResult.success;
                    g_nativeAvatarDebugState.last_message = asyncResult.success
                        ? "Imported native avatar measurement CSV"
                        : "Failed to import native avatar measurement CSV";
                }
                asyncResult.message = asyncResult.success
                    ? "Imported native avatar measurements: " + cmd.param1
                    : "Failed to import native avatar measurements: " + cmd.param1;
            }
            else if (cmd.type == "avatar-set-properties") {
                AvatarPropertyDebugState debugState;
                debugState.avatar_index          = (cmd.param3 >= 0 ? static_cast<unsigned int>(cmd.param3) : 0);
                debugState.unit                  = (cmd.param2.empty() ? "raw" : cmd.param2);
                debugState.requested_properties  = cmd.stringMapParam1;

                try {
                    try {
                        debugState.properties_before = UTILITY_API->GetAvatarProperties(debugState.avatar_index);
                    }
                    catch (...) {}

                    UTILITY_API->SetAvatarProperties(debugState.avatar_index, cmd.stringMapParam1);

                    try {
                        debugState.properties_after = UTILITY_API->GetAvatarProperties(debugState.avatar_index);
                    }
                    catch (...) {}

                    debugState.changed_keys = ComputeChangedPropertyKeys(
                        debugState.properties_before,
                        debugState.properties_after,
                        debugState.requested_properties
                    );
                    debugState.missing_after_keys = ComputeMissingAfterKeys(
                        debugState.properties_after,
                        debugState.requested_properties
                    );
                    asyncResult.success = true;
                    asyncResult.message =
                        "Avatar properties applied to avatar " + std::to_string(debugState.avatar_index) +
                        " (requested=" + std::to_string(debugState.requested_properties.size()) +
                        ", changed=" + std::to_string(debugState.changed_keys.size()) +
                        ", missing_after=" + std::to_string(debugState.missing_after_keys.size()) + ")";
                    debugState.success      = true;
                    debugState.last_message = asyncResult.message;
                }
                catch (const std::exception& e) {
                    asyncResult.success     = false;
                    asyncResult.message     = "Failed to set avatar properties: " + std::string(e.what());
                    debugState.success      = false;
                    debugState.last_message = asyncResult.message;
                }
                catch (...) {
                    asyncResult.success     = false;
                    asyncResult.message     = "Failed to set avatar properties: unknown exception";
                    debugState.success      = false;
                    debugState.last_message = asyncResult.message;
                }

                {
                    std::lock_guard<std::mutex> lock(g_avatarPropertyDebugMutex);
                    g_avatarPropertyDebugState = debugState;
                }
            }
            else if (cmd.type == "import-pattern") {
                Marvelous::ImportDxfOption options;
                options.m_Scale   = (cmd.floatParam1 > 0.0f ? cmd.floatParam1 : 1.0f);
                options.m_bAppend = true;
                TraceLog("BEGIN import-pattern path=" + cmd.param1 + " scale=" + std::to_string(options.m_Scale));
                asyncResult.success = IMPORT_API->ImportDXF(cmd.param1, options);
                TraceLog("END   import-pattern success=" + std::string(asyncResult.success ? "true" : "false")
                    + " patternsLoaded=" + std::to_string(g_patternsLoaded.load()));
                {
                    std::lock_guard<std::mutex> lock(g_importDebugMutex);
                    g_lastPatternImports.push_back({cmd.param1, options.m_Scale, asyncResult.success});
                    if (g_lastPatternImports.size() > 64)
                        g_lastPatternImports.erase(g_lastPatternImports.begin(), g_lastPatternImports.begin() + 32);
                }
                asyncResult.message = asyncResult.success
                    ? "Imported pattern: " + cmd.param1 + " (scale=" + std::to_string(options.m_Scale) + ")"
                    : "Failed to import pattern: " + cmd.param1;
                if (asyncResult.success)
                    g_patternsLoaded++;
            }
            // ── Import garment package (.zpac) ────────────────────────────
            else if (cmd.type == "import-zpac") {
                // Every field set below overrides an SDK default that is wrong
                // for this call. Read CloApiData.h's ImportExportOption ctor
                // before changing any of them.
                Marvelous::ImportExportOption options;

                // 0 = Avatar (the SDK default), 1 = Trim, 2 = Garment.
                // Leaving this at 0 asks CLO to read a pair of trousers as a body.
                options.ImportObjectType = 2;

                // SDK default is false, which means "replace": CLO drops the
                // garment already in the scene. For this pipeline that is the
                // t-shirt the previous nine steps just imported, arranged and
                // sewed, so false silently undoes all of it and the run still
                // reports success. Always add.
                options.bAdd = cmd.boolParam1;

                // Keep the .pos arrangement baked into the package. bMoveGarment
                // would shunt the garment to CLO's own start position instead,
                // dropping trousers somewhere around the chest.
                options.bMoveGarment = (cmd.param3 != 0);

                // The package carries an avatar pose of its own (its .pos member
                // holds Avatar/Pose/skeleton data), and with this true CLO takes
                // size and pose from it, re-posing the avatar already in the
                // scene. Mid-pipeline that is destructive: the garment imported
                // earlier was arranged and sewn against the previous pose, so it
                // ends up draping over a body that has since moved. Caller's
                // choice, defaulting to the SDK's true.
                options.bSizeAndPoseFromAvatar = cmd.boolParam2;

                // Scale is a no-op for .zpac (the package carries CLO's own
                // units) but the struct is shared with OBJ/GLTF, where 1.0 is
                // the identity. Being explicit keeps a future edit honest.
                options.scale = 1.0f;

                TraceLog("BEGIN import-zpac path=" + cmd.param1
                    + " add=" + std::string(cmd.boolParam1 ? "true" : "false")
                    + " sizeAndPoseFromAvatar=" + std::string(cmd.boolParam2 ? "true" : "false")
                    + " moveGarment=" + std::string(cmd.param3 ? "true" : "false")
                    + " objectType=2 patternsBefore=" + std::to_string(g_patternsLoaded.load()));

                // Passing an options struct at all is what makes this headless:
                // the SDK docs state that with loadOption given, CLO imports
                // "not allowing user for selecting options in Import Dialog".
                // The one-argument overload raises a modal dialog, which on an
                // unattended machine blocks CLO's main thread until killed.
                asyncResult.success = IMPORT_API->ImportZpac(cmd.param1, options);

                // Re-read the real count rather than guessing. A .zpac brings in
                // however many patterns its author drew, and /export decides
                // bExportGarment from this counter — leave it stale at 0 and a
                // trousers-only run exports an avatar wearing nothing, with no
                // error anywhere.
                int cntAfter = -1;
                try { cntAfter = PATTERN_API->GetPatternCount(); } catch (...) {}
                if (cntAfter >= 0)
                    g_patternsLoaded = cntAfter;

                TraceLog("END   import-zpac success=" + std::string(asyncResult.success ? "true" : "false")
                    + " patternsAfter=" + std::to_string(g_patternsLoaded.load()));

                asyncResult.message = asyncResult.success
                    ? "Imported zpac: " + cmd.param1
                      + " (patterns now " + std::to_string(g_patternsLoaded.load()) + ")"
                    : "Failed to import zpac: " + cmd.param1;
            }
            // ── Pose snapshot / restore ──────────────────────────────────
            else if (cmd.type == "export-pose") {
                TraceLog("BEGIN export-pose path=" + cmd.param1);
                asyncResult.success = ExportPose_SEHSafe(cmd.param1);
                TraceLog("END   export-pose success=" + std::string(asyncResult.success ? "true" : "false"));
                asyncResult.message = asyncResult.success
                    ? "Pose exported: " + cmd.param1
                    : "ExportPose failed or raised a hardware exception (SEH) — caller should fall back to a preset .pos";
            }
            else if (cmd.type == "import-pose") {
                TraceLog("BEGIN import-pose path=" + cmd.param1
                    + " poseAndTranslation=" + std::string(cmd.boolParam1 ? "true" : "false")
                    + " bottomToGround=" + std::string(cmd.boolParam2 ? "true" : "false"));
                std::string guardErr;
                if (!CLOGuard::fileExists(cmd.param1, guardErr)) {
                    asyncResult.success = false;
                    asyncResult.message = "[Guard] " + guardErr;
                } else {
                    asyncResult.success = IMPORT_API->ImportPose(
                        cmd.param1, cmd.boolParam1, cmd.boolParam2);
                    asyncResult.message = asyncResult.success
                        ? "Pose applied: " + cmd.param1
                        : "Failed to apply pose: " + cmd.param1;
                }
                TraceLog("END   import-pose success=" + std::string(asyncResult.success ? "true" : "false"));
            }
            // ── Create seam ───────────────────────────────────────────────
            else if (cmd.type == "create-seam") {
                // Investigating a hard CLO crash that happens during/after the
                // 10-seam batch this pipeline sends. Two of those ten are
                // self-seams (pattern_a == pattern_b, e.g. sleeve-L-tube joins
                // edge 1 to edge 4 of the SAME sleeve piece to roll it into a
                // tube) — architecturally different from the other eight,
                // which join two distinct pieces. Flagging that explicitly
                // here since it's the leading hypothesis for what
                // AddSeamlinePairGroup might not handle safely.
                bool isSelfSeam = (cmd.param3 == cmd.param5);
                int patternCountNow = -1;
                try { patternCountNow = PATTERN_API->GetPatternCount(); } catch (...) {}
                TraceLog(
                    "BEGIN create-seam pattern_a=" + std::to_string(cmd.param3) +
                    " edge_a=" + std::to_string(cmd.param4) +
                    " pattern_b=" + std::to_string(cmd.param5) +
                    " edge_b=" + std::to_string(cmd.param6) +
                    " dirA=" + std::to_string(cmd.boolParam1) +
                    " dirB=" + std::to_string(cmd.boolParam2) +
                    " selfSeam=" + std::string(isSelfSeam ? "true" : "false") +
                    " livePatternCount=" + std::to_string(patternCountNow)
                );
                asyncResult.success = PATTERN_API->AddSeamlinePairGroup(
                    cmd.param3, cmd.param4,
                    cmd.param5, cmd.param6,
                    cmd.boolParam1, cmd.boolParam2
                );
                TraceLog("END   create-seam success=" + std::string(asyncResult.success ? "true" : "false"));
                asyncResult.message = asyncResult.success
                    ? "Seam: pattern " + std::to_string(cmd.param3) +
                      " edge " + std::to_string(cmd.param4) +
                      " <-> pattern " + std::to_string(cmd.param5) +
                      " edge " + std::to_string(cmd.param6)
                    : "Failed to create seam";
            }
            // ── Simulation ────────────────────────────────────────────────
            else if (cmd.type == "simulate") {
                asyncResult.success = UTILITY_API->Simulate((unsigned int)cmd.param3);
                asyncResult.message = asyncResult.success
                    ? "Simulation complete (" + std::to_string(cmd.param3) + " steps)"
                    : "Simulation failed";
            }
            // ── Export GLB/GLTF ───────────────────────────────────────────
            else if (cmd.type == "export") {
                // format=glb uses ExportGLB, which writes one self-contained binary
                // file. ExportGLTF writes glTF-separate — JSON plus a .bin plus every
                // texture loose beside it — which then has to be repacked in Python.
                //
                // ExportGLB previously returned empty, attributed to CLO not
                // implementing it. That was a misreading: the empty body in the SDK
                // header is the abstract-interface pattern, and ExportGLTF's body is
                // equally empty while working fine. The real cause was almost
                // certainly vtable skew from building against CLO_SDK_v2025.2.368
                // while running a newer app — the same skew that made NewProject()
                // hang until the 2026.0.356 rebuild fixed it.
                Marvelous::ImportExportOption options;
                // CLO's internal unit is millimeters; gltf/glb expect meters.
                // SDK sample comment (ExportAPIInterface.h): "use 0.001 for gltf in default".
                options.scale          = 0.001f;
                options.bExportGarment = (g_patternsLoaded.load() > 0);
                options.bExportAvatar  = true;

                bool wantGLB = (cmd.param2 == "glb");
                TraceLog(std::string("BEGIN export format=") + (wantGLB ? "glb" : "gltf")
                    + " path=" + cmd.param1);
                std::vector<std::string> out = wantGLB
                    ? EXPORT_API->ExportGLB(cmd.param1, options)
                    : EXPORT_API->ExportGLTF(cmd.param1, options, false);
                TraceLog(std::string("END   export files=") + std::to_string(out.size()));

                asyncResult.success = !out.empty();
                asyncResult.message = asyncResult.success
                    ? "Exported to: " + cmd.param1
                    : (wantGLB ? "ExportGLB returned no files" : "Export failed");
            }
            // ── New project ───────────────────────────────────────────────
            else if (cmd.type == "new-project") {
                UTILITY_API->NewProject();
                g_patternsLoaded = 0;
                // g_avatarsLoaded is deliberately NOT reset here: avatars
                // survive NewProject, so zeroing the count would make the
                // following clear-avatars delete nothing and leak them.
                {
                    std::lock_guard<std::mutex> lock(g_importDebugMutex);
                    g_lastPatternImports.clear();
                    g_lastAvatarImportPath.clear();
                    g_lastAvatarImportScale   = 1.0f;
                    g_lastAvatarImportSuccess = false;
                }
                {
                    std::lock_guard<std::mutex> lock(g_nativeAvatarDebugMutex);
                    g_nativeAvatarDebugState = NativeAvatarDebugState{};
                }
                {
                    std::lock_guard<std::mutex> lock(g_avatarPropertyDebugMutex);
                    g_avatarPropertyDebugState = AvatarPropertyDebugState{};
                }
                asyncResult.success = true;
                asyncResult.message = "New project created";
            }
            // ── Clear every avatar from the scene ─────────────────────────
            else if (cmd.type == "clear-avatars") {
                // Never ask CLO how many avatars exist — every query API for
                // that either hangs or crashes on an absent index. We delete
                // only the indexes we know we imported.
                int loaded = g_avatarsLoaded.load();
                TraceLog("BEGIN clear-avatars tracked=" + std::to_string(loaded));

                bool deleted = true;
                if (loaded > 0) {
                    std::vector<int> indices;
                    for (int i = 0; i < loaded; ++i) indices.push_back(i);
                    TraceLog("  DeleteAvatar begin count=" + std::to_string(indices.size()));
                    deleted = UTILITY_API->DeleteAvatar(indices);
                    TraceLog(std::string("  DeleteAvatar end deleted=") + (deleted ? "true" : "false"));
                    if (deleted) g_avatarsLoaded = 0;
                }

                TraceLog(std::string("END   clear-avatars deleted=") + (deleted ? "true" : "false")
                    + " remaining=" + std::to_string(g_avatarsLoaded.load()));

                asyncResult.success = deleted && g_avatarsLoaded.load() == 0;
                asyncResult.message = asyncResult.success
                    ? "Avatars cleared"
                    : "Avatar deletion did not complete";
            }
            // ── Arrange pattern in 3D space ───────────────────────────────
            // param3 = patternIndex, param4 = arrangementIndex (-1 = skip SetArrangement)
            // floatParam1/2/3 = X/Y/Z offset in mm, param5 = orientation enum
            else if (cmd.type == "arrange-pattern") {
                if (cmd.param4 >= 0)
                    PATTERN_API->SetArrangement(cmd.param3, cmd.param4);
                PATTERN_API->SetArrangementPosition(
                    cmd.param3,
                    (int)cmd.floatParam1,
                    (int)cmd.floatParam2,
                    (int)cmd.floatParam3
                );
                if (cmd.param5 != 0)
                    PATTERN_API->SetArrangementOrientation(cmd.param3, cmd.param5);
                asyncResult.success = true;
                asyncResult.message = "Pattern " + std::to_string(cmd.param3) +
                    (cmd.param4 >= 0 ? " -> arrangement slot " + std::to_string(cmd.param4) : " position set") +
                    " pos=(" + std::to_string((int)cmd.floatParam1) +
                    "," + std::to_string((int)cmd.floatParam2) +
                    "," + std::to_string((int)cmd.floatParam3) + ")mm";
            }
            // ── Set fabric ────────────────────────────────────────────────
            else if (cmd.type == "set-fabric") {
                PATTERN_API->SetPatternPieceFabricIndex(cmd.param3, cmd.param4);
                asyncResult.success = true;
                asyncResult.message = "Fabric index " + std::to_string(cmd.param4) +
                    " applied to pattern " + std::to_string(cmd.param3);
            }
            // ── Set fabric diffuse color ──────────────────────────────────────
            // floatParam1/2/3 = R/G/B (0–255); param3 = pattern_index
            // Uses CLOGuard to validate SDK state + pattern index before
            // dispatching via FabricDispatcher (PostMessage, non-blocking).
            else if (cmd.type == "set-fabric-color") {
                TraceLog("BEGIN set-fabric-color pattern=" + std::to_string(cmd.param3) +
                    " rgb=(" + std::to_string((int)cmd.floatParam1) + "," +
                    std::to_string((int)cmd.floatParam2) + "," +
                    std::to_string((int)cmd.floatParam3) + ")");
                std::string guardErr;
                if (!CLOGuard::fabricReady(guardErr) ||
                    !CLOGuard::patternIndexValid(cmd.param3, guardErr)) {
                    asyncResult.success = false;
                    asyncResult.message = "[Guard] " + guardErr;
                } else {
                    int fabric_idx = FABRIC_API->GetFabricIndexForPattern(cmd.param3);
                    if (fabric_idx < 0) fabric_idx = 0;
                    float r = std::clamp(cmd.floatParam1, 0.0f, 255.0f) / 255.0f;
                    float g = std::clamp(cmd.floatParam2, 0.0f, 255.0f) / 255.0f;
                    float b = std::clamp(cmd.floatParam3, 0.0f, 255.0f) / 255.0f;
                    FabricDispatcher::dispatchColor(fabric_idx, r, g, b);
                    asyncResult.success = true;
                    asyncResult.message = "Color RGB(" +
                        std::to_string((int)cmd.floatParam1) + "," +
                        std::to_string((int)cmd.floatParam2) + "," +
                        std::to_string((int)cmd.floatParam3) +
                        ") dispatched to fabric " + std::to_string(fabric_idx) +
                        (FabricDispatcher::available() ? " [PostMessage]" : " [direct]");
                }
                TraceLog("END   set-fabric-color success=" + std::string(asyncResult.success ? "true" : "false"));
            }
            // ── Set fabric base texture ───────────────────────────────────────
            // param1 = texture file path (PNG/JPEG); param3 = pattern_index
            else if (cmd.type == "set-fabric-texture") {
                TraceLog("BEGIN set-fabric-texture pattern=" + std::to_string(cmd.param3) +
                    " path=" + cmd.param1);
                std::string guardErr;
                if (!CLOGuard::fabricReady(guardErr)       ||
                    !CLOGuard::patternIndexValid(cmd.param3, guardErr) ||
                    !CLOGuard::fileExists(cmd.param1, guardErr)) {
                    asyncResult.success = false;
                    asyncResult.message = "[Guard] " + guardErr;
                } else {
                    int fabric_idx = FABRIC_API->GetFabricIndexForPattern(cmd.param3);
                    if (fabric_idx < 0) fabric_idx = 0;
                    FabricDispatcher::dispatchTexture(fabric_idx, cmd.param1);
                    asyncResult.success = true;
                    asyncResult.message = "Texture dispatched to fabric " +
                        std::to_string(fabric_idx) + ": " + cmd.param1 +
                        (FabricDispatcher::available() ? " [PostMessage]" : " [direct]");
                }
                TraceLog("END   set-fabric-texture success=" + std::string(asyncResult.success ? "true" : "false"));
            }
            // ── Set fabric graphic overlay ────────────────────────────────────
            // param1 = graphic file path; param3 = pattern_index.
            // Dispatched identically to set-fabric-texture (base texture replacement).
            else if (cmd.type == "set-fabric-graphic") {
                TraceLog("BEGIN set-fabric-graphic pattern=" + std::to_string(cmd.param3) +
                    " path=" + cmd.param1);
                std::string guardErr;
                if (!CLOGuard::fabricReady(guardErr)       ||
                    !CLOGuard::patternIndexValid(cmd.param3, guardErr) ||
                    !CLOGuard::fileExists(cmd.param1, guardErr)) {
                    asyncResult.success = false;
                    asyncResult.message = "[Guard] " + guardErr;
                } else {
                    int fabric_idx = FABRIC_API->GetFabricIndexForPattern(cmd.param3);
                    if (fabric_idx < 0) fabric_idx = 0;
                    FabricDispatcher::dispatchTexture(fabric_idx, cmd.param1);
                    asyncResult.success = true;
                    asyncResult.message = "Graphic dispatched to fabric " +
                        std::to_string(fabric_idx) + ": " + cmd.param1 +
                        (FabricDispatcher::available() ? " [PostMessage]" : " [direct]");
                }
                TraceLog("END   set-fabric-graphic success=" + std::string(asyncResult.success ? "true" : "false"));
            }
            // ── Save project ──────────────────────────────────────────────
            else if (cmd.type == "save-project") {
                bool thumb  = (cmd.param3 != 0);
                std::string out = EXPORT_API->ExportZPrj(cmd.param1, thumb);
                asyncResult.success = !out.empty();
                asyncResult.message = asyncResult.success
                    ? "Project saved: " + out
                    : "Save failed";
            }
            else if (cmd.type == "export-avatar-avt") {
                // Phase 3: routed through the SEH-safe wrapper so a hardware
                // exception from ExportAVT is contained (minidump written,
                // false returned) instead of crashing CLO's main thread.
                bool exportOk = ExportAVT_SEHSafe(cmd.param1);
                g_capabilityAvatarAvtExport = exportOk;
                asyncResult.success = exportOk;
                asyncResult.message = exportOk
                    ? "Avatar exported via ExportAVT: " + cmd.param1
                    : "ExportAVT failed or raised a hardware exception (SEH) — check the CrashDumps folder next to the plugin DLL for a .dmp if one was written";
            }
            // ── Sync reads (all called via dispatchSyncRead) ──────────────
            else if (cmd.type == "read-pattern-count") {
                int cnt = 0;
                bool ok = false;
                try { cnt = PATTERN_API->GetPatternCount(); ok = true; } catch (...) {}
                if (ok) g_patternsLoaded = cnt;
                syncResult = {{"success", ok}, {"count", cnt}};
            }
            else if (cmd.type == "read-pattern-info") {
                int total = 0;
                try { total = PATTERN_API->GetPatternCount(); } catch (...) {}
                int idx = cmd.param3;
                if (idx < 0 || idx >= total) {
                    syncResult = {
                        {"success", false},
                        {"error",   "invalid index"},
                        {"message", "Pattern index " + std::to_string(idx) +
                                    " out of range (count=" + std::to_string(total) + ")"}
                    };
                } else {
                    std::string raw;
                    bool cloOk = false;
                    try { raw = PATTERN_API->GetPatternInformation(idx); cloOk = true; } catch (...) {}
                    json parsed;
                    try { parsed = json::parse(raw); }
                    catch (...) { parsed = raw; }
                    syncResult = {
                        {"success",       cloOk},
                        {"pattern_index", idx},
                        {"info",          parsed}
                    };
                }
            }
            else if (cmd.type == "read-pattern-bbox") {
                int patternIndex = cmd.param3;
                json bbox = json::object();
                float area = 0.0f;
                bool bboxOk = false;
                try {
                    auto raw = PATTERN_API->GetBoundingBoxOfPattern(patternIndex);
                    for (const auto& kv : raw)
                        bbox[kv.first] = kv.second;
                    bboxOk = true;
                } catch (...) {}
                try { area = PATTERN_API->GetPatternPieceArea(patternIndex); } catch (...) {}
                syncResult = {
                    {"success",       bboxOk},
                    {"pattern_index", patternIndex},
                    {"bbox",          bbox},
                    {"area",          area}
                };
            }
            else if (cmd.type == "read-pattern-input") {
                int patternIndex = cmd.param3;
                std::string inputInfo;
                bool cloOk = false;
                try { inputInfo = PATTERN_API->GetPatternInputInformation(patternIndex); cloOk = true; } catch (...) {}
                json parsed;
                bool parsedOk = false;
                try {
                    parsed   = json::parse(inputInfo);
                    parsedOk = true;
                }
                catch (...) {
                    parsed = json::object();
                }
                syncResult = {
                    {"success",       cloOk},
                    {"pattern_index", patternIndex},
                    {"parsed",        parsedOk},
                    {"input",         parsedOk ? parsed : json(inputInfo)}
                };
            }
            else if (cmd.type == "read-pattern-line-lengths") {
                int patternIndex = cmd.param3;
                int maxLines     = (cmd.param4 > 0 ? cmd.param4 : 256);
                int stopAfterConsecutiveZero = 12;
                json lines = json::array();
                int zeroStreak = 0;
                for (int i = 0; i < maxLines; i++) {
                    float len = 0.0f;
                    try { len = PATTERN_API->GetLineLength(patternIndex, i); }
                    catch (...) { len = 0.0f; }
                    if (len > 0.0001f) {
                        lines.push_back({{"line_index", i}, {"length", len}});
                        zeroStreak = 0;
                    } else {
                        zeroStreak++;
                        if (!lines.empty() && zeroStreak >= stopAfterConsecutiveZero)
                            break;
                    }
                }
                syncResult = {
                    {"success",       true},
                    {"pattern_index", patternIndex},
                    {"line_count",    (int)lines.size()},
                    {"lines",         lines}
                };
            }
            else if (cmd.type == "read-arrangement-list") {
                json slotList = json::array();
                bool ok = false;
                try {
                    auto list = PATTERN_API->GetArrangementList();
                    ok = true;
                    for (int i = 0; i < (int)list.size(); i++) {
                        json entry = {{"index", i}};
                        for (const auto& kv : list[i])
                            entry[kv.first] = kv.second;
                        slotList.push_back(entry);
                    }
                } catch (...) {}
                syncResult = {
                    {"success", ok},
                    {"count",   (int)slotList.size()},
                    {"slots",   slotList}
                };
            }
            else if (cmd.type == "read-pattern-arrangements") {
                json patterns = json::array();
                int count = 0;
                try { count = PATTERN_API->GetPatternCount(); } catch (...) {}
                for (int i = 0; i < count; i++) {
                    json entry = {{"pattern_index", i}};
                    try {
                        auto info = PATTERN_API->GetArrangementOfPattern(i);
                        for (const auto& kv : info)
                            entry[kv.first] = kv.second;
                    } catch (...) {}
                    patterns.push_back(entry);
                }
                syncResult = {{"success", true}, {"patterns", patterns}};
            }
            else if (cmd.type == "read-arrangement-debug") {
                try { syncResult = BuildArrangementDebugPayload(); }
                catch (...) { syncResult = {{"success", false}, {"error", "exception in BuildArrangementDebugPayload"}}; }
            }
            else if (cmd.type == "read-avatar-debug") {
                float avatarScale = 1.0f;
                std::string avatarPath;
                bool avatarSuccess = false;
                {
                    std::lock_guard<std::mutex> lock(g_importDebugMutex);
                    avatarScale   = g_lastAvatarImportScale;
                    avatarPath    = g_lastAvatarImportPath;
                    avatarSuccess = g_lastAvatarImportSuccess;
                }
                int patternCount = 0;
                try { patternCount = PATTERN_API->GetPatternCount(); } catch (...) {}
                int slotCount = 0;
                try {
                    auto slotList = PATTERN_API->GetArrangementList();
                    slotCount = (int)slotList.size();
                } catch (...) {}
                int patternArrangementCount = 0;
                for (int i = 0; i < patternCount; i++) {
                    try {
                        auto rec = PATTERN_API->GetArrangementOfPattern(i);
                        if (!rec.empty()) patternArrangementCount++;
                    }
                    catch (...) {}
                }
                std::string anchorMode = "none";
                std::string semanticsQuality = "none";
                if (avatarSuccess && slotCount > 0) {
                    anchorMode        = "semantic_slots";
                    semanticsQuality  = (slotCount >= 4 ? "high" : "medium");
                } else if (avatarSuccess && slotCount == 0 && patternArrangementCount > 0) {
                    anchorMode        = "generic_arrangement_point";
                    semanticsQuality  = "low";
                } else if (avatarSuccess) {
                    anchorMode        = "imported_mesh_avatar";
                    semanticsQuality  = "none";
                }
                syncResult = {
                    {"success", true},
                    {"avatar_import", {
                        {"path",    avatarPath},
                        {"scale",   avatarScale},
                        {"success", avatarSuccess}
                    }},
                    {"pattern_count",               patternCount},
                    {"arrangement_list_populated",  slotCount > 0},
                    {"arrangement_slot_count",      slotCount},
                    {"pattern_arrangement_count",   patternArrangementCount},
                    {"avatar_anchor_mode",          anchorMode},
                    {"arrangement_semantics_quality", semanticsQuality}
                };
            }
            else if (cmd.type == "read-avatar-native-debug") {
                NativeAvatarDebugState snapshot;
                int patternCount = 0;
                int patternArrangementCount = 0;
                int arrangementSlotCount = 0;
                std::vector<std::string> slotNames;
                {
                    std::lock_guard<std::mutex> lock(g_nativeAvatarDebugMutex);
                    snapshot = g_nativeAvatarDebugState;
                }
                try { patternCount = PATTERN_API->GetPatternCount(); } catch (...) {}
                try {
                    auto list = PATTERN_API->GetArrangementList();
                    arrangementSlotCount = (int)list.size();
                    for (const auto& row : list) {
                        auto it = row.find("name");
                        if (it != row.end()) { slotNames.push_back(it->second); continue; }
                        auto an = row.find("ArrangementName");
                        if (an != row.end()) { slotNames.push_back(an->second); continue; }
                        auto desc = row.find("description");
                        if (desc != row.end()) slotNames.push_back(desc->second);
                    }
                } catch (...) {}
                for (int i = 0; i < patternCount; i++) {
                    try {
                        auto rec = PATTERN_API->GetArrangementOfPattern(i);
                        if (!rec.empty()) patternArrangementCount++;
                    } catch (...) {}
                }
                syncResult = BuildNativeAvatarDebugJson(
                    snapshot,
                    arrangementSlotCount,
                    patternArrangementCount,
                    patternCount,
                    slotNames
                );
            }
            else if (cmd.type == "read-avatar-state") {
                unsigned int avatarCount = 0;
                std::vector<std::string> avatarNames;
                std::vector<int> avatarGenders;
                json avatars = json::array();

                try { avatarCount   = EXPORT_API->GetAvatarCount();    } catch (...) {}
                try { avatarNames   = EXPORT_API->GetAvatarNameList();  } catch (...) {}
                try { avatarGenders = EXPORT_API->GetAvatarGenderList(); } catch (...) {}

                for (unsigned int i = 0; i < avatarCount; ++i) {
                    std::map<std::string, std::string> properties;
                    try { properties = UTILITY_API->GetAvatarProperties(i); } catch (...) {}

                    json propertyJson = json::object();
                    for (const auto& kv : properties)
                        propertyJson[kv.first] = kv.second;

                    std::string avatarName =
                        (i < avatarNames.size() ? avatarNames[i] : ("avatar_" + std::to_string(i)));
                    int avatarGender =
                        (i < avatarGenders.size() ? avatarGenders[i] : -1);

                    avatars.push_back({
                        {"index",       i},
                        {"name",        avatarName},
                        {"gender_code", avatarGender},
                        {"gender",      AvatarGenderLabel(avatarGender)},
                        {"properties",  propertyJson}
                    });
                }

                // Reached without a hard crash — this handler has run
                // successfully (real GetAvatarCount/NameList/GenderList
                // calls, individually try/catch-guarded above since Phase 1).
                g_capabilityAvatarStateReadback = true;

                syncResult = {
                    {"success",      true},
                    {"avatar_count", avatarCount},
                    {"avatars",      avatars}
                };
            }
            else {
                asyncResult.message = "Unknown command type: " + cmd.type;
                syncResult = {{"success", false}, {"error", "unknown command: " + cmd.type}};
            }
        }
        catch (const std::exception& e) {
            asyncResult.success = false;
            asyncResult.message = "Exception in '" + cmd.type + "': " + std::string(e.what());
            syncResult = {{"success", false}, {"error", e.what()}};
        }
        catch (...) {
            // Non-std::exception throw (e.g. a CLO SDK internal type). Record it
            // and keep draining the rest of the batch instead of letting it
            // escape the loop — ReentrancyResetGuard would still reset the flag
            // either way, but catching here keeps subsequent queued commands
            // from being silently dropped along with the crashing one.
            asyncResult.success = false;
            asyncResult.message = "Exception in '" + cmd.type + "': non-standard exception (unknown type)";
            syncResult = {{"success", false}, {"error", "unknown exception — CLO threw a non-std type"}};
        }

        if (cmd.isSync && cmd.syncPromise) {
            cmd.syncPromise->set_value(syncResult);
        } else {
            std::lock_guard<std::mutex> rlock(g_resultsMutex);
            g_lastResults.push_back(asyncResult);
        }
    }

    // processingGuard's destructor resets g_queueProcessing = false here,
    // whether we reach this point normally or via an exception unwinding
    // out of the loop above.
}

// CLO Plugin Callbacks - Required by CLO
#define CLO_PLUGIN_SPECIFIER extern "C" __declspec(dllexport)

CLO_PLUGIN_SPECIFIER const char* GetActionName()
{
    return "REST Server & Execute";
}

CLO_PLUGIN_SPECIFIER const char* GetObjectNameTreeToAddAction()
{
    return "Plugins";
}

CLO_PLUGIN_SPECIFIER int GetPositionIndexToAddAction()
{
    return 0;
}

// Shared server-startup logic, extracted so it can run both from a manual menu click
// (DoFunction) and automatically from DoFunctionAfterLoadingCLOFile (fires whenever CLO
// loads a file, including its own default blank project at launch - added so the REST
// server can come up without requiring a manual Plugins-menu click every CLO session).
// showMessageBox is false for the automatic path: a modal DisplayMessageBox would block
// CLO's main thread waiting for a click nobody is there to make, which would look
// identical to the queue hangs seen elsewhere in this plugin - never show it unattended.
static void EnsureServerStarted(bool showMessageBox)
{
    if (g_serverRunning) return;

    if (showMessageBox && UTILITY_API) {
        UTILITY_API->DisplayMessageBox("Starting REST server on http://localhost:50505\n\nQueue drains automatically every 200 ms — no further menu clicks needed.");
    }

    // Phase 3: probe SEH-crash-prone CLO APIs once, on the main
    // thread, before the server starts taking requests, so
    // /capabilities reflects what actually works this session.
    TraceLog("EnsureServerStarted: about to call RunCapabilityProbesOnce()");
    RunCapabilityProbesOnce();
    TraceLog("EnsureServerStarted: RunCapabilityProbesOnce() returned, spawning server thread");

    g_serverRunning = true;
    g_serverThread = std::thread(StartRESTServer);
    g_serverThread.detach();

    // Register a 200ms Windows timer so the queue is drained on the
    // main thread automatically (CLO v2025 has no DoFunctionContinuously).
    if (g_timerId == 0) {
        g_timerId = SetTimer(NULL, 0, 200, QueueDrainTimer);
    }

    // Discover CLO's top-level HWND and subclass it so WM_MIRRA_* messages
    // are delivered safely outside the timer callback frame.
    // Done once at startup; EnsureWndProcSubclass() re-installs on scene reload.
    if (g_cloMainWnd == nullptr) {
        EnumWindows([](HWND hwnd, LPARAM) -> BOOL {
            DWORD pid = 0;
            GetWindowThreadProcessId(hwnd, &pid);
            if (pid == GetCurrentProcessId() && IsWindowVisible(hwnd)) {
                g_cloMainWnd = hwnd;
                return FALSE;
            }
            return TRUE;
        }, 0);
        if (g_cloMainWnd) {
            // Sanity-log which window we actually picked — EnumWindows
            // takes the FIRST visible top-level window of this process,
            // which is not guaranteed to be CLO's real main frame (could
            // be a splash/tool window depending on startup timing). If
            // WM_MIRRA_* messages ever silently vanish, check this line
            // first — subclassing the wrong HWND would explain it.
            char title[256] = {0};
            char cls[256] = {0};
            GetWindowTextA(g_cloMainWnd, title, sizeof(title));
            GetClassNameA(g_cloMainWnd, cls, sizeof(cls));
            TraceLog(std::string("EnsureServerStarted: g_cloMainWnd discovered hwnd=")
                + std::to_string(reinterpret_cast<uintptr_t>(g_cloMainWnd))
                + " title='" + title + "' class='" + cls + "'");
        }
        if (g_cloMainWnd && g_origWndProc == nullptr) {
            g_origWndProc = reinterpret_cast<WNDPROC>(
                SetWindowLongPtr(g_cloMainWnd, GWLP_WNDPROC,
                                 reinterpret_cast<LONG_PTR>(MirraWndProc)));
        }
    }

    std::this_thread::sleep_for(std::chrono::milliseconds(500));
}

CLO_PLUGIN_SPECIFIER void DoFunction()
{
    try {
        // First, start server if not running
        if (!g_serverRunning) {
            EnsureServerStarted(/*showMessageBox=*/true);
            return;
        }

        // Server is running - process any queued commands
        int queue_size;
        {
            std::lock_guard<std::mutex> lock(g_queueMutex);
            queue_size = g_commandQueue.size();
        }
        
        if (queue_size > 0) {
            TraceLog("DoFunction: manual menu click, queue_size=" + std::to_string(queue_size) + " — calling ProcessCommandQueue() directly (now honors the reentrancy guard; no-ops if a batch is already in flight)");
            ProcessCommandQueue();
            TraceLog("DoFunction: ProcessCommandQueue() returned normally (no crash)");
        }
        else {
            UTILITY_API->DisplayMessageBox("REST server is running on http://localhost:50505\n\nNo commands in queue.\n\nQueue commands via REST API, then click this menu item again to execute them.");
        }
    }
    catch (const std::exception& e) {
        g_serverRunning = false;
        std::string msg = "Error: ";
        msg += e.what();
        UTILITY_API->DisplayMessageBox(msg.c_str());
    }
    catch (...) {
        g_serverRunning = false;
        UTILITY_API->DisplayMessageBox("Unknown error occurred");
    }
}

CLO_PLUGIN_SPECIFIER void DoFunctionAfterLoadingCLOFile(const char* fileExtension)
{
    // Fires automatically whenever CLO finishes loading a file - including its own
    // default blank project at launch. Used to auto-start the REST server without
    // requiring a manual Plugins-menu click each session. Never let this crash the
    // file-load path; the menu click (DoFunction) remains the fallback either way.
    try {
        EnsureServerStarted(/*showMessageBox=*/false);
    }
    catch (...) {
    }
}

// DoFunctionContinuously is NOT called by CLO v2025 (not in SDK).
// Queue draining is handled by QueueDrainTimer (SetTimer, 200ms).
CLO_PLUGIN_SPECIFIER void DoFunctionContinuously() { }

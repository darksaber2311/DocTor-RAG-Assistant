"""Lightweight memory and timing utilities without external dependencies."""

import os
import sys
from typing import Dict, Optional


def _get_linux_memory_mb() -> Dict[str, Optional[float]]:
    rss_mb: Optional[float] = None
    hwm_mb: Optional[float] = None
    try:
        with open("/proc/self/status", "r", encoding="utf-8") as status_file:
            for line in status_file:
                if line.startswith("VmRSS:"):
                    rss_mb = round(int(line.split()[1]) / 1024.0, 2)
                elif line.startswith("VmHWM:"):
                    hwm_mb = round(int(line.split()[1]) / 1024.0, 2)
    except OSError:
        pass
    return {"rss_mb": rss_mb, "peak_mb": hwm_mb}


def _get_windows_memory_mb() -> Dict[str, Optional[float]]:
    try:
        import ctypes
        from ctypes import wintypes

        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(counters)
        kernel32 = ctypes.windll.kernel32
        psapi = ctypes.windll.psapi
        kernel32.GetCurrentProcess.restype = wintypes.HANDLE
        psapi.GetProcessMemoryInfo.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
            wintypes.DWORD,
        ]
        psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
        process = kernel32.GetCurrentProcess()
        if psapi.GetProcessMemoryInfo(process, ctypes.byref(counters), counters.cb):
            return {
                "rss_mb": round(counters.WorkingSetSize / (1024.0 * 1024.0), 2),
                "peak_mb": round(counters.PeakWorkingSetSize / (1024.0 * 1024.0), 2),
            }
    except Exception:
        pass
    return {"rss_mb": None, "peak_mb": None}


def get_memory_usage_mb() -> Dict[str, Optional[float]]:
    """Return current and peak process resident memory in MB (best-effort)."""
    if sys.platform.startswith("linux"):
        return _get_linux_memory_mb()
    if os.name == "nt":
        return _get_windows_memory_mb()
    # Fallback for macOS / other POSIX using resource module (ru_maxrss is bytes on macOS)
    try:
        import resource

        usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        peak_mb = round(usage / (1024.0 * 1024.0), 2) if sys.platform == "darwin" else round(usage / 1024.0, 2)
        return {"rss_mb": None, "peak_mb": peak_mb}
    except Exception:
        return {"rss_mb": None, "peak_mb": None}

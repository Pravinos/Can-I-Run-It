import ctypes as ct
import json
import os
import platform
import re
import shutil
import subprocess
import uuid
from collections import Counter
from ctypes import wintypes
from pathlib import Path

CIM_QUERY = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$result = @{ errors = @() }
try {
  $processor = Get-CimInstance Win32_Processor | Select-Object -First 1
  $result.cpu = $processor.Name
  $result.cpu_cores = $processor.NumberOfCores
  $result.cpu_clock_mhz = $processor.MaxClockSpeed
} catch { $result.errors += 'CPU inventory' }
try {
  $system = Get-CimInstance Win32_ComputerSystem
  $result.ram = $system.TotalPhysicalMemory
  if ($system.PCSystemType -eq 2) { $result.device = 'laptop' }
  elseif ($system.PCSystemType -in 1,3) { $result.device = 'desktop' }
} catch { $result.errors += 'Installed memory' }
try {
  $result.video = @(Get-CimInstance Win32_VideoController | Where-Object { $_.PNPDeviceID -like 'PCI\VEN_*' } |
    ForEach-Object { @{id=$_.PNPDeviceID; name=$_.Name; vram=$null} })
} catch {}
try {
  $osInfo = Get-CimInstance Win32_OperatingSystem
  $result.os = $osInfo.Caption
  $result.arch = $osInfo.OSArchitecture
  $result.build = $osInfo.BuildNumber
} catch { $result.errors += 'OS inventory' }
try {
  $result.drives = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
    @{id=$_.DeviceID; free=$_.FreeSpace; total=$_.Size; media=$null}
  })
} catch { $result.errors += 'Drive inventory' }
foreach ($drive in $result.drives) {
  try {
    $disk = Get-Partition -DriveLetter $drive.id[0] | Get-Disk
    $physical = @(Get-PhysicalDisk | Where-Object {
      ($disk.UniqueId -and $_.UniqueId -eq $disk.UniqueId) -or ($disk.SerialNumber -and $_.SerialNumber -eq $disk.SerialNumber)
    })
    if ($physical.Count -eq 1 -and $physical[0].MediaType -in @('SSD','HDD')) { $drive.media = [string]$physical[0].MediaType }
  } catch {}
}
$result | ConvertTo-Json -Depth 4 -Compress
"""

class AdapterDescription(ct.Structure):
    _fields_ = [
        ("name", ct.c_wchar * 128), ("vendor", wintypes.UINT), ("device", wintypes.UINT),
        ("subsystem", wintypes.UINT), ("revision", wintypes.UINT),
        ("dedicated", ct.c_size_t), ("system", ct.c_size_t), ("shared", ct.c_size_t),
        ("luid_low", wintypes.DWORD), ("luid_high", wintypes.LONG), ("flags", wintypes.UINT),
    ]


def _interface_id(value):
    return (ct.c_byte * 16).from_buffer_copy(uuid.UUID(value).bytes_le)


def _method(pointer, index, result, *arguments):
    table = ct.cast(pointer, ct.POINTER(ct.POINTER(ct.c_void_p))).contents
    return ct.WINFUNCTYPE(result, ct.c_void_p, *arguments)(table[index])


def _directx12(adapter):
    try:
        probe = ct.WinDLL("d3d12").D3D12CreateDevice
        probe.argtypes = (ct.c_void_p, ct.c_int, ct.c_void_p, ct.c_void_p)
        probe.restype = ct.c_long
        device_id = _interface_id("189819f1-1db6-4b57-be54-1821339b85f7")
        return True if probe(adapter, 0xB000, ct.byref(device_id), None) >= 0 else None
    except OSError:
        return None


def _direct3d_feature_level(adapter):
    try:
        probe = ct.WinDLL("d3d11").D3D11CreateDevice
        probe.argtypes = (ct.c_void_p, ct.c_int, ct.c_void_p, wintypes.UINT,
                          ct.POINTER(ct.c_int), wintypes.UINT, wintypes.UINT,
                          ct.c_void_p, ct.POINTER(ct.c_int), ct.c_void_p)
        probe.restype = ct.c_long
        levels = (ct.c_int * 6)(0xB000, 0xA100, 0xA000, 0x9300, 0x9200, 0x9100)
        selected = ct.c_int()
        result = probe(adapter, 0, None, 0, levels, len(levels), 7, None, ct.byref(selected), None)
        return selected.value if result >= 0 else None
    except OSError:
        return None


def _tpm2():
    try:
        probe = ct.WinDLL("tbs").Tbsi_GetDeviceInfo
        probe.argtypes = (wintypes.UINT, ct.c_void_p)
        probe.restype = wintypes.DWORD
        info = (wintypes.DWORD * 4)()
        result = probe(ct.sizeof(info), ct.byref(info))
        if result == 0:
            return info[1] == 2
        return False if result == 0x8028400F else None
    except OSError:
        return None


def _drive_media(letter):
    kernel = ct.WinDLL("kernel32", use_last_error=True)
    open_device = kernel.CreateFileW
    open_device.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ct.c_void_p,
                            wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE)
    open_device.restype = wintypes.HANDLE
    handle = open_device("\\\\.\\" + letter, 0, 3, None, 3, 0, None)
    if handle in (None, ct.c_void_p(-1).value):
        return None
    try:
        query = kernel.DeviceIoControl
        query.argtypes = (wintypes.HANDLE, wintypes.DWORD, ct.c_void_p, wintypes.DWORD,
                          ct.c_void_p, wintypes.DWORD, ct.POINTER(wintypes.DWORD), ct.c_void_p)
        query.restype = wintypes.BOOL
        # StorageDeviceSeekPenaltyProperty, PropertyStandardQuery and reserved bytes.
        request = (wintypes.DWORD * 3)(7, 0, 0)
        reply = (ct.c_ubyte * 12)()
        returned = wintypes.DWORD()
        if query(handle, 0x2D1400, ct.byref(request), ct.sizeof(request),
                 ct.byref(reply), ct.sizeof(reply), ct.byref(returned), None) and returned.value >= 9:
            return "HDD" if reply[8] else "SSD"
    finally:
        kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
        kernel.CloseHandle(handle)
    return None


def _present_display_devices():
    try:
        api = ct.WinDLL("cfgmgr32")
    except OSError:
        return []
    get_size = api.CM_Get_Device_ID_List_SizeW
    get_ids = api.CM_Get_Device_ID_ListW
    get_size.argtypes = (ct.POINTER(wintypes.ULONG), wintypes.LPCWSTR, wintypes.ULONG)
    get_ids.argtypes = (wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.ULONG, wintypes.ULONG)
    display_class = "{4d36e968-e325-11ce-bfc1-08002be10318}"
    flags = 0x200 | 0x100  # CM_GETIDLIST_FILTER_CLASS | CM_GETIDLIST_FILTER_PRESENT
    length = wintypes.ULONG()
    for _ in range(2):
        if get_size(ct.byref(length), display_class, flags) or not length.value:
            break
        buffer = ct.create_unicode_buffer(length.value)
        status = get_ids(display_class, buffer, length.value, flags)
        if status == 0:
            return buffer[:].split("\0")
        if status != 0x1A:  # CR_BUFFER_SMALL, the device list may have changed.
            break
    return []


def _unique_pci_adapters(adapters, instance_ids):
    counts = Counter()
    for instance in {item.casefold() for item in instance_ids}:
        pci = re.match(r"pci\\ven_([0-9a-f]{4})&dev_([0-9a-f]{4})&subsys_([0-9a-f]{8})\b", instance)
        if pci:
            counts[":".join(pci.groups())] += 1

    # A display driver can expose multiple DXGI adapters for one PCI device.
    reported = Counter(adapter["id"].rsplit(":", 1)[0] for adapter in adapters)
    seen = set()
    unique = []
    for adapter in adapters:
        pci_id = adapter["id"].rsplit(":", 1)[0]
        if counts[pci_id] == 1 and pci_id in seen:
            continue
        if counts[pci_id] == 1 and reported[pci_id] > 1:
            unique.append({**adapter, "merged_count": reported[pci_id]})
        else:
            unique.append(adapter)
        seen.add(pci_id)
    return unique


def dxgi_adapters():
    factory = ct.c_void_p()
    factory_id = _interface_id("770aae78-f26f-4dba-a829-253c83d1b387")
    create = ct.WinDLL("dxgi").CreateDXGIFactory1
    create.argtypes = (ct.c_void_p, ct.POINTER(ct.c_void_p))
    create.restype = ct.c_long
    if create(ct.byref(factory_id), ct.byref(factory)) < 0:
        raise OSError("DXGI factory could not be created")
    adapters = []
    seen_luids = set()
    try:
        enumerate_adapter = _method(factory, 12, ct.c_long, wintypes.UINT, ct.POINTER(ct.c_void_p))
        for index in range(64):
            adapter = ct.c_void_p()
            result = enumerate_adapter(factory, index, ct.byref(adapter))
            if (result & 0xFFFFFFFF) == 0x887A0002:
                break
            if result < 0:
                raise OSError("DXGI adapter enumeration failed")
            try:
                desc = AdapterDescription()
                describe = _method(adapter, 10, ct.c_long, ct.POINTER(AdapterDescription))
                if describe(adapter, ct.byref(desc)) >= 0 and not desc.flags & 2:
                    luid = (desc.luid_high, desc.luid_low)
                    if luid != (0, 0) and luid in seen_luids:
                        continue
                    seen_luids.add(luid)
                    feature_level = _direct3d_feature_level(adapter)
                    adapters.append({
                        "id": f"{desc.vendor:04x}:{desc.device:04x}:{desc.subsystem:08x}:{index}",
                        "name": desc.name, "vram": int(desc.dedicated), "shared": int(desc.shared),
                        "dx10": feature_level >= 0xA000 if feature_level is not None else None,
                        "dx11": feature_level >= 0xB000 if feature_level is not None else None,
                        "dx12": _directx12(adapter),
                    })
            finally:
                _method(adapter, 2, wintypes.ULONG)(adapter)
    finally:
        _method(factory, 2, wintypes.ULONG)(factory)
    if len(adapters) < 2:
        return adapters
    return _unique_pci_adapters(adapters, _present_display_devices())


def _fallback_inventory(result):
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") as key:
            result["edition"] = winreg.QueryValueEx(key, "EditionID")[0]
    except OSError:
        pass
    if not result.get("cpu"):
        try:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as key:
                result["cpu"] = winreg.QueryValueEx(key, "ProcessorNameString")[0].strip()
        except OSError:
            pass
    memory = ct.c_ulonglong()
    installed_memory = ct.WinDLL("kernel32").GetPhysicallyInstalledSystemMemory
    installed_memory.argtypes = [ct.POINTER(ct.c_ulonglong)]
    installed_memory.restype = wintypes.BOOL
    if installed_memory(ct.byref(memory)) and memory.value:
        result["ram"] = memory.value * 1024
    if not all(result.get(key) for key in ("os", "arch", "build")):
        win = platform.win32_ver()
        result["os"] = result.get("os") or (f"Windows {win[0]}" if win[0] else None)
        result["arch"] = result.get("arch") or platform.machine()
        result["build"] = result.get("build") or (win[1].rsplit(".", 1)[-1] if win[1] else None)
    if not result.get("drives"):
        logical_drives = ct.WinDLL("kernel32").GetLogicalDrives
        logical_drives.restype = wintypes.DWORD
        mask = logical_drives()
        drive_type = ct.WinDLL("kernel32").GetDriveTypeW
        drive_type.argtypes = [ct.c_wchar_p]
        drives = [{"id": f"{chr(65+i)}:", "media": None} for i in range(26)
                  if mask & (1 << i) and drive_type(f"{chr(65+i)}:\\") == 3]
        for drive in drives:
            try:
                usage = shutil.disk_usage(drive["id"] + "\\")
                drive.update(free=usage.free, total=usage.total)
            except OSError:
                pass
        result["drives"] = drives


def scan():
    result = {"errors": [], "gpus": [], "drives": [], "cpu": None, "ram": None, "os": None, "arch": None}
    if os.name != "nt":
        result["errors"].append("Windows hardware scanning is available on Windows.")
        return result
    powershell = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    try:
        completed = subprocess.run(
            [str(powershell), "-NoProfile", "-NonInteractive", "-Command", CIM_QUERY],
            capture_output=True, encoding="utf-8", timeout=15, check=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        result.update(json.loads(completed.stdout))
    except (OSError, subprocess.SubprocessError, ValueError):
        result["errors"].append("Windows CIM inventory unavailable")
    _fallback_inventory(result)
    present = ct.WinDLL("kernel32").IsProcessorFeaturePresent
    flags = {"ssse3": 36, "sse41": 37, "sse42": 38, "avx": 39, "avx2": 40}
    result["cpu_features"] = {name: bool(present(code)) for name, code in flags.items()}
    result["sse42"] = result["cpu_features"]["sse42"]
    result["tpm2"] = _tpm2()
    for drive in result["drives"]:
        if not drive.get("media"):
            drive["media"] = _drive_media(drive["id"])
    try:
        result["gpus"] = dxgi_adapters()
    except OSError:
        result["errors"].append("DXGI graphics inventory unavailable")
    video = result.pop("video", [])
    if not result["gpus"] and video:
        result["gpus"] = video
        if "DXGI graphics inventory unavailable" not in result["errors"]:
            result["errors"].append("DXGI graphics inventory unavailable")
    return result


def drive_free(drive):
    if os.name == "nt":
        try:
            return shutil.disk_usage(drive["id"] + "\\").free
        except OSError:
            return None
    return drive.get("free")


def selected_profile(inventory, settings, refresh_space=False):
    gpus = inventory.get("gpus", [])
    preferred = settings.get("gpu_id")
    gpu = next((item for item in gpus if item["id"] == preferred), None)
    if gpu is None and preferred and preferred.count(":") == 3:
        hardware_id = preferred.rsplit(":", 1)[0]
        matches = [item for item in gpus if item["id"].rsplit(":", 1)[0] == hardware_id]
        if len(matches) == 1:
            gpu = matches[0]
    gpu_selection = "manual" if gpu else None
    if gpu is None and gpus:
        # Highest dedicated memory first. Preserve Windows adapter order on ties.
        gpu = max(gpus, key=lambda item: item.get("vram") or 0)
        gpu_selection = "automatic"
    drives = inventory.get("drives", [])
    default_drive = os.environ.get("SystemDrive", "C:")
    drive = next((item for item in drives if item["id"] == settings.get("drive_id")), None)
    drive = drive or next((item for item in drives if item["id"] == default_drive), None)
    drive = drive or (drives[0] if drives else None)
    if drive and refresh_space:
        drive = {**drive, "free": drive_free(drive)}
    elif drive and "free" not in drive:
        drive = {**drive, "free": drive_free(drive)}
    override = settings.get("gpu_override")
    if override:
        same_adapter = gpu and override.casefold().strip() == gpu["name"].casefold().strip()
        gpu = {**(gpu if same_adapter else {
            "id": gpu["id"] if gpu else None, "vram": None, "dx10": None, "dx11": None, "dx12": None,
        }), "name": override}
    if override:
        if settings.get("gpu_vram_gb") is not None:
            gpu["vram"] = round(settings["gpu_vram_gb"] * 1024**3)
        directx = settings.get("gpu_directx", "unknown")
        if directx != "unknown":
            gpu.update({f"dx{version}": version <= int(directx) for version in (10, 11, 12)})
    cpu_override = settings.get("cpu_override")
    same_cpu = not cpu_override or cpu_override.casefold() == (inventory.get("cpu") or "").casefold().strip()
    return {"device": inventory.get("device"),
            "cpu_features": inventory.get("cpu_features") if same_cpu else None,
            "cpu": cpu_override or inventory.get("cpu"),
            "cpu_cores": inventory.get("cpu_cores") if same_cpu else None,
            "cpu_clock_mhz": inventory.get("cpu_clock_mhz") if same_cpu else None,
            "gpu": gpu, "gpu_selection": gpu_selection,
            "ram": round(settings["ram_override_gb"] * 1024**3) if settings.get("ram_override_gb") is not None else inventory.get("ram"),
            "os": inventory.get("os"), "arch": inventory.get("arch"),
            "build": inventory.get("build"), "edition": inventory.get("edition"),
            "sse42": inventory.get("sse42") if same_cpu else None,
            "tpm2": inventory.get("tpm2"), "drive": drive}

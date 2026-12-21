# RaspDeck Windows helper - stays running; the desktop app starts two of them
# (one for input, one for reading the PC state) and talks JSON lines over stdin/stdout.
#   {"id":1,"cmd":"combo","vks":[17,16,77]}          press + release a key combination
#   {"id":2,"cmd":"tap","vk":179,"n":1}              tap a key n times (media keys ...)
#   {"id":3,"cmd":"text","text":"Hallo"}             type unicode text
#   {"id":4,"cmd":"volume","flow":0,"value":40}       set volume (flow 0 = speaker, 1 = microphone)
#   {"id":5,"cmd":"mute","flow":1,"mode":"toggle"}   mute | unmute | toggle
#   {"id":6,"cmd":"state","media":true,"gpu":true}   volume, mute, foreground app, GPU load, now playing
#   {"id":7,"cmd":"selftest"}                        used by CI
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class RaspDeckInput {
    [StructLayout(LayoutKind.Sequential)]
    struct INPUT { public uint type; public InputUnion U; }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    static extern uint MapVirtualKey(uint uCode, uint uMapType);

    const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const uint KEYEVENTF_UNICODE = 0x0004;

    static bool IsExtended(ushort vk) {
        return (vk >= 0x21 && vk <= 0x2E) || vk == 0x5B || vk == 0x5C || vk == 0x5D || vk == 0x6F
            || vk == 0x90 || vk == 0xA3 || vk == 0xA5 || (vk >= 0xA6 && vk <= 0xB7);
    }

    static INPUT Key(ushort vk, bool up) {
        INPUT i = new INPUT();
        i.type = 1;
        i.U.ki.wVk = vk;
        i.U.ki.wScan = (ushort)MapVirtualKey(vk, 0);
        i.U.ki.dwFlags = (up ? KEYEVENTF_KEYUP : 0) | (IsExtended(vk) ? KEYEVENTF_EXTENDEDKEY : 0);
        return i;
    }

    static INPUT Uni(char c, bool up) {
        INPUT i = new INPUT();
        i.type = 1;
        i.U.ki.wVk = 0;
        i.U.ki.wScan = c;
        i.U.ki.dwFlags = KEYEVENTF_UNICODE | (up ? KEYEVENTF_KEYUP : 0);
        return i;
    }

    static void Send(INPUT[] inputs) {
        if (inputs.Length == 0) return;
        uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent != inputs.Length) {
            throw new Exception("SendInput blockiert (Fehler " + Marshal.GetLastWin32Error() + ") - l\u00e4uft das Zielprogramm als Administrator?");
        }
    }

    public static void Combo(ushort[] vks) {
        List<INPUT> list = new List<INPUT>();
        foreach (ushort vk in vks) list.Add(Key(vk, false));
        Send(list.ToArray());
        Thread.Sleep(30);
        list.Clear();
        for (int i = vks.Length - 1; i >= 0; i--) list.Add(Key(vks[i], true));
        Send(list.ToArray());
    }

    public static void Tap(ushort vk, int n) {
        for (int i = 0; i < Math.Max(1, n); i++) {
            Send(new INPUT[] { Key(vk, false), Key(vk, true) });
            Thread.Sleep(15);
        }
    }

    public static void Text(string s) {
        foreach (char c in s) {
            if (c == '\r') continue;
            if (c == '\n') { Send(new INPUT[] { Key(0x0D, false), Key(0x0D, true) }); continue; }
            Send(new INPUT[] { Uni(c, false), Uni(c, true) });
            Thread.Sleep(2);
        }
    }
}

// Default speaker (flow 0) / microphone (flow 1) through the Core Audio API.
public static class RaspDeckAudio {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float levelDB, ref Guid ctx);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
        [PreserveSig] int GetMasterVolumeLevel(out float levelDB);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDB, ref Guid ctx);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid ctx);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDB);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    static IAudioEndpointVolume Endpoint(int flow) {
        object enumObj = null;
        IMMDevice dev = null;
        try {
            enumObj = new MMDeviceEnumerator();
            IMMDeviceEnumerator en = (IMMDeviceEnumerator)enumObj;
            if (en.GetDefaultAudioEndpoint(flow, 0, out dev) != 0 || dev == null) return null;
            Guid iid = typeof(IAudioEndpointVolume).GUID;
            object o;
            if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0 || o == null) return null;
            return (IAudioEndpointVolume)o;
        } catch (COMException) {
            return null;
        } finally {
            if (dev != null) Marshal.ReleaseComObject(dev);
            if (enumObj != null) Marshal.ReleaseComObject(enumObj);
        }
    }

    // [volume 0..100, muted 0/1] or null if there is no such device
    public static int[] Get(int flow) {
        IAudioEndpointVolume ep = Endpoint(flow);
        if (ep == null) return null;
        try {
            float level;
            bool muted;
            if (ep.GetMasterVolumeLevelScalar(out level) != 0) return null;
            if (ep.GetMute(out muted) != 0) muted = false;
            return new int[] { (int)Math.Round(level * 100), muted ? 1 : 0 };
        } finally {
            Marshal.ReleaseComObject(ep);
        }
    }

    public static int[] SetVolume(int flow, int value) {
        IAudioEndpointVolume ep = Endpoint(flow);
        if (ep == null) throw new Exception(flow == 1 ? "Kein Mikrofon gefunden" : "Kein Audioger\u00e4t gefunden");
        try {
            Guid ctx = Guid.Empty;
            float v = Math.Max(0, Math.Min(100, value)) / 100f;
            ep.SetMasterVolumeLevelScalar(v, ref ctx);
            if (value > 0) {
                bool muted;
                if (ep.GetMute(out muted) == 0 && muted) ep.SetMute(false, ref ctx);
            }
        } finally {
            Marshal.ReleaseComObject(ep);
        }
        return Get(flow);
    }

    // mode: 0 = unmute, 1 = mute, 2 = toggle
    public static int[] SetMute(int flow, int mode) {
        IAudioEndpointVolume ep = Endpoint(flow);
        if (ep == null) throw new Exception(flow == 1 ? "Kein Mikrofon gefunden" : "Kein Audioger\u00e4t gefunden");
        try {
            Guid ctx = Guid.Empty;
            bool muted;
            if (ep.GetMute(out muted) != 0) muted = false;
            bool target = mode == 2 ? !muted : mode == 1;
            ep.SetMute(target, ref ctx);
        } finally {
            Marshal.ReleaseComObject(ep);
        }
        return Get(flow);
    }
}

// The program in the foreground (for automatic profile switching).
public static class RaspDeckWindow {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder sb, ref int size);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr lParam);

    static string ImagePath(uint pid) {
        IntPtr h = OpenProcess(0x1000, false, pid);  // PROCESS_QUERY_LIMITED_INFORMATION
        if (h == IntPtr.Zero) return null;
        try {
            StringBuilder sb = new StringBuilder(1024);
            int size = sb.Capacity;
            return QueryFullProcessImageName(h, 0, sb, ref size) ? sb.ToString() : null;
        } finally {
            CloseHandle(h);
        }
    }

    // [image path, window title, window class] or null
    public static string[] Foreground() {
        IntPtr hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return null;
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        if (pid == 0) return null;
        string path = ImagePath(pid);
        // Store apps are hosted by ApplicationFrameHost - the real process owns a child window.
        if (path != null && path.EndsWith("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase)) {
            uint host = pid;
            uint found = 0;
            EnumProc cb = delegate (IntPtr child, IntPtr l) {
                uint cpid;
                GetWindowThreadProcessId(child, out cpid);
                if (cpid != 0 && cpid != host) { found = cpid; return false; }
                return true;
            };
            EnumChildWindows(hwnd, cb, IntPtr.Zero);
            GC.KeepAlive(cb);
            if (found != 0) {
                string real = ImagePath(found);
                if (real != null) path = real;
            }
        }
        StringBuilder title = new StringBuilder(512);
        GetWindowText(hwnd, title, title.Capacity);
        StringBuilder cls = new StringBuilder(256);
        GetClassName(hwnd, cls, cls.Capacity);
        return new string[] { path ?? "", title.ToString(), cls.ToString() };
    }
}

// 3D engine load per graphics adapter (like the task manager), highest adapter wins.
public static class RaspDeckGpu {
    static List<PerformanceCounter> counters;
    static List<string> adapters;
    static DateTime refreshed = DateTime.MinValue;
    static bool unavailable;

    static void Refresh() {
        if (counters != null) foreach (PerformanceCounter c in counters) c.Dispose();
        counters = new List<PerformanceCounter>();
        adapters = new List<string>();
        PerformanceCounterCategory cat = new PerformanceCounterCategory("GPU Engine");
        foreach (string inst in cat.GetInstanceNames()) {
            if (!inst.EndsWith("engtype_3D", StringComparison.OrdinalIgnoreCase)) continue;
            int a = inst.IndexOf("luid_", StringComparison.Ordinal);
            int b = inst.IndexOf("_eng_", StringComparison.Ordinal);
            string adapter = a >= 0 && b > a ? inst.Substring(a, b - a) : "gpu";
            PerformanceCounter pc = new PerformanceCounter("GPU Engine", "Utilization Percentage", inst, true);
            try { pc.NextValue(); } catch (Exception) { }
            counters.Add(pc);
            adapters.Add(adapter);
        }
        refreshed = DateTime.UtcNow;
    }

    // percent, or -1 if not available
    public static int Load() {
        if (unavailable) return -1;
        try {
            if (counters == null || (DateTime.UtcNow - refreshed).TotalSeconds > 20) Refresh();
            Dictionary<string, float> sums = new Dictionary<string, float>();
            for (int i = 0; i < counters.Count; i++) {
                float v = 0;
                try { v = counters[i].NextValue(); } catch (Exception) { }
                float s;
                sums.TryGetValue(adapters[i], out s);
                sums[adapters[i]] = s + v;
            }
            float max = 0;
            foreach (float s in sums.Values) if (s > max) max = s;
            return (int)Math.Round(Math.Min(100f, max));
        } catch (Exception) {
            unavailable = true;
            return -1;
        }
    }
}
"@

# ---------------------------------------------------------------- now playing
# Windows' media session API (the same source as the volume flyout). Optional: if the
# WinRT parts cannot be loaded, "media" simply stays empty.
$script:mediaManager = $null
$script:asTask = $null
$script:mediaError = $null
$script:coverKey = $null
$script:coverTries = 0

function Wait-WinRT($op, [Type]$type) {
    $task = $script:asTask.MakeGenericMethod($type).Invoke($null, @($op))
    if (-not $task.Wait(2000)) { throw 'WinRT timeout' }
    return $task.Result
}

function Initialize-Media {
    if ($script:mediaManager -or $script:mediaError) { return }
    try {
        Add-Type -AssemblyName System.Runtime.WindowsRuntime
        Add-Type -AssemblyName System.Drawing
        $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
        $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
        $script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
            $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
        } | Select-Object -First 1
        $script:mediaManager = Wait-WinRT ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
    } catch {
        $script:mediaError = $_.Exception.Message
    }
}

function Get-Cover($props) {
    if ($null -eq $props.Thumbnail) { return $null }
    $winStream = Wait-WinRT ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($winStream)
    try {
        $img = [System.Drawing.Image]::FromStream($stream)
        try {
            $scale = [Math]::Min(1.0, 200.0 / [Math]::Max($img.Width, $img.Height))
            $w = [Math]::Max(1, [int]($img.Width * $scale))
            $h = [Math]::Max(1, [int]($img.Height * $scale))
            $bmp = New-Object System.Drawing.Bitmap $w, $h
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.DrawImage($img, 0, 0, $w, $h)
            $g.Dispose()
            $ms = New-Object System.IO.MemoryStream
            $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
            $params = New-Object System.Drawing.Imaging.EncoderParameters 1
            $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 82L
            $bmp.Save($ms, $codec, $params)
            $bmp.Dispose()
            return 'data:image/jpeg;base64,' + [Convert]::ToBase64String($ms.ToArray())
        } finally {
            $img.Dispose()
        }
    } finally {
        $stream.Dispose()
    }
}

function Get-Media {
    Initialize-Media
    if (-not $script:mediaManager) { return $null }
    $session = $script:mediaManager.GetCurrentSession()
    if ($null -eq $session) { return $null }
    $props = Wait-WinRT ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $info = $session.GetPlaybackInfo()
    $media = [ordered]@{
        app    = [string]$session.SourceAppUserModelId
        title  = [string]$props.Title
        artist = [string]$props.Artist
        album  = [string]$props.AlbumTitle
        status = [string]$info.PlaybackStatus
    }
    $key = "$($media.app)|$($media.title)|$($media.artist)|$($media.album)"
    $media.key = $key
    if ($key -ne $script:coverKey) {
        $cover = $null
        try { $cover = Get-Cover $props } catch { $cover = $null }
        # Some players publish the artwork a moment after the title - try a few polls.
        $script:coverTries++
        if ($cover -or $script:coverTries -ge 4) { $script:coverKey = $key; $script:coverTries = 0 }
        $media.cover = $cover
    }
    return $media
}

$script:fileDescriptions = @{}
function Get-ForegroundApp {
    $fg = [RaspDeckWindow]::Foreground()
    if ($null -eq $fg) { return $null }
    $path = $fg[0]
    $desc = ''
    if ($path) {
        if (-not $script:fileDescriptions.ContainsKey($path)) {
            try { $script:fileDescriptions[$path] = [string][System.Diagnostics.FileVersionInfo]::GetVersionInfo($path).FileDescription } catch { $script:fileDescriptions[$path] = '' }
        }
        $desc = $script:fileDescriptions[$path]
    }
    return [ordered]@{
        exe   = if ($path) { [System.IO.Path]::GetFileNameWithoutExtension($path) } else { '' }
        title = $fg[1]
        class = $fg[2]
        desc  = $desc
    }
}

function Get-State($m) {
    $state = [ordered]@{}
    $speaker = [RaspDeckAudio]::Get(0)
    if ($speaker) { $state.volume = $speaker[0]; $state.muted = [bool]$speaker[1] }
    $mic = [RaspDeckAudio]::Get(1)
    if ($mic) { $state.micVolume = $mic[0]; $state.micMuted = [bool]$mic[1] }
    try { $state.focus = Get-ForegroundApp } catch { $state.focus = $null }
    if ($m.gpu) {
        $gpu = [RaspDeckGpu]::Load()
        if ($gpu -ge 0) { $state.gpu = $gpu }
    }
    if ($m.media) {
        try { $state.media = Get-Media } catch { $state.media = $null }
    }
    return $state
}

function Get-Flow($m) {
    if (@('1', 'mic') -contains [string]$m.flow) { return 1 }
    return 0
}

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()
while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ($line.Trim() -eq '') { continue }
    $id = $null
    try {
        $m = $line | ConvertFrom-Json
        $id = $m.id
        $result = $null
        switch ($m.cmd) {
            'combo' { [RaspDeckInput]::Combo([uint16[]]$m.vks) }
            'tap' { [RaspDeckInput]::Tap([uint16]$m.vk, [int]$m.n) }
            'text' { [RaspDeckInput]::Text([string]$m.text) }
            'volume' {
                $r = [RaspDeckAudio]::SetVolume((Get-Flow $m), [int]$m.value)
                if ($r) { $result = @{ volume = $r[0]; muted = [bool]$r[1] } }
            }
            'mute' {
                $mode = switch ([string]$m.mode) { 'mute' { 1 } 'unmute' { 0 } default { 2 } }
                $r = [RaspDeckAudio]::SetMute((Get-Flow $m), $mode)
                if ($r) { $result = @{ volume = $r[0]; muted = [bool]$r[1] } }
            }
            'state' { $result = Get-State $m }
            'selftest' {
                $s = Get-State ([pscustomobject]@{ gpu = $true; media = $true })
                $result = @{ state = $s; mediaError = $script:mediaError }
            }
            'ping' { }
            default { throw "Unbekannter Befehl: $($m.cmd)" }
        }
        $reply = @{ id = $id; ok = $true; result = $result }
    } catch {
        # .NET exceptions arrive wrapped ("Exception calling ... with 2 argument(s): ...")
        $ex = $_.Exception
        while ($ex.InnerException) { $ex = $ex.InnerException }
        $reply = @{ id = $id; ok = $false; error = $ex.Message }
    }
    [Console]::Out.WriteLine(($reply | ConvertTo-Json -Compress -Depth 6))
    [Console]::Out.Flush()
}

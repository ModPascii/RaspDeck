# RaspDeck Windows helper - stays running; the desktop app starts two of them
# (one for input, one for reading the PC state) and talks JSON lines over stdin/stdout.
#   {"id":1,"cmd":"combo","vks":[17,16,77]}          press + release a key combination
#   {"id":2,"cmd":"tap","vk":179,"n":1}              tap a key n times (media keys ...)
#   {"id":3,"cmd":"text","text":"Hallo"}             type unicode text
#   {"id":4,"cmd":"volume","flow":0,"value":40}       set volume (flow 0 = speaker, 1 = microphone)
#   {"id":5,"cmd":"mute","flow":1,"mode":"toggle"}   mute | unmute | toggle
#   {"id":6,"cmd":"state","media":true,"gpu":true}   volume, mute, foreground app, GPU load, now playing,
#                                                    programs with sound, audio outputs
#   {"id":7,"cmd":"selftest"}                        used by CI
#   {"id":8,"cmd":"display","op":"info"}             virtual second screen: info | attach (modes) | detach
#   {"id":10,"cmd":"appvolume","app":"spotify","value":40}   one program ("delta":-5 = relative)
#   {"id":11,"cmd":"appmute","app":"discord","mode":"toggle"}
#   {"id":12,"cmd":"outputs"}                        audio outputs and which one is the default
#   {"id":13,"cmd":"output","device":"{0.0.0...}"}   make it the default
#   {"id":9,"cmd":"pointer","kind":"down","x":0.5,"y":0.5}   touch on it: down | move | up | wheel (dy)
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

    public static void Mouse(uint flags, int data) {
        INPUT i = new INPUT();
        i.type = 0;
        i.U.mi.dwFlags = flags;
        i.U.mi.mouseData = unchecked((uint)data);
        Send(new INPUT[] { i });
    }
}

// The virtual second screen: attach it to the desktop while the deck shows it, detach it
// afterwards (no administrator rights needed), and turn touches on the deck into mouse input.
public static class RaspDeckDisplay {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DISPLAY_DEVICE {
        public int cb;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
        public uint StateFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DEVMODE {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
        public ushort dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
        public uint dmFields;
        public int dmPositionX, dmPositionY;
        public uint dmDisplayOrientation, dmDisplayFixedOutput;
        public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
        public ushort dmLogPixels;
        public uint dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
        public uint dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
    }

    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevicesW(string device, uint num, ref DISPLAY_DEVICE dd, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string device, int mode, ref DEVMODE dm);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsExW(string device, ref DEVMODE dm, IntPtr hwnd, uint flags, IntPtr param);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "ChangeDisplaySettingsExW")] static extern int ApplyDisplaySettings(string device, IntPtr dm, IntPtr hwnd, uint flags, IntPtr param);
    [DllImport("user32.dll")] static extern int SetDisplayConfig(uint paths, IntPtr path, uint modes, IntPtr mode, uint flags);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);

    const uint ACTIVE = 1, PRIMARY = 4;
    const uint UPDATEREGISTRY = 0x1, NORESET = 0x10000000;
    const uint F_POSITION = 0x20, F_WIDTH = 0x80000, F_HEIGHT = 0x100000, F_FREQ = 0x400000;

    static bool haveSaved;
    static POINT saved;
    static bool isDown;
    static int[] rect;

    static DEVMODE NewMode() {
        DEVMODE dm = new DEVMODE();
        dm.dmSize = (ushort)Marshal.SizeOf(typeof(DEVMODE));
        return dm;
    }

    static List<DISPLAY_DEVICE> Devices() {
        List<DISPLAY_DEVICE> list = new List<DISPLAY_DEVICE>();
        for (uint i = 0; ; i++) {
            DISPLAY_DEVICE dd = new DISPLAY_DEVICE();
            dd.cb = Marshal.SizeOf(typeof(DISPLAY_DEVICE));
            if (!EnumDisplayDevicesW(null, i, ref dd, 0)) return list;
            list.Add(dd);
        }
    }

    static bool IsOurs(DISPLAY_DEVICE d) {
        return (d.DeviceID ?? "").IndexOf("MttVDD", StringComparison.OrdinalIgnoreCase) >= 0
            || (d.DeviceString ?? "").IndexOf("Virtual Display Driver", StringComparison.OrdinalIgnoreCase) >= 0;
    }

    static bool Find(out DISPLAY_DEVICE found) {
        found = new DISPLAY_DEVICE();
        bool any = false;
        foreach (DISPLAY_DEVICE d in Devices()) {
            if (!IsOurs(d)) continue;
            if (!any || (d.StateFlags & ACTIVE) != 0) found = d;
            any = true;
            if ((d.StateFlags & ACTIVE) != 0) break;
        }
        return any;
    }

    // null = no driver, else [active, primary, x, y, width, height]
    public static int[] Info() {
        DISPLAY_DEVICE d;
        if (!Find(out d)) return null;
        bool active = (d.StateFlags & ACTIVE) != 0;
        DEVMODE dm = NewMode();
        if (!active || !EnumDisplaySettingsW(d.DeviceName, -1, ref dm)) return new int[] { 0, 0, 0, 0, 0, 0 };
        return new int[] { 1, (d.StateFlags & PRIMARY) != 0 ? 1 : 0, dm.dmPositionX, dm.dmPositionY, (int)dm.dmPelsWidth, (int)dm.dmPelsHeight };
    }

    // all screens, for CI and troubleshooting
    public static string[] Describe() {
        List<string> list = new List<string>();
        foreach (DISPLAY_DEVICE d in Devices()) list.Add(d.DeviceName + "|" + d.DeviceString + "|" + d.DeviceID + "|" + d.StateFlags);
        return list.ToArray();
    }

    static Dictionary<long, bool> Modes(string device) {
        Dictionary<long, bool> modes = new Dictionary<long, bool>();
        DEVMODE dm = NewMode();
        for (int i = 0; EnumDisplaySettingsW(device, i, ref dm); i++) modes[((long)dm.dmPelsWidth << 32) | dm.dmPelsHeight] = true;
        return modes;
    }

    static int Apply(string device, int x, int y, int w, int h) {
        DEVMODE dm = NewMode();
        dm.dmFields = F_POSITION | F_WIDTH | F_HEIGHT;
        dm.dmPositionX = x;
        dm.dmPositionY = y;
        dm.dmPelsWidth = (uint)w;
        dm.dmPelsHeight = (uint)h;
        int r = ChangeDisplaySettingsExW(device, ref dm, IntPtr.Zero, UPDATEREGISTRY | NORESET, IntPtr.Zero);
        if (r != 0) return r;
        return ApplyDisplaySettings(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
    }

    static bool WaitActive(bool active, int ms) {
        for (int t = 0; t <= ms; t += 100) {
            int[] i = Info();
            if (i != null && (i[0] == 1) == active) return true;
            Thread.Sleep(100);
        }
        return false;
    }

    // sizes = w1, h1, w2, h2, ... in order of preference
    public static int[] Attach(int[] sizes) {
        DISPLAY_DEVICE d;
        if (!Find(out d)) throw new Exception("Der Bildschirm-Treiber ist nicht installiert");
        int[] now = Info();
        if (now[0] == 0) {
            // Windows only lists the modes of a screen that has been active before - switch it on first.
            if (Modes(d.DeviceName).Count == 0) {
                SetDisplayConfig(0, IntPtr.Zero, 0, IntPtr.Zero, 0x80 | 0x4);
                WaitActive(true, 4000);
                Find(out d);
                now = Info();
            }
        }
        Dictionary<long, bool> modes = Modes(d.DeviceName);
        int w = 0, h = 0;
        for (int i = 0; i + 1 < sizes.Length; i += 2) {
            if (modes.ContainsKey(((long)sizes[i] << 32) | (uint)sizes[i + 1])) { w = sizes[i]; h = sizes[i + 1]; break; }
        }
        if (w == 0) {
            if (now[0] == 1) { rect = now; return now; }
            throw new Exception("Keine passende Aufl\u00f6sung gefunden");
        }
        if (now[0] != 1 || now[4] != w || now[5] != h) {
            int x = 0, y = 0;
            if (now[0] == 1) { x = now[2]; y = now[3]; }
            else {
                foreach (DISPLAY_DEVICE o in Devices()) {
                    if (IsOurs(o) || (o.StateFlags & ACTIVE) == 0) continue;
                    DEVMODE dm = NewMode();
                    if (EnumDisplaySettingsW(o.DeviceName, -1, ref dm)) x = Math.Max(x, dm.dmPositionX + (int)dm.dmPelsWidth);
                }
            }
            int r = Apply(d.DeviceName, x, y, w, h);
            if (r != 0) throw new Exception("Windows konnte den Bildschirm nicht einschalten (" + r + ")");
            if (!WaitActive(true, 5000)) throw new Exception("Windows hat den Bildschirm nicht eingeschaltet");
        }
        rect = Info();
        return rect;
    }

    public static bool Detach() {
        Release();
        rect = null;
        DISPLAY_DEVICE d;
        if (!Find(out d)) return true;
        int[] now = Info();
        if (now[0] == 0) return true;
        if (now[1] == 1) return false;  // main screen (no other monitor connected): never switch it off
        return Apply(d.DeviceName, 0, 0, 0, 0) == 0 && WaitActive(false, 3000);
    }

    static void Release() {
        if (isDown) RaspDeckInput.Mouse(0x0004, 0);
        isDown = false;
        haveSaved = false;
    }

    // x, y = 0..1 on the virtual screen. The cursor returns to where it was after each touch.
    public static void Pointer(string kind, double x, double y, int delta) {
        if (rect == null || rect[0] == 0) throw new Exception("Der zweite Bildschirm ist nicht aktiv");
        IntPtr old = IntPtr.Zero;
        try { old = SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
        try {
            int px = rect[2] + (int)Math.Min(rect[4] - 1, Math.Max(0, x * rect[4]));
            int py = rect[3] + (int)Math.Min(rect[5] - 1, Math.Max(0, y * rect[5]));
            if (!haveSaved && kind != "up") haveSaved = GetCursorPos(out saved);
            SetCursorPos(px, py);
            if (kind == "down") { Thread.Sleep(15); RaspDeckInput.Mouse(0x0002, 0); isDown = true; }
            else if (kind == "wheel") { RaspDeckInput.Mouse(0x0800, delta); }
            else if (kind == "up") {
                if (isDown) { Thread.Sleep(15); RaspDeckInput.Mouse(0x0004, 0); isDown = false; }
                Thread.Sleep(30);
                if (haveSaved) SetCursorPos(saved.X, saved.Y);
                haveSaved = false;
            }
        } finally {
            if (old != IntPtr.Zero) SetThreadDpiAwarenessContext(old);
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

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int Item(uint index, out IMMDevice device);
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PROPERTYKEY key);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, IntPtr propvariant);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROPERTYKEY { public Guid fmtid; public uint pid; }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2 {
        [PreserveSig] int GetAudioSessionControl(IntPtr session, uint flags, out IntPtr control);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr session, uint flags, out IntPtr volume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2 {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName(out IntPtr name);
        [PreserveSig] int SetDisplayName(IntPtr name, IntPtr ctx);
        [PreserveSig] int GetIconPath(out IntPtr path);
        [PreserveSig] int SetIconPath(IntPtr path, IntPtr ctx);
        [PreserveSig] int GetGroupingParam(out Guid param);
        [PreserveSig] int SetGroupingParam(IntPtr param, IntPtr ctx);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr events);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr events);
        [PreserveSig] int GetSessionIdentifier(out IntPtr id);
        [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
        [PreserveSig] int GetProcessId(out uint pid);
    }

    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISimpleAudioVolume {
        [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    // Windows has no documented way to change the default output. This interface is the one the
    // sound settings use themselves; it is unchanged since Windows 7.
    [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
    class PolicyConfigClient { }

    [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPolicyConfig {
        [PreserveSig] int GetMixFormat();
        [PreserveSig] int GetDeviceFormat();
        [PreserveSig] int ResetDeviceFormat();
        [PreserveSig] int SetDeviceFormat();
        [PreserveSig] int GetProcessingPeriod();
        [PreserveSig] int SetProcessingPeriod();
        [PreserveSig] int GetShareMode();
        [PreserveSig] int SetShareMode();
        [PreserveSig] int GetPropertyValue();
        [PreserveSig] int SetPropertyValue();
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int role);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore store);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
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

    static void Free(object o) {
        if (o != null) Marshal.ReleaseComObject(o);
    }

    // ------------------------------------------------- audio outputs
    [DllImport("ole32.dll")] static extern int PropVariantClear(IntPtr pv);

    static string FriendlyName(IMMDevice dev) {
        IPropertyStore store = null;
        IntPtr pv = Marshal.AllocCoTaskMem(32);
        try {
            for (int i = 0; i < 32; i++) Marshal.WriteByte(pv, i, 0);
            if (dev.OpenPropertyStore(0, out store) != 0 || store == null) return "";
            PROPERTYKEY key = new PROPERTYKEY();  // PKEY_Device_FriendlyName
            key.fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0");
            key.pid = 14;
            if (store.GetValue(ref key, pv) != 0 || Marshal.ReadInt16(pv) != 31) return "";  // VT_LPWSTR
            return Marshal.PtrToStringUni(Marshal.ReadIntPtr(pv, 8)) ?? "";
        } finally {
            PropVariantClear(pv);
            Marshal.FreeCoTaskMem(pv);
            Free(store);
        }
    }

    // All connected outputs. The caller releases them.
    static List<IMMDevice> OutputDevices() {
        List<IMMDevice> list = new List<IMMDevice>();
        object enumObj = null, colObj = null;
        try {
            enumObj = new MMDeviceEnumerator();
            IntPtr p;
            if (((IMMDeviceEnumerator)enumObj).EnumAudioEndpoints(0, 1, out p) != 0 || p == IntPtr.Zero) return list;
            try { colObj = Marshal.GetObjectForIUnknown(p); } finally { Marshal.Release(p); }
            IMMDeviceCollection col = (IMMDeviceCollection)colObj;
            uint n;
            if (col.GetCount(out n) != 0) return list;
            for (uint i = 0; i < n; i++) {
                IMMDevice dev;
                if (col.Item(i, out dev) == 0 && dev != null) list.Add(dev);
            }
        } catch (COMException) {
        } finally {
            Free(colObj);
            Free(enumObj);
        }
        return list;
    }

    // [id, name] of every connected output
    public static List<string[]> Outputs() {
        List<string[]> list = new List<string[]>();
        foreach (IMMDevice dev in OutputDevices()) {
            try {
                string id;
                if (dev.GetId(out id) == 0) list.Add(new string[] { id, FriendlyName(dev) });
            } finally {
                Free(dev);
            }
        }
        return list;
    }

    public static string DefaultOutput() {
        object enumObj = null;
        IMMDevice dev = null;
        try {
            enumObj = new MMDeviceEnumerator();
            string id;
            if (((IMMDeviceEnumerator)enumObj).GetDefaultAudioEndpoint(0, 0, out dev) != 0 || dev == null) return "";
            return dev.GetId(out id) == 0 ? id : "";
        } catch (COMException) {
            return "";
        } finally {
            Free(dev);
            Free(enumObj);
        }
    }

    // Like a click on the device in the Windows volume flyout: for sound and for calls.
    public static void SetDefaultOutput(string id) {
        object o = new PolicyConfigClient();
        try {
            IPolicyConfig policy = (IPolicyConfig)o;
            for (int role = 0; role < 3; role++) {
                int hr = policy.SetDefaultEndpoint(id, role);
                if (hr != 0) throw new Exception("Windows konnte die Tonausgabe nicht umschalten (" + hr + ")");
            }
        } finally {
            Free(o);
        }
    }

    // ------------------------------------------------- single programs
    public class AppSound {
        public string Exe, Path;
        public int Volume;
        public bool Muted, Playing;
    }

    delegate void SessionVisitor(string exe, string path, bool playing, ISimpleAudioVolume volume);

    // Every program with sound on any output (Discord often uses another one than the default).
    static void EachSession(SessionVisitor visit) {
        foreach (IMMDevice dev in OutputDevices()) {
            object mgr = null;
            IAudioSessionEnumerator sessions = null;
            try {
                Guid iid = typeof(IAudioSessionManager2).GUID;
                int n;
                if (dev.Activate(ref iid, 23, IntPtr.Zero, out mgr) != 0 || mgr == null) continue;
                if (((IAudioSessionManager2)mgr).GetSessionEnumerator(out sessions) != 0 || sessions == null) continue;
                if (sessions.GetCount(out n) != 0) continue;
                for (int i = 0; i < n; i++) {
                    object s = null;
                    try {
                        if (sessions.GetSession(i, out s) != 0 || s == null) continue;
                        IAudioSessionControl2 ctl = (IAudioSessionControl2)s;
                        int state;
                        uint pid;
                        if (ctl.GetState(out state) != 0 || state == 2) continue;  // 2 = expired
                        if (ctl.GetProcessId(out pid) < 0 || pid == 0) continue;  // 0 = system sounds
                        string path = RaspDeckWindow.ImagePath(pid) ?? "";
                        string exe = RaspDeckWindow.ExeName(pid, path);
                        if (exe != "") visit(exe, path, state == 1, (ISimpleAudioVolume)s);
                    } catch (COMException) {  // the program has just been closed
                    } catch (InvalidCastException) {
                    } finally {
                        Free(s);
                    }
                }
            } catch (COMException) {  // the device has just been unplugged
            } finally {
                Free(sessions);
                Free(mgr);
                Free(dev);
            }
        }
    }

    // One entry per program. With several sessions, one that is playing counts, then the louder one.
    public static List<AppSound> Apps() {
        List<AppSound> list = new List<AppSound>();
        EachSession(delegate (string exe, string path, bool playing, ISimpleAudioVolume vol) {
            float level;
            bool muted;
            if (vol.GetMasterVolume(out level) != 0) return;
            if (vol.GetMute(out muted) != 0) muted = false;
            AppSound a = new AppSound();
            a.Exe = exe; a.Path = path; a.Playing = playing; a.Muted = muted;
            a.Volume = (int)Math.Round(level * 100);
            int at = list.FindIndex(delegate (AppSound x) { return string.Equals(x.Exe, exe, StringComparison.OrdinalIgnoreCase); });
            if (at < 0) list.Add(a);
            else if ((a.Playing && !list[at].Playing) || (a.Playing == list[at].Playing && a.Volume > list[at].Volume)) list[at] = a;
        });
        return list;
    }

    public static AppSound App(string app) {
        return Apps().Find(delegate (AppSound x) { return string.Equals(x.Exe, app, StringComparison.OrdinalIgnoreCase); });
    }

    // null = the program has no sound right now
    public static AppSound SetAppVolume(string app, int value, bool relative) {
        AppSound cur = App(app);
        if (cur == null) return null;
        int target = Math.Max(0, Math.Min(100, relative ? cur.Volume + value : value));
        EachSession(delegate (string exe, string path, bool playing, ISimpleAudioVolume vol) {
            if (!string.Equals(exe, app, StringComparison.OrdinalIgnoreCase)) return;
            Guid ctx = Guid.Empty;
            vol.SetMasterVolume(target / 100f, ref ctx);
            if (target > 0) vol.SetMute(false, ref ctx);
        });
        return App(app);
    }

    // mode: 0 = unmute, 1 = mute, 2 = toggle
    public static AppSound SetAppMute(string app, int mode) {
        AppSound cur = App(app);
        if (cur == null) return null;
        bool target = mode == 2 ? !cur.Muted : mode == 1;
        EachSession(delegate (string exe, string path, bool playing, ISimpleAudioVolume vol) {
            Guid ctx = Guid.Empty;
            if (string.Equals(exe, app, StringComparison.OrdinalIgnoreCase)) vol.SetMute(target, ref ctx);
        });
        return App(app);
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

    // Programs with copy or cheat protection do not reveal their path, but their name.
    public static string ExeName(uint pid, string path) {
        if (!string.IsNullOrEmpty(path)) return System.IO.Path.GetFileNameWithoutExtension(path);
        try {
            using (Process p = Process.GetProcessById((int)pid)) return p.ProcessName;
        } catch (Exception) {
            return "";
        }
    }

    public static string ImagePath(uint pid) {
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

    // [image path, window title, window class, program name] or null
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
        return new string[] { path ?? "", title.ToString(), cls.ToString(), ExeName(pid, path) };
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
function Get-Description($path) {
    if (-not $path) { return '' }
    if (-not $script:fileDescriptions.ContainsKey($path)) {
        try { $script:fileDescriptions[$path] = [string][System.Diagnostics.FileVersionInfo]::GetVersionInfo($path).FileDescription } catch { $script:fileDescriptions[$path] = '' }
    }
    return $script:fileDescriptions[$path]
}

function Get-ForegroundApp {
    $fg = [RaspDeckWindow]::Foreground()
    if ($null -eq $fg) { return $null }
    return [ordered]@{
        exe   = $fg[3]
        title = $fg[1]
        class = $fg[2]
        desc  = Get-Description $fg[0]
    }
}

function Get-AppSound($a) {
    if ($null -eq $a) { return $null }
    return [ordered]@{ exe = $a.Exe; desc = Get-Description $a.Path; volume = $a.Volume; muted = $a.Muted }
}

function Get-Outputs {
    $list = @(foreach ($o in [RaspDeckAudio]::Outputs()) { [ordered]@{ id = $o[0]; name = $o[1] } })
    return @{ outputs = $list; current = [RaspDeckAudio]::DefaultOutput() }
}

function Get-State($m) {
    $state = [ordered]@{}
    $speaker = [RaspDeckAudio]::Get(0)
    if ($speaker) { $state.volume = $speaker[0]; $state.muted = [bool]$speaker[1] }
    $mic = [RaspDeckAudio]::Get(1)
    if ($mic) { $state.micVolume = $mic[0]; $state.micMuted = [bool]$mic[1] }
    try { $state.apps = @(foreach ($a in [RaspDeckAudio]::Apps()) { Get-AppSound $a }) } catch { $state.appsError = $_.Exception.Message }
    try { $state.output = Get-Outputs } catch { $state.outputError = $_.Exception.Message }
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

function Get-DisplayInfo($i) {
    if ($null -eq $i) { return @{ installed = $false; active = $false } }
    return @{ installed = $true; active = [bool]$i[0]; primary = [bool]$i[1]; x = $i[2]; y = $i[3]; width = $i[4]; height = $i[5] }
}

function Invoke-Display($m) {
    switch ([string]$m.op) {
        'attach' { return Get-DisplayInfo ([RaspDeckDisplay]::Attach([int[]]$m.modes)) }
        'detach' { return @{ detached = [RaspDeckDisplay]::Detach() } }
        'list' { return @{ screens = [RaspDeckDisplay]::Describe() } }
        default { return Get-DisplayInfo ([RaspDeckDisplay]::Info()) }
    }
}

function Get-MuteMode($m) {
    switch ([string]$m.mode) { 'mute' { return 1 } 'unmute' { return 0 } default { return 2 } }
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
                $r = [RaspDeckAudio]::SetMute((Get-Flow $m), (Get-MuteMode $m))
                if ($r) { $result = @{ volume = $r[0]; muted = [bool]$r[1] } }
            }
            'appvolume' {
                $relative = $null -ne $m.delta
                $value = if ($relative) { [int]$m.delta } else { [int]$m.value }
                $result = Get-AppSound ([RaspDeckAudio]::SetAppVolume([string]$m.app, $value, $relative))
            }
            'appmute' { $result = Get-AppSound ([RaspDeckAudio]::SetAppMute([string]$m.app, (Get-MuteMode $m))) }
            'outputs' { $result = Get-Outputs }
            'output' {
                [RaspDeckAudio]::SetDefaultOutput([string]$m.device)
                $result = Get-Outputs
            }
            'state' { $result = Get-State $m }
            'display' { $result = Invoke-Display $m }
            'pointer' { [RaspDeckDisplay]::Pointer([string]$m.kind, [double]$m.x, [double]$m.y, [int]$m.dy) }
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

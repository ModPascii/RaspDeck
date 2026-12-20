# RaspDeck input helper – stays running and injects keyboard input via SendInput.
# Protocol: one JSON object per line on stdin, one JSON reply per line on stdout.
#   {"id":1,"cmd":"combo","vks":[17,16,77]}      press + release a key combination
#   {"id":2,"cmd":"tap","vk":179,"n":1}          tap a key n times (media keys …)
#   {"id":3,"cmd":"text","text":"Hallo"}         type unicode text
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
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
            throw new Exception("SendInput blockiert (Fehler " + Marshal.GetLastWin32Error() + ") – läuft das Zielprogramm als Administrator?");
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
"@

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
        switch ($m.cmd) {
            'combo' { [RaspDeckInput]::Combo([uint16[]]$m.vks) }
            'tap'   { [RaspDeckInput]::Tap([uint16]$m.vk, [int]$m.n) }
            'text'  { [RaspDeckInput]::Text([string]$m.text) }
            'ping'  { }
            default { throw "Unbekannter Befehl: $($m.cmd)" }
        }
        $reply = @{ id = $id; ok = $true }
    } catch {
        $reply = @{ id = $id; ok = $false; error = $_.Exception.Message }
    }
    [Console]::Out.WriteLine(($reply | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
}

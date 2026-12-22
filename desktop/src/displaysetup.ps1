# Installs or removes the virtual display driver (needs administrator rights; the desktop
# app starts this script through the Windows prompt). Writes the outcome as JSON to -Result.
# Keep this file pure ASCII, see test/ascii-check.js.
param(
    [Parameter(Mandatory = $true)][ValidateSet('install', 'uninstall')][string]$Mode,
    [Parameter(Mandatory = $true)][string]$Source,
    [Parameter(Mandatory = $true)][string]$Result
)
$ErrorActionPreference = 'Stop'
$HardwareId = 'Root\MttVDD'
$RegKey = 'HKLM:\SOFTWARE\MikeTheTech\VirtualDisplayDriver'
$Target = Join-Path $env:ProgramFiles 'RaspDeck Display'

Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class RaspDeckDevice {
    [StructLayout(LayoutKind.Sequential)]
    struct SP_DEVINFO_DATA { public int cbSize; public Guid ClassGuid; public uint DevInst; public IntPtr Reserved; }

    [DllImport("setupapi.dll", SetLastError = true)]
    static extern IntPtr SetupDiCreateDeviceInfoList(ref Guid classGuid, IntPtr parent);
    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SetupDiCreateDeviceInfoW(IntPtr set, string name, ref Guid classGuid, string description, IntPtr parent, uint flags, ref SP_DEVINFO_DATA data);
    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool SetupDiSetDeviceRegistryPropertyW(IntPtr set, ref SP_DEVINFO_DATA data, uint property, byte[] buffer, uint size);
    [DllImport("setupapi.dll", SetLastError = true)]
    static extern bool SetupDiCallClassInstaller(uint function, IntPtr set, ref SP_DEVINFO_DATA data);
    [DllImport("setupapi.dll", SetLastError = true)]
    static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
    [DllImport("newdev.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool UpdateDriverForPlugAndPlayDevicesW(IntPtr parent, string hardwareId, string infPath, uint flags, out bool reboot);

    static void Check(bool ok, string step) {
        if (ok) return;
        int err = Marshal.GetLastWin32Error();
        throw new Exception(step + ": " + new Win32Exception(err).Message + " (0x" + err.ToString("X8") + ")");
    }

    // Creates the root device and binds the driver to it. Returns true if Windows wants a restart.
    public static bool Install(string hardwareId, string inf) {
        Guid display = new Guid("4d36e968-e325-11ce-bfc1-08002be10318");
        IntPtr set = SetupDiCreateDeviceInfoList(ref display, IntPtr.Zero);
        Check(set != new IntPtr(-1), "SetupDiCreateDeviceInfoList");
        try {
            SP_DEVINFO_DATA data = new SP_DEVINFO_DATA();
            data.cbSize = Marshal.SizeOf(typeof(SP_DEVINFO_DATA));
            Check(SetupDiCreateDeviceInfoW(set, "Display", ref display, null, IntPtr.Zero, 1, ref data), "SetupDiCreateDeviceInfo");
            byte[] ids = Encoding.Unicode.GetBytes(hardwareId + "\0\0");
            Check(SetupDiSetDeviceRegistryPropertyW(set, ref data, 1, ids, (uint)ids.Length), "SetupDiSetDeviceRegistryProperty");
            Check(SetupDiCallClassInstaller(0x19, set, ref data), "DIF_REGISTERDEVICE");
            bool reboot;
            try {
                Check(UpdateDriverForPlugAndPlayDevicesW(IntPtr.Zero, hardwareId, inf, 1, out reboot), "Treiber");
            } catch (Exception) {
                SetupDiCallClassInstaller(5, set, ref data);  // DIF_REMOVE: leave no device without driver behind
                throw;
            }
            return reboot;
        } finally {
            SetupDiDestroyDeviceInfoList(set);
        }
    }
}
"@

function Get-VirtualDisplay {
    @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object { $_.Present -and ($_.HardwareID -contains $HardwareId) })
}

function Test-OwnSettings {
    try { return (Get-ItemProperty -Path $RegKey -Name VDDPATH).VDDPATH -eq $Target } catch { return $false }
}

function Install-Driver {
    $existing = Get-VirtualDisplay
    if ($existing.Count -and -not (Test-OwnSettings)) {
        # The user already has this driver from elsewhere: use it, leave its settings alone.
        $existing | Where-Object { $_.Status -ne 'OK' } | Enable-PnpDevice -Confirm:$false
        return @{ foreign = $true; reboot = $false }
    }
    New-Item -ItemType Directory -Force -Path $Target | Out-Null
    foreach ($f in 'vdd_settings.xml', 'MttVDD.inf', 'MttVDD.cat', 'MttVDD.dll', 'LICENSE.txt') {
        Copy-Item -LiteralPath (Join-Path $Source $f) -Destination $Target -Force
    }
    New-Item -Path $RegKey -Force | Out-Null
    Set-ItemProperty -Path $RegKey -Name VDDPATH -Value $Target
    if ($existing.Count) {
        foreach ($d in $existing) {
            if ($d.Status -ne 'OK') { $d | Enable-PnpDevice -Confirm:$false }
            else { & pnputil.exe /restart-device $d.InstanceId | Out-Null }
        }
        return @{ foreign = $false; reboot = $false }
    }
    try {
        $reboot = [RaspDeckDevice]::Install($HardwareId, (Join-Path $Target 'MttVDD.inf'))
    } catch {
        Remove-Item -Path $RegKey -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $Target -Recurse -Force -ErrorAction SilentlyContinue
        throw
    }
    return @{ foreign = $false; reboot = $reboot }
}

function Uninstall-Driver {
    if (-not (Test-OwnSettings)) { throw 'Der Treiber wurde nicht von RaspDeck installiert.' }
    $infs = @(Get-CimInstance Win32_PnPSignedDriver | Where-Object { $_.HardWareID -eq $HardwareId } | ForEach-Object { $_.InfName } | Select-Object -Unique)
    foreach ($d in Get-VirtualDisplay) { & pnputil.exe /remove-device $d.InstanceId | Out-Null }
    foreach ($inf in $infs) { if ($inf -match '^oem\d+\.inf$') { & pnputil.exe /delete-driver $inf /uninstall /force | Out-Null } }
    Remove-Item -Path $RegKey -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $Target -Recurse -Force -ErrorAction SilentlyContinue
    if ((Get-VirtualDisplay).Count) { throw 'Windows hat den Bildschirm noch nicht entfernt. Bitte den PC neu starten.' }
    return @{ reboot = $false }
}

try {
    $r = if ($Mode -eq 'install') { Install-Driver } else { Uninstall-Driver }
    $out = @{ ok = $true } + $r
} catch {
    $ex = $_.Exception
    while ($ex.InnerException) { $ex = $ex.InnerException }
    $out = @{ ok = $false; error = $ex.Message }
}
[System.IO.File]::WriteAllText($Result, ($out | ConvertTo-Json -Compress))

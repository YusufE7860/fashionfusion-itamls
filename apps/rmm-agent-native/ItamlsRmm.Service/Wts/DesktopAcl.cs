using System.Runtime.InteropServices;
using System.Security.Principal;
using Microsoft.Extensions.Logging;

namespace ItamlsRmm.Service.Wts;

/// <summary>
/// Grants a user SID full access to the interactive window station (winsta0)
/// and its default desktop. Required before CreateProcessAsUser when the
/// user's duplicated token (as returned by WTSQueryUserToken) does not already
/// have the DACL rights needed by user32.dll's DllMain to attach to the
/// desktop. Without this, the child dies with STATUS_DLL_INIT_FAILED
/// (0xC0000142) during process initialization — before any managed code runs
/// and before any crash handler can log.
///
/// Based on Microsoft KB sample "StartInteractiveClientProcess" / the MSDN
/// "Using an Interactive Window Station" pattern. Idempotent: adds the ACE
/// only if not already present.
/// </summary>
internal static class DesktopAcl
{
    public static void GrantUserAccess(ILogger log, SecurityIdentifier userSid)
    {
        GrantUserAccess(log, userSid, IntPtr.Zero);
    }

    /// Overload that takes an impersonation token. REQUIRED when the service
    /// (session 0) wants to modify the user's session-1 winsta0 — otherwise
    /// OpenWindowStation("winsta0") resolves to session 0's winsta0, and we
    /// end up granting DACL on the wrong window station entirely.
    public static void GrantUserAccess(ILogger log, SecurityIdentifier userSid, IntPtr impersonationToken)
    {
        bool impersonated = false;
        try {
            if (impersonationToken != IntPtr.Zero) {
                if (ImpersonateLoggedOnUser(impersonationToken)) {
                    impersonated = true;
                } else {
                    log.LogWarning("ImpersonateLoggedOnUser failed err={err} — DACL will target wrong session",
                        Marshal.GetLastWin32Error());
                }
            }
            GrantWinStation(userSid);
            GrantDesktop(userSid);
        } catch (Exception e) {
            log.LogWarning(e, "DesktopAcl.GrantUserAccess failed for {sid}", userSid);
        } finally {
            if (impersonated) RevertToSelf();
        }
    }

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool ImpersonateLoggedOnUser(IntPtr hToken);
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool RevertToSelf();

    // --- Window station ----------------------------------------------------

    private static void GrantWinStation(SecurityIdentifier userSid)
    {
        IntPtr hWinSta = OpenWindowStation("winsta0", false,
            ACCESS_READ_CONTROL | ACCESS_WRITE_DAC);
        if (hWinSta == IntPtr.Zero) throw new InvalidOperationException(
            $"OpenWindowStation(winsta0) failed err={Marshal.GetLastWin32Error()}");
        try {
            AddAce(hWinSta, userSid,
                WINSTA_ALL_ACCESS | STANDARD_RIGHTS_REQUIRED,
                containerInherit: false);
        } finally { CloseWindowStation(hWinSta); }
    }

    // --- Desktop -----------------------------------------------------------

    private static void GrantDesktop(SecurityIdentifier userSid)
    {
        IntPtr hDesk = OpenDesktop("default", 0, false,
            ACCESS_READ_CONTROL | ACCESS_WRITE_DAC);
        if (hDesk == IntPtr.Zero) throw new InvalidOperationException(
            $"OpenDesktop(default) failed err={Marshal.GetLastWin32Error()}");
        try {
            AddAce(hDesk, userSid,
                DESKTOP_ALL_ACCESS | STANDARD_RIGHTS_REQUIRED,
                containerInherit: false);
        } finally { CloseDesktop(hDesk); }
    }

    // --- DACL manipulation shared helper -----------------------------------

    private static void AddAce(IntPtr hObject, SecurityIdentifier userSid,
                               uint accessMask, bool containerInherit)
    {
        // Read existing SD.
        uint sdLen = 0;
        GetUserObjectSecurity(hObject, ref DACL_SI, IntPtr.Zero, 0, ref sdLen);
        IntPtr pSd = Marshal.AllocHGlobal((int)sdLen);
        try {
            if (!GetUserObjectSecurity(hObject, ref DACL_SI, pSd, sdLen, ref sdLen))
                throw new InvalidOperationException(
                    $"GetUserObjectSecurity failed err={Marshal.GetLastWin32Error()}");

            // Pull the current DACL out of the SD.
            if (!GetSecurityDescriptorDacl(pSd, out bool daclPresent,
                    out IntPtr pOldDacl, out bool _))
                throw new InvalidOperationException("GetSecurityDescriptorDacl failed");

            // Build an EXPLICIT_ACCESS for our new ACE.
            byte[] sidBytes = new byte[userSid.BinaryLength];
            userSid.GetBinaryForm(sidBytes, 0);
            IntPtr pSid = Marshal.AllocHGlobal(sidBytes.Length);
            Marshal.Copy(sidBytes, 0, pSid, sidBytes.Length);

            var ea = new EXPLICIT_ACCESS {
                grfAccessPermissions = accessMask,
                grfAccessMode        = ACCESS_MODE.GRANT_ACCESS,
                grfInheritance       = containerInherit ? (uint)3 : 0u,
                Trustee = new TRUSTEE {
                    pMultipleTrustee        = IntPtr.Zero,
                    MultipleTrusteeOperation = 0,
                    TrusteeForm             = TRUSTEE_FORM.TRUSTEE_IS_SID,
                    TrusteeType             = TRUSTEE_TYPE.TRUSTEE_IS_USER,
                    ptstrName               = pSid,
                }
            };

            // Merge our ACE into the existing DACL.
            IntPtr pNewDacl = IntPtr.Zero;
            try {
                uint err = SetEntriesInAcl(1, ref ea,
                    daclPresent ? pOldDacl : IntPtr.Zero, out pNewDacl);
                if (err != 0) throw new InvalidOperationException(
                    $"SetEntriesInAcl failed err={err}");

                // Build a fresh SD with the new DACL.
                byte[] newSd = new byte[SECURITY_DESCRIPTOR_MIN_LENGTH];
                IntPtr pNewSd = Marshal.AllocHGlobal(newSd.Length);
                try {
                    if (!InitializeSecurityDescriptor(pNewSd, 1))
                        throw new InvalidOperationException("Init SD failed");
                    if (!SetSecurityDescriptorDacl(pNewSd, true, pNewDacl, false))
                        throw new InvalidOperationException("SetDacl failed");
                    if (!SetUserObjectSecurity(hObject, ref DACL_SI, pNewSd))
                        throw new InvalidOperationException(
                            $"SetUserObjectSecurity failed err={Marshal.GetLastWin32Error()}");
                } finally { Marshal.FreeHGlobal(pNewSd); }
            } finally {
                if (pNewDacl != IntPtr.Zero) LocalFree(pNewDacl);
                Marshal.FreeHGlobal(pSid);
            }
        } finally { Marshal.FreeHGlobal(pSd); }
    }

    // --- P/Invoke constants ------------------------------------------------

    private const uint ACCESS_READ_CONTROL = 0x00020000;
    private const uint ACCESS_WRITE_DAC    = 0x00040000;
    private const uint STANDARD_RIGHTS_REQUIRED = 0x000F0000;
    private const uint WINSTA_ALL_ACCESS    = 0x0000037F;
    private const uint DESKTOP_ALL_ACCESS   = 0x000F01FF;
    private const int  SECURITY_DESCRIPTOR_MIN_LENGTH = 40;
    private static uint DACL_SI = 0x00000004;   // DACL_SECURITY_INFORMATION

    private enum ACCESS_MODE  { NOT_USED, GRANT_ACCESS, SET_ACCESS, DENY_ACCESS, REVOKE_ACCESS, SET_AUDIT_SUCCESS, SET_AUDIT_FAILURE }
    private enum TRUSTEE_FORM { TRUSTEE_IS_SID, TRUSTEE_IS_NAME, TRUSTEE_BAD_FORM, TRUSTEE_IS_OBJECTS_AND_SID, TRUSTEE_IS_OBJECTS_AND_NAME }
    private enum TRUSTEE_TYPE { TRUSTEE_IS_UNKNOWN, TRUSTEE_IS_USER, TRUSTEE_IS_GROUP, TRUSTEE_IS_DOMAIN, TRUSTEE_IS_ALIAS, TRUSTEE_IS_WELL_KNOWN_GROUP, TRUSTEE_IS_DELETED, TRUSTEE_IS_INVALID, TRUSTEE_IS_COMPUTER }

    [StructLayout(LayoutKind.Sequential)]
    private struct TRUSTEE {
        public IntPtr pMultipleTrustee;
        public int    MultipleTrusteeOperation;
        public TRUSTEE_FORM TrusteeForm;
        public TRUSTEE_TYPE TrusteeType;
        public IntPtr ptstrName;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct EXPLICIT_ACCESS {
        public uint         grfAccessPermissions;
        public ACCESS_MODE  grfAccessMode;
        public uint         grfInheritance;
        public TRUSTEE      Trustee;
    }

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr OpenWindowStation(string lpszWinSta, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseWindowStation(IntPtr hWinSta);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool GetUserObjectSecurity(IntPtr hObj, ref uint pSIRequested, IntPtr pSD, uint nLength, ref uint lpnLengthNeeded);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetUserObjectSecurity(IntPtr hObj, ref uint pSIRequested, IntPtr pSD);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool GetSecurityDescriptorDacl(IntPtr pSD, out bool daclPresent, out IntPtr pDacl, out bool daclDefaulted);
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool InitializeSecurityDescriptor(IntPtr pSD, uint dwRevision);
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SetSecurityDescriptorDacl(IntPtr pSD, bool bDaclPresent, IntPtr pDacl, bool bDaclDefaulted);
    [DllImport("advapi32.dll")]
    private static extern uint SetEntriesInAcl(uint cCountOfExplicitEntries, ref EXPLICIT_ACCESS pListOfExplicitEntries, IntPtr OldAcl, out IntPtr NewAcl);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr LocalFree(IntPtr hMem);
}

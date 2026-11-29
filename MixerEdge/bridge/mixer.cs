// MixerEdge audio helper: reads and controls the Windows volume mixer
// (Core Audio: default render device, per-app audio sessions).
// Protocol over stdio, one JSON object per line:
//   out: {"master":{...},"apps":[...]}           every 200 ms
//   in : {"cmd":"vol","key":"chrome.exe","v":0.5}  set volume (0..1)
//        {"cmd":"mute","key":"chrome.exe","m":true}
//        {"cmd":"dev","key":"chrome.exe","d":"{0.0.0.00000000}.{guid}"}  route the app to an
//            output device ("" = back to the Windows default). Uses the same internal
//            Windows API as the Settings volume mixer (IAudioPolicyConfigFactory).
//   key "master" targets the device volume.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Collections.Concurrent;

namespace MixerEdge
{
    enum EDataFlow { eRender = 0, eCapture = 1, eAll = 2 }
    enum ERole { eConsole = 0, eMultimedia = 1, eCommunications = 2 }
    enum AudioSessionState { Inactive = 0, Active = 1, Expired = 2 }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumeratorComObject { }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(EDataFlow dataFlow, int stateMask, out IMMDeviceCollection devices);
        [PreserveSig] int GetDefaultAudioEndpoint(EDataFlow dataFlow, ERole role, out IMMDevice device);
    }

    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int Item(uint index, out IMMDevice device);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore store);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out int state);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PropertyKey { public Guid fmtid; public int pid; }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    struct PropVariant { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr ptr; }

    [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetAt(int index, out PropertyKey key);
        [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value);
        [PreserveSig] int SetValue(ref PropertyKey key, ref PropVariant value);
        [PreserveSig] int Commit();
    }

    // Undocumented Windows 10 21H2+ / Windows 11 interface behind the per-app
    // "output device" setting of the Windows volume mixer (also used by EarTrumpet).
    [Guid("ab3d4648-e242-459f-b02f-541c70306324"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
    interface IAudioPolicyConfigFactory
    {
        int __incomplete__add_CtxVolumeChange();
        int __incomplete__remove_CtxVolumeChanged();
        int __incomplete__add_RingerVibrateStateChanged();
        int __incomplete__remove_RingerVibrateStateChange();
        int __incomplete__SetVolumeGroupGainForId();
        int __incomplete__GetVolumeGroupGainForId();
        int __incomplete__GetActiveVolumeGroupForEndpointId();
        int __incomplete__GetVolumeGroupsForEndpoint();
        int __incomplete__GetCurrentVolumeContext();
        int __incomplete__SetVolumeGroupMuteForId();
        int __incomplete__GetVolumeGroupMuteForId();
        int __incomplete__SetRingerVibrateState();
        int __incomplete__GetRingerVibrateState();
        int __incomplete__SetPreferredChatApplication();
        int __incomplete__ResetPreferredChatApplication();
        int __incomplete__GetPreferredChatApplication();
        int __incomplete__GetCurrentChatApplications();
        int __incomplete__add_ChatContextChanged();
        int __incomplete__remove_ChatContextChanged();
        [PreserveSig] int SetPersistedDefaultAudioEndpoint(uint processId, EDataFlow flow, ERole role, IntPtr deviceId);
        [PreserveSig] int GetPersistedDefaultAudioEndpoint(uint processId, EDataFlow flow, ERole role, [MarshalAs(UnmanagedType.HString)] out string deviceId);
        [PreserveSig] int ClearAllPersistedApplicationDefaultEndpoints();
    }

    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr sessionGuid, int streamFlags, out IntPtr sessionControl);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr sessionGuid, int streamFlags, out IntPtr audioVolume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessionEnum);
    }

    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
    }

    [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2
    {
        // IAudioSessionControl
        [PreserveSig] int GetState(out AudioSessionState state);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid context);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid context);
        [PreserveSig] int GetGroupingParam(out Guid grouping);
        [PreserveSig] int SetGroupingParam(ref Guid grouping, ref Guid context);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr client);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr client);
        // IAudioSessionControl2
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetProcessId(out uint pid);
        [PreserveSig] int IsSystemSoundsSession();
        [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
    }

    [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float level, ref Guid context);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioMeterInformation
    {
        [PreserveSig] int GetPeakValue(out float peak);
    }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float levelDB, ref Guid context);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
        [PreserveSig] int GetMasterVolumeLevel(out float levelDB);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDB, ref Guid context);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDB);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    class AppInfo
    {
        public string Key;
        public string Name;
        public string Icon;     // file name inside the icon folder, or ""
    }

    class Group
    {
        public string Key, Name, Icon;
        public float Vol = -1, Peak;
        public bool Mute, Active;
        public List<ISimpleAudioVolume> Volumes = new List<ISimpleAudioVolume>();
        public List<uint> Pids = new List<uint>();
        public string Device = "";
    }

    public static class Mixer
    {
        static readonly Guid IID_IAudioSessionManager2 = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
        static readonly Guid IID_IAudioEndpointVolume = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
        static readonly Guid IID_IAudioMeterInformation = new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064");
        const int CLSCTX_ALL = 23;
        static Guid ctx = Guid.Empty;

        static IMMDeviceEnumerator enumerator;
        static IAudioEndpointVolume endpoint;
        static IAudioMeterInformation endpointMeter;
        static IAudioSessionManager2 manager;
        static DateTime deviceCheck = DateTime.MinValue;
        static string iconDir;
        static readonly Dictionary<uint, AppInfo> appCache = new Dictionary<uint, AppInfo>();
        static readonly Dictionary<string, Group> groups = new Dictionary<string, Group>();
        static readonly object gate = new object();

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder name, ref int size);
        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr handle);

        [DllImport("combase.dll", PreserveSig = false)]
        static extern void RoGetActivationFactory([MarshalAs(UnmanagedType.HString)] string classId, [In] ref Guid iid, [MarshalAs(UnmanagedType.IInspectable)] out object factory);
        [DllImport("combase.dll", PreserveSig = false)]
        static extern void WindowsCreateString([MarshalAs(UnmanagedType.LPWStr)] string src, int length, out IntPtr hstring);
        [DllImport("combase.dll", PreserveSig = false)]
        static extern void WindowsDeleteString(IntPtr hstring);
        [DllImport("ole32.dll")]
        static extern int PropVariantClear(ref PropVariant pv);

        const string RENDER_SUFFIX = "#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
        const string MMDEV_PREFIX = "\\\\?\\SWD#MMDEVAPI#";
        static IAudioPolicyConfigFactory policy;
        static bool policyFailed;
        static List<string[]> devices = new List<string[]>();   // [id, name]
        static string defaultDevice = "";
        static readonly ConcurrentQueue<string> commands = new ConcurrentQueue<string>();

        static IAudioPolicyConfigFactory Policy()
        {
            if (policy != null || policyFailed) return policy;
            try
            {
                Guid iid = typeof(IAudioPolicyConfigFactory).GUID;
                object f;
                RoGetActivationFactory("Windows.Media.Internal.AudioPolicyConfig", ref iid, out f);
                policy = (IAudioPolicyConfigFactory)f;
            }
            catch (Exception e) { policyFailed = true; Console.Error.WriteLine("policy: " + e.Message); }
            return policy;
        }

        // "<prefix>{0.0.0.00000000}.{guid}#{e6327cad...}" -> "{0.0.0.00000000}.{guid}"
        static string ShortId(string full)
        {
            if (string.IsNullOrEmpty(full)) return "";
            int a = full.IndexOf("MMDEVAPI#", StringComparison.OrdinalIgnoreCase);
            if (a < 0) return full;
            a += 9;
            int b = full.IndexOf('#', a);
            return b > a ? full.Substring(a, b - a) : full.Substring(a);
        }

        static string AppDevice(uint pid)
        {
            var p = Policy();
            if (p == null) return "";
            string id;
            try { if (p.GetPersistedDefaultAudioEndpoint(pid, EDataFlow.eRender, ERole.eMultimedia, out id) == 0) return ShortId(id); }
            catch { }
            return "";
        }

        static void SetAppDevice(uint pid, string shortId)
        {
            var p = Policy();
            if (p == null) return;
            IntPtr h = IntPtr.Zero;
            try
            {
                if (!string.IsNullOrEmpty(shortId))
                {
                    string full = MMDEV_PREFIX + shortId + RENDER_SUFFIX;
                    WindowsCreateString(full, full.Length, out h);
                }
                p.SetPersistedDefaultAudioEndpoint(pid, EDataFlow.eRender, ERole.eMultimedia, h);
                p.SetPersistedDefaultAudioEndpoint(pid, EDataFlow.eRender, ERole.eConsole, h);
            }
            finally { if (h != IntPtr.Zero) WindowsDeleteString(h); }
        }

        static void RefreshDevices()
        {
            var list = new List<string[]>();
            IMMDeviceCollection col;
            if (enumerator.EnumAudioEndpoints(EDataFlow.eRender, 1 /* ACTIVE */, out col) != 0 || col == null) return;
            uint n;
            col.GetCount(out n);
            var key = new PropertyKey { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
            for (uint i = 0; i < n; i++)
            {
                IMMDevice d;
                if (col.Item(i, out d) != 0 || d == null) continue;
                string id;
                d.GetId(out id);
                string name = id;
                IPropertyStore store;
                if (d.OpenPropertyStore(0, out store) == 0 && store != null)
                {
                    PropVariant pv;
                    if (store.GetValue(ref key, out pv) == 0)
                    {
                        if (pv.vt == 31 /* VT_LPWSTR */) name = Marshal.PtrToStringUni(pv.ptr);
                        PropVariantClear(ref pv);
                    }
                }
                list.Add(new[] { id, name });
            }
            devices = list;
            IMMDevice def;
            if (enumerator.GetDefaultAudioEndpoint(EDataFlow.eRender, ERole.eMultimedia, out def) == 0 && def != null)
            {
                string id; def.GetId(out id); defaultDevice = id;
            }
        }

        static string ImagePath(uint pid)
        {
            IntPtr h = OpenProcess(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid);
            if (h == IntPtr.Zero) return null;
            try
            {
                var sb = new StringBuilder(1024);
                int size = sb.Capacity;
                return QueryFullProcessImageName(h, 0, sb, ref size) ? sb.ToString() : null;
            }
            finally { CloseHandle(h); }
        }

        static AppInfo Describe(uint pid, bool system, string displayName)
        {
            AppInfo info;
            if (appCache.TryGetValue(pid, out info)) return info;
            info = new AppInfo();
            if (system)
            {
                info.Key = "system";
                info.Name = "Sonidos del sistema";
                info.Icon = "";
            }
            else
            {
                string path = ImagePath(pid);
                string exe = path != null ? Path.GetFileName(path).ToLowerInvariant() : ("pid" + pid);
                info.Key = exe;
                string name = null;
                if (!string.IsNullOrEmpty(displayName) && !displayName.StartsWith("@")) name = displayName;
                if (name == null && path != null)
                {
                    try { name = FileVersionInfo.GetVersionInfo(path).FileDescription; } catch { }
                }
                if (string.IsNullOrWhiteSpace(name)) name = Path.GetFileNameWithoutExtension(exe);
                info.Name = name.Trim();
                info.Icon = "";
                if (path != null)
                {
                    string file = SafeName(exe) + ".png";
                    string full = Path.Combine(iconDir, file);
                    try
                    {
                        if (!File.Exists(full))
                        {
                            using (var icon = Icon.ExtractAssociatedIcon(path))
                            using (var bmp = icon.ToBitmap())
                            {
                                bmp.Save(full, ImageFormat.Png);
                            }
                        }
                        info.Icon = file;
                    }
                    catch { }
                }
            }
            appCache[pid] = info;
            return info;
        }

        static string SafeName(string s)
        {
            var sb = new StringBuilder();
            foreach (char c in s) sb.Append(char.IsLetterOrDigit(c) || c == '.' || c == '-' || c == '_' ? c : '_');
            return sb.ToString();
        }

        static void EnsureDevice()
        {
            // The default output device can change (headphones, speakers): re-resolve every 3 s.
            if (manager != null && (DateTime.UtcNow - deviceCheck).TotalSeconds < 3) return;
            deviceCheck = DateTime.UtcNow;
            if (enumerator == null) enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
            IMMDevice device;
            if (enumerator.GetDefaultAudioEndpoint(EDataFlow.eRender, ERole.eMultimedia, out device) != 0 || device == null) return;
            object o;
            Guid iid = IID_IAudioSessionManager2;
            if (device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o) == 0) manager = (IAudioSessionManager2)o;
            iid = IID_IAudioEndpointVolume;
            if (device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o) == 0) endpoint = (IAudioEndpointVolume)o;
            iid = IID_IAudioMeterInformation;
            if (device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o) == 0) endpointMeter = (IAudioMeterInformation)o;
            try { RefreshDevices(); } catch (Exception e) { Console.Error.WriteLine("devices: " + e.Message); }
        }

        static string Esc(string s)
        {
            var sb = new StringBuilder();
            foreach (char c in s ?? "")
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < 32) sb.Append(' ');
                else sb.Append(c);
            }
            return sb.ToString();
        }

        static string F(float v) { return v.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture); }

        // A process that captures the output in loopback (Discord in a voice channel for echo
        // cancellation, OBS, Teams...) gets that capture stream inside its render session, so
        // Windows reports the WHOLE mix as that app's peak. Detect those "mirror" sessions and
        // only show their level when no other app explains what is playing.
        class Sample { public uint Pid; public string Key; public float Peak; public Group G; }
        static readonly List<Sample> samples = new List<Sample>();
        static readonly Dictionary<uint, int> mirrorScore = new Dictionary<uint, int>();
        static readonly HashSet<uint> mirrors = new HashSet<uint>();
        static readonly HashSet<string> loopbackApps = new HashSet<string> {
            "discord.exe", "discordptb.exe", "discordcanary.exe", "obs64.exe", "obs32.exe",
            "streamlabs obs.exe", "ms-teams.exe", "teams.exe", "zoom.exe", "medal.exe"
        };

        // Hysteresis: becomes a mirror at 5 points, stops being one when it falls back to 0.
        static void Score(uint pid, string key, int delta)
        {
            int sc; mirrorScore.TryGetValue(pid, out sc);
            sc = Math.Max(0, Math.Min(20, sc + delta));
            mirrorScore[pid] = sc;
            if (sc >= 5) mirrors.Add(pid);
            else if (sc == 0) mirrors.Remove(pid);
        }

        static void ApplyPeaks(float mp)
        {
            float tol = Math.Max(0.01f, mp * 0.03f);
            if (mp > 0.03f)
            {
                var eq = new List<Sample>();
                var below = new List<Sample>();
                foreach (var x in samples)
                {
                    if (x.Key == "system") continue;
                    if (Math.Abs(x.Peak - mp) <= tol) eq.Add(x);
                    else if (x.Peak > 0.03f && mp - x.Peak > 0.05f) below.Add(x);
                }
                // Something else is clearly playing, yet this app still matches the full mix.
                // (A known loopback app below the mix proves nothing: its copy can lag behind.)
                if (below.Exists(b => !loopbackApps.Contains(b.Key)))
                    foreach (var x in eq) Score(x.Pid, x.Key, +1);
                // Two apps with exactly the same level: the known loopback user is the mirror.
                if (eq.Count >= 2)
                    foreach (var x in eq)
                        if (loopbackApps.Contains(x.Key)) Score(x.Pid, x.Key, 10);
                // A mirror always carries the whole mix: an app clearly below it is a real source.
                if (eq.Count > 0)
                    foreach (var x in below) Score(x.Pid, x.Key, loopbackApps.Contains(x.Key) ? -1 : -3);
            }

            float realMax = 0;
            foreach (var x in samples) if (!mirrors.Contains(x.Pid) && x.Peak > realMax) realMax = x.Peak;
            foreach (var x in samples)
            {
                float p = x.Peak;
                if (mirrors.Contains(x.Pid) && realMax >= mp - Math.Max(tol, 0.05f)) p = 0;
                if (p > x.G.Peak) x.G.Peak = p;
            }
        }

        static string Snapshot()
        {
            EnsureDevice();
            groups.Clear();
            samples.Clear();
            var order = new List<string>();
            IAudioSessionEnumerator sessions;
            if (manager != null && manager.GetSessionEnumerator(out sessions) == 0)
            {
                int count;
                sessions.GetCount(out count);
                for (int i = 0; i < count; i++)
                {
                    IAudioSessionControl2 s;
                    if (sessions.GetSession(i, out s) != 0 || s == null) continue;
                    AudioSessionState st;
                    s.GetState(out st);
                    if (st == AudioSessionState.Expired) continue;
                    uint pid;
                    s.GetProcessId(out pid);
                    bool system = s.IsSystemSoundsSession() == 0;
                    string dn;
                    s.GetDisplayName(out dn);
                    AppInfo info = Describe(pid, system, dn);
                    Group g;
                    if (!groups.TryGetValue(info.Key, out g))
                    {
                        g = new Group { Key = info.Key, Name = info.Name, Icon = info.Icon };
                        groups[info.Key] = g;
                        order.Add(info.Key);
                    }
                    var vol = (ISimpleAudioVolume)s;
                    float level; bool mute;
                    vol.GetMasterVolume(out level);
                    vol.GetMute(out mute);
                    if (g.Vol < 0) { g.Vol = level; g.Mute = mute; if (!system) g.Device = AppDevice(pid); }
                    g.Volumes.Add(vol);
                    if (!system && !g.Pids.Contains(pid)) g.Pids.Add(pid);
                    float peak = 0;
                    try { ((IAudioMeterInformation)s).GetPeakValue(out peak); } catch { }
                    samples.Add(new Sample { Pid = pid, Key = info.Key, Peak = peak, G = g });
                    if (st == AudioSessionState.Active) g.Active = true;
                }
            }

            var sb = new StringBuilder();
            float mv = 0, mp = 0; bool mm = false;
            if (endpoint != null) { endpoint.GetMasterVolumeLevelScalar(out mv); endpoint.GetMute(out mm); }
            if (endpointMeter != null) endpointMeter.GetPeakValue(out mp);
            ApplyPeaks(mp);
            sb.Append("{\"master\":{\"vol\":").Append(F(mv)).Append(",\"mute\":").Append(mm ? "true" : "false")
              .Append(",\"peak\":").Append(F(mp)).Append(",\"device\":\"").Append(Esc(defaultDevice)).Append("\"},\"devices\":[");
            for (int d = 0; d < devices.Count; d++)
            {
                if (d > 0) sb.Append(',');
                sb.Append("{\"id\":\"").Append(Esc(devices[d][0])).Append("\",\"name\":\"").Append(Esc(devices[d][1])).Append("\"}");
            }
            sb.Append("],\"apps\":[");
            bool first = true;
            foreach (string k in order)
            {
                Group g = groups[k];
                if (!first) sb.Append(',');
                first = false;
                sb.Append("{\"key\":\"").Append(Esc(g.Key)).Append("\",\"name\":\"").Append(Esc(g.Name))
                  .Append("\",\"icon\":\"").Append(Esc(g.Icon)).Append("\",\"vol\":").Append(F(Math.Max(0, g.Vol)))
                  .Append(",\"mute\":").Append(g.Mute ? "true" : "false").Append(",\"peak\":").Append(F(g.Peak))
                  .Append(",\"active\":").Append(g.Active ? "true" : "false")
                  .Append(",\"dev\":\"").Append(Esc(g.Device)).Append("\",\"routable\":").Append(g.Pids.Count > 0 && Policy() != null ? "true" : "false").Append('}');
            }
            sb.Append("]}");
            return sb.ToString();
        }

        static string Field(string json, string name)
        {
            int i = json.IndexOf("\"" + name + "\"", StringComparison.Ordinal);
            if (i < 0) return null;
            i = json.IndexOf(':', i) + 1;
            while (i < json.Length && json[i] == ' ') i++;
            if (i >= json.Length) return null;
            if (json[i] == '"')
            {
                int j = json.IndexOf('"', i + 1);
                return j > i ? json.Substring(i + 1, j - i - 1) : null;
            }
            int e = i;
            while (e < json.Length && ",}] ".IndexOf(json[e]) < 0) e++;
            return json.Substring(i, e - i);
        }

        static void Apply(string line)
        {
            string cmd = Field(line, "cmd"), key = Field(line, "key");
            if (cmd == null || key == null) return;
            lock (gate)
            {
                EnsureDevice();
                if (cmd == "vol")
                {
                    float v;
                    if (!float.TryParse(Field(line, "v"), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v)) return;
                    v = Math.Max(0f, Math.Min(1f, v));
                    if (key == "master") { if (endpoint != null) endpoint.SetMasterVolumeLevelScalar(v, ref ctx); return; }
                    Snapshot();
                    Group g;
                    if (groups.TryGetValue(key, out g)) foreach (var vol in g.Volumes) vol.SetMasterVolume(v, ref ctx);
                }
                else if (cmd == "dev")
                {
                    if (key == "master" || key == "system") return;
                    string dev = Field(line, "d") ?? "";
                    Snapshot();
                    Group g;
                    if (groups.TryGetValue(key, out g)) foreach (uint pid in g.Pids) SetAppDevice(pid, dev);
                }
                else if (cmd == "mute")
                {
                    bool m = Field(line, "m") == "true";
                    if (key == "master") { if (endpoint != null) endpoint.SetMute(m, ref ctx); return; }
                    Snapshot();
                    Group g;
                    if (groups.TryGetValue(key, out g)) foreach (var vol in g.Volumes) vol.SetMute(m, ref ctx);
                }
            }
        }

        public static void Run(string iconFolder)
        {
            iconDir = iconFolder;
            Directory.CreateDirectory(iconDir);
            var reader = new Thread(() =>
            {
                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    commands.Enqueue(line);
                }
                Environment.Exit(0);   // bridge closed stdin: quit
            });
            reader.IsBackground = true;
            reader.Start();
            var output = Console.Out;
            while (true)
            {
                string json = null;
                string pendingCmd;
                while (commands.TryDequeue(out pendingCmd))
                {
                    try { Apply(pendingCmd); } catch (Exception e) { Console.Error.WriteLine("cmd: " + e.Message); }
                }
                try { lock (gate) { json = Snapshot(); } }
                catch (Exception e) { Console.Error.WriteLine("snapshot: " + e.Message); manager = null; }
                if (json != null) { output.WriteLine(json); output.Flush(); }
                Thread.Sleep(200);
            }
        }
    }
}
